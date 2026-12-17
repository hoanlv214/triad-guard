# TriadGuard — Multi-Oracle Price Guard, SEP-40 Feed & Real-XLM DeFi Consumers on Stellar

**TriadGuard** is a Soroban (Protocol 30) multi-oracle price guard that aggregates **Reflector**, **RedStone**, and **Chainlink** on Stellar, enforces per-oracle staleness (`max_age`), verifies decimals on every read, filters outliers via median + pairwise spread bounds (`max_deviation_bps`), supports settlement-grade post-expiry quoting (`guarded_price_since`), and proves safety across two real-XLM Testnet consumers: a **2-mode Comparative Lending Vault** (S1–S7 attack proofs) and a **Pari-Mutuel Binary Market** (M1–M5 settlement/void proofs).

Built net-new for **Stellar Hacks: Full Orbit** (Idea #1: *Price guard* & Wild #15: *Oracle-guarded prediction market*).

---

## Architecture

```mermaid
flowchart LR
    R["Reflector CEX/DEX (14 dec, s)"] --> PG["price_guard v2 (SEP-40 + guarded_price_since)"]
    RS["RedStone Feed / Adapter (8 dec, package_timestamp/1000)"] --> PG
    CL["Chainlink Proxy (18 dec, s)"] --> PG
    PG -->|"SEP-40 Asset::Stellar(XLM_SAC)"| VL["lending_vault v2 (Real XLM SAC + mUSD)"]
    PG -->|"guarded_price_since(BTC, expiry_ts)"| BM["binary_market v2 (Real XLM SAC)"]
    MO["mock_oracle x3 (Lab)"] --> LG["lab_guard_v2"] --> LAB["Attack Lab (S1-S7 & M1-M5)"]
```

### Repository Layout

| Path | Purpose |
| :--- | :--- |
| `crates/guard_math` | Pure `#![no_std]` fixed-point normalization, median, deviation, `min_ts`, and quorum engine + 13 `proptest` invariants |
| `contracts/price_guard` | Soroban contract (`wasm32v1-none`) with full 7-fn SEP-40 facade, `guarded_price_since`, and `inspect_price_since` diagnostics (`RejectReason` 0–8) |
| `contracts/mock_usd` | Testnet-only SEP-41 Mock USD (`mUSD`, 7 decimals, admin-minted for vault debt pools) |
| `contracts/lending_vault` | Real-XLM-collateral lending vault (60% LTV, 75% liq threshold, 5% liq bonus, bad-debt tracking, oracle-independent `repay` / 0-debt `withdraw_collateral`) + 5 `proptest` invariants |
| `contracts/binary_market` | Pari-mutuel BTC/USD binary market staked in real XLM SAC (`settle` via `guarded_price_since(asset, expiry_ts)`, tie/stale-window `Voided` 100% refunds, zero-dust last-claimer sweep) |
| `contracts/mock_oracle` | Attackable SEP-40 oracle supporting arbitrary prices, timestamps, decimals, and traps |
| `packages/web` | Read-only & interactive React + Vite UI |
| `scripts/` | 18-feed Testnet+Mainnet sampler (`oracle_logger.py`), KM censoring analyzer (`analyze_telemetry.py`), deploy & attack scripts |
| `docs/` | `spec.md`, `testnet-deployments.json`, `attack-results-v2.json`, `market-results-v2.json`, `calibration.json`, `evidence.md` |

---

## Honest Disclosures, Limitations & Threat Model

- **Real XLM vs. Mock mUSD:** In `lending_vault` v2 and `binary_market` v2, **only collateral / stakes use real native Testnet XLM (`XLM SAC`)**. Vault debt (`mUSD`) is an admin-minted Testnet mock SEP-41 token (`1 mUSD = $1`).
- **Blend Pool Compatibility (New Pools Only):** Blend v2 pools read SEP-40 `decimals()` and `lastprice(Asset::Stellar(sac))` and cache a 24h max staleness check, **but `PoolConfig.oracle` is immutable once initialized** (`pool/src/pool/config.rs`). Thus `price_guard` works only for **newly deployed Blend pools**, not existing pools in-place.
- **Definition of Damage ("Thiệt hại") in Attack Lab:** Excess borrow above the true-price LTV limit (`borrowed - max_borrow(true_price)`).
  - **S3 (Wrong Decimals):** Maximum damage equals seeded pool liquidity (`50,000 mUSD` demonstrated).
  - **S4 (`0` price):** Liveness benefit — unprotected halts (`OracleUnavailable`), whereas `price_guard` excludes the faulty feed and keeps borrowing live.
  - **S5 (All Stale):** Unprotected accepts stale quotes without failing; no dollar loss is measured because reference spot was unchanged, while `price_guard` fails closed yet allows oracle-free `repay` and `withdraw_collateral`.
  - **S6 (2-of-3 Collusion — Documented Limit):** When 2 of 3 oracles collude (`+40%`), the median shifts to the colluding price and **mis-excludes the honest third feed (`r7@2857bps`)**.
  - **S7 (2-Source Fail-Closed):** With only 2 sources (`XLM2`), pairwise divergence `> max_deviation_bps` reverts (`$0` loss, trading liveness for safety).
- **Binary Market Settlement Quorum & Constraints:**
  - Chainlink Testnet updates on `0.5%` moves / `24h` heartbeat (Mainnet `24h` heartbeat), so Chainlink rarely updates inside a short post-expiry window. Therefore, live post-expiry settlement (`guarded_price_since(BTC, expiry_ts)`) practically relies on **Reflector + RedStone (2 sources)**, meaning settlement can experience up to `max_deviation_bps` spread rather than 3-source fault tolerance, and Reflector's `floor(ts / 300) * 300` quantization adds up to ~5 min settlement lag.
  - Once `settle(id)` succeeds, `settle_price` is locked immutably from storage-bound `m.expiry_ts`; however, any caller can time `settle` within `settlement_window` as individual oracles update asynchronously.
  - Proof of early settlement revert (`M4`): calling `guarded_price_since("BTC", now - 600)` on `price_guard_live_v2` reverted with `Error(Contract, #2)` because RedStone (`PreMinTimestamp`, reason 8) and Chainlink (`PreMinTimestamp`, reason 8) left only 1 source after `min_ts`.

---

## Live Stellar Testnet Deployments (`docs/testnet-deployments.json`)

- **`price_guard_live` v2:** `CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW` *(v1 preserved at `CA7QSJHCZS26AGVF3PKJQYJFO6ONXFOXSSAC3JRGGOHWSVXFH6CJSM5G`)*
- **`mock_usd_v2` (`mUSD`, 7 dec):** `CBQ7JMF6QW3VCAWK4GBBICO5PJYJHXB44DT6QBDUAM45UDGHMQZ2IG7Z`
- **`vault_live_v2` (3-src XLM/USD):** `CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57`
- **Attack Lab v2 (`lab_guard_v2`):** `CCJLLXH4URIN53KWR3B5XCDRLXUHJLA5YKEMAC4XWRK6WLLK4NGOALKZ`
- **`binary_market_lab_v2` (25s horizon / 45s window):** `CAXNC4TMWZVFKTMHBRFKNFOYLPNN6BWG33QTTDLQDP6GZHBHWXE4ADGJ`
- **`binary_market_live_v2` (3600s horizon / 5400s window, BTC/USD):** `CCEJ3XAYTUE4MNLMIVIICJHTOAOBXCUZEGY4WMOBWLUSEF5XLK5QZJID`
- **Calibration (`max_age` provisional until 24h completes):** Reflector `900s`, RedStone `3600s`, Chainlink `4200s`, `max_deviation_bps = 200`, `min_sources = 2`.

---

## How to Run

### Prerequisites
- Rust `1.93+` + `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- `stellar-cli` (`v30.1.0+`), Node.js (`v20+`), Python `3.10+`

```bash
npm install
npm test                  # Runs all Rust unit + proptests & Web Vitest
stellar contract build    # Compiles all Soroban WASMs (target/wasm32v1-none/release/*.wasm)
python scripts/analyze_telemetry.py
```
