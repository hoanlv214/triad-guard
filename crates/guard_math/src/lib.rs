#![no_std]

#[cfg(test)]
extern crate std;

pub const TARGET_DECIMALS: u32 = 14;
pub const BPS_DENOM: u128 = 10_000;
pub const MAX_SOURCES: usize = 16;

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MathRejectReason {
    Accepted = 0,
    CallFailed = 1,
    InvalidDecimals = 2,
    NonPositivePrice = 3,
    Overflow = 4,
    FutureTimestamp = 5,
    StalePrice = 6,
    DeviationExceeded = 7,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct RawReading {
    pub ok: bool,
    pub pre_reason: MathRejectReason,
    pub price_14: i128,
    pub timestamp: u64,
    pub max_age: u64,
}

impl Default for RawReading {
    fn default() -> Self {
        Self {
            ok: false,
            pre_reason: MathRejectReason::CallFailed,
            price_14: 0,
            timestamp: 0,
            max_age: 0,
        }
    }
}

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct EvaluatedReading {
    pub price_14: i128,
    pub timestamp: u64,
    pub age: u64,
    pub deviation_bps: u32,
    pub reason: MathRejectReason,
}

impl Default for EvaluatedReading {
    fn default() -> Self {
        Self {
            price_14: 0,
            timestamp: 0,
            age: 0,
            deviation_bps: 0,
            reason: MathRejectReason::CallFailed,
        }
    }
}

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct GuardOutcome {
    pub ok: bool,
    pub price: i128,
    pub oldest_timestamp: u64,
    pub sources_used: u32,
    pub error_code: u32,
    pub count: usize,
    pub readings: [EvaluatedReading; MAX_SOURCES],
}

pub fn normalize_i128(price: i128, decimals: u32) -> Result<i128, MathRejectReason> {
    if price <= 0 {
        return Err(MathRejectReason::NonPositivePrice);
    }
    if decimals == TARGET_DECIMALS {
        return Ok(price);
    }
    if decimals < TARGET_DECIMALS {
        let factor = 10u128
            .checked_pow(TARGET_DECIMALS - decimals)
            .ok_or(MathRejectReason::Overflow)?;
        let factor_i = i128::try_from(factor).map_err(|_| MathRejectReason::Overflow)?;
        price
            .checked_mul(factor_i)
            .ok_or(MathRejectReason::Overflow)
    } else {
        let factor = 10u128
            .checked_pow(decimals - TARGET_DECIMALS)
            .ok_or(MathRejectReason::Overflow)?;
        let factor_i = i128::try_from(factor).map_err(|_| MathRejectReason::Overflow)?;
        let scaled = price / factor_i;
        if scaled <= 0 {
            Err(MathRejectReason::NonPositivePrice)
        } else {
            Ok(scaled)
        }
    }
}

pub fn compute_deviation_bps(price: i128, reference: i128) -> u32 {
    if price <= 0 || reference <= 0 {
        return u32::MAX;
    }
    let diff = if price >= reference {
        (price - reference) as u128
    } else {
        (reference - price) as u128
    };
    match diff.checked_mul(BPS_DENOM) {
        Some(num) => (num / (reference as u128)).min(u32::MAX as u128) as u32,
        None => u32::MAX,
    }
}

pub fn exceeds_deviation_bps(lo: i128, hi: i128, max_bps: u32) -> bool {
    if lo <= 0 || hi < lo {
        return true;
    }
    let diff = (hi - lo) as u128;
    match diff.checked_mul(BPS_DENOM) {
        Some(lhs) => lhs > (lo as u128).saturating_mul(max_bps as u128),
        None => true,
    }
}

pub fn deviates_from_ref_bps(price: i128, reference: i128, max_bps: u32) -> bool {
    if reference <= 0 || price <= 0 {
        return true;
    }
    let diff = if price >= reference {
        (price - reference) as u128
    } else {
        (reference - price) as u128
    };
    match diff.checked_mul(BPS_DENOM) {
        Some(lhs) => lhs > (reference as u128).saturating_mul(max_bps as u128),
        None => true,
    }
}

fn sort_slice(vals: &mut [i128], len: usize) {
    for i in 0..len {
        for j in (i + 1)..len {
            if vals[j] < vals[i] {
                vals.swap(i, j);
            }
        }
    }
}

fn median_of_sorted(vals: &[i128], len: usize) -> i128 {
    if len % 2 == 1 {
        vals[len / 2]
    } else {
        let a = vals[len / 2 - 1];
        let b = vals[len / 2];
        a + (b - a) / 2
    }
}

pub fn evaluate_readings(
    inputs: &[RawReading],
    now: u64,
    min_sources: u32,
    max_deviation_bps: u32,
) -> GuardOutcome {
    let mut out = GuardOutcome {
        ok: false,
        price: 0,
        oldest_timestamp: 0,
        sources_used: 0,
        error_code: 0,
        count: inputs.len().min(MAX_SOURCES),
        readings: [EvaluatedReading::default(); MAX_SOURCES],
    };

    if min_sources < 2 || max_deviation_bps == 0 || inputs.len() > MAX_SOURCES || inputs.len() < min_sources as usize {
        out.error_code = 4; // InvalidConfig
        return out;
    }

    let mut cand_indices = [0usize; MAX_SOURCES];
    let mut cand_prices = [0i128; MAX_SOURCES];
    let mut cand_ts = [0u64; MAX_SOURCES];
    let mut cand_len: usize = 0;

    for (i, raw) in inputs.iter().enumerate() {
        if !raw.ok {
            let age = if raw.timestamp > 0 && now >= raw.timestamp {
                now - raw.timestamp
            } else {
                0
            };
            out.readings[i] = EvaluatedReading {
                price_14: 0,
                timestamp: raw.timestamp,
                age,
                deviation_bps: 0,
                reason: raw.pre_reason,
            };
            continue;
        }

        if raw.price_14 <= 0 {
            out.readings[i] = EvaluatedReading {
                price_14: 0,
                timestamp: raw.timestamp,
                age: now.saturating_sub(raw.timestamp),
                deviation_bps: 0,
                reason: MathRejectReason::NonPositivePrice,
            };
            continue;
        }

        if raw.timestamp > now {
            out.readings[i] = EvaluatedReading {
                price_14: raw.price_14,
                timestamp: raw.timestamp,
                age: 0,
                deviation_bps: 0,
                reason: MathRejectReason::FutureTimestamp,
            };
            continue;
        }

        let age = now - raw.timestamp;
        if age > raw.max_age {
            out.readings[i] = EvaluatedReading {
                price_14: raw.price_14,
                timestamp: raw.timestamp,
                age,
                deviation_bps: 0,
                reason: MathRejectReason::StalePrice,
            };
            continue;
        }

        out.readings[i] = EvaluatedReading {
            price_14: raw.price_14,
            timestamp: raw.timestamp,
            age,
            deviation_bps: 0,
            reason: MathRejectReason::Accepted,
        };
        cand_indices[cand_len] = i;
        cand_prices[cand_len] = raw.price_14;
        cand_ts[cand_len] = raw.timestamp;
        cand_len += 1;
    }

    if (cand_len as u32) < min_sources {
        out.error_code = 2; // InsufficientSources
        return out;
    }

    let mut sorted = cand_prices;
    sort_slice(&mut sorted, cand_len);
    let median = median_of_sorted(&sorted, cand_len);

    let mut surv_indices = [0usize; MAX_SOURCES];
    let mut surv_prices = [0i128; MAX_SOURCES];
    let mut surv_ts = [0u64; MAX_SOURCES];
    let mut surv_len: usize = 0;

    if cand_len == 2 {
        let lo = sorted[0];
        let hi = sorted[1];
        let spread = compute_deviation_bps(hi, lo);
        out.readings[cand_indices[0]].deviation_bps = spread;
        out.readings[cand_indices[1]].deviation_bps = spread;
        if exceeds_deviation_bps(lo, hi, max_deviation_bps) {
            out.readings[cand_indices[0]].reason = MathRejectReason::DeviationExceeded;
            out.readings[cand_indices[1]].reason = MathRejectReason::DeviationExceeded;
            out.error_code = 3; // ExcessiveDeviation
            return out;
        }
        surv_indices[0] = cand_indices[0];
        surv_indices[1] = cand_indices[1];
        surv_prices[0] = cand_prices[0];
        surv_prices[1] = cand_prices[1];
        surv_ts[0] = cand_ts[0];
        surv_ts[1] = cand_ts[1];
        surv_len = 2;
    } else {
        for k in 0..cand_len {
            let idx = cand_indices[k];
            let p = cand_prices[k];
            let dev = compute_deviation_bps(p, median);
            out.readings[idx].deviation_bps = dev;
            if deviates_from_ref_bps(p, median, max_deviation_bps) {
                out.readings[idx].reason = MathRejectReason::DeviationExceeded;
            } else {
                surv_indices[surv_len] = idx;
                surv_prices[surv_len] = p;
                surv_ts[surv_len] = cand_ts[k];
                surv_len += 1;
            }
        }

        if (surv_len as u32) < min_sources {
            out.error_code = 3;
            return out;
        }

        if surv_len == 2 {
            let mut s_pair = surv_prices;
            sort_slice(&mut s_pair, 2);
            if exceeds_deviation_bps(s_pair[0], s_pair[1], max_deviation_bps) {
                let spread = compute_deviation_bps(s_pair[1], s_pair[0]);
                out.readings[surv_indices[0]].deviation_bps = spread;
                out.readings[surv_indices[1]].deviation_bps = spread;
                out.readings[surv_indices[0]].reason = MathRejectReason::DeviationExceeded;
                out.readings[surv_indices[1]].reason = MathRejectReason::DeviationExceeded;
                out.error_code = 3;
                return out;
            }
        }
    }

    let mut final_sorted = surv_prices;
    sort_slice(&mut final_sorted, surv_len);
    let final_price = median_of_sorted(&final_sorted, surv_len);

    // Recompute surviving deviation_bps against the final surviving median
    for k in 0..surv_len {
        let idx = surv_indices[k];
        out.readings[idx].deviation_bps = compute_deviation_bps(surv_prices[k], final_price);
    }

    let mut oldest = u64::MAX;
    for k in 0..surv_len {
        if surv_ts[k] < oldest {
            oldest = surv_ts[k];
        }
    }

    out.ok = true;
    out.price = final_price;
    out.oldest_timestamp = oldest;
    out.sources_used = surv_len as u32;
    out.error_code = 0;
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn mk_raw(price_14: i128, ts: u64, max_age: u64) -> RawReading {
        RawReading {
            ok: true,
            pre_reason: MathRejectReason::Accepted,
            price_14,
            timestamp: ts,
            max_age,
        }
    }

    proptest! {
        #[test]
        fn prop_median_within_surviving_bounds(
            p1 in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            p2 in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            p3 in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            max_dev in 1u32..=5_000u32,
        ) {
            let now = 1_800_000_000u64;
            let inputs = [
                mk_raw(p1, now - 10, 900),
                mk_raw(p2, now - 20, 3600),
                mk_raw(p3, now - 30, 3600),
            ];
            let res = evaluate_readings(&inputs, now, 2, max_dev);
            if res.ok {
                let mut min_s = i128::MAX;
                let mut max_s = i128::MIN;
                let mut count = 0u32;
                for i in 0..res.count {
                    if res.readings[i].reason == MathRejectReason::Accepted {
                        min_s = min_s.min(res.readings[i].price_14);
                        max_s = max_s.max(res.readings[i].price_14);
                        count += 1;
                    }
                }
                prop_assert_eq!(count, res.sources_used);
                prop_assert!(res.price >= min_s && res.price <= max_s);
            }
        }

        #[test]
        fn prop_permutation_invariant(
            p1 in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            p2 in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            p3 in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            a1 in 0u64..=1000u64,
            a2 in 0u64..=1000u64,
            a3 in 0u64..=1000u64,
        ) {
            let now = 1_800_000_000u64;
            let r1 = mk_raw(p1, now - a1, 900);
            let r2 = mk_raw(p2, now - a2, 900);
            let r3 = mk_raw(p3, now - a3, 900);
            let o_abc = evaluate_readings(&[r1, r2, r3], now, 2, 200);
            let o_cba = evaluate_readings(&[r3, r2, r1], now, 2, 200);
            let o_bca = evaluate_readings(&[r2, r3, r1], now, 2, 200);
            prop_assert_eq!(o_abc.ok, o_cba.ok);
            prop_assert_eq!(o_abc.ok, o_bca.ok);
            prop_assert_eq!(o_abc.price, o_cba.price);
            prop_assert_eq!(o_abc.price, o_bca.price);
            prop_assert_eq!(o_abc.oldest_timestamp, o_cba.oldest_timestamp);
            prop_assert_eq!(o_abc.sources_used, o_cba.sources_used);
        }

        #[test]
        fn prop_single_outlier_cannot_escape_honest_bounds(
            base in 10_000_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            delta_bps in 0i128..=40i128,
            outlier in 1i128..=100_000_000_000_000_000_000i128,
        ) {
            let now = 1_800_000_000u64;
            let h1 = base;
            let h2 = base + (base * delta_bps) / 10_000;
            let inputs = [
                mk_raw(h1, now - 10, 900),
                mk_raw(h2, now - 20, 3600),
                mk_raw(outlier, now - 5, 3600),
            ];
            let res = evaluate_readings(&inputs, now, 2, 200);
            prop_assert!(res.ok);
            prop_assert!(res.price >= h1 && res.price <= h2);
        }

        #[test]
        fn prop_two_source_spread_always_enforced(
            a in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            b in 1_000_000_000_000i128..=10_000_000_000_000_000_000i128,
            max_dev in 1u32..=2_000u32,
        ) {
            let now = 1_800_000_000u64;
            let inputs = [mk_raw(a, now - 10, 900), mk_raw(b, now - 20, 3600)];
            let res = evaluate_readings(&inputs, now, 2, max_dev);
            let lo = a.min(b);
            let hi = a.max(b);
            let expected_ok = !exceeds_deviation_bps(lo, hi, max_dev);
            prop_assert_eq!(res.ok, expected_ok);
        }

        #[test]
        fn prop_stale_or_future_always_rejected(
            p in 1_000_000_000_000i128..=1_000_000_000_000_000_000i128,
            future_offset in 1u64..=10_000u64,
            stale_offset in 1u64..=10_000u64,
        ) {
            let now = 1_800_000_000u64;
            let max_age = 900u64;
            let inputs = [
                mk_raw(p, now + future_offset, max_age),
                mk_raw(p, now - max_age - stale_offset, max_age),
                mk_raw(p, now - 10, max_age),
            ];
            let res = evaluate_readings(&inputs, now, 2, 200);
            prop_assert!(!res.ok);
            prop_assert_eq!(res.error_code, 2);
            prop_assert_eq!(res.readings[0].reason, MathRejectReason::FutureTimestamp);
            prop_assert_eq!(res.readings[1].reason, MathRejectReason::StalePrice);
            prop_assert_eq!(res.readings[2].reason, MathRejectReason::Accepted);
        }

        #[test]
        fn prop_normalize_i128_monotonic_positive(
            a in 1i128..=10_000_000_000_000_000_000i128,
            b in 1i128..=10_000_000_000_000_000_000i128,
            decimals in 0u32..=18u32,
        ) {
            let lo = a.min(b);
            let hi = a.max(b);
            if let (Ok(nl), Ok(nh)) = (normalize_i128(lo, decimals), normalize_i128(hi, decimals)) {
                prop_assert!(nl <= nh);
            }
        }
    }
}
