# TriadGuard — Technical Specification (v2 / v3)

**Event:** Stellar Hacks: Full Orbit (DoraHacks, Dec 14–29, 2026) · **Target:** Protocol 30 Soroban (`wasm32v1-none`)

---

## 1. Scope

TriadGuard combines an on-chain multi-oracle price guard (`price_guard` v2 / `guard_math`) with two reference Soroban applications settled in native Stellar Testnet **XLM SAC**:

1. **`price_guard` v2 (`contracts/price_guard` + `crates/guard_math`):**
   - Aggregates **Reflector** (`decimals() == 14`, `s`), **RedStone Feed / Multi-Feed Adapter** (`decimals() == 8`, `package_timestamp` in `ms / 1000`), and **Chainlink Proxy** (`decimals == 18`, `round.timestamp` in `s`).
   - Exposes standard **SEP-40** (`lastprice`, `decimals`, `base`, `assets`, `resolution`), plus `guarded_price_since(asset, min_ts)` and `inspect_price_since(asset, min_ts)` (`RejectReason` 0–8).
2. **`binary_market` v3 (`contracts/binary_market` — Option A Primary Demo):**
   - **BTC/USD 1-Hour Blind Pari-Mutuel** (`fee_bps = 0`, `MIN_BET = 1 XLM`).
   - Closes betting at `betting_close_ts` **before** `lock_strike(id)` records the strike from `price_guard` using strict `timestamp > betting_close_ts` (passed as `min_ts = betting_close_ts + 1`).
   - Sets `expiry_ts = strike_locked_ts + duration` and `settle_deadline = expiry_ts + settle_window`. Default windows (`duration = 3600s`, `lock_window = 2400s`, `settle_window = 2400s`) are stored immutably on each market.
   - `settle(id)` enforces strict `timestamp > expiry_ts` (`min_ts = expiry_ts + 1`). Ties (`settle_price == strike`) or zero winning pool (`pool_up == 0` / `pool_down == 0`) resolve to `Voided`.
   - Overdue rounds transition via `void_unlocked(id)` (`now > lock_deadline`) or `void_unsettled(id)` (`now > settle_deadline`) for 100% two-sided refunds.
   - Winner share uses checked integer floor division: `floor(stake * total_pool / winning_pool)` with sub-stroop dust remaining safely inside the contract.
3. **`lending_vault` v2 (`contracts/lending_vault` — Attack Lab):**
   - Real `XLM SAC` collateral + Testnet SEP-41 mock `mUSD` debt (`60%` LTV, `75%` liquidation threshold, `5%` liquidation bonus).
   - `repay` and `withdraw_collateral` operate without live oracle calls so users can always deleverage safely even when feeds halt.
4. **Keeper (`scripts/binary_market_keeper.py`):**
   - Stateless 30s RPC polling reconstructing all state on-chain, `--send=no` quorum pre-check, immediate `lock_strike` / `settle` / `void_*` submission, JSONL audit logging.

> **Experimental Exclusion:** `contracts/prediction_amm` (conditional split/merge + FPMM) remains in the repository labeled *Experimental* and is excluded from the hackathon demo and judging scope.

---

## 2. Guard Math Invariants

1. `try_*` calls isolate panicking/missing feeds as `CallFailed (1)` without DoS-reverting the guard.
2. Strict expected-decimals verification + `14`-decimal normalization (`U256` / `I256` / checked `i128`).
3. Freshness bounds: reject `price <= 0` (`NonPositivePrice (3)`), `timestamp > now` (`FutureTimestamp (5)`, `FUTURE_GRACE = 60s`), `now - timestamp > max_age` (`StalePrice (6)`), and `timestamp < min_ts` (`PreMinTimestamp (8)`).
4. Quorum & deviation filtering (`min_sources >= 2`, `max_deviation_bps = 200`): reject pairwise divergence or `|p - median|` spikes as `DeviationExceeded (7)`.
5. Conservative output: surviving median and **oldest** surviving timestamp.
