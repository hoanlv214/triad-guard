pub mod reflector {
    use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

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

    #[contractclient(name = "ReflectorClient")]
    pub trait ReflectorOracle {
        fn decimals(env: Env) -> u32;
        fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    }
}

pub mod redstone {
    use soroban_sdk::{contractclient, contracttype, Env, Error, String, U256};

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct PriceData {
        pub package_timestamp: u64,
        pub price: U256,
        pub write_timestamp: u64,
    }

    #[contractclient(name = "RedStoneFeedClient")]
    pub trait RedStoneFeedOracle {
        fn decimals(env: Env) -> u64;
        fn read_price_data(env: Env) -> Result<PriceData, Error>;
    }

    #[contractclient(name = "RedStoneAdapterClient")]
    pub trait RedStoneAdapterOracle {
        fn read_price_data_for_feed(env: Env, feed_id: String) -> Result<PriceData, Error>;
    }
}

pub mod chainlink {
    use soroban_sdk::{contractclient, contracterror, contracttype, BytesN, Env, I256};

    #[contracttype]
    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct Round {
        pub answer: I256,
        pub round_id: u64,
        pub timestamp: u64,
    }

    #[contracterror]
    #[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
    #[repr(u32)]
    pub enum ProxyReadError {
        NoDataPresent = 50,
        InvalidDecimals = 51,
        RoundsToZero = 52,
    }

    #[contractclient(name = "ChainlinkClient")]
    pub trait ChainlinkOracle {
        fn decimals(env: Env, data_id: BytesN<32>) -> Result<u32, ProxyReadError>;
        fn latest_round(
            env: Env,
            data_id: BytesN<32>,
            decimals: u32,
        ) -> Result<Round, ProxyReadError>;
    }
}
