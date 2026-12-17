#![cfg(test)]

use crate::{LendingVaultContract, LendingVaultContractClient, VaultError};
use mock_oracle::{MockOracleContract, MockOracleContractClient};
use price_guard::{
    AssetConfig, OracleKind, OracleSource, PriceGuardContract, PriceGuardContractClient,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env, Symbol, Vec,
};

const ONE_BTC_1E7: i128 = 10_000_000;
const USD_1E7: i128 = 10_000_000;
const PRICE_45K_1E14: i128 = 45_000_00000000000000;

struct Arena<'a> {
    env: Env,
    btc: Symbol,
    o1: MockOracleContractClient<'a>,
    o2: MockOracleContractClient<'a>,
    o3: MockOracleContractClient<'a>,
    guard: PriceGuardContractClient<'a>,
    vault_unprotected: LendingVaultContractClient<'a>,
    vault_guarded: LendingVaultContractClient<'a>,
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
    let btc = Symbol::new(&env, "BTC");

    let o1_id = env.register(MockOracleContract, (&owner,));
    let o2_id = env.register(MockOracleContract, (&owner,));
    let o3_id = env.register(MockOracleContract, (&owner,));

    let o1 = MockOracleContractClient::new(&env, &o1_id);
    let o2 = MockOracleContractClient::new(&env, &o2_id);
    let o3 = MockOracleContractClient::new(&env, &o3_id);

    o1.set_feed(&btc, &PRICE_45K_1E14, &(now - 60), &14);
    o2.set_feed(&btc, &PRICE_45K_1E14, &(now - 120), &14);
    o3.set_feed(&btc, &PRICE_45K_1E14, &(now - 180), &14);

    let guard_id = env.register(PriceGuardContract, (&owner,));
    let guard = PriceGuardContractClient::new(&env, &guard_id);

    let mut sources = Vec::new(&env);
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "o1"),
        address: o1_id.clone(),
        kind: OracleKind::Reflector(btc.clone()),
        expected_decimals: 14,
        max_age: 900,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "o2"),
        address: o2_id.clone(),
        kind: OracleKind::Reflector(btc.clone()),
        expected_decimals: 14,
        max_age: 3600,
    });
    sources.push_back(OracleSource {
        id: Symbol::new(&env, "o3"),
        address: o3_id.clone(),
        kind: OracleKind::Reflector(btc.clone()),
        expected_decimals: 14,
        max_age: 3600,
    });

    guard.set_asset_config(
        &btc,
        &AssetConfig {
            sources,
            max_deviation_bps: 200,
            min_sources: 2,
        },
    );

    // Identical vault code, differing ONLY by oracle address (o1 vs guard)
    let vu_id = env.register(
        LendingVaultContract,
        (&owner, &o1_id, &btc, &false, &7500u32, &8500u32, &1000u32),
    );
    let vg_id = env.register(
        LendingVaultContract,
        (&owner, &guard_id, &btc, &true, &7500u32, &8500u32, &1000u32),
    );

    let vault_unprotected = LendingVaultContractClient::new(&env, &vu_id);
    let vault_guarded = LendingVaultContractClient::new(&env, &vg_id);
    let attacker = Address::generate(&env);
    let victim = Address::generate(&env);
    let liquidator = Address::generate(&env);

    Arena {
        env,
        btc,
        o1,
        o2,
        o3,
        guard,
        vault_unprotected,
        vault_guarded,
        attacker,
        victim,
        liquidator,
    }
}

#[test]
fn test_attack_1_stale_price_during_market_crash() {
    let a = setup_arena();
    // Deposit 1 BTC into both vaults
    a.vault_unprotected.deposit_collateral(&a.attacker, &ONE_BTC_1E7);
    a.vault_guarded.deposit_collateral(&a.attacker, &ONE_BTC_1E7);

    // Market crashes -40% to $27,000, o2 & o3 update fresh, o1 freezes stale at $45,000 (2000s > 900s)
    let now = a.env.ledger().timestamp();
    let price_27k = 27_000_00000000000000i128;
    a.o1.set_feed(&a.btc, &PRICE_45K_1E14, &(now - 2000), &14);
    a.o2.set_feed(&a.btc, &price_27k, &(now - 30), &14);
    a.o3.set_feed(&a.btc, &price_27k, &(now - 45), &14);

    // Attacker tries to borrow $33,750 (75% of stale $45k, whereas real max LTV at $27k is $20,250!)
    let over_borrow = 33_750 * USD_1E7;
    let pos_u = a.vault_unprotected.borrow(&a.attacker, &over_borrow);
    assert_eq!(pos_u.debt_usd_1e7, over_borrow); // Unprotected vault suffers $13,500 bad debt!

    let err_g = a
        .vault_guarded
        .try_borrow(&a.attacker, &over_borrow)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_g, VaultError::ExceedsLtv); // Guarded vault blocks over-borrow ($0 loss)
}

#[test]
fn test_attack_2a_single_oracle_pump_overborrow() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &ONE_BTC_1E7);
    a.vault_guarded.deposit_collateral(&a.attacker, &ONE_BTC_1E7);

    let now = a.env.ledger().timestamp();
    // o1 manipulated +40% to $63,000 while o2 & o3 remain $45,000
    a.o1.set_feed(&a.btc, &63_000_00000000000000i128, &(now - 10), &14);

    // Max LTV at $45k is $33,750; attacker borrows $47,000 (75% of $63k is $47,250)
    let over_borrow = 47_000 * USD_1E7;
    let pos_u = a.vault_unprotected.borrow(&a.attacker, &over_borrow);
    assert_eq!(pos_u.debt_usd_1e7, over_borrow); // Unprotected vault drained!

    let err_g = a
        .vault_guarded
        .try_borrow(&a.attacker, &over_borrow)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_g, VaultError::ExceedsLtv); // Guarded vault stays at $45k and rejects!
}

#[test]
fn test_attack_2b_single_oracle_dump_unfair_liquidation() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.victim, &ONE_BTC_1E7);
    a.vault_guarded.deposit_collateral(&a.victim, &ONE_BTC_1E7);

    // Victim borrows a safe $30,000 (66.7% LTV vs 85% liquidation threshold $38,250)
    let safe_debt = 30_000 * USD_1E7;
    a.vault_unprotected.borrow(&a.victim, &safe_debt);
    a.vault_guarded.borrow(&a.victim, &safe_debt);

    let now = a.env.ledger().timestamp();
    // Attacker dumps o1 by -35% to $29,250 (85% threshold = $24,862 < $30,000)
    a.o1.set_feed(&a.btc, &29_250_00000000000000i128, &(now - 10), &14);

    // Unprotected vault liquidates healthy victim unfairly!
    let liq = a.vault_unprotected.liquidate(&a.liquidator, &a.victim);
    assert_eq!(liq.repaid_debt_usd_1e7, safe_debt);
    assert_eq!(liq.seized_collateral_1e7, ONE_BTC_1E7); // Victim loses entire 1 BTC!

    // Guarded vault excludes outlier o1 and keeps position healthy
    let err_g = a
        .vault_guarded
        .try_liquidate(&a.liquidator, &a.victim)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_g, VaultError::PositionHealthy);
}

#[test]
fn test_attack_3_two_dead_oracles_fails_closed() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &ONE_BTC_1E7);
    a.vault_guarded.deposit_collateral(&a.attacker, &ONE_BTC_1E7);

    a.o1.set_panic(&true);
    a.o2.set_panic(&true);

    let err_u = a
        .vault_unprotected
        .try_borrow(&a.attacker, &(1_000 * USD_1E7))
        .unwrap_err()
        .unwrap();
    let err_g = a
        .vault_guarded
        .try_borrow(&a.attacker, &(1_000 * USD_1E7))
        .unwrap_err()
        .unwrap();
    assert_eq!(err_u, VaultError::OracleUnavailable);
    assert_eq!(err_g, VaultError::OracleUnavailable);
}

#[test]
fn test_attack_4_wrong_decimals_18_vs_14() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &ONE_BTC_1E7);
    a.vault_guarded.deposit_collateral(&a.attacker, &ONE_BTC_1E7);

    let now = a.env.ledger().timestamp();
    // o1 switches to 18 decimals ($45,000 * 10^18)
    a.o1.set_feed(&a.btc, &45_000_000000000000000000i128, &(now - 10), &18);

    // Unprotected vault assumes 14 decimals -> thinks 1 BTC = $450,000,000 -> borrows $1,000,000!
    let huge_borrow = 1_000_000 * USD_1E7;
    let pos_u = a.vault_unprotected.borrow(&a.attacker, &huge_borrow);
    assert_eq!(pos_u.debt_usd_1e7, huge_borrow);

    // Guarded vault catches decimals mismatch on o1 and stays at $45,000
    let err_g = a
        .vault_guarded
        .try_borrow(&a.attacker, &huge_borrow)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_g, VaultError::ExceedsLtv);
}

#[test]
fn test_attack_5_future_timestamp_excluded() {
    let a = setup_arena();
    a.vault_guarded.deposit_collateral(&a.attacker, &ONE_BTC_1E7);

    let now = a.env.ledger().timestamp();
    // o1 reports spoofed future timestamp + pumped price
    a.o1.set_feed(&a.btc, &90_000_00000000000000i128, &(now + 600), &14);

    let report = a.guard.inspect_price(&a.btc);
    assert!(report.ok);
    assert_eq!(report.sources_used, 2);
    assert_eq!(report.price, PRICE_45K_1E14);

    let err_g = a
        .vault_guarded
        .try_borrow(&a.attacker, &(40_000 * USD_1E7))
        .unwrap_err()
        .unwrap();
    assert_eq!(err_g, VaultError::ExceedsLtv);
}

#[test]
fn test_attack_6_two_of_three_collusion_limitation() {
    let a = setup_arena();
    a.vault_unprotected.deposit_collateral(&a.attacker, &ONE_BTC_1E7);
    a.vault_guarded.deposit_collateral(&a.attacker, &ONE_BTC_1E7);

    let now = a.env.ledger().timestamp();
    // 2 of 3 oracles (o1 and o2) collude at +40% ($63,000)
    let pumped = 63_000_00000000000000i128;
    a.o1.set_feed(&a.btc, &pumped, &(now - 10), &14);
    a.o2.set_feed(&a.btc, &pumped, &(now - 10), &14);

    // Explicit threat-model demonstration: both unprotected and 3-oracle median vault accept $63k
    let over_borrow = 47_000 * USD_1E7;
    let pos_u = a.vault_unprotected.borrow(&a.attacker, &over_borrow);
    let pos_g = a.vault_guarded.borrow(&a.attacker, &over_borrow);
    assert_eq!(pos_u.debt_usd_1e7, over_borrow);
    assert_eq!(pos_g.debt_usd_1e7, over_borrow);
}
