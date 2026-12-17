# TriadGuard — Multi-Oracle Price Guard, SEP-40 Adapter & Lending Attack Arena on Stellar

**Date:** 2026-12-17 · **Event:** Stellar Hacks: Full Orbit (DoraHacks) · **Deadline:** 2026-12-29 20:00 UTC (Target submit: 2026-12-28)

---

## 1. Problem & Hackathon Fit

On Stellar, lending protocols (e.g., Blend v2.1) and collateral vaults consume **SEP-40** price feeds (`lastprice`, `decimals`, `base`, `assets`, `resolution`). Any protocol relying on a **single oracle** inherits a single point of failure:

- **Stale feed during volatility:** Price freezes while market crashes $\rightarrow$ attackers borrow against inflated collateral or block liquidations.
- **Manipulated / outlier feed:** A single oracle spikes $+40\%$ (protocol suffers unbacked over-borrowing) or crashes $-35\%$ (healthy borrowers get unfairly liquidated).
- **Wrong decimals / broken feed / future timestamp:** Unchecked scaling errors (`8` or `18` instead of `14` decimals) cause $10^4\times$ valuation errors, or panicking external calls DoS the lending pool.

**TriadGuard** aligns directly with **Stellar Hacks: Full Orbit Idea #1 ("Price guard")** and upgrades it from a bare median snippet into a **drop-in SEP-40 guard + comparative lending vault + repeatable 6-vector attack suite + empirically calibrated telemetry**.

---

## 2. Architecture & Products

```mermaid
flowchart LR
    R["Reflector CEX/DEX (14 dec, s)"] --> PG["price_guard Contract (SEP-40 Drop-in, 14 dec)"]
    RS["RedStone Feed / Adapter (8 dec, ms)"] --> PG
    CL["Chainlink Proxy (18 dec, s)"] --> PG
    M1["mock_oracle #1 (Attackable)"] --> PG
    M1 -->|"Unprotected: Single Oracle"| VU["lending_vault (Unprotected Mode)"]
    PG -->|"Guarded: Median + Bounds"| VG["lending_vault (Guarded Mode)"]
```

### Component Breakdown

1. **`contracts/price_guard` (Soroban `soroban-sdk 30.0.0`, `wasm32v1-none`):**
   - Aggregates **Reflector** (`decimals()`, `lastprice()`), **RedStone Single Feed** (`decimals()`, `read_price_data()`), **RedStone Multi-Feed Adapter** (`read_price_data_for_feed()`), and **Chainlink Proxy** (`decimals(data_id)`, `latest_round(data_id, decimals)`).
   - **SEP-40 Drop-In Interface:** Implements `decimals() -> 14`, `base() -> Asset::Other("USD")`, `resolution() -> 300`, `assets() -> Vec<Asset>`, `lastprice(Asset) -> Option<PriceData>`, plus `set_asset_alias(token, asset)` so existing Blend/SEP-40 consumers only swap one contract ID.
   - **Diagnostic Introspection:** Exposes `inspect_price(asset) -> GuardReport` returning per-source normalized prices, timestamps, ages, exact `RejectReason`, and final verdict.
2. **`contracts/mock_oracle` (Configurable Attack Oracle):**
   - SEP-40 / Reflector-compatible contract supporting arbitrary prices, timestamps (past/future), decimals, and deliberate panics (`set_panic`) to run deterministic attacks on both local unit tests and live Stellar Testnet.
3. **`contracts/lending_vault` (2-Mode Collateralized Lending Vault):**
   - Identical SEP-40 consumer logic deployed in two modes: **Unprotected** (reads single oracle directly assuming 14 decimals) vs. **Guarded** (reads `price_guard`).
   - Parameters: **75% LTV (`7500 bps`)**, **85% Liquidation Threshold (`8500 bps`)**, **10% Liquidation Bonus (`1000 bps`)**.
   - Exact 7-decimal USD math: `collateral_usd_1e7 = collateral_1e7 * price_1e14 / 10^14`.
   - Demonstrates side-by-side USD bad debt / unfair liquidation loss vs. `$0` loss under `price_guard`.
4. **Empirical Telemetry & Web Attack Lab:**
   - `scripts/oracle_logger.py` + `scripts/analyze_telemetry.py`: 24h+ 60-second polling of live Testnet Reflector, RedStone, and Chainlink feeds (`BTC/USD`, `XLM/USD`) to measure p50/p95/max age, update cadence, and cross-oracle spread bps.
   - `scripts/run_attacks_testnet.py`: executes all 6 attack scenarios on live Stellar Testnet against `vault_unprotected` vs. `vault_guarded`.
   - `packages/web` (next phase): live 3-oracle monitor, per-source rejection diagnostics, 6-scenario attack runner, and empirical telemetry charts.

---

## 3. Guard Rules & Invariants

1. **Fault Isolation (`try_` calls):** Every external oracle call uses Soroban `try_*` bindings. Any trap, missing asset, or conversion mismatch is recorded as `CallFailed` and excluded instead of reverting the guard.
2. **Decimals Verification & 14-Decimal Normalization:** Verify `decimals()` equals `expected_decimals` (where exposed; `RedStoneAdapter` requires `expected_decimals == 8`). Scale `8` / `14` / `18` (and up to `36`) decimals to `14` decimals using checked `U256` / `I256` / `i128` arithmetic. Convert RedStone millisecond `package_timestamp` to seconds (`package_timestamp / 1000`).
3. **Sanity & Freshness Filtering:** Reject `price_14 <= 0` (`NonPositivePrice`), overflow (`Overflow`), `timestamp > now` (`FutureTimestamp`), and `now - timestamp > source.max_age` (`StalePrice`, checked per source).
4. **Minimum Quorum:** Require at least `min_sources` (`>= 2`) valid sources; otherwise fail with `InsufficientSources (#2)`.
5. **Median & Deviation Filtering:**
   - Compute median `M` of valid normalized prices.
   - If **2 valid sources**: reject both with `ExcessiveDeviation (#3)` when `(hi - lo) * 10_000 > lo * max_deviation_bps`.
   - If **3+ valid sources**: exclude any source with `|p - M| * 10_000 > M * max_deviation_bps` (`DeviationExceeded`); require `>= min_sources` survivors; if `2` survive, also verify their pairwise spread `<= max_deviation_bps`.
6. **Conservative Output:** Return the median of surviving sources (`14` decimals), `sources_used`, and the **oldest** timestamp among surviving sources (so downstream apps never mistake an older surviving quote for brand-new).

### Initial Calibrated Parameters (Provisional — Refined by 24h+ Log)

| Parameter | Initial Value | Rationale (To be refined from `data/oracle_telemetry.jsonl`) |
| :--- | :--- | :--- |
| `Reflector max_age` | `900 s` (15m) | Reflector updates on a ~300s heartbeat on Testnet; 900s allows 2 missed rounds. |
| `RedStone max_age` | `3600 s` (60m) | Push-based deviation feed; initial Testnet probes showed 1195s–1564s ages during low volatility. |
| `Chainlink max_age` | `3600 s` (60m) | Deviation/heartbeat feed; initial Testnet probe showed 961s age before next 0.5% move. |
| `max_deviation_bps` | `200` (2.00%) | Initial live 3-oracle spread observed at `14–32 bps`; 200 bps leaves volatility headroom while blocking manipulation. |

---

## 4. Six Attack Scenarios & Threat Model Boundaries

| # | Attack Scenario | Unprotected Vault (Single Oracle) | Guarded Vault (`price_guard`) |
| :--- | :--- | :--- | :--- |
| **1** | **Stale price during crash** (`age > max_age`) | Accepts frozen `$45k` collateral price $\rightarrow$ **over-borrows bad debt** | Rejects stale source (`StalePrice`), uses remaining fresh median (or halts if `< 2`) |
| **2** | **Single oracle manipulation** (`+40%` pump or `-35%` dump) | `+40%` pump lets attacker over-borrow; `-35%` dump causes **unfair liquidation** | Outlier excluded (`DeviationExceeded`), remaining 2 sources hold true median $\rightarrow$ **`$0` loss** |
| **3** | **Two dead / trapping oracles** | Reverts if its sole oracle dies; blind to 2 others | Catchable `InsufficientSources (#2)` halt — **no bad debt, no panic DoS** |
| **4** | **Wrong decimals** (`18` decimals returned instead of `14`) | Treats `$45k * 10^18` as `$450,000,000 / BTC` $\rightarrow$ **vault drained** | `InvalidDecimals` rejects bad source; surviving 2 oracles return true `$45k` |
| **5** | **Future timestamp** (`timestamp > ledger.timestamp`) | Accepts spoofed future round | Excluded (`FutureTimestamp`) |
| **6** | **2-of-3 majority collusion** *(Explicit Threat Model Limit)* | Compromised if its oracle is in the cartel | **NOT BLOCKED** — median follows the 2 colluding sources. Documented explicitly: a 3-source median guard protects against $f < n/2$ (1 faulty source out of 3), not $2/3$ collusion. |

---

## 5. First Live Testnet Baseline (`2026-12-17`)

- `price_guard` Testnet deployment verified live reads across Reflector (`44,942.03 USD`, 79s), RedStone (`44,949.48 USD`, 289s), and Chainlink (`45,005.67 USD`, 636s), returning guarded median **`44,949.48 USD`** (`sources_used: 3`).
- `XLM/USD` verified across Reflector (`0.117368 USD`) and RedStone Adapter (`0.117189 USD`), returning guarded median **`0.117279 USD`** (`sources_used: 2`).

---

## 6. Out of Scope

TWAP smoothing, assets beyond `BTC` and `XLM`, mainnet deployment, decentralized multisig/DAO governance.
