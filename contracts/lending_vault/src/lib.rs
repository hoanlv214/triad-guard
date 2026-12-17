//! Comparative SEP-40 Lending Vault (v2: real XLM SAC collateral + real SEP-41 mock_usd debt token).
#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype,
    token::Client as TokenClient, Address, Env, Symbol,
};

pub const PRICE_SCALE_1E14: i128 = 100_000_000_000_000;
pub const BPS_DENOM: i128 = 10_000;
pub const MIN_AMOUNT: i128 = 1_000; // 0.0001 XLM or $0.0001 mUSD at 7 decimals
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
    BadDebt,
    Position(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub owner: Address,
    pub oracle: Address,
    pub collateral_token: Address,
    pub debt_token: Address,
    pub asset: Symbol,
    pub use_stellar_asset: bool,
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
    pub bad_debt_usd_1e7: i128,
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
    InsufficientLiquidity = 7,
    AmountTooSmall = 8,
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
        collateral_token: Address,
        debt_token: Address,
        asset: Symbol,
        use_stellar_asset: bool,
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
            collateral_token,
            debt_token,
            asset,
            use_stellar_asset,
            is_guarded,
            ltv_bps,
            liq_threshold_bps,
            liq_bonus_bps,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::BadDebt, &0i128);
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

    pub fn get_bad_debt(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::BadDebt)
            .unwrap_or(0)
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
        let key = DataKey::Position(user);
        match env.storage().persistent().get::<_, Position>(&key) {
            Some(pos) => pos,
            None => Position {
                collateral_1e7: 0,
                debt_usd_1e7: 0,
            },
        }
    }

    pub fn deposit_collateral(
        env: Env,
        user: Address,
        amount_1e7: i128,
    ) -> Result<Position, VaultError> {
        user.require_auth();
        if amount_1e7 < MIN_AMOUNT {
            return Err(VaultError::AmountTooSmall);
        }
        let cfg = Self::get_config(env.clone());
        let mut pos = Self::get_position(env.clone(), user.clone());
        pos.collateral_1e7 = pos
            .collateral_1e7
            .checked_add(amount_1e7)
            .ok_or(VaultError::InvalidAmount)?;

        TokenClient::new(&env, &cfg.collateral_token).transfer(
            &user,
            &env.current_contract_address(),
            &amount_1e7,
        );
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    pub fn borrow(
        env: Env,
        user: Address,
        usd_amount_1e7: i128,
    ) -> Result<Position, VaultError> {
        user.require_auth();
        if usd_amount_1e7 < MIN_AMOUNT {
            return Err(VaultError::AmountTooSmall);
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

        let debt_client = TokenClient::new(&env, &cfg.debt_token);
        let vault_addr = env.current_contract_address();
        if debt_client.balance(&vault_addr) < usd_amount_1e7 {
            return Err(VaultError::InsufficientLiquidity);
        }

        pos.debt_usd_1e7 = new_debt;
        debt_client.transfer(&vault_addr, &user, &usd_amount_1e7);
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    /// Oracle-independent debt repayment so users can always repay during an oracle pause.
    pub fn repay(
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
        if pos.debt_usd_1e7 <= 0 {
            return Err(VaultError::NoDebt);
        }
        let actual_repay = usd_amount_1e7.min(pos.debt_usd_1e7);
        if actual_repay < MIN_AMOUNT && actual_repay < pos.debt_usd_1e7 {
            return Err(VaultError::AmountTooSmall);
        }

        TokenClient::new(&env, &cfg.debt_token).transfer(
            &user,
            &env.current_contract_address(),
            &actual_repay,
        );
        pos.debt_usd_1e7 -= actual_repay;
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    /// Oracle-independent when debt == 0 (safe exit); requires SEP-40 price & LTV check when debt > 0.
    pub fn withdraw_collateral(
        env: Env,
        user: Address,
        amount_1e7: i128,
    ) -> Result<Position, VaultError> {
        user.require_auth();
        if amount_1e7 <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::get_config(env.clone());
        let mut pos = Self::get_position(env.clone(), user.clone());
        if amount_1e7 > pos.collateral_1e7 {
            return Err(VaultError::InsufficientCollateral);
        }
        if amount_1e7 < MIN_AMOUNT && amount_1e7 < pos.collateral_1e7 {
            return Err(VaultError::AmountTooSmall);
        }

        let remaining_col = pos.collateral_1e7 - amount_1e7;
        if pos.debt_usd_1e7 > 0 {
            let (price_1e14, _) = read_sep40_price(&env, &cfg)?;
            let rem_usd_1e7 = collateral_value_usd_1e7(remaining_col, price_1e14)?;
            let max_borrow_after = rem_usd_1e7
                .checked_mul(cfg.ltv_bps as i128)
                .ok_or(VaultError::InvalidAmount)?
                / BPS_DENOM;
            if pos.debt_usd_1e7 > max_borrow_after {
                return Err(VaultError::ExceedsLtv);
            }
        }

        pos.collateral_1e7 = remaining_col;
        TokenClient::new(&env, &cfg.collateral_token).transfer(
            &env.current_contract_address(),
            &user,
            &amount_1e7,
        );
        save_position(&env, &user, &pos);
        Ok(pos)
    }

    pub fn liquidate(
        env: Env,
        liquidator: Address,
        borrower: Address,
        repay_amt_1e7: i128,
    ) -> Result<LiquidationResult, VaultError> {
        liquidator.require_auth();
        if repay_amt_1e7 <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::get_config(env.clone());
        let mut pos = Self::get_position(env.clone(), borrower.clone());
        if pos.debt_usd_1e7 <= 0 {
            return Err(VaultError::NoDebt);
        }

        let actual_repay = repay_amt_1e7.min(pos.debt_usd_1e7);
        if actual_repay < MIN_AMOUNT && actual_repay < pos.debt_usd_1e7 {
            return Err(VaultError::AmountTooSmall);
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

        // Round seizure UP (protocol-favorable) with overflow checks and reject dust zero-seize.
        let bonus_factor = BPS_DENOM
            .checked_add(cfg.liq_bonus_bps as i128)
            .ok_or(VaultError::InvalidAmount)?;
        let seize_usd_1e7 = mul_ceil_div(actual_repay, bonus_factor, BPS_DENOM)?;
        let raw_seized_collateral = mul_ceil_div(seize_usd_1e7, PRICE_SCALE_1E14, price_1e14)?;
        if raw_seized_collateral <= 0 {
            return Err(VaultError::AmountTooSmall);
        }

        let seized_collateral_1e7 = raw_seized_collateral.min(pos.collateral_1e7);
        let vault_addr = env.current_contract_address();

        TokenClient::new(&env, &cfg.debt_token).transfer(&liquidator, &vault_addr, &actual_repay);
        if seized_collateral_1e7 > 0 {
            TokenClient::new(&env, &cfg.collateral_token).transfer(
                &vault_addr,
                &liquidator,
                &seized_collateral_1e7,
            );
        }

        pos.debt_usd_1e7 -= actual_repay;
        pos.collateral_1e7 -= seized_collateral_1e7;

        let mut bad_debt_usd_1e7 = 0i128;
        if pos.collateral_1e7 == 0 && pos.debt_usd_1e7 > 0 {
            bad_debt_usd_1e7 = pos.debt_usd_1e7;
            pos.debt_usd_1e7 = 0;
            let prev_bd = Self::get_bad_debt(env.clone());
            let next_bd = prev_bd
                .checked_add(bad_debt_usd_1e7)
                .ok_or(VaultError::InvalidAmount)?;
            env.storage().instance().set(&DataKey::BadDebt, &next_bd);
        }

        save_position(&env, &borrower, &pos);

        Ok(LiquidationResult {
            borrower,
            repaid_debt_usd_1e7: actual_repay,
            seized_collateral_1e7,
            bad_debt_usd_1e7,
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
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn read_sep40_price(env: &Env, cfg: &VaultConfig) -> Result<(i128, u64), VaultError> {
    let client = Sep40OracleClient::new(env, &cfg.oracle);
    let query = if cfg.use_stellar_asset {
        Sep40Asset::Stellar(cfg.collateral_token.clone())
    } else {
        Sep40Asset::Other(cfg.asset.clone())
    };
    let data = match client.try_lastprice(&query) {
        Ok(Ok(Some(d))) => d,
        _ => return Err(VaultError::OracleUnavailable),
    };
    if data.price <= 0 {
        return Err(VaultError::OracleUnavailable);
    }
    Ok((data.price, data.timestamp))
}

pub(crate) fn collateral_value_usd_1e7(collateral_1e7: i128, price_1e14: i128) -> Result<i128, VaultError> {
    if collateral_1e7 < 0 || price_1e14 <= 0 {
        return Err(VaultError::OracleUnavailable);
    }
    let prod = collateral_1e7
        .checked_mul(price_1e14)
        .ok_or(VaultError::InvalidAmount)?;
    Ok(prod / PRICE_SCALE_1E14)
}

pub(crate) fn mul_ceil_div(a: i128, b: i128, denom: i128) -> Result<i128, VaultError> {
    if a < 0 || b < 0 || denom <= 0 {
        return Err(VaultError::InvalidAmount);
    }
    if a == 0 || b == 0 {
        return Ok(0);
    }
    let num = a.checked_mul(b).ok_or(VaultError::InvalidAmount)?;
    let adjusted = num
        .checked_add(denom - 1)
        .ok_or(VaultError::InvalidAmount)?;
    Ok(adjusted / denom)
}
