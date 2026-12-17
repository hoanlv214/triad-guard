#![no_std]

pub mod oracles;

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, String, Symbol,
    Vec, I256, U256,
};

use crate::oracles::{
    chainlink::ChainlinkClient,
    redstone::{RedStoneAdapterClient, RedStoneFeedClient},
    reflector::{Asset as ReflectorAsset, PriceData as ReflectorPriceData, ReflectorClient},
};

pub const TARGET_DECIMALS: u32 = 14;
pub const DEFAULT_RESOLUTION_SECS: u32 = 300;
const MAX_SUPPORTED_DECIMALS: u32 = 36;
const BPS_DENOM: u128 = 10_000;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Owner,
    AssetConfig(Symbol),
    AssetList,
    StellarAlias(Address),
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
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SourceReport {
    pub id: Symbol,
    pub price_14: i128,
    pub timestamp: u64,
    pub age: u64,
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

#[contracttype]
#[derive(Clone)]
struct ValidCandidate {
    report_idx: u32,
    price: i128,
    timestamp: u64,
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

        let key = DataKey::StellarAlias(token);
        env.storage().persistent().set(&key, &asset);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    pub fn get_asset_config(env: Env, asset: Symbol) -> Option<AssetConfig> {
        env.storage().persistent().get(&DataKey::AssetConfig(asset))
    }

    pub fn get_price(env: Env, asset: Symbol) -> Result<GuardedPrice, GuardError> {
        let report = evaluate_asset(&env, &asset)?;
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
        evaluate_asset(&env, &asset)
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
        out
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

fn evaluate_asset(env: &Env, asset: &Symbol) -> Result<GuardReport, GuardError> {
    let config: AssetConfig = env
        .storage()
        .persistent()
        .get(&DataKey::AssetConfig(asset.clone()))
        .ok_or(GuardError::AssetNotConfigured)?;

    let now = env.ledger().timestamp();
    let mut reports: Vec<SourceReport> = Vec::new(env);
    let mut candidates: Vec<ValidCandidate> = Vec::new(env);

    for (idx, src) in config.sources.iter().enumerate() {
        let sr = read_and_validate_source(env, &src, now);
        if sr.reason == RejectReason::Accepted {
            candidates.push_back(ValidCandidate {
                report_idx: idx as u32,
                price: sr.price_14,
                timestamp: sr.timestamp,
            });
        }
        reports.push_back(sr);
    }

    if candidates.len() < config.min_sources {
        return Ok(GuardReport {
            asset: asset.clone(),
            ok: false,
            price: 0,
            oldest_timestamp: 0,
            sources_used: 0,
            error_code: GuardError::InsufficientSources as u32,
            reports,
        });
    }

    // Extract and sort prices ascending (small Vec: insertion/selection sort avoids alloc).
    let sorted_prices = sort_prices(env, &candidates);
    let median = median_of_sorted(&sorted_prices);

    let mut survivors: Vec<ValidCandidate> = Vec::new(env);

    if candidates.len() == 2 {
        let lo = sorted_prices.get(0).unwrap();
        let hi = sorted_prices.get(1).unwrap();
        if exceeds_deviation(lo, hi, config.max_deviation_bps) {
            mark_rejected(env, &mut reports, candidates.get(0).unwrap().report_idx);
            mark_rejected(env, &mut reports, candidates.get(1).unwrap().report_idx);
            return Ok(GuardReport {
                asset: asset.clone(),
                ok: false,
                price: 0,
                oldest_timestamp: 0,
                sources_used: 0,
                error_code: GuardError::ExcessiveDeviation as u32,
                reports,
            });
        }
        survivors = candidates;
    } else {
        for cand in candidates.iter() {
            if deviates_from_reference(cand.price, median, config.max_deviation_bps) {
                mark_rejected(env, &mut reports, cand.report_idx);
            } else {
                survivors.push_back(cand);
            }
        }

        if survivors.len() < config.min_sources {
            return Ok(GuardReport {
                asset: asset.clone(),
                ok: false,
                price: 0,
                oldest_timestamp: 0,
                sources_used: 0,
                error_code: GuardError::ExcessiveDeviation as u32,
                reports,
            });
        }

        if survivors.len() == 2 {
            let s_sorted = sort_prices(env, &survivors);
            let lo = s_sorted.get(0).unwrap();
            let hi = s_sorted.get(1).unwrap();
            if exceeds_deviation(lo, hi, config.max_deviation_bps) {
                mark_rejected(env, &mut reports, survivors.get(0).unwrap().report_idx);
                mark_rejected(env, &mut reports, survivors.get(1).unwrap().report_idx);
                return Ok(GuardReport {
                    asset: asset.clone(),
                    ok: false,
                    price: 0,
                    oldest_timestamp: 0,
                    sources_used: 0,
                    error_code: GuardError::ExcessiveDeviation as u32,
                    reports,
                });
            }
        }
    }

    let final_sorted = sort_prices(env, &survivors);
    let final_price = median_of_sorted(&final_sorted);
    let mut oldest_ts = u64::MAX;
    for s in survivors.iter() {
        if s.timestamp < oldest_ts {
            oldest_ts = s.timestamp;
        }
    }

    Ok(GuardReport {
        asset: asset.clone(),
        ok: true,
        price: final_price,
        oldest_timestamp: oldest_ts,
        sources_used: survivors.len(),
        error_code: 0,
        reports,
    })
}

fn mark_rejected(env: &Env, reports: &mut Vec<SourceReport>, idx: u32) {
    let mut sr = reports.get(idx).unwrap();
    sr.reason = RejectReason::DeviationExceeded;
    reports.set(idx, sr);
    let _ = env;
}

fn read_and_validate_source(env: &Env, src: &OracleSource, now: u64) -> SourceReport {
    let fail = |reason: RejectReason, price_14: i128, ts: u64, age: u64| SourceReport {
        id: src.id.clone(),
        price_14,
        timestamp: ts,
        age,
        reason,
    };

    let (norm_res, ts) = match &src.kind {
        OracleKind::Reflector(sym) => {
            let client = ReflectorClient::new(env, &src.address);
            let dec = match client.try_decimals() {
                Ok(Ok(d)) => d,
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            if dec != src.expected_decimals {
                return fail(RejectReason::InvalidDecimals, 0, 0, 0);
            }
            let pd = match client.try_lastprice(&ReflectorAsset::Other(sym.clone())) {
                Ok(Ok(Some(data))) => data,
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            (normalize_i128(pd.price, dec), pd.timestamp)
        }
        OracleKind::RedStoneFeed => {
            let client = RedStoneFeedClient::new(env, &src.address);
            let dec = match client.try_decimals() {
                Ok(Ok(d)) => match u32::try_from(d) {
                    Ok(v) => v,
                    Err(_) => return fail(RejectReason::InvalidDecimals, 0, 0, 0),
                },
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            if dec != src.expected_decimals {
                return fail(RejectReason::InvalidDecimals, 0, 0, 0);
            }
            let pd = match client.try_read_price_data() {
                Ok(Ok(data)) => data,
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            if pd.package_timestamp == 0 {
                return fail(RejectReason::StalePrice, 0, 0, now);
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
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            if pd.package_timestamp == 0 {
                return fail(RejectReason::StalePrice, 0, 0, now);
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
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            if dec != src.expected_decimals {
                return fail(RejectReason::InvalidDecimals, 0, 0, 0);
            }
            let round = match client.try_latest_round(data_id, &dec) {
                Ok(Ok(r)) => r,
                _ => return fail(RejectReason::CallFailed, 0, 0, 0),
            };
            (normalize_i256(env, &round.answer, dec), round.timestamp)
        }
    };

    let price_14 = match norm_res {
        Ok(p) => p,
        Err(reason) => return fail(reason, 0, ts, now.saturating_sub(ts)),
    };

    if ts > now {
        return fail(RejectReason::FutureTimestamp, price_14, ts, 0);
    }

    let age = now - ts;
    if age > src.max_age {
        return fail(RejectReason::StalePrice, price_14, ts, age);
    }

    SourceReport {
        id: src.id.clone(),
        price_14,
        timestamp: ts,
        age,
        reason: RejectReason::Accepted,
    }
}

fn pow10_u128(exp: u32) -> Option<u128> {
    10u128.checked_pow(exp)
}

fn normalize_i128(price: i128, decimals: u32) -> Result<i128, RejectReason> {
    if price <= 0 {
        return Err(RejectReason::NonPositivePrice);
    }
    if decimals == TARGET_DECIMALS {
        return Ok(price);
    }
    if decimals < TARGET_DECIMALS {
        let factor = pow10_u128(TARGET_DECIMALS - decimals).ok_or(RejectReason::Overflow)?;
        let factor_i = i128::try_from(factor).map_err(|_| RejectReason::Overflow)?;
        price.checked_mul(factor_i).ok_or(RejectReason::Overflow)
    } else {
        let factor = pow10_u128(decimals - TARGET_DECIMALS).ok_or(RejectReason::Overflow)?;
        let factor_i = i128::try_from(factor).map_err(|_| RejectReason::Overflow)?;
        let scaled = price / factor_i;
        if scaled <= 0 {
            Err(RejectReason::NonPositivePrice)
        } else {
            Ok(scaled)
        }
    }
}

fn normalize_u256(env: &Env, price: &U256, decimals: u32) -> Result<i128, RejectReason> {
    let zero = U256::from_u32(env, 0);
    if price <= &zero {
        return Err(RejectReason::NonPositivePrice);
    }
    let scaled_u256 = if decimals == TARGET_DECIMALS {
        price.clone()
    } else if decimals < TARGET_DECIMALS {
        let factor = pow10_u128(TARGET_DECIMALS - decimals).ok_or(RejectReason::Overflow)?;
        let raw = price
            .to_u128()
            .ok_or(RejectReason::Overflow)?
            .checked_mul(factor)
            .ok_or(RejectReason::Overflow)?;
        return i128::try_from(raw).map_err(|_| RejectReason::Overflow);
    } else {
        let factor = pow10_u128(decimals - TARGET_DECIMALS).ok_or(RejectReason::Overflow)?;
        price.div(&U256::from_u128(env, factor))
    };

    let raw = scaled_u256.to_u128().ok_or(RejectReason::Overflow)?;
    if raw == 0 {
        return Err(RejectReason::NonPositivePrice);
    }
    i128::try_from(raw).map_err(|_| RejectReason::Overflow)
}

fn normalize_i256(env: &Env, price: &I256, decimals: u32) -> Result<i128, RejectReason> {
    let zero = I256::from_i32(env, 0);
    if price <= &zero {
        return Err(RejectReason::NonPositivePrice);
    }
    let scaled = if decimals == TARGET_DECIMALS {
        price.clone()
    } else if decimals < TARGET_DECIMALS {
        let factor = pow10_u128(TARGET_DECIMALS - decimals).ok_or(RejectReason::Overflow)?;
        let raw = price
            .to_i128()
            .ok_or(RejectReason::Overflow)?
            .checked_mul(i128::try_from(factor).map_err(|_| RejectReason::Overflow)?)
            .ok_or(RejectReason::Overflow)?;
        return Ok(raw);
    } else {
        let factor = pow10_u128(decimals - TARGET_DECIMALS).ok_or(RejectReason::Overflow)?;
        let factor_i = i128::try_from(factor).map_err(|_| RejectReason::Overflow)?;
        price.div(&I256::from_i128(env, factor_i))
    };

    let raw = scaled.to_i128().ok_or(RejectReason::Overflow)?;
    if raw <= 0 {
        return Err(RejectReason::NonPositivePrice);
    }
    Ok(raw)
}

fn sort_prices(env: &Env, candidates: &Vec<ValidCandidate>) -> Vec<i128> {
    let mut vals: Vec<i128> = Vec::new(env);
    for c in candidates.iter() {
        vals.push_back(c.price);
    }
    let n = vals.len();
    for i in 0..n {
        for j in (i + 1)..n {
            let a = vals.get(i).unwrap();
            let b = vals.get(j).unwrap();
            if b < a {
                vals.set(i, b);
                vals.set(j, a);
            }
        }
    }
    vals
}

fn median_of_sorted(sorted: &Vec<i128>) -> i128 {
    let n = sorted.len();
    if n % 2 == 1 {
        sorted.get(n / 2).unwrap()
    } else {
        let a = sorted.get(n / 2 - 1).unwrap();
        let b = sorted.get(n / 2).unwrap();
        a + (b - a) / 2
    }
}

fn exceeds_deviation(lo: i128, hi: i128, max_bps: u32) -> bool {
    if lo <= 0 {
        return true;
    }
    let diff = (hi - lo) as u128;
    match diff.checked_mul(BPS_DENOM) {
        Some(lhs) => {
            let rhs = (lo as u128).saturating_mul(max_bps as u128);
            lhs > rhs
        }
        None => true,
    }
}

fn deviates_from_reference(price: i128, reference: i128, max_bps: u32) -> bool {
    if reference <= 0 {
        return true;
    }
    let diff = if price >= reference {
        (price - reference) as u128
    } else {
        (reference - price) as u128
    };
    match diff.checked_mul(BPS_DENOM) {
        Some(lhs) => lhs > (reference as u128).saturating_mul(max_bps as u128),
        None => true,
    }
}
