#![cfg(test)]

use crate::{
    MarketStatus, PredictionAmmContract, PredictionAmmContractClient, Side, MIN_AMOUNT,
};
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

struct AmmEnv<'a> {
    env: Env,
    btc: Symbol,
    xlm_token: TokenClient<'a>,
    o1: MockOracleContractClient<'a>,
    o2: MockOracleContractClient<'a>,
    _o3: MockOracleContractClient<'a>,
    amm: PredictionAmmContractClient<'a>,
    amm_addr: Address,
    creator: Address,
    alice: Address,
    bob: Address,
    carol: Address,
}

fn setup_amm_env<'a>(fee_bps: u32) -> AmmEnv<'a> {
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
        xlm_admin.mint(u, &(5_000 * XLM_1E7));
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

    let amm_addr = env.register(
        PredictionAmmContract,
        (&owner, &guard_id, &sac_id, &3600u64, &5400u64, &fee_bps),
    );
    let amm = PredictionAmmContractClient::new(&env, &amm_addr);

    AmmEnv {
        env,
        btc,
        xlm_token,
        o1,
        o2,
        _o3: o3,
        amm,
        amm_addr,
        creator,
        alice,
        bob,
        carol,
    }
}

fn assert_solvency(e: &AmmEnv, id: u32) {
    let m = e.amm.get_market(&id);
    let mut sum_up = m.reserve_up;
    let mut sum_dn = m.reserve_down;
    for u in [&e.creator, &e.alice, &e.bob, &e.carol] {
        let p = e.amm.get_position(&id, u);
        sum_up += p.up_shares;
        sum_dn += p.down_shares;
    }
    if m.status == MarketStatus::Open {
        assert_eq!(sum_up, m.collateral_xlm, "UP supply != collateral");
        assert_eq!(sum_dn, m.collateral_xlm, "DOWN supply != collateral");
    }
    let bal = e.xlm_token.balance(&e.amm_addr);
    assert_eq!(bal, m.collateral_xlm + m.accumulated_fees_xlm);
}

#[test]
fn split_and_merge_round_trip() {
    let e = setup_amm_env(30);
    let now = e.env.ledger().timestamp();
    let id = e
        .amm
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(now + 1800), &(now + 3600), &(100 * XLM_1E7));

    let before = e.xlm_token.balance(&e.alice);
    let pos = e.amm.split(&e.alice, &id, &(25 * XLM_1E7));
    assert_eq!(pos.up_shares, 25 * XLM_1E7);
    assert_eq!(pos.down_shares, 25 * XLM_1E7);
    assert_eq!(e.xlm_token.balance(&e.alice), before - 25 * XLM_1E7);

    let after_merge = e.amm.merge(&e.alice, &id, &(25 * XLM_1E7));
    assert_eq!(after_merge.up_shares, 0);
    assert_eq!(after_merge.down_shares, 0);
    assert_eq!(e.xlm_token.balance(&e.alice), before);
    assert_solvency(&e, id);
}

#[test]
fn buy_and_sell_early_profit_and_lp_fee_accrual() {
    let e = setup_amm_env(30);
    let now = e.env.ledger().timestamp();
    let id = e
        .amm
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(now + 1800), &(now + 3600), &(500 * XLM_1E7));

    // Alice buys UP early at 50c
    let alice_start = e.xlm_token.balance(&e.alice);
    let shares_alice = e.amm.buy(&e.alice, &id, &Side::Up, &(50 * XLM_1E7), &1);
    assert!(shares_alice > 80 * XLM_1E7);

    // Bob pushes UP price higher by buying more UP
    let _shares_bob = e.amm.buy(&e.bob, &id, &Side::Up, &(120 * XLM_1E7), &1);

    // Alice sells all her UP shares early for a net profit!
    let xlm_out = e.amm.sell(&e.alice, &id, &Side::Up, &shares_alice, &1);
    assert!(xlm_out > 50 * XLM_1E7, "expected early exit profit, got {xlm_out}");
    assert_eq!(e.xlm_token.balance(&e.alice), alice_start - 50 * XLM_1E7 + xlm_out);

    // Creator removes LP and earns trading fees
    let m = e.amm.get_market(&id);
    assert!(m.accumulated_fees_xlm > 0);
    assert_solvency(&e, id);
}

#[test]
fn add_liquidity_preserves_price_and_last_lp_sweeps_fees() {
    let e = setup_amm_env(30);
    let now = e.env.ledger().timestamp();
    let id = e
        .amm
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(now + 1800), &(now + 3600), &(200 * XLM_1E7));

    // Skew pool first
    e.amm.buy(&e.alice, &id, &Side::Up, &(60 * XLM_1E7), &1);
    let m_before = e.amm.get_market(&id);
    let ratio_before = (m_before.reserve_up as f64) / (m_before.reserve_down as f64);

    // Carol adds 100 XLM liquidity; price ratio stays virtually identical
    let pos_carol = e.amm.add_liquidity(&e.carol, &id, &(100 * XLM_1E7));
    assert!(pos_carol.lp_shares > 0);
    let m_after = e.amm.get_market(&id);
    let ratio_after = (m_after.reserve_up as f64) / (m_after.reserve_down as f64);
    assert!((ratio_before - ratio_after).abs() < 1e-6);

    // Generate more fees, settle UP, then both LPs withdraw and Alice redeems
    e.amm.buy(&e.bob, &id, &Side::Down, &(40 * XLM_1E7), &1);
    let exp = m_after.expiry_ts;
    e.env.ledger().set_timestamp(exp + 60);
    e.o1.set_feed(&e.btc, &BTC_46K_1E14, &(exp + 10), &14);
    e.o2.set_feed(&e.btc, &BTC_46K_1E14, &(exp + 15), &14);

    let settled = e.amm.settle(&id);
    assert_eq!(settled.status, MarketStatus::SettledUp);

    let pos_creator = e.amm.get_position(&id, &e.creator);
    let pos_c2 = e.amm.get_position(&id, &e.carol);
    e.amm.remove_liquidity(&e.creator, &id, &pos_creator.lp_shares);
    e.amm.remove_liquidity(&e.carol, &id, &pos_c2.lp_shares);
    e.amm.redeem(&e.alice, &id);
    if e.amm.get_position(&id, &e.carol).up_shares > 0 {
        e.amm.redeem(&e.carol, &id);
    }

    let final_m = e.amm.get_market(&id);
    assert_eq!(final_m.accumulated_fees_xlm, 0);
    assert_eq!(e.xlm_token.balance(&e.amm_addr), final_m.collateral_xlm);
}

#[test]
fn early_settle_rejected_and_void_expired_refunds_half_per_share() {
    let e = setup_amm_env(30);
    let now = e.env.ledger().timestamp();
    let id = e
        .amm
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(now + 1800), &(now + 3600), &(100 * XLM_1E7));

    let shares = e.amm.buy(&e.alice, &id, &Side::Up, &(20 * XLM_1E7), &1);

    // At expiry, feeds still pre-expiry -> GuardRejected (#9)
    e.env.ledger().set_timestamp(now + 3605);
    assert!(e.amm.try_settle(&id).is_err());

    // After settlement_window -> void_expired succeeds, redeem pays shares/2
    e.env.ledger().set_timestamp(now + 3600 + 5401);
    let voided = e.amm.void_expired(&id);
    assert_eq!(voided.status, MarketStatus::Voided);

    let payout = e.amm.redeem(&e.alice, &id);
    assert_eq!(payout, shares / 2);

    let pos_creator = e.amm.get_position(&id, &e.creator);
    let lp_payout = e.amm.remove_liquidity(&e.creator, &id, &pos_creator.lp_shares);
    assert!(lp_payout > 0);
}

#[test]
fn tie_settle_voids_market() {
    let e = setup_amm_env(30);
    let now = e.env.ledger().timestamp();
    let id = e
        .amm
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(now + 1800), &(now + 3600), &(100 * XLM_1E7));
    let exp = now + 3600;
    e.env.ledger().set_timestamp(exp + 30);
    e.o1.set_feed(&e.btc, &BTC_45K_1E14, &(exp + 5), &14);
    e.o2.set_feed(&e.btc, &BTC_45K_1E14, &(exp + 10), &14);
    let settled = e.amm.settle(&id);
    assert_eq!(settled.status, MarketStatus::Voided);

    // Also test downside settlement
    let id2 = e
        .amm
        .create_market(&e.creator, &e.btc, &BTC_45K_1E14, &(exp + 1830), &(exp + 3630), &(100 * XLM_1E7));
    let exp2 = exp + 3630;
    e.env.ledger().set_timestamp(exp2 + 30);
    e.o1.set_feed(&e.btc, &BTC_44K_1E14, &(exp2 + 5), &14);
    e.o2.set_feed(&e.btc, &BTC_44K_1E14, &(exp2 + 10), &14);
    let settled2 = e.amm.settle(&id2);
    assert_eq!(settled2.status, MarketStatus::SettledDown);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]
    #[test]
    fn prop_amm_solvency_across_random_actions(
        ops in proptest::collection::vec((0u8..6u8, 0u8..3u8, 1i128..60i128), 1..25)
    ) {
        let e = setup_amm_env(30);
        let now = e.env.ledger().timestamp();
        let id = e.amm.create_market(
            &e.creator,
            &e.btc,
            &BTC_45K_1E14,
            &(now + 1800),
            &(now + 3600),
            &(300 * XLM_1E7),
        );
        let users = [&e.alice, &e.bob, &e.carol];

        for (op, u_idx, amt_xlm) in ops {
            let user = users[(u_idx as usize) % users.len()];
            let amt = amt_xlm * MIN_AMOUNT;
            match op {
                0 => { let _ = e.amm.try_buy(user, &id, &Side::Up, &amt, &1); }
                1 => { let _ = e.amm.try_buy(user, &id, &Side::Down, &amt, &1); }
                2 => {
                    let pos = e.amm.get_position(&id, user);
                    let s = pos.up_shares.min(amt);
                    if s > 0 { let _ = e.amm.try_sell(user, &id, &Side::Up, &s, &1); }
                }
                3 => {
                    let pos = e.amm.get_position(&id, user);
                    let s = pos.down_shares.min(amt);
                    if s > 0 { let _ = e.amm.try_sell(user, &id, &Side::Down, &s, &1); }
                }
                4 => {
                    let _ = e.amm.try_split(user, &id, &amt);
                    let pos = e.amm.get_position(&id, user);
                    let m_amt = pos.up_shares.min(pos.down_shares).min(amt / 2);
                    if m_amt > 0 { let _ = e.amm.try_merge(user, &id, &m_amt); }
                }
                _ => {
                    let _ = e.amm.try_add_liquidity(user, &id, &amt);
                    let pos = e.amm.get_position(&id, user);
                    if pos.lp_shares > 1 {
                        let _ = e.amm.try_remove_liquidity(user, &id, &(pos.lp_shares / 2));
                    }
                }
            }
            assert_solvency(&e, id);
        }

        // Settle & redeem all remaining shares/LP; verify contract holds >= 0 and exact collateral match
        let exp = now + 3600;
        e.env.ledger().set_timestamp(exp + 40);
        e.o1.set_feed(&e.btc, &BTC_46K_1E14, &(exp + 10), &14);
        e.o2.set_feed(&e.btc, &BTC_46K_1E14, &(exp + 12), &14);
        e.amm.settle(&id);

        for u in [&e.creator, &e.alice, &e.bob, &e.carol] {
            let p = e.amm.get_position(&id, u);
            if p.lp_shares > 0 {
                e.amm.remove_liquidity(u, &id, &p.lp_shares);
            }
            let p2 = e.amm.get_position(&id, u);
            if p2.up_shares > 0 {
                e.amm.redeem(u, &id);
            }
        }
        let m_end = e.amm.get_market(&id);
        prop_assert_eq!(m_end.collateral_xlm, 0);
        prop_assert_eq!(m_end.accumulated_fees_xlm, 0);
        prop_assert_eq!(e.xlm_token.balance(&e.amm_addr), 0);
    }
}
