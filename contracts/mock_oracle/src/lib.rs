#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Owner,
    Decimals,
    Panic,
    Feed(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct MockOracleContract;

#[contractimpl]
impl MockOracleContract {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Decimals, &14u32);
        env.storage().instance().set(&DataKey::Panic, &false);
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

    pub fn set_feed(env: Env, asset: Symbol, price: i128, timestamp: u64, decimals: u32) {
        let owner = Self::get_owner(env.clone());
        owner.require_auth();

        env.storage().instance().set(&DataKey::Decimals, &decimals);
        env.storage().instance().set(&DataKey::Panic, &false);
        let key = DataKey::Feed(asset);
        env.storage()
            .persistent()
            .set(&key, &PriceData { price, timestamp });
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn set_panic(env: Env, panic: bool) {
        let owner = Self::get_owner(env.clone());
        owner.require_auth();
        env.storage().instance().set(&DataKey::Panic, &panic);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn decimals(env: Env) -> u32 {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&DataKey::Panic)
            .unwrap_or(false)
        {
            panic!("mock oracle configured to trap");
        }
        env.storage()
            .instance()
            .get(&DataKey::Decimals)
            .unwrap_or(14)
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if env
            .storage()
            .instance()
            .get::<_, bool>(&DataKey::Panic)
            .unwrap_or(false)
        {
            panic!("mock oracle configured to trap");
        }
        match asset {
            Asset::Other(sym) => env.storage().persistent().get(&DataKey::Feed(sym)),
            Asset::Stellar(_) => None,
        }
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn test_mock_oracle_feed_and_panic() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let id = env.register(MockOracleContract, (&owner,));
        let client = MockOracleContractClient::new(&env, &id);

        let btc = Symbol::new(&env, "BTC");
        client.set_feed(&btc, &45_000_00000000000000i128, &1_800_000_000, &14);
        assert_eq!(client.decimals(), 14);
        let pd = client.lastprice(&Asset::Other(btc.clone())).unwrap();
        assert_eq!(pd.price, 45_000_00000000000000i128);

        client.set_panic(&true);
        assert!(client.try_lastprice(&Asset::Other(btc)).is_err());
    }
}
