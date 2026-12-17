#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, Address, Env, Symbol,
};

const PRICE_SCALE_1E14: i128 = 100_000_000_000_000;
const BPS_DENOM: i128 = 10_000;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sep40PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "Sep40OracleClient")]
pub trait Sep40Oracle {
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<Sep40PriceData>;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    Position(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub owner: Address,
    pub oracle: Address,
    pub asset: Symbol,
    pub is_guarded: bool,
    pub ltv_bps: u32,
    pub liq_threshold_bps: u32,
    pub liq_bonus_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub collateral_1e7: i128,
    pub debt_usd_1e7: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PositionHealth {
    pub collateral_1e7: i128,
    pub debt_usd_1e7: i128,
    pub oracle_price_1e14: i128,
    pub oracle_timestamp: u64,
    pub collateral_usd_1e7: i128,
    pub max_borrow_usd_1e7: i128,
    pub health_factor_bps: u32,
    pub liquidatable: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidationResult {
    pub borrower: Address,
    pub repaid_debt_usd_1e7: i128,
    pub seized_collateral_1e7: i128,
    pub oracle_price_1e14: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    InvalidAmount = 1,
    OracleUnavailable = 2,
    ExceedsLtv = 3,
    PositionHealthy = 4,
    NoDebt = 5,
    InsufficientCollateral = 6,
}

#[contract]
pub struct LendingVaultContract;

#[contractimpl]
impl LendingVaultContract {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        owner: Address,
        oracle: Address,
        asset: Symbol,
        is_guarded: bool,
        ltv_bps: u32,
        liq_threshold_bps: u32,
        liq_bonus_bps: u32,
    ) {
        assert!(
            ltv_bps > 0 && ltv_bps <= liq_threshold_bps && liq_threshold_bps <= 10_000,
            "invalid vault thresholds"
        );
        let cfg = VaultConfig {
            owner,
            oracle,
            asset,
            is_guarded,
            ltv_bps,
            liq_threshold_bps,
            liq_bonus_bps,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn get_config(env: Env) -> VaultConfig {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .expect("vault not initialized")
    }

    pub fn set_oracle(env: Env, oracle: Address, is_guarded: bool) {
        let mut cfg = Self::get_config(env.clone());
        cfg.owner.require_auth();
        cfg.oracle = oracle;
        cfg.is_guarded = is_guarded;
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn get_position(env: Env, user: Address) -> Position {
        env.storage()
            .persistent()
            .get(&DataKey::Position(user))
            .unwrap_or(Position {
                collateral_1e7: 0,
                debt_usd_1e7: 0,
            })
    }

    pub fn reset_position(env: Env, user: Address) {
        let cfg = Self::get_config(env.clone());
        cfg.owner.require_auth();
        let key = DataKey::Position(user);
        env.storage().persistent().set(
            &key,
            &Position {
                collateral_1e7: 0,
                debt_usd_1e7: 0,
            },
        );
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn deposit_collateral(
        env: Env,
        user: Address,
        amount_1e7: i128,
    ) -> Result<Position, VaultError> {
        user.require_auth();
        if amount_1e7 <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut pos = Self::get_position(env.clone(), user.clone());
        pos.collateral_1e7 = pos
            .collateral_1e7
            .checked_add(amount_1e7)
            .ok_or(VaultError::InvalidAmount)?;
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    pub fn borrow(
        env: Env,
        user: Address,
        usd_amount_1e7: i128,
    ) -> Result<Position, VaultError> {
        user.require_auth();
        if usd_amount_1e7 <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::get_config(env.clone());
        let mut pos = Self::get_position(env.clone(), user.clone());
        if pos.collateral_1e7 <= 0 {
            return Err(VaultError::InsufficientCollateral);
        }

        let (price_1e14, _) = read_sep40_price(&env, &cfg)?;
        let collateral_usd_1e7 = collateral_value_usd_1e7(pos.collateral_1e7, price_1e14)?;
        let max_borrow_usd_1e7 = collateral_usd_1e7
            .checked_mul(cfg.ltv_bps as i128)
            .ok_or(VaultError::InvalidAmount)?
            / BPS_DENOM;

        let new_debt = pos
            .debt_usd_1e7
            .checked_add(usd_amount_1e7)
            .ok_or(VaultError::InvalidAmount)?;
        if new_debt > max_borrow_usd_1e7 {
            return Err(VaultError::ExceedsLtv);
        }

        pos.debt_usd_1e7 = new_debt;
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    pub fn repay(
        env: Env,
        user: Address,
        usd_amount_1e7: i128,
    ) -> Result<Position, VaultError> {
        user.require_auth();
        if usd_amount_1e7 <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut pos = Self::get_position(env.clone(), user.clone());
        if pos.debt_usd_1e7 <= 0 {
            return Err(VaultError::NoDebt);
        }
        pos.debt_usd_1e7 = pos.debt_usd_1e7.saturating_sub(usd_amount_1e7).max(0);
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    pub fn liquidate(
        env: Env,
        liquidator: Address,
        borrower: Address,
    ) -> Result<LiquidationResult, VaultError> {
        liquidator.require_auth();
        let cfg = Self::get_config(env.clone());
        let mut pos = Self::get_position(env.clone(), borrower.clone());
        if pos.debt_usd_1e7 <= 0 {
            return Err(VaultError::NoDebt);
        }

        let (price_1e14, _) = read_sep40_price(&env, &cfg)?;
        let collateral_usd_1e7 = collateral_value_usd_1e7(pos.collateral_1e7, price_1e14)?;
        let liq_limit_usd_1e7 = collateral_usd_1e7
            .checked_mul(cfg.liq_threshold_bps as i128)
            .ok_or(VaultError::InvalidAmount)?
            / BPS_DENOM;

        if pos.debt_usd_1e7 <= liq_limit_usd_1e7 {
            return Err(VaultError::PositionHealthy);
        }

        let repaid = pos.debt_usd_1e7;
        let seize_usd_1e7 = repaid
            .checked_mul((BPS_DENOM + cfg.liq_bonus_bps as i128) as i128)
            .ok_or(VaultError::InvalidAmount)?
            / BPS_DENOM;
        let raw_seized_collateral = seize_usd_1e7
            .checked_mul(PRICE_SCALE_1E14)
            .ok_or(VaultError::InvalidAmount)?
            / price_1e14;
        let seized_collateral_1e7 = raw_seized_collateral.min(pos.collateral_1e7);

        pos.debt_usd_1e7 = 0;
        pos.collateral_1e7 -= seized_collateral_1e7;
        save_position(&env, &borrower, &pos);

        Ok(LiquidationResult {
            borrower,
            repaid_debt_usd_1e7: repaid,
            seized_collateral_1e7,
            oracle_price_1e14: price_1e14,
        })
    }

    pub fn preview_health(env: Env, user: Address) -> Result<PositionHealth, VaultError> {
        let cfg = Self::get_config(env.clone());
        let pos = Self::get_position(env.clone(), user);
        let (price_1e14, ts) = read_sep40_price(&env, &cfg)?;
        let collateral_usd_1e7 = collateral_value_usd_1e7(pos.collateral_1e7, price_1e14)?;
        let max_borrow_usd_1e7 = collateral_usd_1e7
            .checked_mul(cfg.ltv_bps as i128)
            .ok_or(VaultError::InvalidAmount)?
            / BPS_DENOM;
        let liq_limit_usd_1e7 = collateral_usd_1e7
            .checked_mul(cfg.liq_threshold_bps as i128)
            .ok_or(VaultError::InvalidAmount)?
            / BPS_DENOM;

        let liquidatable = pos.debt_usd_1e7 > 0 && pos.debt_usd_1e7 > liq_limit_usd_1e7;
        let health_factor_bps = if pos.debt_usd_1e7 == 0 {
            999_999
        } else {
            let hf = liq_limit_usd_1e7
                .checked_mul(BPS_DENOM)
                .unwrap_or(i128::MAX)
                / pos.debt_usd_1e7;
            hf.clamp(0, u32::MAX as i128) as u32
        };

        Ok(PositionHealth {
            collateral_1e7: pos.collateral_1e7,
            debt_usd_1e7: pos.debt_usd_1e7,
            oracle_price_1e14: price_1e14,
            oracle_timestamp: ts,
            collateral_usd_1e7,
            max_borrow_usd_1e7,
            health_factor_bps,
            liquidatable,
        })
    }
}

fn save_position(env: &Env, user: &Address, pos: &Position) {
    let key = DataKey::Position(user.clone());
    env.storage().persistent().set(&key, pos);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn read_sep40_price(env: &Env, cfg: &VaultConfig) -> Result<(i128, u64), VaultError> {
    let client = Sep40OracleClient::new(env, &cfg.oracle);
    let data = match client.try_lastprice(&Sep40Asset::Other(cfg.asset.clone())) {
        Ok(Ok(Some(d))) => d,
        _ => return Err(VaultError::OracleUnavailable),
    };
    if data.price <= 0 {
        return Err(VaultError::OracleUnavailable);
    }
    Ok((data.price, data.timestamp))
}

fn collateral_value_usd_1e7(collateral_1e7: i128, price_1e14: i128) -> Result<i128, VaultError> {
    let prod = collateral_1e7
        .checked_mul(price_1e14)
        .ok_or(VaultError::OracleUnavailable)?;
    Ok(prod / PRICE_SCALE_1E14)
}
