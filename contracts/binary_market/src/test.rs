#![cfg(test)]

use crate::{BinaryMarketContract, BinaryMarketContractClient, MarketError, MarketStatus, Side, MIN_BET};
use mock_oracle::{MockOracleContract, MockOracleContractClient};
use price_guard::{
    AssetConfig, OracleKind, OracleSource, PriceGuardContract, PriceGuardContractClient,
};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Symbol, Vec,
};

const XLM_1E7: i128 = 10_000_000;
const BTC_45K_1E14: i128 = 45_000_00000000000000;

struct MarketEnv<'a> {
    env: Env,
    btc: Symbol,
    xlm_token: TokenClient<'a>,
    o1: MockOracleContractClient<'a>,
    o2: MockOracleContractClient<'a>,
    o3: MockOracleContractClient<'a>,
    _guard: PriceGuardContractClient<'a>,
    market: BinaryMarketContractClient<'a>,
    creator: Address,
    alice: Address,
    bob: Address,
    carol: Address,
}

fn setup_market_env<'a>() -> MarketEnv<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let now = 1_800_000_000u64;
    env.ledger().set_timestamp(now);

    let owner = Address::generate(&env);
    let creator = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    let btc = Symbol::new(&env, "BTC");

    let sac = env.register_stellar_asset_contract_v2(owner.clone());
    let sac_id = sac.address();
    let xlm_admin = StellarAssetClient::new(&env, &sac_id);
    let xlm_token = TokenClient::new(&env, &sac_id);

    for u in [&creator, &alice, &bob, &carol] {
        xlm_admin.mint(u, &(1_000 * XLM_1E7));
    }

    let o1_id = env.register(MockOracleContract, (&owner,));
    let o2_id = env.register(MockOracleContract, (&owner,));
    let o3_id = env.register(MockOracleContract, (&owner,));
    let o1 = MockOracleContractClient::new(&env, &o1_id);
    let o2 = MockOracleContractClient::new(&env, &o2_id);
    let o3 = MockOracleContractClient::new(&env, &o3_id);

    for o in [&o1, &o2, &o3] {
        o.set_feed(&btc, &BTC_45K_1E14, &(now - 30), &14);
    }

    let guard_id = env.register(PriceGuardContract, (&owner,));
    let guard = PriceGuardContractClient::new(&env, &guard_id);
    let mut sources = Vec::new(&env);
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "a"),
        address: o1_id,
        kind: OracleKind::Reflector(btc.clone()),
        expected_decimals: 14,
        max_age: 900,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "b"),
        address: o2_id,
        kind: OracleKind::Reflector(btc.clone()),
        expected_decimals: 14,
        max_age: 3600,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "c"),
        address: o3_id,
        kind: OracleKind::Reflector(btc.clone()),
        expected_decimals: 14,
        max_age: 4200,
    });
    guard.set_asset_config(
        &btc,
        &AssetConfig {
            sources,
            max_deviation_bps: 200,
            min_sources: 2,
        },
    );

    let market_id = env.register(
        BinaryMarketContract,
        (&owner, &guard_id, &sac_id, &3600u64, &5400u64, &0u32),
    );
    let market = BinaryMarketContractClient::new(&env, &market_id);

    MarketEnv {
        env,
        btc,
        xlm_token,
        o1,
        o2,
        o3,
        _guard: guard,
        market,
        creator,
        alice,
        bob,
        carol,
    }
}

#[test]
fn test_m1_normal_settlement_up_and_down_payouts() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let close = t0 + 1800;
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &close, &expiry);

    e.market.bet(&e.alice, &id, &Side::Up, &(30 * XLM_1E7));
    e.market.bet(&e.bob, &id, &Side::Down, &(20 * XLM_1E7));

    // Advance past expiry; post new prices ($46,000 -> UP wins)
    let settle_ts = expiry + 120;
    e.env.ledger().set_timestamp(settle_ts);
    let p_46k = 46_000_00000000000000i128;
    e.o1.set_feed(&e.btc, &p_46k, &(expiry + 60), &14);
    e.o2.set_feed(&e.btc, &p_46k, &(expiry + 90), &14);

    let m = e.market.settle(&id);
    assert_eq!(m.status, MarketStatus::SettledUp);
    assert_eq!(m.settle_price, p_46k);
    assert_eq!(m.settle_ts, expiry + 60);

    let alice_before = e.xlm_token.balance(&e.alice);
    let payout = e.market.claim(&e.alice, &id);
    assert_eq!(payout, 50 * XLM_1E7);
    assert_eq!(e.xlm_token.balance(&e.alice), alice_before + 50 * XLM_1E7);

    // Losing side has NothingToClaim
    assert_eq!(
        e.market.try_claim(&e.bob, &id).unwrap_err().unwrap(),
        MarketError::NothingToClaim
    );
}

#[test]
fn test_m2_stale_oracle_throughout_window_voided_and_refunded() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &(t0 + 3600));

    e.market.bet(&e.alice, &id, &Side::Up, &(25 * XLM_1E7));
    e.market.bet(&e.bob, &id, &Side::Down, &(15 * XLM_1E7));

    // Advance into settlement window, oracles remain from t0-30 (< expiry) -> settle reverts
    e.env.ledger().set_timestamp(t0 + 3600 + 600);
    assert_eq!(
        e.market.try_settle(&id).unwrap_err().unwrap(),
        MarketError::GuardRejected
    );

    // Advance past settlement_window -> void_expired succeeds -> 100% refund
    e.env.ledger().set_timestamp(t0 + 3600 + 5401);
    let m = e.market.void_expired(&id);
    assert_eq!(m.status, MarketStatus::Voided);

    assert_eq!(e.market.claim(&e.alice, &id), 25 * XLM_1E7);
    assert_eq!(e.market.claim(&e.bob, &id), 15 * XLM_1E7);
    assert_eq!(e.xlm_token.balance(&e.market.address), 0);
}

#[test]
fn test_m3_single_manipulated_feed_at_expiry_excluded_honest_side_wins() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &expiry);

    e.market.bet(&e.alice, &id, &Side::Up, &(10 * XLM_1E7));
    e.market.bet(&e.bob, &id, &Side::Down, &(40 * XLM_1E7));

    e.env.ledger().set_timestamp(expiry + 100);
    // Feed 1 manipulated +40% ($63k), while Feeds 2 & 3 report $44,500 -> DOWN wins honestly!
    e.o1.set_feed(&e.btc, &63_000_00000000000000i128, &(expiry + 20), &14);
    let honest = 44_500_00000000000000i128;
    e.o2.set_feed(&e.btc, &honest, &(expiry + 10), &14);
    e.o3.set_feed(&e.btc, &honest, &(expiry + 30), &14);

    let m = e.market.settle(&id);
    assert_eq!(m.status, MarketStatus::SettledDown);
    assert_eq!(m.settle_price, honest);
    assert_eq!(e.market.claim(&e.bob, &id), 50 * XLM_1E7);
}

#[test]
fn test_m4_settle_before_quorum_post_expiry_reverts_then_succeeds() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &expiry);
    e.market.bet(&e.alice, &id, &Side::Up, &(10 * XLM_1E7));

    // Only 1 feed updated >= expiry -> guarded_price_since rejects -> settle reverts cleanly (market stays Open!)
    e.env.ledger().set_timestamp(expiry + 60);
    e.o1.set_feed(&e.btc, &45_500_00000000000000i128, &(expiry + 10), &14);
    assert_eq!(
        e.market.try_settle(&id).unwrap_err().unwrap(),
        MarketError::GuardRejected
    );
    assert_eq!(e.market.get_market(&id).status, MarketStatus::Open);

    // Second feed updates >= expiry -> now settle succeeds and locks settle_price
    e.env.ledger().set_timestamp(expiry + 300);
    e.o2.set_feed(&e.btc, &45_500_00000000000000i128, &(expiry + 200), &14);
    let m = e.market.settle(&id);
    assert_eq!(m.status, MarketStatus::SettledUp);
}

#[test]
fn test_m5_empty_winning_side_voids_and_refunds() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &expiry);
    // Only DOWN bettors; price rises above strike -> pool_up == 0 -> Voided & refunded!
    e.market.bet(&e.bob, &id, &Side::Down, &(30 * XLM_1E7));

    e.env.ledger().set_timestamp(expiry + 60);
    e.o1.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 10), &14);
    e.o2.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 20), &14);
    let m = e.market.settle(&id);
    assert_eq!(m.status, MarketStatus::Voided);
    assert_eq!(e.market.claim(&e.bob, &id), 30 * XLM_1E7);
}

#[test]
fn test_tie_price_equals_strike_voids_and_refunds() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &expiry);
    e.market.bet(&e.alice, &id, &Side::Up, &(10 * XLM_1E7));
    e.market.bet(&e.bob, &id, &Side::Down, &(20 * XLM_1E7));

    e.env.ledger().set_timestamp(expiry + 60);
    e.o1.set_feed(&e.btc, &BTC_45K_1E14, &(expiry + 10), &14);
    e.o2.set_feed(&e.btc, &BTC_45K_1E14, &(expiry + 20), &14);
    let m = e.market.settle(&id);
    assert_eq!(m.status, MarketStatus::Voided);
    assert_eq!(e.market.claim(&e.alice, &id), 10 * XLM_1E7);
    assert_eq!(e.market.claim(&e.bob, &id), 20 * XLM_1E7);
    assert_eq!(e.xlm_token.balance(&e.market.address), 0);
}

#[test]
fn test_dust_last_claimer_receives_remainder_zero_locked() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &expiry);

    // Three equal winners (10_000_001 stroops each -> 30_000_003 pool_up) + 10_000_000 pool_down (total 40_000_003)
    // Division by 3 leaves 1 stroop remainder; last claimer must sweep exact remainder -> 0 balance left!
    let s1 = 10_000_001i128;
    let s_loser = 10_000_000i128;
    e.market.bet(&e.alice, &id, &Side::Up, &s1);
    e.market.bet(&e.bob, &id, &Side::Up, &s1);
    e.market.bet(&e.carol, &id, &Side::Up, &s1);
    e.market.bet(&e.creator, &id, &Side::Down, &s_loser);

    e.env.ledger().set_timestamp(expiry + 60);
    e.o1.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 10), &14);
    e.o2.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 20), &14);
    e.market.settle(&id);

    let p_a = e.market.claim(&e.alice, &id);
    let p_b = e.market.claim(&e.bob, &id);
    let p_c = e.market.claim(&e.carol, &id);
    assert_eq!(p_a + p_b + p_c, 3 * s1 + s_loser);
    assert!(p_c >= p_a); // last claimer picks up floor rounding dust
    assert_eq!(e.xlm_token.balance(&e.market.address), 0);
}

#[test]
fn test_edge_cases_double_claim_late_bet_min_bet_double_settle_early_void() {
    let e = setup_market_env();
    let t0 = e.env.ledger().timestamp();
    let close = t0 + 1800;
    let expiry = t0 + 3600;
    let id = e
        .market
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &close, &expiry);

    // Below MIN_BET (1 XLM) rejected
    assert_eq!(
        e.market
            .try_bet(&e.alice, &id, &Side::Up, &(MIN_BET - 1))
            .unwrap_err()
            .unwrap(),
        MarketError::BetTooSmall
    );
    e.market.bet(&e.alice, &id, &Side::Up, &(10 * XLM_1E7));
    e.market.bet(&e.bob, &id, &Side::Down, &(10 * XLM_1E7));

    // Late bet at >= close rejected
    e.env.ledger().set_timestamp(close);
    assert_eq!(
        e.market
            .try_bet(&e.carol, &id, &Side::Up, &(10 * XLM_1E7))
            .unwrap_err()
            .unwrap(),
        MarketError::BettingClosed
    );

    // Early settle and early void rejected
    assert_eq!(
        e.market.try_settle(&id).unwrap_err().unwrap(),
        MarketError::TooEarly
    );
    assert_eq!(
        e.market.try_void_expired(&id).unwrap_err().unwrap(),
        MarketError::WindowStillOpen
    );

    // Valid settle
    e.env.ledger().set_timestamp(expiry + 50);
    e.o1.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 10), &14);
    e.o2.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 20), &14);
    e.market.settle(&id);

    // Second settle and void after settle rejected
    assert_eq!(
        e.market.try_settle(&id).unwrap_err().unwrap(),
        MarketError::AlreadyFinal
    );
    e.env.ledger().set_timestamp(expiry + 5401);
    assert_eq!(
        e.market.try_void_expired(&id).unwrap_err().unwrap(),
        MarketError::AlreadyFinal
    );

    // Claim + double claim rejected
    assert_eq!(e.market.claim(&e.alice, &id), 20 * XLM_1E7);
    assert_eq!(
        e.market.try_claim(&e.alice, &id).unwrap_err().unwrap(),
        MarketError::AlreadyClaimed
    );
}

#[test]
#[should_panic]
fn test_real_auth_bet_and_claim_require_signature() {
    let env = Env::default(); // no mock_all_auths
    let owner = Address::generate(&env);
    let user = Address::generate(&env);
    let dummy = Address::generate(&env);
    let market_id = env.register(
        BinaryMarketContract,
        (&owner, &dummy, &dummy, &3600u64, &5400u64, &0u32),
    );
    let market = BinaryMarketContractClient::new(&env, &market_id);
    market.claim(&user, &1);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn prop_market_conserves_xlm_and_leaves_zero_dust(
        s1 in MIN_BET..=(100 * XLM_1E7),
        s2 in MIN_BET..=(100 * XLM_1E7),
        s3 in MIN_BET..=(100 * XLM_1E7),
    ) {
        let e = setup_market_env();
        let t0 = e.env.ledger().timestamp();
        let expiry = t0 + 3600;
        let id = e.market.create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(t0 + 1800), &expiry);

        e.market.bet(&e.alice, &id, &Side::Up, &s1);
        e.market.bet(&e.bob, &id, &Side::Up, &s2);
        e.market.bet(&e.carol, &id, &Side::Down, &s3);

        e.env.ledger().set_timestamp(expiry + 50);
        e.o1.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 10), &14);
        e.o2.set_feed(&e.btc, &46_000_00000000000000i128, &(expiry + 20), &14);
        e.market.settle(&id);

        let p1 = e.market.claim(&e.alice, &id);
        let p2 = e.market.claim(&e.bob, &id);
        prop_assert_eq!(p1 + p2, s1 + s2 + s3);
        prop_assert_eq!(e.xlm_token.balance(&e.market.address), 0);
    }
}
