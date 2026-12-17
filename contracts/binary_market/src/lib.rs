//! Oracle-guarded Two-Step Pari-Mutuel Binary Market (Bet -> Lock Strike -> Settle / Void -> Claim) in real XLM SAC.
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
const CLAIM_GRACE_SECS: u64 = 30 * 86_400;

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
    Locked = 1,
    SettledUp = 2,
    SettledDown = 3,
    Voided = 4,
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
    pub default_duration: u64,
    pub default_lock_window: u64,
    pub default_settle_window: u64,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub id: u32,
    pub creator: Address,
    pub asset: Symbol,
    pub betting_close_ts: u64,
    pub duration: u64,
    pub lock_window: u64,
    pub settle_window: u64,
    pub lock_deadline: u64,
    pub strike: i128,
    pub strike_locked_ts: u64,
    pub strike_oracle_ts: u64,
    pub expiry_ts: u64,
    pub settle_deadline: u64,
    pub status: MarketStatus,
    pub pool_up: i128,
    pub pool_down: i128,
    pub settle_price: i128,
    pub settle_ts: u64,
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
    AlreadyLocked = 14,
    StrikeNotLocked = 15,
}

#[contract]
pub struct BinaryMarketContract;

#[contractimpl]
impl BinaryMarketContract {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        owner: Address,
        guard: Address,
        asset_token: Address,
        default_duration: u64,
        default_lock_window: u64,
        default_settle_window: u64,
        fee_bps: u32,
    ) {
        assert!(
            default_duration > 0
                && default_lock_window > 0
                && default_settle_window > 0
                && fee_bps == 0,
            "invalid market config"
        );
        let cfg = MarketConfig {
            owner,
            guard,
            asset_token,
            default_duration,
            default_lock_window,
            default_settle_window,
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

    /// Creates a pari-mutuel market with blind betting until `betting_close_ts`.
    /// Passing `0` for `duration`, `lock_window`, or `settle_window` uses the contract default.
    /// All chosen window values are stored immutably on the market at creation.
    pub fn create_market(
        env: Env,
        creator: Address,
        asset: Symbol,
        betting_close_ts: u64,
        duration: u64,
        lock_window: u64,
        settle_window: u64,
    ) -> Result<u32, MarketError> {
        creator.require_auth();
        let cfg = Self::get_config(env.clone());
        let now = env.ledger().timestamp();

        let dur = if duration == 0 {
            cfg.default_duration
        } else {
            duration
        };
        let lwin = if lock_window == 0 {
            cfg.default_lock_window
        } else {
            lock_window
        };
        let swin = if settle_window == 0 {
            cfg.default_settle_window
        } else {
            settle_window
        };

        if betting_close_ts <= now || dur == 0 || lwin == 0 || swin == 0 {
            return Err(MarketError::InvalidParams);
        }
        let lock_deadline = betting_close_ts
            .checked_add(lwin)
            .ok_or(MarketError::Overflow)?;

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
            betting_close_ts,
            duration: dur,
            lock_window: lwin,
            settle_window: swin,
            lock_deadline,
            strike: 0,
            strike_locked_ts: 0,
            strike_oracle_ts: 0,
            expiry_ts: 0,
            settle_deadline: 0,
            status: MarketStatus::Open,
            pool_up: 0,
            pool_down: 0,
            settle_price: 0,
            settle_ts: 0,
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
        match m.status {
            MarketStatus::Open => {}
            MarketStatus::Locked => return Err(MarketError::AlreadyLocked),
            MarketStatus::SettledUp | MarketStatus::SettledDown | MarketStatus::Voided => {
                return Err(MarketError::AlreadyFinal)
            }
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

    /// Permissionless strike lock once `betting_close_ts <= now <= lock_deadline`.
    /// Requires all quorum oracle timestamps strictly greater (`>`) than `m.betting_close_ts`
    /// by passing `min_ts = m.betting_close_ts + 1` to `guarded_price_since`.
    /// Starts the round clock: `expiry_ts = now + m.duration`.
    pub fn lock_strike(env: Env, id: u32) -> Result<Market, MarketError> {
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        match m.status {
            MarketStatus::Open => {}
            MarketStatus::Locked => return Err(MarketError::AlreadyLocked),
            MarketStatus::SettledUp | MarketStatus::SettledDown | MarketStatus::Voided => {
                return Err(MarketError::AlreadyFinal)
            }
        }

        let now = env.ledger().timestamp();
        if now < m.betting_close_ts {
            return Err(MarketError::TooEarly);
        }
        if now > m.lock_deadline {
            return Err(MarketError::WindowClosed);
        }

        let strict_min_ts = m
            .betting_close_ts
            .checked_add(1)
            .ok_or(MarketError::Overflow)?;
        let q = match PriceGuardClient::new(&env, &cfg.guard)
            .try_guarded_price_since(&m.asset, &strict_min_ts)
        {
            Ok(Ok(val)) => val,
            _ => return Err(MarketError::GuardRejected),
        };
        if q.price <= 0 || q.timestamp <= m.betting_close_ts {
            return Err(MarketError::GuardRejected);
        }

        let expiry_ts = now.checked_add(m.duration).ok_or(MarketError::Overflow)?;
        let settle_deadline = expiry_ts
            .checked_add(m.settle_window)
            .ok_or(MarketError::Overflow)?;

        m.strike = q.price;
        m.strike_locked_ts = now;
        m.strike_oracle_ts = q.timestamp;
        m.expiry_ts = expiry_ts;
        m.settle_deadline = settle_deadline;
        m.status = MarketStatus::Locked;

        save_market(&env, &m);
        Ok(m)
    }

    /// Permissionless settlement once `expiry_ts <= now <= settle_deadline`.
    /// Requires all quorum oracle timestamps strictly greater (`>`) than `m.expiry_ts`
    /// by passing `min_ts = m.expiry_ts + 1` to `guarded_price_since`.
    pub fn settle(env: Env, id: u32) -> Result<Market, MarketError> {
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        match m.status {
            MarketStatus::Open => return Err(MarketError::StrikeNotLocked),
            MarketStatus::Locked => {}
            MarketStatus::SettledUp | MarketStatus::SettledDown | MarketStatus::Voided => {
                return Err(MarketError::AlreadyFinal)
            }
        }

        let now = env.ledger().timestamp();
        if now < m.expiry_ts {
            return Err(MarketError::TooEarly);
        }
        if now > m.settle_deadline {
            return Err(MarketError::WindowClosed);
        }

        let strict_min_ts = m.expiry_ts.checked_add(1).ok_or(MarketError::Overflow)?;
        let q = match PriceGuardClient::new(&env, &cfg.guard)
            .try_guarded_price_since(&m.asset, &strict_min_ts)
        {
            Ok(Ok(val)) => val,
            _ => return Err(MarketError::GuardRejected),
        };
        if q.price <= 0 || q.timestamp <= m.expiry_ts {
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

    pub fn void_unlocked(env: Env, id: u32) -> Result<Market, MarketError> {
        let mut m = Self::get_market(env.clone(), id)?;
        match m.status {
            MarketStatus::Open => {}
            MarketStatus::Locked => return Err(MarketError::AlreadyLocked),
            MarketStatus::SettledUp | MarketStatus::SettledDown | MarketStatus::Voided => {
                return Err(MarketError::AlreadyFinal)
            }
        }
        let now = env.ledger().timestamp();
        if now <= m.lock_deadline {
            return Err(MarketError::WindowStillOpen);
        }
        m.status = MarketStatus::Voided;
        save_market(&env, &m);
        Ok(m)
    }

    pub fn void_unsettled(env: Env, id: u32) -> Result<Market, MarketError> {
        let mut m = Self::get_market(env.clone(), id)?;
        match m.status {
            MarketStatus::Open => return Err(MarketError::StrikeNotLocked),
            MarketStatus::Locked => {}
            MarketStatus::SettledUp | MarketStatus::SettledDown | MarketStatus::Voided => {
                return Err(MarketError::AlreadyFinal)
            }
        }
        let now = env.ledger().timestamp();
        if now <= m.settle_deadline {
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
        if matches!(m.status, MarketStatus::Open | MarketStatus::Locked) {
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
            MarketStatus::SettledUp => {
                compute_winner_payout_floor(&mut m, pos.up_stake, pool_up, total_pool)?
            }
            MarketStatus::SettledDown => {
                compute_winner_payout_floor(&mut m, pos.down_stake, pool_down, total_pool)?
            }
            MarketStatus::Open | MarketStatus::Locked => return Err(MarketError::MarketNotFinal),
        };

        if payout <= 0 {
            return Err(MarketError::NothingToClaim);
        }
        if m.status == MarketStatus::Voided {
            m.total_paid_out = m
                .total_paid_out
                .checked_add(payout)
                .ok_or(MarketError::Overflow)?;
        }
        if m.total_paid_out > total_pool {
            return Err(MarketError::Overflow);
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

/// Deterministic checked floor share: `floor(stake * total_pool / winning_pool)`.
/// Any integer division remainder stays in the contract rather than being swept to one winner.
pub(crate) fn compute_winner_payout_floor(
    m: &mut Market,
    user_win_stake: i128,
    winning_pool: i128,
    total_pool: i128,
) -> Result<i128, MarketError> {
    if user_win_stake <= 0 || winning_pool <= 0 {
        return Err(MarketError::NothingToClaim);
    }
    let num = user_win_stake
        .checked_mul(total_pool)
        .ok_or(MarketError::Overflow)?;
    let payout = num / winning_pool;
    m.total_paid_out = m
        .total_paid_out
        .checked_add(payout)
        .ok_or(MarketError::Overflow)?;
    Ok(payout)
}

fn target_ttl_ledgers(env: &Env, m: &Market) -> u32 {
    let now = env.ledger().timestamp();
    let base_end = if m.settle_deadline > 0 {
        m.settle_deadline
    } else {
        m.lock_deadline
            .saturating_add(m.duration)
            .saturating_add(m.settle_window)
    };
    let keep_until = base_end.saturating_add(CLAIM_GRACE_SECS);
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
