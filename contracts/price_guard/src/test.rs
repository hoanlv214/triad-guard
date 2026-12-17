#![cfg(test)]

use crate::oracles::{
    chainlink::{ProxyReadError, Round as ChainlinkRound},
    redstone::PriceData as RedStonePriceData,
    reflector::{Asset as ReflectorAsset, PriceData as ReflectorPriceData},
};
use crate::{
    AssetConfig, GuardError, OracleKind, OracleSource, PriceGuardContract,
    PriceGuardContractClient, RejectReason,
};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, Error as SorobanError, String, Symbol, Vec, I256, U256,
};

// ---------------- Mock Reflector ----------------
#[contracttype]
#[derive(Clone)]
pub enum MockReflectorKey {
    Decimals,
    Price(Symbol),
    Panic,
}

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set(env: Env, decimals: u32, sym: Symbol, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&MockReflectorKey::Decimals, &decimals);
        env.storage().instance().set(
            &MockReflectorKey::Price(sym),
            &ReflectorPriceData { price, timestamp },
        );
        env.storage()
            .instance()
            .set(&MockReflectorKey::Panic, &false);
    }

    pub fn set_panic(env: Env, panic: bool) {
        env.storage()
            .instance()
            .set(&MockReflectorKey::Panic, &panic);
    }

    pub fn decimals(env: Env) -> u32 {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&MockReflectorKey::Panic)
            .unwrap_or(false)
        {
            panic!("mock reflector trap");
        }
        env.storage()
            .instance()
            .get(&MockReflectorKey::Decimals)
            .unwrap_or(14)
    }

    pub fn lastprice(env: Env, asset: ReflectorAsset) -> Option<ReflectorPriceData> {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&MockReflectorKey::Panic)
            .unwrap_or(false)
        {
            panic!("mock reflector trap");
        }
        match asset {
            ReflectorAsset::Other(sym) => env.storage().instance().get(&MockReflectorKey::Price(sym)),
            ReflectorAsset::Stellar(_) => None,
        }
    }
}

// ---------------- Mock RedStone Single Feed ----------------
#[contracttype]
#[derive(Clone)]
pub enum MockRedStoneKey {
    Decimals,
    Data,
    Fail,
}

#[contract]
pub struct MockRedStoneFeed;

#[contractimpl]
impl MockRedStoneFeed {
    pub fn set(env: Env, decimals: u64, price: u128, package_ts_ms: u64) {
        env.storage()
            .instance()
            .set(&MockRedStoneKey::Decimals, &decimals);
        env.storage().instance().set(
            &MockRedStoneKey::Data,
            &RedStonePriceData {
                package_timestamp: package_ts_ms,
                price: U256::from_u128(&env, price),
                write_timestamp: package_ts_ms,
            },
        );
        env.storage().instance().set(&MockRedStoneKey::Fail, &false);
    }

    pub fn set_fail(env: Env, fail: bool) {
        env.storage().instance().set(&MockRedStoneKey::Fail, &fail);
    }

    pub fn decimals(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&MockRedStoneKey::Decimals)
            .unwrap_or(8)
    }

    pub fn read_price_data(env: Env) -> Result<RedStonePriceData, SorobanError> {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&MockRedStoneKey::Fail)
            .unwrap_or(false)
        {
            return Err(SorobanError::from_contract_error(99));
        }
        Ok(env
            .storage()
            .instance()
            .get(&MockRedStoneKey::Data)
            .unwrap())
    }
}

// ---------------- Mock Chainlink Proxy ----------------
#[contracttype]
#[derive(Clone)]
pub enum MockChainlinkKey {
    Decimals,
    Round,
    Fail,
}

#[contract]
pub struct MockChainlink;

#[contractimpl]
impl MockChainlink {
    pub fn set(env: Env, decimals: u32, answer: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&MockChainlinkKey::Decimals, &decimals);
        env.storage().instance().set(
            &MockChainlinkKey::Round,
            &ChainlinkRound {
                answer: I256::from_i128(&env, answer),
                round_id: 1,
                timestamp,
            },
        );
        env.storage()
            .instance()
            .set(&MockChainlinkKey::Fail, &false);
    }

    pub fn set_fail(env: Env, fail: bool) {
        env.storage()
            .instance()
            .set(&MockChainlinkKey::Fail, &fail);
    }

    pub fn decimals(env: Env, _data_id: BytesN<32>) -> Result<u32, ProxyReadError> {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&MockChainlinkKey::Fail)
            .unwrap_or(false)
        {
            return Err(ProxyReadError::NoDataPresent);
        }
        Ok(env
            .storage()
            .instance()
            .get(&MockChainlinkKey::Decimals)
            .unwrap_or(18))
    }

    pub fn latest_round(
        env: Env,
        _data_id: BytesN<32>,
        _decimals: u32,
    ) -> Result<ChainlinkRound, ProxyReadError> {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&MockChainlinkKey::Fail)
            .unwrap_or(false)
        {
            return Err(ProxyReadError::NoDataPresent);
        }
        Ok(env
            .storage()
            .instance()
            .get(&MockChainlinkKey::Round)
            .unwrap())
    }
}

// ---------------- Mock RedStone Multi-Feed Adapter ----------------
#[contracttype]
#[derive(Clone)]
pub enum MockAdapterKey {
    Feed(String),
}

#[contract]
pub struct MockRedStoneAdapter;

#[contractimpl]
impl MockRedStoneAdapter {
    pub fn set_feed(env: Env, feed_id: String, price: U256, package_ts_ms: u64) {
        env.storage().instance().set(
            &MockAdapterKey::Feed(feed_id),
            &RedStonePriceData {
                package_timestamp: package_ts_ms,
                price,
                write_timestamp: package_ts_ms,
            },
        );
    }

    pub fn read_price_data_for_feed(
        env: Env,
        feed_id: String,
    ) -> Result<RedStonePriceData, SorobanError> {
        env.storage()
            .instance()
            .get(&MockAdapterKey::Feed(feed_id))
            .ok_or_else(|| SorobanError::from_contract_error(404))
    }
}

#[allow(dead_code)]
struct Harness<'a> {
    env: Env,
    owner: Address,
    guard: PriceGuardContractClient<'a>,
    reflector_id: Address,
    redstone_id: Address,
    chainlink_id: Address,
    data_id: BytesN<32>,
}

fn setup<'a>() -> Harness<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);

    let owner = Address::generate(&env);
    let guard_id = env.register(PriceGuardContract, (&owner,));
    let guard = PriceGuardContractClient::new(&env, &guard_id);

    let reflector_id = env.register(MockReflector, ());
    let redstone_id = env.register(MockRedStoneFeed, ());
    let chainlink_id = env.register(MockChainlink, ());

    let data_id = BytesN::from_array(&env, &[7u8; 32]);

    // Default healthy prices around $45,000 USD
    MockReflectorClient::new(&env, &reflector_id).set(
        &14,
        &Symbol::new(&env, "BTC"),
        &45_000_00000000000000i128,
        &1_799_999_800,
    );
    MockRedStoneFeedClient::new(&env, &redstone_id).set(
        &8,
        &45_010_00000000u128,
        &1_799_999_500_000,
    );
    MockChainlinkClient::new(&env, &chainlink_id).set(
        &18,
        &44_990_000000000000000000i128,
        &1_799_999_600,
    );

    let mut sources = Vec::new(&env);
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "refl"),
        address: reflector_id.clone(),
        kind: OracleKind::Reflector(Symbol::new(&env, "BTC")),
        expected_decimals: 14,
        max_age: 900,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "reds"),
        address: redstone_id.clone(),
        kind: OracleKind::RedStoneFeed,
        expected_decimals: 8,
        max_age: 3600,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "chnl"),
        address: chainlink_id.clone(),
        kind: OracleKind::Chainlink(data_id.clone()),
        expected_decimals: 18,
        max_age: 3600,
    });

    guard.set_asset_config(
        &Symbol::new(&env, "BTC"),
        &AssetConfig {
            sources,
            max_deviation_bps: 200, // 2%
            min_sources: 2,
        },
    );

    Harness {
        env,
        owner,
        guard,
        reflector_id,
        redstone_id,
        chainlink_id,
        data_id,
    }
}

#[test]
fn test_normal_three_oracle_median_and_oldest_timestamp() {
    let h = setup();
    let res = h.guard.get_price(&Symbol::new(&h.env, "BTC"));
    assert_eq!(res.decimals, 14);
    assert_eq!(res.sources_used, 3);
    // Median of [44990, 45000, 45010] * 10^14 = 45000 * 10^14
    assert_eq!(res.price, 45_000_00000000000000i128);
    // Oldest among (1_799_999_800, 1_799_999_500, 1_799_999_600)
    assert_eq!(res.timestamp, 1_799_999_500);
}

#[test]
fn test_single_stale_source_excluded_two_survive() {
    let h = setup();
    // Make Reflector older than 900s (age = 901s)
    MockReflectorClient::new(&h.env, &h.reflector_id).set(
        &14,
        &Symbol::new(&h.env, "BTC"),
        &45_000_00000000000000i128,
        &(1_800_000_000 - 901),
    );

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(report.reports.get(0).unwrap().reason, RejectReason::StalePrice);
    // Midpoint of 44990 and 45010 = 45000
    assert_eq!(report.price, 45_000_00000000000000i128);
}

#[test]
fn test_future_timestamp_rejected() {
    let h = setup();
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &45_010_00000000u128,
        &(1_800_000_001 * 1000),
    );

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(
        report.reports.get(1).unwrap().reason,
        RejectReason::FutureTimestamp
    );
}

#[test]
fn test_single_manipulated_outlier_rejected_median_survives() {
    let h = setup();
    // Manipulate RedStone +10% (49,500 USD)
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &49_500_00000000u128,
        &1_799_999_500_000,
    );

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(
        report.reports.get(1).unwrap().reason,
        RejectReason::DeviationExceeded
    );
    assert_eq!(report.reports.get(1).unwrap().deviation_bps, 1000);
    assert!(report.reports.get(0).unwrap().deviation_bps <= 5);
    // Midpoint of 44990 and 45000 = 44995
    assert_eq!(report.price, 44_995_00000000000000i128);
}

#[test]
fn test_two_remaining_sources_diverging_rejected() {
    let h = setup();
    // Kill Chainlink
    MockChainlinkClient::new(&h.env, &h.chainlink_id).set_fail(&true);
    // Push RedStone +5% away from Reflector (> 200 bps)
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &47_250_00000000u128,
        &1_799_999_500_000,
    );

    let err = h
        .guard
        .try_get_price(&Symbol::new(&h.env, "BTC"))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, GuardError::ExcessiveDeviation);

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(!report.ok);
    assert_eq!(
        report.reports.get(0).unwrap().reason,
        RejectReason::DeviationExceeded
    );
    assert_eq!(report.reports.get(0).unwrap().deviation_bps, 500);
    assert_eq!(
        report.reports.get(1).unwrap().reason,
        RejectReason::DeviationExceeded
    );
    assert_eq!(report.reports.get(1).unwrap().deviation_bps, 500);
    assert_eq!(report.reports.get(2).unwrap().reason, RejectReason::CallFailed);
}

#[test]
fn test_wrong_decimals_rejected() {
    let h = setup();
    // Return 6 decimals instead of expected 14
    MockReflectorClient::new(&h.env, &h.reflector_id).set(
        &6,
        &Symbol::new(&h.env, "BTC"),
        &45_000_000000i128,
        &1_799_999_800,
    );

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(
        report.reports.get(0).unwrap().reason,
        RejectReason::InvalidDecimals
    );
}

#[test]
fn test_trapping_oracle_caught_by_try_call() {
    let h = setup();
    MockReflectorClient::new(&h.env, &h.reflector_id).set_panic(&true);

    let res = h.guard.get_price(&Symbol::new(&h.env, "BTC"));
    assert_eq!(res.sources_used, 2);
    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert_eq!(report.reports.get(0).unwrap().reason, RejectReason::CallFailed);
}

#[test]
fn test_two_dead_oracles_insufficient_sources() {
    let h = setup();
    MockReflectorClient::new(&h.env, &h.reflector_id).set_panic(&true);
    MockChainlinkClient::new(&h.env, &h.chainlink_id).set_fail(&true);

    let err = h
        .guard
        .try_get_price(&Symbol::new(&h.env, "BTC"))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, GuardError::InsufficientSources);
}

#[test]
fn test_non_positive_price_rejected() {
    let h = setup();
    MockChainlinkClient::new(&h.env, &h.chainlink_id).set(&18, &0i128, &1_799_999_600);

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(
        report.reports.get(2).unwrap().reason,
        RejectReason::NonPositivePrice
    );
}

#[test]
fn test_negative_chainlink_price_rejected() {
    let h = setup();
    MockChainlinkClient::new(&h.env, &h.chainlink_id).set(&18, &-100i128, &1_799_999_600);

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(
        report.reports.get(2).unwrap().reason,
        RejectReason::NonPositivePrice
    );
}

#[test]
fn test_exact_staleness_and_future_boundaries() {
    let h = setup();
    // Reflector max_age = 900; now = 1_800_000_000
    // Exact boundary age == 900 -> Accepted
    MockReflectorClient::new(&h.env, &h.reflector_id).set(
        &14,
        &Symbol::new(&h.env, "BTC"),
        &45_000_00000000000000i128,
        &(1_800_000_000 - 900),
    );
    // Exact boundary timestamp == now -> Accepted
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &45_010_00000000u128,
        &(1_800_000_000 * 1000),
    );

    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.sources_used, 3);
    assert_eq!(report.reports.get(0).unwrap().reason, RejectReason::Accepted);
    assert_eq!(report.reports.get(1).unwrap().reason, RejectReason::Accepted);
    assert_eq!(report.reports.get(0).unwrap().age, 900);
    assert_eq!(report.reports.get(1).unwrap().age, 0);
}

#[test]
fn test_exact_deviation_boundary_two_sources() {
    let h = setup();
    // Kill Chainlink so only 2 sources remain; max_deviation_bps = 200 (2%)
    MockChainlinkClient::new(&h.env, &h.chainlink_id).set_fail(&true);
    // Reflector = 45,000; RedStone = 45,900 (exactly +200 bps) -> Accepted
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &45_900_00000000u128,
        &1_799_999_500_000,
    );
    let ok_res = h.guard.get_price(&Symbol::new(&h.env, "BTC"));
    assert_eq!(ok_res.sources_used, 2);

    // 45,900.00000001 -> > 200 bps -> Rejected
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &45_900_00000001u128,
        &1_799_999_500_000,
    );
    let err = h
        .guard
        .try_get_price(&Symbol::new(&h.env, "BTC"))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, GuardError::ExcessiveDeviation);
}

#[test]
fn test_redstone_adapter_xlm_and_overflow_guard() {
    let h = setup();
    let adapter_id = h.env.register(MockRedStoneAdapter, ());
    let xlm_sym = Symbol::new(&h.env, "XLM");

    MockReflectorClient::new(&h.env, &h.reflector_id).set(
        &14,
        &xlm_sym,
        &1200_0000000000i128, // $0.12
        &1_799_999_800,
    );
    MockRedStoneAdapterClient::new(&h.env, &adapter_id).set_feed(
        &String::from_str(&h.env, "XLM"),
        &U256::from_u128(&h.env, 12_100_000), // $0.121 at 8 decimals
        &1_799_999_700_000,
    );

    let mut sources = Vec::new(&h.env);
    sources.push_back(OracleSource {
        id: Symbol::new(&h.env, "refl"),
        address: h.reflector_id.clone(),
        kind: OracleKind::Reflector(xlm_sym.clone()),
        expected_decimals: 14,
        max_age: 900,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&h.env, "reds"),
        address: adapter_id.clone(),
        kind: OracleKind::RedStoneAdapter(String::from_str(&h.env, "XLM")),
        expected_decimals: 8,
        max_age: 3600,
    });

    h.guard.set_asset_config(
        &xlm_sym,
        &AssetConfig {
            sources: sources.clone(),
            max_deviation_bps: 200,
            min_sources: 2,
        },
    );

    let xlm_price = h.guard.get_price(&xlm_sym);
    assert_eq!(xlm_price.sources_used, 2);
    assert_eq!(xlm_price.price, 12_050_000_000_000i128);

    // Overflow test: U256::MAX in RedStone Adapter -> Overflow reason (not panic!)
    let u256_max = U256::from_be_bytes(&h.env, &soroban_sdk::Bytes::from_array(&h.env, &[0xFFu8; 32]));
    MockRedStoneAdapterClient::new(&h.env, &adapter_id).set_feed(
        &String::from_str(&h.env, "XLM"),
        &u256_max,
        &1_799_999_700_000,
    );
    let report = h.guard.inspect_price(&xlm_sym);
    assert!(!report.ok);
    assert_eq!(report.reports.get(1).unwrap().reason, RejectReason::Overflow);
}

#[test]
fn test_sep40_drop_in_interface_and_alias() {
    let h = setup();
    let btc_sym = Symbol::new(&h.env, "BTC");
    let fake_token = Address::generate(&h.env);

    assert_eq!(h.guard.decimals(), 14);
    assert_eq!(
        h.guard.base(),
        ReflectorAsset::Other(Symbol::new(&h.env, "USD"))
    );
    assert_eq!(h.guard.resolution(), 300);

    let assets = h.guard.assets();
    assert_eq!(assets.len(), 1);
    assert_eq!(assets.get(0).unwrap(), ReflectorAsset::Other(btc_sym.clone()));

    // Updating config does not duplicate in assets()
    let cfg = h.guard.get_asset_config(&btc_sym).unwrap();
    h.guard.set_asset_config(&btc_sym, &cfg);
    assert_eq!(h.guard.assets().len(), 1);

    let sep_price = h
        .guard
        .lastprice(&ReflectorAsset::Other(btc_sym.clone()))
        .unwrap();
    assert_eq!(sep_price.price, 45_000_00000000000000i128);
    assert_eq!(sep_price.timestamp, 1_799_999_500);

    // Alias mapping for Stellar(token)
    assert!(h
        .guard
        .lastprice(&ReflectorAsset::Stellar(fake_token.clone()))
        .is_none());
    h.guard.set_asset_alias(&fake_token, &btc_sym);
    let aliased = h
        .guard
        .lastprice(&ReflectorAsset::Stellar(fake_token))
        .unwrap();
    assert_eq!(aliased.price, 45_000_00000000000000i128);

    // Returns None when guard fails (e.g. 2 oracles dead)
    MockReflectorClient::new(&h.env, &h.reflector_id).set_panic(&true);
    MockChainlinkClient::new(&h.env, &h.chainlink_id).set_fail(&true);
    assert!(h.guard.lastprice(&ReflectorAsset::Other(btc_sym)).is_none());
}

#[test]
fn test_invalid_configs_rejected() {
    let h = setup();
    let cfg = h.guard.get_asset_config(&Symbol::new(&h.env, "BTC")).unwrap();

    // min_sources < 2
    let mut bad = cfg.clone();
    bad.min_sources = 1;
    assert_eq!(
        h.guard
            .try_set_asset_config(&Symbol::new(&h.env, "BAD1"), &bad)
            .unwrap_err()
            .unwrap(),
        GuardError::InvalidConfig
    );

    // max_deviation_bps == 0
    let mut bad = cfg.clone();
    bad.max_deviation_bps = 0;
    assert_eq!(
        h.guard
            .try_set_asset_config(&Symbol::new(&h.env, "BAD2"), &bad)
            .unwrap_err()
            .unwrap(),
        GuardError::InvalidConfig
    );

    // sources.len() < min_sources
    let mut bad = cfg.clone();
    bad.min_sources = 4;
    assert_eq!(
        h.guard
            .try_set_asset_config(&Symbol::new(&h.env, "BAD3"), &bad)
            .unwrap_err()
            .unwrap(),
        GuardError::InvalidConfig
    );

    // max_age == 0
    let mut bad = cfg.clone();
    let mut s0 = bad.sources.get(0).unwrap();
    s0.max_age = 0;
    bad.sources.set(0, s0);
    assert_eq!(
        h.guard
            .try_set_asset_config(&Symbol::new(&h.env, "BAD4"), &bad)
            .unwrap_err()
            .unwrap(),
        GuardError::InvalidConfig
    );

    // AssetNotConfigured for unconfigured alias or query
    let unconfigured = Symbol::new(&h.env, "DOGE");
    assert_eq!(
        h.guard
            .try_set_asset_alias(&Address::generate(&h.env), &unconfigured)
            .unwrap_err()
            .unwrap(),
        GuardError::AssetNotConfigured
    );
    assert_eq!(
        h.guard.try_get_price(&unconfigured).unwrap_err().unwrap(),
        GuardError::AssetNotConfigured
    );
}

#[test]
#[should_panic]
fn test_non_owner_cannot_configure_asset() {
    let env = Env::default();
    let owner = Address::generate(&env);
    let guard_id = env.register(PriceGuardContract, (&owner,));
    let guard = PriceGuardContractClient::new(&env, &guard_id);

    let dummy_addr = Address::generate(&env);
    let mut sources = Vec::new(&env);
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "a"),
        address: dummy_addr.clone(),
        kind: OracleKind::RedStoneFeed,
        expected_decimals: 8,
        max_age: 600,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "b"),
        address: dummy_addr,
        kind: OracleKind::RedStoneFeed,
        expected_decimals: 8,
        max_age: 600,
    });

    // No mock_all_auths -> owner.require_auth() must trap!
    guard.set_asset_config(
        &Symbol::new(&env, "BTC"),
        &AssetConfig {
            sources,
            max_deviation_bps: 200,
            min_sources: 2,
        },
    );
}

#[test]
#[should_panic]
fn test_non_owner_cannot_set_asset_alias() {
    let env = Env::default();
    let owner = Address::generate(&env);
    let guard_id = env.register(PriceGuardContract, (&owner,));
    let guard = PriceGuardContractClient::new(&env, &guard_id);
    guard.set_asset_alias(&Address::generate(&env), &Symbol::new(&env, "BTC"));
}

#[test]
fn test_attack_two_of_three_collusion_limit_documented() {
    let h = setup();
    // 2 of 3 oracles collude at +40% ($63,000) while 1 honest oracle stays at $45,000
    MockReflectorClient::new(&h.env, &h.reflector_id).set(
        &14,
        &Symbol::new(&h.env, "BTC"),
        &63_000_00000000000000i128,
        &1_799_999_800,
    );
    MockRedStoneFeedClient::new(&h.env, &h.redstone_id).set(
        &8,
        &63_000_00000000u128,
        &1_799_999_500_000,
    );

    // Explicitly documents the Threat Model boundary: median becomes $63,000 and honest Chainlink is excluded!
    let report = h.guard.inspect_price(&Symbol::new(&h.env, "BTC"));
    assert!(report.ok);
    assert_eq!(report.price, 63_000_00000000000000i128);
    assert_eq!(report.sources_used, 2);
    assert_eq!(
        report.reports.get(2).unwrap().reason,
        RejectReason::DeviationExceeded
    );
}
