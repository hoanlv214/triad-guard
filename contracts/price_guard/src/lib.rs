#![no_std]

pub mod oracles;

#[cfg(test)]
mod test;

use guard_math::{
    evaluate_readings_since, normalize_i128 as math_normalize_i128, MathRejectReason, RawReading,
    FUTURE_GRACE_SECS, MAX_SOURCES,
};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, String, Symbol,
    Vec, I256, U256,
};

use crate::oracles::{
    chainlink::ChainlinkClient,
    redstone::{RedStoneAdapterClient, RedStoneFeedClient},
    reflector::{Asset as ReflectorAsset, PriceData as ReflectorPriceData, ReflectorClient},
};

pub const TARGET_DECIMALS: u32 = guard_math::TARGET_DECIMALS;
pub const DEFAULT_RESOLUTION_SECS: u32 = 300;
const MAX_SUPPORTED_DECIMALS: u32 = 36;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Owner,
    AssetConfig(Symbol),
    AssetList,
    StellarAlias(Address),
    AliasList,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OracleKind {
    Reflector(Symbol),
    RedStoneFeed,
    RedStoneAdapter(String),
    Chainlink(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleSource {
    pub id: Symbol,
    pub address: Address,
    pub kind: OracleKind,
    pub expected_decimals: u32,
    pub max_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfig {
    pub sources: Vec<OracleSource>,
    pub max_deviation_bps: u32,
    pub min_sources: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub price: i128,
    pub decimals: u32,
    pub timestamp: u64,
    pub sources_used: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RejectReason {
    Accepted = 0,
    CallFailed = 1,
    InvalidDecimals = 2,
    NonPositivePrice = 3,
    Overflow = 4,
    FutureTimestamp = 5,
    StalePrice = 6,
    DeviationExceeded = 7,
    PreMinTimestamp = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SourceReport {
    pub id: Symbol,
    pub price_14: i128,
    pub timestamp: u64,
    pub age: u64,
    pub deviation_bps: u32,
    pub reason: RejectReason,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardReport {
    pub asset: Symbol,
    pub ok: bool,
    pub price: i128,
    pub oldest_timestamp: u64,
    pub sources_used: u32,
    pub error_code: u32,
    pub reports: Vec<SourceReport>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    AssetNotConfigured = 1,
    InsufficientSources = 2,
    ExcessiveDeviation = 3,
    InvalidConfig = 4,
}

#[contract]
pub struct PriceGuardContract;

#[contractimpl]
impl PriceGuardContract {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn get_owner(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .expect("owner not set")
    }

    pub fn set_asset_config(
        env: Env,
        asset: Symbol,
        config: AssetConfig,
    ) -> Result<(), GuardError> {
        let owner = Self::get_owner(env.clone());
        owner.require_auth();

        if config.min_sources < 2
            || config.max_deviation_bps == 0
            || config.sources.len() < config.min_sources
            || (config.sources.len() as usize) > MAX_SOURCES
        {
            return Err(GuardError::InvalidConfig);
        }

        for src in config.sources.iter() {
            if src.max_age == 0 || src.expected_decimals > MAX_SUPPORTED_DECIMALS {
                return Err(GuardError::InvalidConfig);
            }
            if matches!(src.kind, OracleKind::RedStoneAdapter(_))
                && src.expected_decimals != 8
            {
                return Err(GuardError::InvalidConfig);
            }
        }

        let key = DataKey::AssetConfig(asset.clone());
        env.storage().persistent().set(&key, &config);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        let mut list: Vec<Symbol> = env
            .storage()
            .persistent()
            .get(&DataKey::AssetList)
            .unwrap_or_else(|| Vec::new(&env));
        let mut exists = false;
        for item in list.iter() {
            if item == asset {
                exists = true;
                break;
            }
        }
        if !exists {
            list.push_back(asset);
            env.storage().persistent().set(&DataKey::AssetList, &list);
        }
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::AssetList, TTL_THRESHOLD, TTL_EXTEND_TO);

        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    pub fn set_asset_alias(
        env: Env,
        token: Address,
        asset: Symbol,
    ) -> Result<(), GuardError> {
        let owner = Self::get_owner(env.clone());
        owner.require_auth();

        if !env
            .storage()
            .persistent()
            .has(&DataKey::AssetConfig(asset.clone()))
        {
            return Err(GuardError::AssetNotConfigured);
        }

        let key = DataKey::StellarAlias(token.clone());
        env.storage().persistent().set(&key, &asset);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        let mut aliases: Vec<Address> = env
            .storage()
            .persistent()
            .get(&DataKey::AliasList)
            .unwrap_or_else(|| Vec::new(&env));
        let mut exists = false;
        for item in aliases.iter() {
            if item == token {
                exists = true;
                break;
            }
        }
        if !exists {
            aliases.push_back(token);
            env.storage().persistent().set(&DataKey::AliasList, &aliases);
        }
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::AliasList, TTL_THRESHOLD, TTL_EXTEND_TO);

        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    pub fn get_asset_config(env: Env, asset: Symbol) -> Option<AssetConfig> {
        env.storage().persistent().get(&DataKey::AssetConfig(asset))
    }

    pub fn get_price(env: Env, asset: Symbol) -> Result<GuardedPrice, GuardError> {
        Self::guarded_price_since(env, asset, 0)
    }

    pub fn guarded_price_since(
        env: Env,
        asset: Symbol,
        min_ts: u64,
    ) -> Result<GuardedPrice, GuardError> {
        let report = evaluate_asset(&env, &asset, min_ts)?;
        if !report.ok {
            return Err(match report.error_code {
                2 => GuardError::InsufficientSources,
                3 => GuardError::ExcessiveDeviation,
                _ => GuardError::AssetNotConfigured,
            });
        }
        Ok(GuardedPrice {
            price: report.price,
            decimals: TARGET_DECIMALS,
            timestamp: report.oldest_timestamp,
            sources_used: report.sources_used,
        })
    }

    pub fn inspect_price(env: Env, asset: Symbol) -> Result<GuardReport, GuardError> {
        evaluate_asset(&env, &asset, 0)
    }

    pub fn inspect_price_since(
        env: Env,
        asset: Symbol,
        min_ts: u64,
    ) -> Result<GuardReport, GuardError> {
        evaluate_asset(&env, &asset, min_ts)
    }

    // ---------------- SEP-40 Drop-In Interface ----------------

    pub fn decimals(env: Env) -> u32 {
        let _ = env;
        TARGET_DECIMALS
    }

    pub fn base(env: Env) -> ReflectorAsset {
        ReflectorAsset::Other(Symbol::new(&env, "USD"))
    }

    pub fn resolution(env: Env) -> u32 {
        let _ = env;
        DEFAULT_RESOLUTION_SECS
    }

    pub fn assets(env: Env) -> Vec<ReflectorAsset> {
        let list: Vec<Symbol> = env
            .storage()
            .persistent()
            .get(&DataKey::AssetList)
            .unwrap_or_else(|| Vec::new(&env));
        let mut out: Vec<ReflectorAsset> = Vec::new(&env);
        for sym in list.iter() {
            out.push_back(ReflectorAsset::Other(sym));
        }
        let aliases: Vec<Address> = env
            .storage()
            .persistent()
            .get(&DataKey::AliasList)
            .unwrap_or_else(|| Vec::new(&env));
        for addr in aliases.iter() {
            out.push_back(ReflectorAsset::Stellar(addr));
        }
        out
    }

    pub fn price(
        env: Env,
        asset: ReflectorAsset,
        timestamp: u64,
    ) -> Option<ReflectorPriceData> {
        let _ = (env, asset, timestamp);
        None
    }

    pub fn prices(
        env: Env,
        asset: ReflectorAsset,
        records: u32,
    ) -> Option<Vec<ReflectorPriceData>> {
        let _ = (env, asset, records);
        None
    }

    pub fn lastprice(env: Env, asset: ReflectorAsset) -> Option<ReflectorPriceData> {
        let sym = match asset {
            ReflectorAsset::Other(s) => s,
            ReflectorAsset::Stellar(addr) => env
                .storage()
                .persistent()
                .get(&DataKey::StellarAlias(addr))?,
        };
        match Self::get_price(env, sym) {
            Ok(guarded) => Some(ReflectorPriceData {
                price: guarded.price,
                timestamp: guarded.timestamp,
            }),
            Err(_) => None,
        }
    }
}

fn map_reason(r: MathRejectReason) -> RejectReason {
    match r {
        MathRejectReason::Accepted => RejectReason::Accepted,
        MathRejectReason::CallFailed => RejectReason::CallFailed,
        MathRejectReason::InvalidDecimals => RejectReason::InvalidDecimals,
        MathRejectReason::NonPositivePrice => RejectReason::NonPositivePrice,
        MathRejectReason::Overflow => RejectReason::Overflow,
        MathRejectReason::FutureTimestamp => RejectReason::FutureTimestamp,
        MathRejectReason::StalePrice => RejectReason::StalePrice,
        MathRejectReason::DeviationExceeded => RejectReason::DeviationExceeded,
        MathRejectReason::PreMinTimestamp => RejectReason::PreMinTimestamp,
    }
}

fn evaluate_asset(env: &Env, asset: &Symbol, min_ts: u64) -> Result<GuardReport, GuardError> {
    let config: AssetConfig = env
        .storage()
        .persistent()
        .get(&DataKey::AssetConfig(asset.clone()))
        .ok_or(GuardError::AssetNotConfigured)?;

    let len = config.sources.len() as usize;
    if len > MAX_SOURCES {
        return Err(GuardError::InvalidConfig);
    }

    let now = env.ledger().timestamp();
    let mut raw_buf = [RawReading::default(); MAX_SOURCES];
    let mut ids: Vec<Symbol> = Vec::new(env);

    for (idx, src) in config.sources.iter().enumerate() {
        ids.push_back(src.id.clone());
        raw_buf[idx] = fetch_raw_reading(env, &src);
    }

    let outcome = evaluate_readings_since(
        &raw_buf[..len],
        now,
        config.min_sources,
        config.max_deviation_bps,
        min_ts,
        FUTURE_GRACE_SECS,
    );

    let mut reports: Vec<SourceReport> = Vec::new(env);
    for i in 0..outcome.count {
        let r = outcome.readings[i];
        reports.push_back(SourceReport {
            id: ids.get(i as u32).unwrap(),
            price_14: r.price_14,
            timestamp: r.timestamp,
            age: r.age,
            deviation_bps: r.deviation_bps,
            reason: map_reason(r.reason),
        });
    }

    Ok(GuardReport {
        asset: asset.clone(),
        ok: outcome.ok,
        price: outcome.price,
        oldest_timestamp: outcome.oldest_timestamp,
        sources_used: outcome.sources_used,
        error_code: outcome.error_code,
        reports,
    })
}

fn fetch_raw_reading(env: &Env, src: &OracleSource) -> RawReading {
    let err_reading = |pre_reason: MathRejectReason, ts: u64| RawReading {
        ok: false,
        pre_reason,
        price_14: 0,
        timestamp: ts,
        max_age: src.max_age,
    };

    let (norm_res, ts) = match &src.kind {
        OracleKind::Reflector(sym) => {
            let client = ReflectorClient::new(env, &src.address);
            let dec = match client.try_decimals() {
                Ok(Ok(d)) => d,
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            if dec != src.expected_decimals {
                return err_reading(MathRejectReason::InvalidDecimals, 0);
            }
            let pd = match client.try_lastprice(&ReflectorAsset::Other(sym.clone())) {
                Ok(Ok(Some(data))) => data,
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            (math_normalize_i128(pd.price, dec), pd.timestamp)
        }
        OracleKind::RedStoneFeed => {
            let client = RedStoneFeedClient::new(env, &src.address);
            let dec = match client.try_decimals() {
                Ok(Ok(d)) => match u32::try_from(d) {
                    Ok(v) => v,
                    Err(_) => return err_reading(MathRejectReason::InvalidDecimals, 0),
                },
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            if dec != src.expected_decimals {
                return err_reading(MathRejectReason::InvalidDecimals, 0);
            }
            let pd = match client.try_read_price_data() {
                Ok(Ok(data)) => data,
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            if pd.package_timestamp == 0 {
                return err_reading(MathRejectReason::StalePrice, 0);
            }
            (
                normalize_u256(env, &pd.price, dec),
                pd.package_timestamp / 1000,
            )
        }
        OracleKind::RedStoneAdapter(feed_id) => {
            let client = RedStoneAdapterClient::new(env, &src.address);
            let pd = match client.try_read_price_data_for_feed(feed_id) {
                Ok(Ok(data)) => data,
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            if pd.package_timestamp == 0 {
                return err_reading(MathRejectReason::StalePrice, 0);
            }
            (
                normalize_u256(env, &pd.price, src.expected_decimals),
                pd.package_timestamp / 1000,
            )
        }
        OracleKind::Chainlink(data_id) => {
            let client = ChainlinkClient::new(env, &src.address);
            let dec = match client.try_decimals(data_id) {
                Ok(Ok(d)) => d,
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            if dec != src.expected_decimals {
                return err_reading(MathRejectReason::InvalidDecimals, 0);
            }
            let round = match client.try_latest_round(data_id, &dec) {
                Ok(Ok(r)) => r,
                _ => return err_reading(MathRejectReason::CallFailed, 0),
            };
            (normalize_i256(env, &round.answer, dec), round.timestamp)
        }
    };

    match norm_res {
        Ok(price_14) => RawReading {
            ok: true,
            pre_reason: MathRejectReason::Accepted,
            price_14,
            timestamp: ts,
            max_age: src.max_age,
        },
        Err(reason) => err_reading(reason, ts),
    }
}

fn pow10_u128(exp: u32) -> Option<u128> {
    10u128.checked_pow(exp)
}

fn normalize_u256(env: &Env, price: &U256, decimals: u32) -> Result<i128, MathRejectReason> {
    let zero = U256::from_u32(env, 0);
    if price <= &zero {
        return Err(MathRejectReason::NonPositivePrice);
    }
    let scaled_u256 = if decimals == TARGET_DECIMALS {
        price.clone()
    } else if decimals < TARGET_DECIMALS {
        let factor = pow10_u128(TARGET_DECIMALS - decimals).ok_or(MathRejectReason::Overflow)?;
        let raw = price
            .to_u128()
            .ok_or(MathRejectReason::Overflow)?
            .checked_mul(factor)
            .ok_or(MathRejectReason::Overflow)?;
        return i128::try_from(raw).map_err(|_| MathRejectReason::Overflow);
    } else {
        let factor = pow10_u128(decimals - TARGET_DECIMALS).ok_or(MathRejectReason::Overflow)?;
        price.div(&U256::from_u128(env, factor))
    };

    let raw = scaled_u256.to_u128().ok_or(MathRejectReason::Overflow)?;
    if raw == 0 {
        return Err(MathRejectReason::NonPositivePrice);
    }
    i128::try_from(raw).map_err(|_| MathRejectReason::Overflow)
}

fn normalize_i256(env: &Env, price: &I256, decimals: u32) -> Result<i128, MathRejectReason> {
    let zero = I256::from_i32(env, 0);
    if price <= &zero {
        return Err(MathRejectReason::NonPositivePrice);
    }
    let scaled = if decimals == TARGET_DECIMALS {
        price.clone()
    } else if decimals < TARGET_DECIMALS {
        let factor = pow10_u128(TARGET_DECIMALS - decimals).ok_or(MathRejectReason::Overflow)?;
        let raw = price
            .to_i128()
            .ok_or(MathRejectReason::Overflow)?
            .checked_mul(i128::try_from(factor).map_err(|_| MathRejectReason::Overflow)?)
            .ok_or(MathRejectReason::Overflow)?;
        return Ok(raw);
    } else {
        let factor = pow10_u128(decimals - TARGET_DECIMALS).ok_or(MathRejectReason::Overflow)?;
        let factor_i = i128::try_from(factor).map_err(|_| MathRejectReason::Overflow)?;
        price.div(&I256::from_i128(env, factor_i))
    };

    let raw = scaled.to_i128().ok_or(MathRejectReason::Overflow)?;
    if raw <= 0 {
        return Err(MathRejectReason::NonPositivePrice);
    }
    Ok(raw)
}
