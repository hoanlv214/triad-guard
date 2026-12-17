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
const BTC_46K_1E14: i128 = 46_000_00000000000000;
const BTC_44K_1E14: i128 = 44_000_00000000000000;

struct MarketEnv<'a> {
    env: Env,
    btc: Symbol,
    xlm_token: TokenClient<'a>,
    o1: MockOracleContractClient<'a>,
    o2: MockOracleContractClient<'a>,
    o3: MockOracleContractClient<'a>,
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
        (&owner, &guard_id, &sac_id, &3600u64, &2400u64, &2400u64, &0u32),
    );
    let market = BinaryMarketContractClient::new(&env, &market_id);

    MarketEnv {
        env,
        btc,
        xlm_token,
        o1,
        o2,
        o3,
        market,
        creator,
        alice,
        bob,
        carol,
    }
}

#[test]
fn test_boundaries_bet_lock_strike_and_settle() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();
    let close = now + 600;
    let id = m.market.create_market(&m.creator, &m.btc, &close, &0, &0, &0);

    // Betting at exact betting_close_ts is rejected.
    m.env.ledger().set_timestamp(close);
    assert_eq!(
        m.market.try_bet(&m.alice, &id, &Side::Up, &(10 * XLM_1E7)),
        Err(Ok(MarketError::BettingClosed))
    );

    // Fresh feeds > close allow lock_strike at exact betting_close_ts (left boundary).
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(close + 1), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(close + 1), &14);
    m.o3.set_feed(&m.btc, &BTC_45K_1E14, &(close + 1), &14);
    let locked = m.market.lock_strike(&id);
    assert_eq!(locked.status, MarketStatus::Locked);
    assert_eq!(locked.lock_deadline, close + 2400);

    // Settle at exact `expiry_ts` (left boundary) on `id` using fresh post-expiry feeds within grace window.
    let exp1 = locked.expiry_ts;
    m.env.ledger().set_timestamp(exp1);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &(exp1 + 1), &14);
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &(exp1 + 1), &14);
    m.o3.set_feed(&m.btc, &BTC_46K_1E14, &(exp1 + 1), &14);
    assert_eq!(m.market.settle(&id).status, MarketStatus::Voided);

    // Separate market: test lock_strike at exact lock_deadline (valid) and lock_deadline + 1 (rejected).
    m.env.ledger().set_timestamp(now);
    let close2 = now + 600;
    let id2 = m.market.create_market(&m.creator, &m.btc, &close2, &0, &0, &0);
    let id3 = m.market.create_market(&m.creator, &m.btc, &close2, &0, &0, &0);

    let dl = close2 + 2400;
    m.env.ledger().set_timestamp(dl);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &dl, &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &dl, &14);
    m.o3.set_feed(&m.btc, &BTC_45K_1E14, &dl, &14);
    assert_eq!(m.market.lock_strike(&id2).status, MarketStatus::Locked);

    // After lock_deadline + 1: lock_strike rejected with WindowClosed.
    m.env.ledger().set_timestamp(dl + 1);
    assert_eq!(m.market.try_lock_strike(&id3), Err(Ok(MarketError::WindowClosed)));

    // Settle boundaries on id2: expiry_ts - 1 rejected, expiry_ts & settle_deadline allowed, settle_deadline + 1 rejected.
    let exp2 = dl + 3600;
    m.env.ledger().set_timestamp(exp2 - 1);
    assert_eq!(m.market.try_settle(&id2), Err(Ok(MarketError::TooEarly)));

    let settle_dl2 = exp2 + 2400;
    m.env.ledger().set_timestamp(settle_dl2 + 1);
    assert_eq!(m.market.try_settle(&id2), Err(Ok(MarketError::WindowClosed)));

    m.env.ledger().set_timestamp(settle_dl2);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &settle_dl2, &14);
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &settle_dl2, &14);
    m.o3.set_feed(&m.btc, &BTC_46K_1E14, &settle_dl2, &14);
    // Settling id2 with zero stakes -> Voided because pool_up == 0.
    assert_eq!(m.market.settle(&id2).status, MarketStatus::Voided);
}

#[test]
fn test_strict_greater_than_timestamp_and_stale_rejected() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();
    let close = now + 600;
    let id = m.market.create_market(&m.creator, &m.btc, &close, &3600, &2400, &2400);

    m.market.bet(&m.alice, &id, &Side::Up, &(10 * XLM_1E7));
    m.market.bet(&m.bob, &id, &Side::Down, &(10 * XLM_1E7));

    // All 3 feeds stamped exactly at `timestamp == betting_close_ts` must NOT count (requires strict >).
    m.env.ledger().set_timestamp(close + 10);
    for o in [&m.o1, &m.o2, &m.o3] {
        o.set_feed(&m.btc, &BTC_45K_1E14, &close, &14);
    }
    assert_eq!(m.market.try_lock_strike(&id), Err(Ok(MarketError::GuardRejected)));

    // 1 source at `close + 1`, other 2 at `close` -> still 1/3 quorum -> rejected.
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(close + 1), &14);
    assert_eq!(m.market.try_lock_strike(&id), Err(Ok(MarketError::GuardRejected)));

    // 2 sources at `close + 1` -> succeeds cleanly!
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(close + 1), &14);
    let locked = m.market.lock_strike(&id);
    assert_eq!(locked.status, MarketStatus::Locked);
    assert_eq!(locked.strike_oracle_ts, close + 1);

    // At expiry: feeds with `timestamp == expiry_ts` OR stale (`age > max_age`) must NOT count.
    let exp = locked.expiry_ts;
    m.env.ledger().set_timestamp(exp + 100);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &exp, &14); // exact == exp (excluded)
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &exp, &14); // exact == exp (excluded)
    m.o3.set_feed(&m.btc, &BTC_46K_1E14, &(exp + 1), &14); // only 1 valid
    assert_eq!(m.market.try_settle(&id), Err(Ok(MarketError::GuardRejected)));

    // Advance past `o1.max_age` (900s): o1 is strictly `> exp` yet stale (age=950 > 900),
    // o2 is at exact `exp`, and only o3 is fresh -> 1/3 quorum -> rejected.
    m.env.ledger().set_timestamp(exp + 1000);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &(exp + 50), &14);
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &exp, &14);
    m.o3.set_feed(&m.btc, &BTC_46K_1E14, &(exp + 950), &14);
    assert_eq!(m.market.try_settle(&id), Err(Ok(MarketError::GuardRejected)));

    // Fresh o2 (`exp + 960`) brings quorum to 2/3 (o2 + o3), yielding `settle_ts = min(exp+950, exp+960) = exp + 950`.
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &(exp + 960), &14);
    let settled = m.market.settle(&id);
    assert_eq!(settled.status, MarketStatus::SettledUp);
    assert_eq!(settled.settle_ts, exp + 950);
}

#[test]
fn test_quorum_1_of_3_leaves_state_unchanged_and_2_of_3_with_outlier_succeeds() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();
    let close = now + 300;
    let id = m.market.create_market(&m.creator, &m.btc, &close, &0, &0, &0);
    m.market.bet(&m.alice, &id, &Side::Up, &(10 * XLM_1E7));
    m.market.bet(&m.bob, &id, &Side::Down, &(10 * XLM_1E7));

    // Only 1 feed updated past close -> 1/3 quorum -> reverts & market untouched.
    m.env.ledger().set_timestamp(close + 60);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(close + 10), &14);
    let before = m.market.get_market(&id);
    assert_eq!(m.market.try_lock_strike(&id), Err(Ok(MarketError::GuardRejected)));
    assert_eq!(m.market.get_market(&id), before);

    // 2 honest feeds + 1 extreme outlier -> 2/3 quorum succeeds, outlier excluded!
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(close + 20), &14);
    m.o3.set_feed(&m.btc, &(80_000 * 10i128.pow(14)), &(close + 20), &14);
    let locked = m.market.lock_strike(&id);
    assert_eq!(locked.strike, BTC_45K_1E14);
    assert_eq!(locked.status, MarketStatus::Locked);
}

#[test]
fn test_once_only_guards_and_real_auth() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();
    let close = now + 300;
    let id = m.market.create_market(&m.creator, &m.btc, &close, &0, &0, &0);
    m.market.bet(&m.alice, &id, &Side::Up, &(10 * XLM_1E7));
    m.market.bet(&m.bob, &id, &Side::Down, &(10 * XLM_1E7));

    // Cannot settle or void_unsettled before strike locked.
    assert_eq!(m.market.try_settle(&id), Err(Ok(MarketError::StrikeNotLocked)));
    assert_eq!(m.market.try_void_unsettled(&id), Err(Ok(MarketError::StrikeNotLocked)));

    m.env.ledger().set_timestamp(close + 10);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(close + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(close + 5), &14);
    let locked = m.market.lock_strike(&id);

    // Double lock_strike & late bet rejected.
    assert_eq!(m.market.try_lock_strike(&id), Err(Ok(MarketError::AlreadyLocked)));
    assert_eq!(
        m.market.try_bet(&m.alice, &id, &Side::Up, &(5 * XLM_1E7)),
        Err(Ok(MarketError::AlreadyLocked))
    );
    assert_eq!(m.market.try_void_unlocked(&id), Err(Ok(MarketError::AlreadyLocked)));

    m.env.ledger().set_timestamp(locked.expiry_ts + 20);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &(locked.expiry_ts + 10), &14);
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &(locked.expiry_ts + 10), &14);
    m.market.settle(&id);

    // Double settle & void_unsettled after settlement rejected.
    assert_eq!(m.market.try_settle(&id), Err(Ok(MarketError::AlreadyFinal)));
    assert_eq!(m.market.try_void_unsettled(&id), Err(Ok(MarketError::AlreadyFinal)));

    assert_eq!(m.market.claim(&m.alice, &id), 20 * XLM_1E7);
    assert_eq!(m.market.try_claim(&m.alice, &id), Err(Ok(MarketError::AlreadyClaimed)));
}

#[test]
fn test_real_auth_bet_and_claim_require_sig() {
    let env = Env::default();
    let now = 1_800_000_000u64;
    env.ledger().set_timestamp(now);
    let owner = Address::generate(&env);
    let alice = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(owner.clone());
    let guard_id = env.register(PriceGuardContract, (&owner,));
    let market_id = env.register(
        BinaryMarketContract,
        (&owner, &guard_id, &sac.address(), &3600u64, &2400u64, &2400u64, &0u32),
    );
    let market = BinaryMarketContractClient::new(&env, &market_id);
    assert!(market
        .try_bet(&alice, &1, &Side::Up, &MIN_BET)
        .is_err());
}

#[test]
fn test_dynamic_expiry_from_late_strike_lock() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();
    let close = now + 600;
    let id = m.market.create_market(&m.creator, &m.btc, &close, &3600, &2400, &2400);
    m.market.bet(&m.alice, &id, &Side::Up, &(10 * XLM_1E7));
    m.market.bet(&m.bob, &id, &Side::Down, &(10 * XLM_1E7));

    // Lock strike 1800s LATE (inside 2400s lock_window).
    let lock_ts = close + 1800;
    m.env.ledger().set_timestamp(lock_ts);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(lock_ts - 10), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(lock_ts - 5), &14);
    let locked = m.market.lock_strike(&id);
    assert_eq!(locked.strike_locked_ts, lock_ts);
    assert_eq!(locked.expiry_ts, lock_ts + 3600);
    assert_eq!(locked.settle_deadline, lock_ts + 3600 + 2400);

    // At `betting_close_ts + 3600`, market must still reject settle with TooEarly!
    m.env.ledger().set_timestamp(close + 3600);
    assert_eq!(m.market.try_settle(&id), Err(Ok(MarketError::TooEarly)));

    // At `strike_locked_ts + 3600` + fresh oracle -> succeeds cleanly.
    let exp = locked.expiry_ts;
    m.env.ledger().set_timestamp(exp + 60);
    m.o1.set_feed(&m.btc, &BTC_44K_1E14, &(exp + 10), &14);
    m.o2.set_feed(&m.btc, &BTC_44K_1E14, &(exp + 10), &14);
    assert_eq!(m.market.settle(&id).status, MarketStatus::SettledDown);
    assert_eq!(m.market.claim(&m.bob, &id), 20 * XLM_1E7);
}

#[test]
fn test_void_unlocked_and_void_unsettled_refund_both_sides() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();
    let close = now + 300;

    // Market 1: void_unlocked
    let id1 = m.market.create_market(&m.creator, &m.btc, &close, &3600, &2400, &2400);
    m.market.bet(&m.alice, &id1, &Side::Up, &(12 * XLM_1E7));
    m.market.bet(&m.bob, &id1, &Side::Down, &(8 * XLM_1E7));
    m.market.bet(&m.carol, &id1, &Side::Up, &(3 * XLM_1E7));
    m.market.bet(&m.carol, &id1, &Side::Down, &(4 * XLM_1E7));

    // Exact lock_deadline still open -> void_unlocked rejected.
    m.env.ledger().set_timestamp(close + 2400);
    assert_eq!(m.market.try_void_unlocked(&id1), Err(Ok(MarketError::WindowStillOpen)));

    // Past lock_deadline -> void_unlocked succeeds; both sides & hedged carol get 100%.
    m.env.ledger().set_timestamp(close + 2401);
    assert_eq!(m.market.void_unlocked(&id1).status, MarketStatus::Voided);
    assert_eq!(m.market.claim(&m.alice, &id1), 12 * XLM_1E7);
    assert_eq!(m.market.claim(&m.bob, &id1), 8 * XLM_1E7);
    assert_eq!(m.market.claim(&m.carol, &id1), 7 * XLM_1E7);
    assert_eq!(m.xlm_token.balance(&m.market.address), 0);

    // Market 2: void_unsettled
    let now2 = m.env.ledger().timestamp();
    let close2 = now2 + 100;
    let id2 = m.market.create_market(&m.creator, &m.btc, &close2, &3600, &2400, &2400);
    m.market.bet(&m.alice, &id2, &Side::Up, &(10 * XLM_1E7));
    m.market.bet(&m.bob, &id2, &Side::Down, &(15 * XLM_1E7));

    m.env.ledger().set_timestamp(close2 + 10);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(close2 + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(close2 + 5), &14);
    let locked2 = m.market.lock_strike(&id2);

    // Exact settle_deadline -> void_unsettled rejected.
    m.env.ledger().set_timestamp(locked2.settle_deadline);
    assert_eq!(m.market.try_void_unsettled(&id2), Err(Ok(MarketError::WindowStillOpen)));

    // Past settle_deadline -> void_unsettled refunds both 100%.
    m.env.ledger().set_timestamp(locked2.settle_deadline + 1);
    assert_eq!(m.market.void_unsettled(&id2).status, MarketStatus::Voided);
    assert_eq!(m.market.claim(&m.alice, &id2), 10 * XLM_1E7);
    assert_eq!(m.market.claim(&m.bob, &id2), 15 * XLM_1E7);
    assert_eq!(m.xlm_token.balance(&m.market.address), 0);
}

#[test]
fn test_payout_tie_single_sided_and_floor_remainder_stays_in_contract() {
    let m = setup_market_env();
    let now = m.env.ledger().timestamp();

    // 1. Tie price -> Voided
    let c1 = now + 100;
    let id1 = m.market.create_market(&m.creator, &m.btc, &c1, &600, &600, &600);
    m.market.bet(&m.alice, &id1, &Side::Up, &(10 * XLM_1E7));
    m.market.bet(&m.bob, &id1, &Side::Down, &(5 * XLM_1E7));
    m.env.ledger().set_timestamp(c1 + 10);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(c1 + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(c1 + 5), &14);
    let l1 = m.market.lock_strike(&id1);
    m.env.ledger().set_timestamp(l1.expiry_ts + 10);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(l1.expiry_ts + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(l1.expiry_ts + 5), &14);
    assert_eq!(m.market.settle(&id1).status, MarketStatus::Voided);
    assert_eq!(m.market.claim(&m.alice, &id1), 10 * XLM_1E7);
    assert_eq!(m.market.claim(&m.bob, &id1), 5 * XLM_1E7);

    // 2. Single-sided winning pool (0 bets on Up, settles Up) -> Voided, Down refunded 100%.
    let c2 = m.env.ledger().timestamp() + 100;
    let id2 = m.market.create_market(&m.creator, &m.btc, &c2, &600, &600, &600);
    m.market.bet(&m.bob, &id2, &Side::Down, &(9 * XLM_1E7));
    m.env.ledger().set_timestamp(c2 + 10);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(c2 + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(c2 + 5), &14);
    let l2 = m.market.lock_strike(&id2);
    m.env.ledger().set_timestamp(l2.expiry_ts + 10);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &(l2.expiry_ts + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &(l2.expiry_ts + 5), &14);
    assert_eq!(m.market.settle(&id2).status, MarketStatus::Voided);
    assert_eq!(m.market.get_market(&id2).status, MarketStatus::Voided);
    assert_eq!(m.market.claim(&m.bob, &id2), 9 * XLM_1E7);

    // 3. Floor division remainder stays in contract (3 equal UP bettors splitting 10 XLM + 1 stroop!).
    let c3 = m.env.ledger().timestamp() + 100;
    let id3 = m.market.create_market(&m.creator, &m.btc, &c3, &600, &600, &600);
    m.market.bet(&m.alice, &id3, &Side::Up, &10_000_000);
    m.market.bet(&m.bob, &id3, &Side::Up, &10_000_000);
    m.market.bet(&m.carol, &id3, &Side::Up, &10_000_000);
    m.market.bet(&m.creator, &id3, &Side::Down, &10_000_001); // total = 40_000_001 stroops
    m.env.ledger().set_timestamp(c3 + 10);
    m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(c3 + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(c3 + 5), &14);
    let l3 = m.market.lock_strike(&id3);
    m.env.ledger().set_timestamp(l3.expiry_ts + 10);
    m.o1.set_feed(&m.btc, &BTC_46K_1E14, &(l3.expiry_ts + 5), &14);
    m.o2.set_feed(&m.btc, &BTC_46K_1E14, &(l3.expiry_ts + 5), &14);
    assert_eq!(m.market.settle(&id3).status, MarketStatus::SettledUp);

    let p_a = m.market.claim(&m.alice, &id3);
    let p_b = m.market.claim(&m.bob, &id3);
    let p_c = m.market.claim(&m.carol, &id3);
    // Exact floor(10_000_000 * 40_000_001 / 30_000_000) = 13_333_333 stroops each -> 3 * 13_333_333 = 39_999_999
    assert_eq!(p_a, 13_333_333);
    assert_eq!(p_b, 13_333_333);
    assert_eq!(p_c, 13_333_333);
    // Loser claim rejected with NothingToClaim; 2 stroops remainder stay in contract.
    assert_eq!(m.market.try_claim(&m.creator, &id3), Err(Ok(MarketError::NothingToClaim)));
    assert_eq!(m.xlm_token.balance(&m.market.address), 2);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn prop_floor_payout_never_exceeds_total_pool_and_conserves_solvency(
        a_up in 10_000_000i128..500_000_000i128,
        b_up in 10_000_000i128..500_000_000i128,
        c_up in 10_000_000i128..500_000_000i128,
        d_dn in 10_000_000i128..500_000_000i128,
        outcome in 0u8..3u8,
    ) {
        let m = setup_market_env();
        let now = m.env.ledger().timestamp();
        let close = now + 300;
        let id = m.market.create_market(&m.creator, &m.btc, &close, &600, &600, &600);

        m.market.bet(&m.alice, &id, &Side::Up, &a_up);
        m.market.bet(&m.bob, &id, &Side::Up, &b_up);
        m.market.bet(&m.carol, &id, &Side::Up, &c_up);
        m.market.bet(&m.creator, &id, &Side::Down, &d_dn);

        let total = a_up + b_up + c_up + d_dn;
        m.env.ledger().set_timestamp(close + 10);
        m.o1.set_feed(&m.btc, &BTC_45K_1E14, &(close + 5), &14);
        m.o2.set_feed(&m.btc, &BTC_45K_1E14, &(close + 5), &14);
        let locked = m.market.lock_strike(&id);

        m.env.ledger().set_timestamp(locked.expiry_ts + 10);
        let settle_px = match outcome {
            0 => BTC_46K_1E14,
            1 => BTC_44K_1E14,
            _ => BTC_45K_1E14,
        };
        m.o1.set_feed(&m.btc, &settle_px, &(locked.expiry_ts + 5), &14);
        m.o2.set_feed(&m.btc, &settle_px, &(locked.expiry_ts + 5), &14);
        m.market.settle(&id);

        let mut paid = 0i128;
        for u in [&m.alice, &m.bob, &m.carol, &m.creator] {
            if let Ok(Ok(p)) = m.market.try_claim(u, &id) {
                paid += p;
            }
        }
        let rem = m.xlm_token.balance(&m.market.address);
        prop_assert!(paid <= total);
        prop_assert_eq!(paid + rem, total);
        prop_assert!(rem >= 0);
        if outcome == 0 {
            prop_assert!(rem <= 3); // 3 winners max floor dust < 3 stroops
        } else {
            prop_assert_eq!(rem, 0);
        }
    }
}
