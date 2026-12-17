#![cfg(test)]

use crate::{
    collateral_value_usd_1e7, mul_ceil_div, LendingVaultContract, LendingVaultContractClient,
    VaultError, BPS_DENOM, PRICE_SCALE_1E14,
};
use mock_oracle::{MockOracleContract, MockOracleContractClient};
use mock_usd::{MockUsdContract, MockUsdContractClient};
use price_guard::{
    AssetConfig, OracleKind, OracleSource, PriceGuardContract, PriceGuardContractClient,
};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String, Symbol, Vec,
};

const XLM_1E7: i128 = 10_000_000;
const USD_1E7: i128 = 10_000_000;
const XLM_012_1E14: i128 = 12_000_000_000_000; // $0.1200

struct Arena<'a> {
    env: Env,
    xlm3: Symbol,
    xlm2: Symbol,
    xlm_token: TokenClient<'a>,
    musd_token: TokenClient<'a>,
    o1: MockOracleContractClient<'a>,
    o2: MockOracleContractClient<'a>,
    o3: MockOracleContractClient<'a>,
    guard: PriceGuardContractClient<'a>,
    vault_unprotected: LendingVaultContractClient<'a>,
    vault_guarded: LendingVaultContractClient<'a>,
    vault_unprotected_2: LendingVaultContractClient<'a>,
    vault_guarded_2: LendingVaultContractClient<'a>,
    attacker: Address,
    victim: Address,
    liquidator: Address,
}

fn setup_arena<'a>() -> Arena<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let now = 1_800_000_000u64;
    env.ledger().set_timestamp(now);

    let owner = Address::generate(&env);
    let xlm3 = Symbol::new(&env, "XLM3");
    let xlm2 = Symbol::new(&env, "XLM2");

    // Register real Stellar Asset Contract for XLM + real SEP-41 Mock USD
    let sac = env.register_stellar_asset_contract_v2(owner.clone());
    let xlm_sac_id = sac.address();
    let xlm_admin = StellarAssetClient::new(&env, &xlm_sac_id);
    let xlm_token = TokenClient::new(&env, &xlm_sac_id);

    let musd_id = env.register(
        MockUsdContract,
        (
            &owner,
            &7u32,
            &String::from_str(&env, "TriadGuard Mock USD"),
            &String::from_str(&env, "mUSD"),
        ),
    );
    let musd_admin = MockUsdContractClient::new(&env, &musd_id);
    let musd_token = TokenClient::new(&env, &musd_id);

    let o1_id = env.register(MockOracleContract, (&owner,));
    let o2_id = env.register(MockOracleContract, (&owner,));
    let o3_id = env.register(MockOracleContract, (&owner,));
    let o1 = MockOracleContractClient::new(&env, &o1_id);
    let o2 = MockOracleContractClient::new(&env, &o2_id);
    let o3 = MockOracleContractClient::new(&env, &o3_id);

    for (o, age) in [(&o1, 60u64), (&o2, 120u64), (&o3, 180u64)] {
        o.set_feed(&xlm3, &XLM_012_1E14, &(now - age), &14);
        o.set_feed(&xlm2, &XLM_012_1E14, &(now - age), &14);
    }

    let guard_id = env.register(PriceGuardContract, (&owner,));
    let guard = PriceGuardContractClient::new(&env, &guard_id);

    let mut src3 = Vec::new(&env);
    src3.push_back(OracleSource {
        id: Symbol::new(&env, "a"),
        address: o1_id.clone(),
        kind: OracleKind::Reflector(xlm3.clone()),
        expected_decimals: 14,
        max_age: 900,
    });
    src3.push_back(OracleSource {
        id: Symbol::new(&env, "b"),
        address: o2_id.clone(),
        kind: OracleKind::Reflector(xlm3.clone()),
        expected_decimals: 14,
        max_age: 3600,
    });
    src3.push_back(OracleSource {
        id: Symbol::new(&env, "c"),
        address: o3_id.clone(),
        kind: OracleKind::Reflector(xlm3.clone()),
        expected_decimals: 14,
        max_age: 4200,
    });
    guard.set_asset_config(
        &xlm3,
        &AssetConfig {
            sources: src3,
            max_deviation_bps: 200,
            min_sources: 2,
        },
    );

    let mut src2 = Vec::new(&env);
    src2.push_back(OracleSource {
        id: Symbol::new(&env, "a"),
        address: o1_id.clone(),
        kind: OracleKind::Reflector(xlm2.clone()),
        expected_decimals: 14,
        max_age: 900,
    });
    src2.push_back(OracleSource {
        id: Symbol::new(&env, "b"),
        address: o2_id.clone(),
        kind: OracleKind::Reflector(xlm2.clone()),
        expected_decimals: 14,
        max_age: 3600,
    });
    guard.set_asset_config(
        &xlm2,
        &AssetConfig {
            sources: src2,
            max_deviation_bps: 200,
            min_sources: 2,
        },
    );

    // Spec C4 params: ltv=6000 (60%), liq_threshold=7500 (75%), liq_bonus=500 (5%)
    let vu_id = env.register(
        LendingVaultContract,
        (
            &owner,
            &o1_id,
            &xlm_sac_id,
            &musd_id,
            &xlm3,
            &false,
            &false,
            &6000u32,
            &7500u32,
            &500u32,
        ),
    );
    let vg_id = env.register(
        LendingVaultContract,
        (
            &owner,
            &guard_id,
            &xlm_sac_id,
            &musd_id,
            &xlm3,
            &false,
            &true,
            &6000u32,
            &7500u32,
            &500u32,
        ),
    );
    let vu2_id = env.register(
        LendingVaultContract,
        (
            &owner,
            &o1_id,
            &xlm_sac_id,
            &musd_id,
            &xlm2,
            &false,
            &false,
            &6000u32,
            &7500u32,
            &500u32,
        ),
    );
    let vg2_id = env.register(
        LendingVaultContract,
        (
            &owner,
            &guard_id,
            &xlm_sac_id,
            &musd_id,
            &xlm2,
            &false,
            &true,
            &6000u32,
            &7500u32,
            &500u32,
        ),
    );

    let attacker = Address::generate(&env);
    let victim = Address::generate(&env);
    let liquidator = Address::generate(&env);

    for u in [&attacker, &victim, &liquidator] {
        xlm_admin.mint(u, &(20_000 * XLM_1E7));
        musd_admin.mint(u, &(10_000 * USD_1E7));
    }
    for v in [&vu_id, &vg_id, &vu2_id, &vg2_id] {
        musd_admin.mint(v, &(100_000 * USD_1E7));
    }

    let vault_unprotected = LendingVaultContractClient::new(&env, &vu_id);
    let vault_guarded = LendingVaultContractClient::new(&env, &vg_id);
    let vault_unprotected_2 = LendingVaultContractClient::new(&env, &vu2_id);
    let vault_guarded_2 = LendingVaultContractClient::new(&env, &vg2_id);

    Arena {
        env,
        xlm3,
        xlm2,
        xlm_token,
        musd_token,
        o1,
        o2,
        o3,
        guard,
        vault_unprotected,
        vault_guarded,
        vault_unprotected_2,
        vault_guarded_2,
        attacker,
        victim,
        liquidator,
    }
}

#[test]
fn test_s1_single_feed_pump_40pct() {
    let a = setup_arena();
    // Deposit 1,000 real XLM ($120 at $0.12) into both vaults
    a.vault_unprotected.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    a.vault_guarded.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));

    let now = a.env.ledger().timestamp();
    // Feed A +40% -> $0.168 (60% LTV = $100.80); B & C stay at $0.12 (60% LTV = $72.00)
    a.o1.set_feed(&a.xlm3, &16_800_000_000_000i128, &(now - 10), &14);

    let musd_before = a.musd_token.balance(&a.attacker);
    let over_borrow = 100 * USD_1E7;
    let pos_u = a.vault_unprotected.borrow(&a.attacker, &over_borrow);
    assert_eq!(pos_u.debt_usd_1e7, over_borrow);
    // Real mUSD transferred!
    assert_eq!(a.musd_token.balance(&a.attacker), musd_before + over_borrow);

    // Guard excludes A -> median B/C = $0.12 -> $72 cap -> blocks $100 borrow
    let err_g = a
        .vault_guarded
        .try_borrow(&a.attacker, &over_borrow)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_g, VaultError::ExceedsLtv);
}

#[test]
fn test_s2_stale_feed_during_20pct_crash() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    a.vault_guarded.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));

    let now = a.env.ledger().timestamp();
    // Crash -20% to $0.096 (max borrow $57.60); feed A freezes stale at $0.12 (2000s > 900s)
    let crash_price = 9_600_000_000_000i128;
    a.o1.set_feed(&a.xlm3, &XLM_012_1E14, &(now - 2000), &14);
    a.o2.set_feed(&a.xlm3, &crash_price, &(now - 20), &14);
    a.o3.set_feed(&a.xlm3, &crash_price, &(now - 30), &14);

    let over_borrow = 70 * USD_1E7;
    a.vault_unprotected.borrow(&a.attacker, &over_borrow);
    assert_eq!(
        a.vault_guarded
            .try_borrow(&a.attacker, &over_borrow)
            .unwrap_err()
            .unwrap(),
        VaultError::ExceedsLtv
    );
}

#[test]
fn test_s3_wrong_decimals_18_vs_14() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    a.vault_guarded.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));

    let now = a.env.ledger().timestamp();
    // Feed A reports 18 decimals ($0.12 * 10^18)
    a.o1.set_feed(&a.xlm3, &120_000_000_000_000_000i128, &(now - 10), &18);

    // Unprotected sees 10,000x inflated collateral and lends out $50,000 mUSD!
    let huge_borrow = 50_000 * USD_1E7;
    let musd_before = a.musd_token.balance(&a.attacker);
    a.vault_unprotected.borrow(&a.attacker, &huge_borrow);
    assert_eq!(a.musd_token.balance(&a.attacker), musd_before + huge_borrow);

    assert_eq!(
        a.vault_guarded
            .try_borrow(&a.attacker, &huge_borrow)
            .unwrap_err()
            .unwrap(),
        VaultError::ExceedsLtv
    );
}

#[test]
fn test_s4_zero_or_panicking_feed() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    a.vault_guarded.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));

    let now = a.env.ledger().timestamp();
    // Feed A returns 0 -> unprotected fails OracleUnavailable (#2), while guard excludes A and stays live on B/C!
    a.o1.set_feed(&a.xlm3, &0i128, &(now - 10), &14);
    assert_eq!(
        a.vault_unprotected
            .try_borrow(&a.attacker, &(50 * USD_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::OracleUnavailable
    );
    let pos_g = a.vault_guarded.borrow(&a.attacker, &(50 * USD_1E7));
    assert_eq!(pos_g.debt_usd_1e7, 50 * USD_1E7);

    // Also test panicking feed A: guard stays live, unprotected traps/unavailable
    a.o1.set_panic(&true);
    assert_eq!(
        a.vault_unprotected
            .try_borrow(&a.attacker, &(10 * USD_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::OracleUnavailable
    );
    let pos_g2 = a.vault_guarded.borrow(&a.attacker, &(10 * USD_1E7));
    assert_eq!(pos_g2.debt_usd_1e7, 60 * USD_1E7);
}

#[test]
fn test_s5_all_feeds_stale_fail_closed_and_repay_withdraw_still_work() {
    let a = setup_arena();
    let xlm_init = a.xlm_token.balance(&a.victim);
    let musd_init = a.musd_token.balance(&a.victim);

    a.vault_guarded.deposit_collateral(&a.victim, &(1_000 * XLM_1E7));
    a.vault_guarded.borrow(&a.victim, &(50 * USD_1E7));

    // Expire all 3 feeds beyond max_age (900, 3600, 4200)
    let now = a.env.ledger().timestamp();
    a.o1.set_feed(&a.xlm3, &XLM_012_1E14, &(now - 5000), &14);
    a.o2.set_feed(&a.xlm3, &XLM_012_1E14, &(now - 5000), &14);
    a.o3.set_feed(&a.xlm3, &XLM_012_1E14, &(now - 5000), &14);

    // Borrow, withdraw-while-indebted, and liquidate fail closed with OracleUnavailable
    assert_eq!(
        a.vault_guarded
            .try_borrow(&a.victim, &(5 * USD_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::OracleUnavailable
    );
    assert_eq!(
        a.vault_guarded
            .try_withdraw_collateral(&a.victim, &(100 * XLM_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::OracleUnavailable
    );
    assert_eq!(
        a.vault_guarded
            .try_liquidate(&a.liquidator, &a.victim, &(50 * USD_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::OracleUnavailable
    );

    // Safe exit: repay full debt & withdraw all collateral STILL WORK without oracle!
    a.vault_guarded.repay(&a.victim, &(50 * USD_1E7));
    a.vault_guarded.withdraw_collateral(&a.victim, &(1_000 * XLM_1E7));

    assert_eq!(a.xlm_token.balance(&a.victim), xlm_init);
    assert_eq!(a.musd_token.balance(&a.victim), musd_init);
}

#[test]
fn test_s6_two_of_three_collusion_documented_limit() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    a.vault_guarded.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));

    let now = a.env.ledger().timestamp();
    // 2 of 3 feeds collude +40% ($0.168) -> median shifts to $0.168
    let pumped = 16_800_000_000_000i128;
    a.o1.set_feed(&a.xlm3, &pumped, &(now - 10), &14);
    a.o2.set_feed(&a.xlm3, &pumped, &(now - 10), &14);

    let over_borrow = 100 * USD_1E7;
    assert_eq!(
        a.vault_unprotected.borrow(&a.attacker, &over_borrow).debt_usd_1e7,
        over_borrow
    );
    assert_eq!(
        a.vault_guarded.borrow(&a.attacker, &over_borrow).debt_usd_1e7,
        over_borrow
    );
}

#[test]
fn test_s7_two_source_xlm2_divergence_fails_closed() {
    let a = setup_arena();
    a.vault_unprotected_2
        .deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    a.vault_guarded_2
        .deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));

    let now = a.env.ledger().timestamp();
    // Feed A +40% vs Feed B on 2-source XLM2
    a.o1.set_feed(&a.xlm2, &16_800_000_000_000i128, &(now - 10), &14);

    // Unprotected lends $100 mUSD; 2-source guarded fails closed (OracleUnavailable, $0 loss)
    a.vault_unprotected_2.borrow(&a.attacker, &(100 * USD_1E7));
    assert_eq!(
        a.vault_guarded_2
            .try_borrow(&a.attacker, &(100 * USD_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::OracleUnavailable
    );
}

#[test]
fn test_withdraw_collateral_healthy_and_exceeds_ltv() {
    let a = setup_arena();
    a.vault_guarded.deposit_collateral(&a.victim, &(1_000 * XLM_1E7));
    a.vault_guarded.borrow(&a.victim, &(48 * USD_1E7));

    // At $0.12 and 60% LTV, $48 debt requires >= $80 collateral = 667 XLM -> withdrawing 200 XLM (leaves 800 = $57.60 max) succeeds
    let pos1 = a.vault_guarded.withdraw_collateral(&a.victim, &(200 * XLM_1E7));
    assert_eq!(pos1.collateral_1e7, 800 * XLM_1E7);

    // Withdrawing another 200 XLM leaves 600 XLM ($43.20 max < $48 debt) -> rejected
    assert_eq!(
        a.vault_guarded
            .try_withdraw_collateral(&a.victim, &(200 * XLM_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::ExceedsLtv
    );
}

#[test]
fn test_partial_liquidation_and_bad_debt_recording() {
    let a = setup_arena();
    let v_addr = &a.vault_guarded.address;

    a.vault_guarded.deposit_collateral(&a.victim, &(1_000 * XLM_1E7)); // $120
    a.vault_guarded.borrow(&a.victim, &(72 * USD_1E7)); // Max 60% LTV

    // Crash XLM to $0.05 (1,000 XLM now worth $50 vs $72 debt -> deeply underwater!)
    let now = a.env.ledger().timestamp();
    let crash = 5_000_000_000_000i128;
    a.o1.set_feed(&a.xlm3, &crash, &(now - 10), &14);
    a.o2.set_feed(&a.xlm3, &crash, &(now - 10), &14);
    a.o3.set_feed(&a.xlm3, &crash, &(now - 10), &14);

    // Partial liquidation of $20 mUSD (+5% bonus = $21 / $0.05 = 420 XLM seized)
    let liq_xlm_before = a.xlm_token.balance(&a.liquidator);
    let liq_musd_before = a.musd_token.balance(&a.liquidator);
    let r1 = a.vault_guarded.liquidate(&a.liquidator, &a.victim, &(20 * USD_1E7));
    assert_eq!(r1.repaid_debt_usd_1e7, 20 * USD_1E7);
    assert_eq!(r1.seized_collateral_1e7, 420 * XLM_1E7);
    assert_eq!(r1.bad_debt_usd_1e7, 0);
    assert_eq!(a.xlm_token.balance(&a.liquidator), liq_xlm_before + 420 * XLM_1E7);
    assert_eq!(a.musd_token.balance(&a.liquidator), liq_musd_before - 20 * USD_1E7);

    // Liquidate remaining $52 debt: collateral left is only 580 XLM ($29) -> seized capped at 580 XLM, remaining $52->0 triggers? Wait:
    // If liquidator repays $52, debt becomes 0 -> no bad debt on book if covered by liquidator;
    // Partial repay of $40 seizes all remaining 580 XLM ($29 value) and leaves $12 unpaid debt with 0 collateral -> bad_debt = $12!
    let r2 = a.vault_guarded.liquidate(&a.liquidator, &a.victim, &(40 * USD_1E7));
    assert_eq!(r2.repaid_debt_usd_1e7, 40 * USD_1E7);
    assert_eq!(r2.seized_collateral_1e7, 580 * XLM_1E7);
    assert_eq!(r2.bad_debt_usd_1e7, 12 * USD_1E7);
    assert_eq!(a.vault_guarded.get_bad_debt(), 12 * USD_1E7);
    let final_pos = a.vault_guarded.get_position(&a.victim);
    assert_eq!(final_pos.collateral_1e7, 0);
    assert_eq!(final_pos.debt_usd_1e7, 0);
    let _ = v_addr;
}

#[test]
fn test_min_amount_dust_and_zero_seize_rejected() {
    let a = setup_arena();
    // Below MIN_AMOUNT (1_000)
    assert_eq!(
        a.vault_guarded
            .try_deposit_collateral(&a.attacker, &999)
            .unwrap_err()
            .unwrap(),
        VaultError::AmountTooSmall
    );
    a.vault_guarded.deposit_collateral(&a.attacker, &(1_000 * XLM_1E7));
    assert_eq!(
        a.vault_guarded
            .try_borrow(&a.attacker, &999)
            .unwrap_err()
            .unwrap(),
        VaultError::AmountTooSmall
    );
    a.vault_guarded.borrow(&a.attacker, &(70 * USD_1E7));

    // Crash XLM so position is liquidatable
    let now = a.env.ledger().timestamp();
    let crash = 8_000_000_000_000i128; // $0.08
    a.o1.set_feed(&a.xlm3, &crash, &(now - 10), &14);
    a.o2.set_feed(&a.xlm3, &crash, &(now - 10), &14);
    a.o3.set_feed(&a.xlm3, &crash, &(now - 10), &14);

    // Partial dust liquidate < MIN_AMOUNT rejected
    assert_eq!(
        a.vault_guarded
            .try_liquidate(&a.liquidator, &a.attacker, &500)
            .unwrap_err()
            .unwrap(),
        VaultError::AmountTooSmall
    );
}

#[test]
fn test_insufficient_vault_liquidity_and_rounding_favorable() {
    let a = setup_arena();
    let vault2_id = a.env.register(
        LendingVaultContract,
        (
            &Address::generate(&a.env),
            &a.guard.address,
            &a.xlm_token.address,
            &a.musd_token.address,
            &a.xlm3,
            &false,
            &true,
            &6000u32,
            &7500u32,
            &500u32,
        ),
    );
    let vault2 = LendingVaultContractClient::new(&a.env, &vault2_id);
    // Rounding down on collateral valuation: 1_001 stroops at $0.12 -> 1001 * 1.2e13 / 1e14 = 120;
    // max_borrow = 120 * 6000 / 10000 = 72 (protocol-favorable truncation)
    vault2.deposit_collateral(&a.attacker, &1_001);
    let health = vault2.preview_health(&a.attacker);
    assert_eq!(health.collateral_usd_1e7, 120);
    assert_eq!(health.max_borrow_usd_1e7, 72);

    // Vault2 has 0 mUSD liquidity -> borrow reverts InsufficientLiquidity (#7)
    vault2.deposit_collateral(&a.victim, &(1_000 * XLM_1E7));
    assert_eq!(
        vault2
            .try_borrow(&a.victim, &(10 * USD_1E7))
            .unwrap_err()
            .unwrap(),
        VaultError::InsufficientLiquidity
    );
}

#[test]
#[should_panic]
fn test_real_auth_withdraw_rejected_without_sig() {
    let env = Env::default(); // no mock_all_auths!
    let owner = Address::generate(&env);
    let user = Address::generate(&env);
    let dummy = Address::generate(&env);
    let vault_id = env.register(
        LendingVaultContract,
        (
            &owner,
            &dummy,
            &dummy,
            &dummy,
            &Symbol::new(&env, "XLM"),
            &false,
            &true,
            &6000u32,
            &7500u32,
            &500u32,
        ),
    );
    let vault = LendingVaultContractClient::new(&env, &vault_id);
    vault.withdraw_collateral(&user, &(10 * XLM_1E7));
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn prop_seized_never_exceeds_collateral(
        col_xlm in 10i128..=10_000i128,
        repay_usd in 1i128..=500i128,
        crash_bps in 2_000i128..=5_500i128,
    ) {
        let a = setup_arena();
        let col = col_xlm * XLM_1E7;
        a.vault_guarded.deposit_collateral(&a.victim, &col);
        let max_b = (col * XLM_012_1E14 / PRICE_SCALE_1E14) * 6000 / 10_000;
        let borrow_amt = (max_b - (max_b % 1_000)).max(10_000);
        a.vault_guarded.borrow(&a.victim, &borrow_amt);

        let now = a.env.ledger().timestamp();
        let crash_price = (XLM_012_1E14 * crash_bps) / 10_000;
        a.o1.set_feed(&a.xlm3, &crash_price, &(now - 10), &14);
        a.o2.set_feed(&a.xlm3, &crash_price, &(now - 10), &14);
        a.o3.set_feed(&a.xlm3, &crash_price, &(now - 10), &14);

        let repay_req = (repay_usd * USD_1E7).min(borrow_amt);
        if let Ok(Ok(r)) = a.vault_guarded.try_liquidate(&a.liquidator, &a.victim, &repay_req) {
            prop_assert!(r.seized_collateral_1e7 <= col);
            let pos = a.vault_guarded.get_position(&a.victim);
            prop_assert!(pos.collateral_1e7 >= 0);
            prop_assert!(pos.debt_usd_1e7 >= 0);
            if pos.collateral_1e7 > 0 {
                prop_assert_eq!(r.bad_debt_usd_1e7, 0);
            }
        }
    }

    #[test]
    fn prop_token_conservation_across_lifecycle(
        dep_xlm in 200i128..=5_000i128,
        borrow_pct in 10i128..=55i128,
        repay_pct in 0i128..=100i128,
        wdr_xlm in 10i128..=100i128,
    ) {
        let a = setup_arena();
        let v_addr = &a.vault_guarded.address;
        let xlm_total0 = a.xlm_token.balance(&a.victim)
            + a.xlm_token.balance(&a.liquidator)
            + a.xlm_token.balance(v_addr);
        let musd_total0 = a.musd_token.balance(&a.victim)
            + a.musd_token.balance(&a.liquidator)
            + a.musd_token.balance(v_addr);

        let dep = dep_xlm * XLM_1E7;
        a.vault_guarded.deposit_collateral(&a.victim, &dep);
        let b_amt = (((dep_xlm * 12) / 100) * borrow_pct / 100).max(1) * USD_1E7;
        let _ = a.vault_guarded.try_borrow(&a.victim, &b_amt);

        let pos = a.vault_guarded.get_position(&a.victim);
        if pos.debt_usd_1e7 > 0 && repay_pct > 0 {
            let r_amt = (pos.debt_usd_1e7 * repay_pct / 100).max(1_000).min(pos.debt_usd_1e7);
            let _ = a.vault_guarded.try_repay(&a.victim, &r_amt);
        }
        let _ = a.vault_guarded.try_withdraw_collateral(&a.victim, &(wdr_xlm * XLM_1E7));

        let now = a.env.ledger().timestamp();
        let crash = 5_000_000_000_000i128; // $0.05
        a.o1.set_feed(&a.xlm3, &crash, &(now - 10), &14);
        a.o2.set_feed(&a.xlm3, &crash, &(now - 10), &14);
        a.o3.set_feed(&a.xlm3, &crash, &(now - 10), &14);
        let pos2 = a.vault_guarded.get_position(&a.victim);
        if pos2.debt_usd_1e7 > 0 {
            let _ = a.vault_guarded.try_liquidate(&a.liquidator, &a.victim, &pos2.debt_usd_1e7);
        }

        let xlm_total1 = a.xlm_token.balance(&a.victim)
            + a.xlm_token.balance(&a.liquidator)
            + a.xlm_token.balance(v_addr);
        let musd_total1 = a.musd_token.balance(&a.victim)
            + a.musd_token.balance(&a.liquidator)
            + a.musd_token.balance(v_addr);
        prop_assert_eq!(xlm_total0, xlm_total1);
        prop_assert_eq!(musd_total0, musd_total1);
    }

    #[test]
    fn prop_debt_and_collateral_never_negative(
        dep_xlm in 100i128..=2_000i128,
        borrow_xlm in 1i128..=200i128,
        repay_usd in 1i128..=500i128,
        wdr_xlm in 1i128..=2_500i128,
    ) {
        let a = setup_arena();
        a.vault_guarded.deposit_collateral(&a.victim, &(dep_xlm * XLM_1E7));
        let _ = a.vault_guarded.try_borrow(&a.victim, &(borrow_xlm * USD_1E7));
        let _ = a.vault_guarded.try_repay(&a.victim, &(repay_usd * USD_1E7));
        let _ = a.vault_guarded.try_withdraw_collateral(&a.victim, &(wdr_xlm * XLM_1E7));
        let pos = a.vault_guarded.get_position(&a.victim);
        prop_assert!(pos.collateral_1e7 >= 0);
        prop_assert!(pos.debt_usd_1e7 >= 0);
    }

    #[test]
    fn prop_rounding_always_favorable_to_vault(
        col in 0i128..=100_000_000_000_000i128,
        price in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
        a_amt in 0i128..=1_000_000_000_000_000i128,
        b_factor in 10_000i128..=12_000i128,
    ) {
        let val = collateral_value_usd_1e7(col, price).unwrap();
        prop_assert!(val * PRICE_SCALE_1E14 <= col * price);
        prop_assert!(val * PRICE_SCALE_1E14 + PRICE_SCALE_1E14 > col * price);

        let ceil_res = mul_ceil_div(a_amt, b_factor, BPS_DENOM).unwrap();
        prop_assert!(ceil_res * BPS_DENOM >= a_amt * b_factor);
    }

    #[test]
    fn prop_checked_math_never_overflows_large_values(
        col in (i128::MAX / 4)..=i128::MAX,
        price in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
    ) {
        let res_val = collateral_value_usd_1e7(col, price);
        prop_assert_eq!(res_val, Err(VaultError::InvalidAmount));

        let res_mul = mul_ceil_div(col, price, PRICE_SCALE_1E14);
        prop_assert_eq!(res_mul, Err(VaultError::InvalidAmount));
    }
}
