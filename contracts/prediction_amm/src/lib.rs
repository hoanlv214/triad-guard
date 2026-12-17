//! Oracle-guarded Conditional Token Split/Merge + FPMM (x*y=k) Prediction Market AMM on Stellar.
#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype,
    token::Client as TokenClient, Address, Env, Symbol,
};

pub const MIN_AMOUNT: i128 = 10_000_000; // 1 XLM at 7 decimals
const FEE_SCALE: i128 = 1_000_000_000_000; // 1e12 accumulator scale
const BPS_DENOM: i128 = 10_000;
const MAX_FEE_BPS: u32 = 500; // 5% hard cap
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;
const MAX_SAFE_TTL: u32 = 3_000_000;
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
pub struct AmmConfig {
    pub owner: Address,
    pub guard: Address,
    pub asset_token: Address,
    pub min_horizon: u64,
    pub settlement_window: u64,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AmmMarket {
    pub id: u32,
    pub creator: Address,
    pub asset: Symbol,
    pub strike: i128,
    pub betting_close_ts: u64,
    pub expiry_ts: u64,
    pub settlement_window: u64,
    pub status: MarketStatus,
    pub reserve_up: i128,
    pub reserve_down: i128,
    pub total_lp_shares: i128,
    pub collateral_xlm: i128,
    pub acc_fee_per_lp: i128,
    pub accumulated_fees_xlm: i128,
    pub volume_xlm: i128,
    pub settle_price: i128,
    pub settle_ts: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UserPosition {
    pub up_shares: i128,
    pub down_shares: i128,
    pub lp_shares: i128,
    pub fee_debt: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AmmError {
    InvalidParams = 1,
    MarketNotFound = 2,
    BettingClosed = 3,
    AmountTooSmall = 4,
    AlreadyFinal = 5,
    TooEarly = 6,
    WindowClosed = 7,
    WindowStillOpen = 8,
    GuardRejected = 9,
    NothingToClaim = 10,
    InsufficientShares = 11,
    InsufficientLiquidity = 12,
    SlippageExceeded = 13,
    Overflow = 14,
    MarketNotFinal = 15,
}

pub(crate) fn isqrt_floor_u128(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = 1u128 << ((128 - n.leading_zeros()).div_ceil(2));
    loop {
        let y = (x + n / x) >> 1;
        if y >= x {
            return x;
        }
        x = y;
    }
}

pub(crate) fn isqrt_ceil_u128(n: u128) -> u128 {
    let r = isqrt_floor_u128(n);
    if r * r < n {
        r + 1
    } else {
        r
    }
}

pub(crate) fn mul_div_floor(a: i128, b: i128, d: i128) -> Result<i128, AmmError> {
    if a < 0 || b < 0 || d <= 0 {
        return Err(AmmError::InvalidParams);
    }
    let prod = (a as u128).checked_mul(b as u128).ok_or(AmmError::Overflow)?;
    let q = prod / (d as u128);
    i128::try_from(q).map_err(|_| AmmError::Overflow)
}

pub(crate) fn mul_div_ceil(a: i128, b: i128, d: i128) -> Result<i128, AmmError> {
    if a < 0 || b < 0 || d <= 0 {
        return Err(AmmError::InvalidParams);
    }
    let prod = (a as u128).checked_mul(b as u128).ok_or(AmmError::Overflow)?;
    let du = d as u128;
    let q = if prod == 0 { 0 } else { (prod - 1) / du + 1 };
    i128::try_from(q).map_err(|_| AmmError::Overflow)
}

/// FPMM buy: swaps `net_in` opposite shares into `reserve_opp`, returning `(shares_out, new_r_side, new_r_opp)`.
pub(crate) fn calc_buy_shares(
    r_side: i128,
    r_opp: i128,
    net_in: i128,
) -> Result<(i128, i128, i128), AmmError> {
    if r_side <= 0 || r_opp <= 0 || net_in <= 0 {
        return Err(AmmError::InsufficientLiquidity);
    }
    let new_r_opp = r_opp.checked_add(net_in).ok_or(AmmError::Overflow)?;
    let new_r_side = mul_div_ceil(r_side, r_opp, new_r_opp)?;
    if new_r_side <= 0 || new_r_side >= r_side {
        return Err(AmmError::InsufficientLiquidity);
    }
    let swapped = r_side.checked_sub(new_r_side).ok_or(AmmError::Overflow)?;
    let shares_out = net_in.checked_add(swapped).ok_or(AmmError::Overflow)?;
    Ok((shares_out, new_r_side, new_r_opp))
}

/// FPMM sell: solves exact quadratic so `(r_side + S - g)(r_opp - g) >= r_side * r_opp`,
/// returning `(gross_xlm_out, new_r_side, new_r_opp)`.
pub(crate) fn calc_sell_gross_xlm(
    r_side: i128,
    r_opp: i128,
    shares_in: i128,
) -> Result<(i128, i128, i128), AmmError> {
    if r_side <= 0 || r_opp <= 0 || shares_in <= 0 {
        return Err(AmmError::InsufficientLiquidity);
    }
    let ru = r_side as u128;
    let ro = r_opp as u128;
    let s = shares_in as u128;

    let b = ru
        .checked_add(ro)
        .and_then(|v| v.checked_add(s))
        .ok_or(AmmError::Overflow)?;
    let b_sq = b.checked_mul(b).ok_or(AmmError::Overflow)?;
    let four_s_ro = 4u128
        .checked_mul(s)
        .and_then(|v| v.checked_mul(ro))
        .ok_or(AmmError::Overflow)?;
    if b_sq < four_s_ro {
        return Err(AmmError::Overflow);
    }
    let sqrt_d = isqrt_ceil_u128(b_sq - four_s_ro);
    if b <= sqrt_d {
        return Err(AmmError::InsufficientLiquidity);
    }
    let g_u128 = (b - sqrt_d) / 2;
    let g = i128::try_from(g_u128).map_err(|_| AmmError::Overflow)?;
    if g <= 0 || g >= r_opp {
        return Err(AmmError::InsufficientLiquidity);
    }
    let new_r_side = r_side
        .checked_add(shares_in)
        .and_then(|v| v.checked_sub(g))
        .ok_or(AmmError::Overflow)?;
    let new_r_opp = r_opp.checked_sub(g).ok_or(AmmError::Overflow)?;
    Ok((g, new_r_side, new_r_opp))
}

#[contract]
pub struct PredictionAmmContract;

#[contractimpl]
impl PredictionAmmContract {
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
            min_horizon > 0 && settlement_window > 0 && fee_bps <= MAX_FEE_BPS,
            "invalid amm config"
        );
        let cfg = AmmConfig {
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

    pub fn get_config(env: Env) -> AmmConfig {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .expect("amm not initialized")
    }

    pub fn market_count(env: Env) -> u32 {
        let next: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1);
        next.saturating_sub(1)
    }

    pub fn get_market(env: Env, id: u32) -> Result<AmmMarket, AmmError> {
        env.storage()
            .persistent()
            .get(&DataKey::Market(id))
            .ok_or(AmmError::MarketNotFound)
    }

    pub fn get_position(env: Env, id: u32, user: Address) -> UserPosition {
        env.storage()
            .persistent()
            .get(&DataKey::Position(id, user))
            .unwrap_or(UserPosition {
                up_shares: 0,
                down_shares: 0,
                lp_shares: 0,
                fee_debt: 0,
            })
    }

    pub fn create_market(
        env: Env,
        creator: Address,
        asset: Symbol,
        strike: i128,
        betting_close_ts: u64,
        expiry_ts: u64,
        initial_liquidity_xlm: i128,
    ) -> Result<u32, AmmError> {
        creator.require_auth();
        let cfg = Self::get_config(env.clone());
        let now = env.ledger().timestamp();

        if strike <= 0
            || betting_close_ts <= now
            || expiry_ts <= betting_close_ts
            || expiry_ts.saturating_sub(now) < cfg.min_horizon
        {
            return Err(AmmError::InvalidParams);
        }
        if initial_liquidity_xlm < 0
            || (initial_liquidity_xlm > 0 && initial_liquidity_xlm < MIN_AMOUNT)
        {
            return Err(AmmError::AmountTooSmall);
        }

        let id: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1);
        let next_id = id.checked_add(1).ok_or(AmmError::Overflow)?;
        env.storage().instance().set(&DataKey::NextId, &next_id);

        let mut market = AmmMarket {
            id,
            creator: creator.clone(),
            asset,
            strike,
            betting_close_ts,
            expiry_ts,
            settlement_window: cfg.settlement_window,
            status: MarketStatus::Open,
            reserve_up: 0,
            reserve_down: 0,
            total_lp_shares: 0,
            collateral_xlm: 0,
            acc_fee_per_lp: 0,
            accumulated_fees_xlm: 0,
            volume_xlm: 0,
            settle_price: 0,
            settle_ts: 0,
        };

        if initial_liquidity_xlm >= MIN_AMOUNT {
            market.reserve_up = initial_liquidity_xlm;
            market.reserve_down = initial_liquidity_xlm;
            market.total_lp_shares = initial_liquidity_xlm;
            market.collateral_xlm = initial_liquidity_xlm;

            let pos = UserPosition {
                up_shares: 0,
                down_shares: 0,
                lp_shares: initial_liquidity_xlm,
                fee_debt: 0,
            };
            TokenClient::new(&env, &cfg.asset_token).transfer(
                &creator,
                &env.current_contract_address(),
                &initial_liquidity_xlm,
            );
            save_position(&env, &market, &creator, &pos);
        }

        save_market(&env, &market);
        Ok(id)
    }

    pub fn add_liquidity(
        env: Env,
        lp: Address,
        id: u32,
        xlm_amount: i128,
    ) -> Result<UserPosition, AmmError> {
        lp.require_auth();
        if xlm_amount < MIN_AMOUNT {
            return Err(AmmError::AmountTooSmall);
        }
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }
        if env.ledger().timestamp() >= m.betting_close_ts {
            return Err(AmmError::BettingClosed);
        }

        let mut pos = Self::get_position(env.clone(), id, lp.clone());
        let mut pending_fee = 0i128;
        if pos.lp_shares > 0 {
            let entitled = mul_div_floor(pos.lp_shares, m.acc_fee_per_lp, FEE_SCALE)?;
            pending_fee = entitled.saturating_sub(pos.fee_debt);
            if pending_fee > m.accumulated_fees_xlm {
                pending_fee = m.accumulated_fees_xlm;
            }
            m.accumulated_fees_xlm = m
                .accumulated_fees_xlm
                .checked_sub(pending_fee)
                .ok_or(AmmError::Overflow)?;
        }

        if m.total_lp_shares == 0 {
            m.reserve_up = xlm_amount;
            m.reserve_down = xlm_amount;
            m.total_lp_shares = xlm_amount;
            m.collateral_xlm = m
                .collateral_xlm
                .checked_add(xlm_amount)
                .ok_or(AmmError::Overflow)?;
            pos.lp_shares = xlm_amount;
        } else {
            let max_r = m.reserve_up.max(m.reserve_down);
            if max_r <= 0 {
                return Err(AmmError::InsufficientLiquidity);
            }
            let add_u = mul_div_floor(xlm_amount, m.reserve_up, max_r)?;
            let add_d = mul_div_floor(xlm_amount, m.reserve_down, max_r)?;
            let lp_mint = mul_div_floor(xlm_amount, m.total_lp_shares, max_r)?;
            if lp_mint <= 0 {
                return Err(AmmError::AmountTooSmall);
            }

            m.reserve_up = m
                .reserve_up
                .checked_add(add_u)
                .ok_or(AmmError::Overflow)?;
            m.reserve_down = m
                .reserve_down
                .checked_add(add_d)
                .ok_or(AmmError::Overflow)?;
            m.total_lp_shares = m
                .total_lp_shares
                .checked_add(lp_mint)
                .ok_or(AmmError::Overflow)?;
            m.collateral_xlm = m
                .collateral_xlm
                .checked_add(xlm_amount)
                .ok_or(AmmError::Overflow)?;

            let surplus_u = xlm_amount.checked_sub(add_u).ok_or(AmmError::Overflow)?;
            let surplus_d = xlm_amount.checked_sub(add_d).ok_or(AmmError::Overflow)?;
            pos.up_shares = pos
                .up_shares
                .checked_add(surplus_u)
                .ok_or(AmmError::Overflow)?;
            pos.down_shares = pos
                .down_shares
                .checked_add(surplus_d)
                .ok_or(AmmError::Overflow)?;
            pos.lp_shares = pos
                .lp_shares
                .checked_add(lp_mint)
                .ok_or(AmmError::Overflow)?;
        }

        pos.fee_debt = mul_div_floor(pos.lp_shares, m.acc_fee_per_lp, FEE_SCALE)?;

        let client = TokenClient::new(&env, &cfg.asset_token);
        if xlm_amount > pending_fee {
            client.transfer(
                &lp,
                &env.current_contract_address(),
                &(xlm_amount - pending_fee),
            );
        } else if pending_fee > xlm_amount {
            client.transfer(
                &env.current_contract_address(),
                &lp,
                &(pending_fee - xlm_amount),
            );
        }

        save_market(&env, &m);
        save_position(&env, &m, &lp, &pos);
        Ok(pos)
    }

    pub fn remove_liquidity(
        env: Env,
        lp: Address,
        id: u32,
        lp_shares: i128,
    ) -> Result<i128, AmmError> {
        lp.require_auth();
        if lp_shares <= 0 {
            return Err(AmmError::InvalidParams);
        }
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        let mut pos = Self::get_position(env.clone(), id, lp.clone());
        if pos.lp_shares < lp_shares || m.total_lp_shares < lp_shares {
            return Err(AmmError::InsufficientShares);
        }

        let is_last = lp_shares == m.total_lp_shares;
        let fee_out = if is_last {
            let f = m.accumulated_fees_xlm;
            m.accumulated_fees_xlm = 0;
            f
        } else {
            let entitled = mul_div_floor(pos.lp_shares, m.acc_fee_per_lp, FEE_SCALE)?;
            let f = entitled
                .saturating_sub(pos.fee_debt)
                .min(m.accumulated_fees_xlm);
            m.accumulated_fees_xlm = m
                .accumulated_fees_xlm
                .checked_sub(f)
                .ok_or(AmmError::Overflow)?;
            f
        };

        let out_u = if is_last {
            m.reserve_up
        } else {
            mul_div_floor(lp_shares, m.reserve_up, m.total_lp_shares)?
        };
        let out_d = if is_last {
            m.reserve_down
        } else {
            mul_div_floor(lp_shares, m.reserve_down, m.total_lp_shares)?
        };

        m.reserve_up = m
            .reserve_up
            .checked_sub(out_u)
            .ok_or(AmmError::Overflow)?;
        m.reserve_down = m
            .reserve_down
            .checked_sub(out_d)
            .ok_or(AmmError::Overflow)?;
        m.total_lp_shares = m
            .total_lp_shares
            .checked_sub(lp_shares)
            .ok_or(AmmError::Overflow)?;
        pos.lp_shares = pos
            .lp_shares
            .checked_sub(lp_shares)
            .ok_or(AmmError::Overflow)?;
        pos.fee_debt = mul_div_floor(pos.lp_shares, m.acc_fee_per_lp, FEE_SCALE)?;

        let collateral_out = match m.status {
            MarketStatus::Open => {
                let merged = out_u.min(out_d);
                let rem_u = out_u.checked_sub(merged).ok_or(AmmError::Overflow)?;
                let rem_d = out_d.checked_sub(merged).ok_or(AmmError::Overflow)?;
                pos.up_shares = pos
                    .up_shares
                    .checked_add(rem_u)
                    .ok_or(AmmError::Overflow)?;
                pos.down_shares = pos
                    .down_shares
                    .checked_add(rem_d)
                    .ok_or(AmmError::Overflow)?;
                merged
            }
            MarketStatus::SettledUp => out_u,
            MarketStatus::SettledDown => out_d,
            MarketStatus::Voided => (out_u.checked_add(out_d).ok_or(AmmError::Overflow)?) / 2,
        };

        m.collateral_xlm = m
            .collateral_xlm
            .checked_sub(collateral_out)
            .ok_or(AmmError::Overflow)?;
        let total_payout = collateral_out
            .checked_add(fee_out)
            .ok_or(AmmError::Overflow)?;

        if total_payout > 0 {
            TokenClient::new(&env, &cfg.asset_token).transfer(
                &env.current_contract_address(),
                &lp,
                &total_payout,
            );
        }

        save_market(&env, &m);
        save_position(&env, &m, &lp, &pos);
        Ok(total_payout)
    }

    pub fn split(env: Env, user: Address, id: u32, xlm_amount: i128) -> Result<UserPosition, AmmError> {
        user.require_auth();
        if xlm_amount < MIN_AMOUNT {
            return Err(AmmError::AmountTooSmall);
        }
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }
        if env.ledger().timestamp() >= m.betting_close_ts {
            return Err(AmmError::BettingClosed);
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        pos.up_shares = pos
            .up_shares
            .checked_add(xlm_amount)
            .ok_or(AmmError::Overflow)?;
        pos.down_shares = pos
            .down_shares
            .checked_add(xlm_amount)
            .ok_or(AmmError::Overflow)?;
        m.collateral_xlm = m
            .collateral_xlm
            .checked_add(xlm_amount)
            .ok_or(AmmError::Overflow)?;

        TokenClient::new(&env, &cfg.asset_token).transfer(
            &user,
            &env.current_contract_address(),
            &xlm_amount,
        );
        save_market(&env, &m);
        save_position(&env, &m, &user, &pos);
        Ok(pos)
    }

    pub fn merge(env: Env, user: Address, id: u32, share_amount: i128) -> Result<UserPosition, AmmError> {
        user.require_auth();
        if share_amount <= 0 {
            return Err(AmmError::InvalidParams);
        }
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        if pos.up_shares < share_amount || pos.down_shares < share_amount {
            return Err(AmmError::InsufficientShares);
        }

        pos.up_shares = pos
            .up_shares
            .checked_sub(share_amount)
            .ok_or(AmmError::Overflow)?;
        pos.down_shares = pos
            .down_shares
            .checked_sub(share_amount)
            .ok_or(AmmError::Overflow)?;
        m.collateral_xlm = m
            .collateral_xlm
            .checked_sub(share_amount)
            .ok_or(AmmError::Overflow)?;

        TokenClient::new(&env, &cfg.asset_token).transfer(
            &env.current_contract_address(),
            &user,
            &share_amount,
        );
        save_market(&env, &m);
        save_position(&env, &m, &user, &pos);
        Ok(pos)
    }

    pub fn buy(
        env: Env,
        user: Address,
        id: u32,
        side: Side,
        xlm_in: i128,
        min_shares_out: i128,
    ) -> Result<i128, AmmError> {
        user.require_auth();
        if xlm_in < MIN_AMOUNT {
            return Err(AmmError::AmountTooSmall);
        }
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }
        if env.ledger().timestamp() >= m.betting_close_ts {
            return Err(AmmError::BettingClosed);
        }
        if m.total_lp_shares <= 0 {
            return Err(AmmError::InsufficientLiquidity);
        }

        let fee = mul_div_floor(xlm_in, cfg.fee_bps as i128, BPS_DENOM)?;
        let net_in = xlm_in.checked_sub(fee).ok_or(AmmError::Overflow)?;

        let (r_side, r_opp) = match side {
            Side::Up => (m.reserve_up, m.reserve_down),
            Side::Down => (m.reserve_down, m.reserve_up),
        };
        let (shares_out, new_r_side, new_r_opp) = calc_buy_shares(r_side, r_opp, net_in)?;
        if shares_out < min_shares_out {
            return Err(AmmError::SlippageExceeded);
        }

        match side {
            Side::Up => {
                m.reserve_up = new_r_side;
                m.reserve_down = new_r_opp;
            }
            Side::Down => {
                m.reserve_down = new_r_side;
                m.reserve_up = new_r_opp;
            }
        }
        m.collateral_xlm = m
            .collateral_xlm
            .checked_add(net_in)
            .ok_or(AmmError::Overflow)?;
        m.volume_xlm = m.volume_xlm.checked_add(xlm_in).ok_or(AmmError::Overflow)?;
        if fee > 0 {
            m.accumulated_fees_xlm = m
                .accumulated_fees_xlm
                .checked_add(fee)
                .ok_or(AmmError::Overflow)?;
            let delta_acc = mul_div_floor(fee, FEE_SCALE, m.total_lp_shares)?;
            m.acc_fee_per_lp = m
                .acc_fee_per_lp
                .checked_add(delta_acc)
                .ok_or(AmmError::Overflow)?;
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        match side {
            Side::Up => {
                pos.up_shares = pos
                    .up_shares
                    .checked_add(shares_out)
                    .ok_or(AmmError::Overflow)?;
            }
            Side::Down => {
                pos.down_shares = pos
                    .down_shares
                    .checked_add(shares_out)
                    .ok_or(AmmError::Overflow)?;
            }
        }

        TokenClient::new(&env, &cfg.asset_token).transfer(
            &user,
            &env.current_contract_address(),
            &xlm_in,
        );
        save_market(&env, &m);
        save_position(&env, &m, &user, &pos);
        Ok(shares_out)
    }

    pub fn sell(
        env: Env,
        user: Address,
        id: u32,
        side: Side,
        shares_in: i128,
        min_xlm_out: i128,
    ) -> Result<i128, AmmError> {
        user.require_auth();
        if shares_in <= 0 {
            return Err(AmmError::InvalidParams);
        }
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }
        if env.ledger().timestamp() >= m.betting_close_ts {
            return Err(AmmError::BettingClosed);
        }
        if m.total_lp_shares <= 0 {
            return Err(AmmError::InsufficientLiquidity);
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        let held = match side {
            Side::Up => pos.up_shares,
            Side::Down => pos.down_shares,
        };
        if held < shares_in {
            return Err(AmmError::InsufficientShares);
        }

        let (r_side, r_opp) = match side {
            Side::Up => (m.reserve_up, m.reserve_down),
            Side::Down => (m.reserve_down, m.reserve_up),
        };
        let (gross_out, new_r_side, new_r_opp) = calc_sell_gross_xlm(r_side, r_opp, shares_in)?;
        let fee = mul_div_floor(gross_out, cfg.fee_bps as i128, BPS_DENOM)?;
        let net_out = gross_out.checked_sub(fee).ok_or(AmmError::Overflow)?;
        if net_out <= 0 || net_out < min_xlm_out {
            return Err(AmmError::SlippageExceeded);
        }

        match side {
            Side::Up => {
                m.reserve_up = new_r_side;
                m.reserve_down = new_r_opp;
                pos.up_shares = pos
                    .up_shares
                    .checked_sub(shares_in)
                    .ok_or(AmmError::Overflow)?;
            }
            Side::Down => {
                m.reserve_down = new_r_side;
                m.reserve_up = new_r_opp;
                pos.down_shares = pos
                    .down_shares
                    .checked_sub(shares_in)
                    .ok_or(AmmError::Overflow)?;
            }
        }

        m.collateral_xlm = m
            .collateral_xlm
            .checked_sub(gross_out)
            .ok_or(AmmError::Overflow)?;
        m.volume_xlm = m
            .volume_xlm
            .checked_add(gross_out)
            .ok_or(AmmError::Overflow)?;
        if fee > 0 {
            m.accumulated_fees_xlm = m
                .accumulated_fees_xlm
                .checked_add(fee)
                .ok_or(AmmError::Overflow)?;
            let delta_acc = mul_div_floor(fee, FEE_SCALE, m.total_lp_shares)?;
            m.acc_fee_per_lp = m
                .acc_fee_per_lp
                .checked_add(delta_acc)
                .ok_or(AmmError::Overflow)?;
        }

        TokenClient::new(&env, &cfg.asset_token).transfer(
            &env.current_contract_address(),
            &user,
            &net_out,
        );
        save_market(&env, &m);
        save_position(&env, &m, &user, &pos);
        Ok(net_out)
    }

    /// Permissionless settlement reading `m.expiry_ts` directly from market storage.
    pub fn settle(env: Env, id: u32) -> Result<AmmMarket, AmmError> {
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }

        let now = env.ledger().timestamp();
        if now < m.expiry_ts {
            return Err(AmmError::TooEarly);
        }
        let window_end = m
            .expiry_ts
            .checked_add(m.settlement_window)
            .ok_or(AmmError::Overflow)?;
        if now > window_end {
            return Err(AmmError::WindowClosed);
        }

        let q = match PriceGuardClient::new(&env, &cfg.guard)
            .try_guarded_price_since(&m.asset, &m.expiry_ts)
        {
            Ok(Ok(val)) => val,
            _ => return Err(AmmError::GuardRejected),
        };
        if q.price <= 0 || q.timestamp < m.expiry_ts {
            return Err(AmmError::GuardRejected);
        }

        m.settle_price = q.price;
        m.settle_ts = q.timestamp;
        m.status = if q.price > m.strike {
            MarketStatus::SettledUp
        } else if q.price < m.strike {
            MarketStatus::SettledDown
        } else {
            MarketStatus::Voided
        };

        save_market(&env, &m);
        Ok(m)
    }

    pub fn void_expired(env: Env, id: u32) -> Result<AmmMarket, AmmError> {
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status != MarketStatus::Open {
            return Err(AmmError::AlreadyFinal);
        }
        let now = env.ledger().timestamp();
        let window_end = m
            .expiry_ts
            .checked_add(m.settlement_window)
            .ok_or(AmmError::Overflow)?;
        if now <= window_end {
            return Err(AmmError::WindowStillOpen);
        }
        m.status = MarketStatus::Voided;
        save_market(&env, &m);
        Ok(m)
    }

    pub fn redeem(env: Env, user: Address, id: u32) -> Result<i128, AmmError> {
        user.require_auth();
        let cfg = Self::get_config(env.clone());
        let mut m = Self::get_market(env.clone(), id)?;
        if m.status == MarketStatus::Open {
            return Err(AmmError::MarketNotFinal);
        }

        let mut pos = Self::get_position(env.clone(), id, user.clone());
        let payout = match m.status {
            MarketStatus::SettledUp => pos.up_shares,
            MarketStatus::SettledDown => pos.down_shares,
            MarketStatus::Voided => {
                (pos.up_shares
                    .checked_add(pos.down_shares)
                    .ok_or(AmmError::Overflow)?)
                    / 2
            }
            MarketStatus::Open => return Err(AmmError::MarketNotFinal),
        };
        if payout <= 0 {
            return Err(AmmError::NothingToClaim);
        }

        pos.up_shares = 0;
        pos.down_shares = 0;
        m.collateral_xlm = m
            .collateral_xlm
            .checked_sub(payout)
            .ok_or(AmmError::Overflow)?;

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

fn target_ttl_ledgers(env: &Env, m: &AmmMarket) -> u32 {
    let now = env.ledger().timestamp();
    let keep_until = m
        .expiry_ts
        .saturating_add(m.settlement_window)
        .saturating_add(CLAIM_GRACE_SECS);
    let secs = keep_until.saturating_sub(now);
    let ledgers = (secs / 5) as u32;
    ledgers.clamp(TTL_EXTEND_TO, MAX_SAFE_TTL)
}

fn save_market(env: &Env, m: &AmmMarket) {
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

fn save_position(env: &Env, m: &AmmMarket, user: &Address, pos: &UserPosition) {
    let key = DataKey::Position(m.id, user.clone());
    let extend_to = target_ttl_ledgers(env, m);
    env.storage().persistent().set(&key, pos);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD.min(extend_to), extend_to);
}
