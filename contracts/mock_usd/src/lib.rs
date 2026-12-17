//! Testnet-only SEP-41 Mock USD token (`mUSD`, 7 decimals) for TriadGuard Lending Vault.
#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracttype, token::TokenInterface, Address, Env, MuxedAddress, String,
};

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Decimals,
    Name,
    Symbol,
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowanceValue {
    pub amount: i128,
    pub expiration_ledger: u32,
}

fn check_nonnegative(amount: i128) {
    assert!(amount >= 0, "negative amount not allowed");
}

fn read_balance(env: &Env, addr: &Address) -> i128 {
    let key = DataKey::Balance(addr.clone());
    if let Some(bal) = env.storage().persistent().get::<_, i128>(&key) {
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        bal
    } else {
        0
    }
}

fn write_balance(env: &Env, addr: &Address, amount: i128) {
    let key = DataKey::Balance(addr.clone());
    env.storage().persistent().set(&key, &amount);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn spend_balance(env: &Env, from: &Address, amount: i128) {
    let bal = read_balance(env, from);
    assert!(bal >= amount, "insufficient balance");
    write_balance(env, from, bal - amount);
}

fn receive_balance(env: &Env, to: &Address, amount: i128) {
    let bal = read_balance(env, to);
    let next = bal.checked_add(amount).expect("balance overflow");
    write_balance(env, to, next);
}

fn read_allowance(env: &Env, from: &Address, spender: &Address) -> AllowanceValue {
    let key = DataKey::Allowance(from.clone(), spender.clone());
    match env.storage().temporary().get::<_, AllowanceValue>(&key) {
        Some(val) if val.expiration_ledger >= env.ledger().sequence() => val,
        _ => AllowanceValue {
            amount: 0,
            expiration_ledger: 0,
        },
    }
}

fn write_allowance(
    env: &Env,
    from: &Address,
    spender: &Address,
    amount: i128,
    expiration_ledger: u32,
) {
    let key = DataKey::Allowance(from.clone(), spender.clone());
    let val = AllowanceValue {
        amount,
        expiration_ledger,
    };
    env.storage().temporary().set(&key, &val);
    if amount > 0 && expiration_ledger > env.ledger().sequence() {
        let live_for = expiration_ledger - env.ledger().sequence();
        env.storage()
            .temporary()
            .extend_ttl(&key, live_for, live_for);
    }
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let mut alw = read_allowance(env, from, spender);
    assert!(alw.amount >= amount, "insufficient allowance");
    alw.amount -= amount;
    write_allowance(env, from, spender, alw.amount, alw.expiration_ledger);
}

#[contract]
pub struct MockUsdContract;

#[contractimpl]
impl MockUsdContract {
    pub fn __constructor(env: Env, admin: Address, decimal: u32, name: String, symbol: String) {
        assert!(decimal <= 18, "decimal must be <= 18");
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Decimals, &decimal);
        env.storage().instance().set(&DataKey::Name, &name);
        env.storage().instance().set(&DataKey::Symbol, &symbol);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("admin not set")
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        let admin = Self::admin(env.clone());
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        check_nonnegative(amount);
        let admin = Self::admin(env.clone());
        admin.require_auth();
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        receive_balance(&env, &to, amount);
    }
}

#[contractimpl]
impl TokenInterface for MockUsdContract {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        read_allowance(&env, &from, &spender).amount
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, expiration_ledger: u32) {
        from.require_auth();
        check_nonnegative(amount);
        if amount > 0 {
            assert!(
                expiration_ledger >= env.ledger().sequence(),
                "expiration_ledger in the past"
            );
        }
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        write_allowance(&env, &from, &spender, amount, expiration_ledger);
    }

    fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        read_balance(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        check_nonnegative(amount);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        spend_balance(&env, &from, amount);
        receive_balance(&env, &to.address(), amount);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        check_nonnegative(amount);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        spend_allowance(&env, &from, &spender, amount);
        spend_balance(&env, &from, amount);
        receive_balance(&env, &to, amount);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        check_nonnegative(amount);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        spend_balance(&env, &from, amount);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        check_nonnegative(amount);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        spend_allowance(&env, &from, &spender, amount);
        spend_balance(&env, &from, amount);
    }

    fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Decimals)
            .unwrap_or(7)
    }

    fn name(env: Env) -> String {
        env.storage()
            .instance()
            .get(&DataKey::Name)
            .unwrap_or_else(|| String::from_str(&env, "TriadGuard Mock USD"))
    }

    fn symbol(env: Env) -> String {
        env.storage()
            .instance()
            .get(&DataKey::Symbol)
            .unwrap_or_else(|| String::from_str(&env, "mUSD"))
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{testutils::Address as _, token::Client as TokenClient};

    #[test]
    fn test_mock_usd_mint_transfer_approve_burn() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let spender = Address::generate(&env);

        let token_id = env.register(
            MockUsdContract,
            (
                &admin,
                &7u32,
                &String::from_str(&env, "TriadGuard Mock USD"),
                &String::from_str(&env, "mUSD"),
            ),
        );
        let client = MockUsdContractClient::new(&env, &token_id);
        let sep41 = TokenClient::new(&env, &token_id);

        assert_eq!(sep41.decimals(), 7);
        assert_eq!(sep41.symbol(), String::from_str(&env, "mUSD"));

        client.mint(&alice, &1_000_0000000);
        assert_eq!(sep41.balance(&alice), 1_000_0000000);

        sep41.transfer(&alice, &bob, &250_0000000);
        assert_eq!(sep41.balance(&alice), 750_0000000);
        assert_eq!(sep41.balance(&bob), 250_0000000);

        sep41.approve(&bob, &spender, &100_0000000, &100);
        assert_eq!(sep41.allowance(&bob, &spender), 100_0000000);
        sep41.transfer_from(&spender, &bob, &alice, &60_0000000);
        assert_eq!(sep41.balance(&bob), 190_0000000);
        assert_eq!(sep41.balance(&alice), 810_0000000);
        assert_eq!(sep41.allowance(&bob, &spender), 40_0000000);

        sep41.burn(&alice, &10_0000000);
        assert_eq!(sep41.balance(&alice), 800_0000000);
    }

    #[test]
    #[should_panic]
    fn test_mock_usd_non_admin_mint_panics() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let attacker = Address::generate(&env);
        let token_id = env.register(
            MockUsdContract,
            (
                &admin,
                &7u32,
                &String::from_str(&env, "TriadGuard Mock USD"),
                &String::from_str(&env, "mUSD"),
            ),
        );
        let client = MockUsdContractClient::new(&env, &token_id);
        client.mint(&attacker, &1_000_0000000);
    }
}
