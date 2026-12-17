//! Oracle-guarded Pari-Mutuel Binary Prediction Market staked in real XLM SAC.
#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype,
    token::Client as TokenClient, Address, Env, Symbol,
};

pub const MIN_BET: i128 = 10_000_000; // 1 XLM at 7 decimals
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;
const MAX_SAFE_TTL: u32 = 3_000_000; // < Protocol 30 max_entry_ttl (3,110,400)
const CLAIM_GRACE_SECS: u64 = 30 * 86_400; // 30 days post-window TTL buffer

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub price: i128,
    pub decimals: u32,
    pub timestamp: u64,
    pub sources_used: u32,
}

#[contractclient(name = "PriceGuardClient")]
pub trait PriceGuard {
    fn guarded_price_since(env: Env, asset: Symbol, min_ts: u64) -> GuardedPrice;
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Side {
    Up = 1,
    Down = 2,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MarketStatus {
    Open = 0,
    SettledUp = 1,
    SettledDown = 2,
    Voided = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    NextId,
    Market(u32),
    Position(u32, Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketConfig {
    pub owner: Address,
    pub guard: Address,
    pub asset_token: Address,
    pub min_horizon: u64,
    pub settlement_window: u64,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub id: u32,
    pub creator: Address,
    pub asset: Symbol,
    pub strike: i128,
    pub betting_close_ts: u64,
    pub expiry_ts: u64,
    pub settlement_window: u64,
    pub status: MarketStatus,
    pub pool_up: i128,
    pub pool_down: i128,
    pub settle_price: i128,
    pub settle_ts: u64,
    pub claimed_winning_stake: i128,
    pub total_paid_out: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BetPosition {
    pub up_stake: i128,
    pub down_stake: i128,
    pub claimed: bool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MarketError {
    InvalidParams = 1,
    MarketNotFound = 2,
    BettingClosed = 3,
    BetTooSmall = 4,
    AlreadyFinal = 5,
    TooEarly = 6,
    WindowClosed = 7,
    WindowStillOpen = 8,
    GuardRejected = 9,
    NothingToClaim = 10,
    AlreadyClaimed = 11,
    Overflow = 12,
    MarketNotFinal = 13,
}

#[contract]
pub struct BinaryMarketContract;

#[contractimpl]
impl BinaryMarketContract {
    pub fn __constructor(
        env: Env,
        owner: Address,
        guard: Address,
        asset_token: Address,
        min_horizon: u64,
        settlement_window: u64,
        fee_bps: u32,
    ) {
        assert!(
            min_horizon > 0 && settlement_window > 0 && fee_bps == 0,
            "invalid market config"
        );
        let cfg = MarketConfig {
            owner,
            guard,
            asset_token,
            min_horizon,
            settlement_window,
            fee_bps,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::NextId, &1u32);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn get_config(env: Env) -> MarketConfig {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .expect("market not initialized")
    }

    pub fn market_count(env: Env) -> u32 {
        let next: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1);
        next.saturating_sub(1)
    }

    pub fn get_market(env: Env, id: u32) -> Result<Market, MarketError> {
        env.storage()
            .persistent()
            .get(&DataKey::Market(id))
            .ok_or(MarketError::MarketNotFound)
    }

    pub fn get_position(env: Env, id: u32, user: Address) -> BetPosition {
        env.storage()
            .persistent()
            .get(&DataKey::Position(id, user))
            .unwrap_or(BetPosition {
                up_stake: 0,
                down_stake: 0,
                claimed: false,
            })
    }

    pub fn create_market(
        env: Env,
        creator: Address,
        asset: Symbol,
        strike: i128,
        betting_close_ts: u64,
        expiry_ts: u64,
    ) -> Result<u32, MarketError> {
        creator.require_auth();
        let cfg = Self::get_config(env.clone());
        let now = env.ledger().timestamp();

        if strike <= 0
            || betting_close_ts <= now
            || expiry_ts <= betting_close_ts
            || expiry_ts.saturating_sub(now) < cfg.min_horizon
        {
            return Err(MarketError::InvalidParams);
        }

        let id: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1);
        let next_id = id.checked_add(1).ok_or(MarketError::Overflow)?;
        env.storage().instance().set(&DataKey::NextId, &next_id);

        let market = Market {
            id,
            creator,
            asset,
            strike,
            betting_close_ts,
            expiry_ts,
            settlement_window: cfg.settlement_window,
            status: MarketStatus::Open,
            pool_up: 0,
            pool_down: 0,
            settle_price: 0,
            settle_ts: 0,
            claimed_winning_stake: 0,
            total_paid_out: 0,
        };
        save_market(&env, &market);
        Ok(id)
    }

    pub fn bet(
        env: Env,
        user: Address,
        id: u32,
        side: Side,
        amount: i128,
    ) -> Result<BetPosition, MarketError> {
        user.require_auth();
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(MarketError::AlreadyFinal);
        }
        let now = env.ledger().timestamp();
        if now >= m.betting_close_ts {
            return Err(MarketError::BettingClosed);
        }
        if amount < MIN_BET {
            return Err(MarketError::BetTooSmall);
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        match side {
            Side::Up => {
                m.pool_up = m.pool_up.checked_add(amount).ok_or(MarketError::Overflow)?;
                pos.up_stake = pos
                    .up_stake
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
            }
            Side::Down => {
                m.pool_down = m
                    .pool_down
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
                pos.down_stake = pos
                    .down_stake
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
            }
        }

        TokenClient::new(&env, &cfg.asset_token).transfer(
            &user,
            &env.current_contract_address(),
            &amount,
        );
        save_market(&env, &m);
        save_position(&env, &m, &user, &pos);
        Ok(pos)
    }

    /// Permissionless settlement reading `m.expiry_ts` directly from market storage.
    pub fn settle(env: Env, id: u32) -> Result<Market, MarketError> {
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(MarketError::AlreadyFinal);
        }

        let now = env.ledger().timestamp();
        if now < m.expiry_ts {
            return Err(MarketError::TooEarly);
        }
        let window_end = m
            .expiry_ts
            .checked_add(m.settlement_window)
            .ok_or(MarketError::Overflow)?;
        if now > window_end {
            return Err(MarketError::WindowClosed);
        }

        // Always pass stored m.expiry_ts — never caller-supplied min_ts.
        let q = match PriceGuardClient::new(&env, &cfg.guard)
            .try_guarded_price_since(&m.asset, &m.expiry_ts)
        {
            Ok(Ok(val)) => val,
            _ => return Err(MarketError::GuardRejected),
        };
        if q.price <= 0 || q.timestamp < m.expiry_ts {
            return Err(MarketError::GuardRejected);
        }

        m.settle_price = q.price;
        m.settle_ts = q.timestamp;
        m.status = if q.price == m.strike {
            MarketStatus::Voided
        } else if q.price > m.strike {
            if m.pool_up == 0 {
                MarketStatus::Voided
            } else {
                MarketStatus::SettledUp
            }
        } else if m.pool_down == 0 {
            MarketStatus::Voided
        } else {
            MarketStatus::SettledDown
        };

        save_market(&env, &m);
        Ok(m)
    }

    pub fn void_expired(env: Env, id: u32) -> Result<Market, MarketError> {
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(MarketError::AlreadyFinal);
        }
        let now = env.ledger().timestamp();
        let window_end = m
            .expiry_ts
            .checked_add(m.settlement_window)
            .ok_or(MarketError::Overflow)?;
        if now <= window_end {
            return Err(MarketError::WindowStillOpen);
        }
        m.status = MarketStatus::Voided;
        save_market(&env, &m);
        Ok(m)
    }

    pub fn claim(env: Env, user: Address, id: u32) -> Result<i128, MarketError> {
        user.require_auth();
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status == MarketStatus::Open {
            return Err(MarketError::MarketNotFinal);
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        if pos.claimed {
            return Err(MarketError::AlreadyClaimed);
        }

        let (pool_up, pool_down) = (m.pool_up, m.pool_down);
        let total_pool = pool_up
            .checked_add(pool_down)
            .ok_or(MarketError::Overflow)?;

        let payout = match m.status {
            MarketStatus::Voided => pos
                .up_stake
                .checked_add(pos.down_stake)
                .ok_or(MarketError::Overflow)?,
            MarketStatus::SettledUp => compute_winner_payout(&mut m, pos.up_stake, pool_up, total_pool)?,
            MarketStatus::SettledDown => {
                compute_winner_payout(&mut m, pos.down_stake, pool_down, total_pool)?
            }
            MarketStatus::Open => return Err(MarketError::MarketNotFinal),
        };

        if payout <= 0 {
            return Err(MarketError::NothingToClaim);
        }

        pos.claimed = true;
        TokenClient::new(&env, &cfg.asset_token).transfer(
            &env.current_contract_address(),
            &user,
            &payout,
        );
        save_market(&env, &m);
        save_position(&env, &m, &user, &pos);
        Ok(payout)
    }
}

pub(crate) fn compute_winner_payout(
    m: &mut Market,
    user_win_stake: i128,
    winning_pool: i128,
    total_pool: i128,
) -> Result<i128, MarketError> {
    if user_win_stake <= 0 || winning_pool <= 0 {
        return Err(MarketError::NothingToClaim);
    }
    let next_claimed = m
        .claimed_winning_stake
        .checked_add(user_win_stake)
        .ok_or(MarketError::Overflow)?;

    let payout = if next_claimed == winning_pool {
        total_pool
            .checked_sub(m.total_paid_out)
            .ok_or(MarketError::Overflow)?
    } else {
        let num = user_win_stake
            .checked_mul(total_pool)
            .ok_or(MarketError::Overflow)?;
        num / winning_pool
    };

    m.claimed_winning_stake = next_claimed;
    m.total_paid_out = m
        .total_paid_out
        .checked_add(payout)
        .ok_or(MarketError::Overflow)?;
    Ok(payout)
}

fn target_ttl_ledgers(env: &Env, m: &Market) -> u32 {
    let now = env.ledger().timestamp();
    let keep_until = m
        .expiry_ts
        .saturating_add(m.settlement_window)
        .saturating_add(CLAIM_GRACE_SECS);
    let secs = keep_until.saturating_sub(now);
    let ledgers = (secs / 5) as u32;
    ledgers.clamp(TTL_EXTEND_TO, MAX_SAFE_TTL)
}

fn save_market(env: &Env, m: &Market) {
    let key = DataKey::Market(m.id);
    let extend_to = target_ttl_ledgers(env, m);
    env.storage().persistent().set(&key, m);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD.min(extend_to), extend_to);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn save_position(env: &Env, m: &Market, user: &Address, pos: &BetPosition) {
    let key = DataKey::Position(m.id, user.clone());
    let extend_to = target_ttl_ledgers(env, m);
    env.storage().persistent().set(&key, pos);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD.min(extend_to), extend_to);
}
