# TriadGuard — Multi-Oracle Price Guard & Lock-After-Close Prediction Market on Stellar

> **"Markets that refuse to settle on dirty prices — and the exact oracle attacks blocked on-chain."**

**Event:** Stellar Hacks: Full Orbit (DoraHacks, Dec 14–29, 2026) · **Network:** Stellar Testnet (`Protocol 30`) · **Live App:** [triad-guard.vercel.app](https://triad-guard.vercel.app)

**TriadGuard** is an on-chain Soroban (`soroban-sdk 30`, `wasm32v1-none`) multi-oracle price guard aggregating **Reflector**, **RedStone**, and **Chainlink** directly inside the contract, plus two real XLM SAC reference consumers:

1. **`binary_market` v3 (Primary Demo):** Blind **BTC/USD 1-Hour Pari-Mutuel** prediction market (`0%` fee) where betting closes **before** `lock_strike` sets the strike, eliminating pre-close arbitrage against slow Testnet oracles (`bet → lock_strike → 1h → settle → claim`, or `void_unlocked` / `void_unsettled` 100% refunds).
2. **`lending_vault` v2 (Attack Lab):** Real XLM SAC collateral vault comparing single-oracle vs. `price_guard` v2 across 7 live Testnet attack scenarios (`S1–S7`).
3. **`prediction_amm`:** *Experimental* FPMM + conditional Split/Merge contract kept in `contracts/prediction_amm`; **excluded from the hackathon demo**.

---

## Hackathon Compliance & Provenance

- **Original Work Window:** All commits in git history start on `2026-12-17` (inside the Dec 14–29 submission window; check via `git log --reverse --format="%h %ai %s"`). Zero pre-hackathon code is included.
- **No Secrets:** `.stellar/`, `.env*`, and `*.secret` are excluded via `.gitignore`; `git log` contains zero Stellar `S...` secret seeds.
- **Explicit Mock Disclosures:**
  - **`binary_market_lab_v3` + `lab_guard_v2` (Demo Rounds · Mock Oracle):** Uses `mock_oracle` contracts solely to execute short-duration `L1–L3` settlement/void rounds in real XLM SAC without waiting 2 hours wall-clock. Badged visibly in the Web UI.
  - **`mock_usd_v2` (`mUSD`):** Admin-minted SEP-41 Testnet debt token paired with real `XLM SAC` collateral for `lending_vault` Attack Lab (`S1–S7`).

---

## Live Stellar Testnet Contracts (Canonical v2 / v3)

Deployer: `GCW7HYXJHY2XATQ3P2KJ3MTPKMQXWDV4Q3YVM7VMPKEEPANRDG2W6W4N` · Native `XLM SAC`: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

| Role | Contract ID | Type / Oracle Mode | Deploy Tx |
| :--- | :--- | :--- | :--- |
| **`price_guard_live_v2`** | [`CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW`](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW;;) | Live 3-oracle SEP-40 + `guarded_price_since` | `93f3afe9dfca3fa81331457955fb490ee1f87e6e54306127ae65c0f4d81d91d4` |
| **`binary_market_live_v3`** | [`CALU5XAAECTB5ZTHYLVUSB57D52CNTGZDNOTO333S3RKXTPPTIZIGJRV`](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CALU5XAAECTB5ZTHYLVUSB57D52CNTGZDNOTO333S3RKXTPPTIZIGJRV;;) | Live 3-Oracle BTC 1h Pari-Mutuel (`XLM SAC`) | `c8756c40c10057614b0eaf39579762286897e6f8306563f5a1d577d0cfcbff26` |
| **`binary_market_lab_v3`** | [`CCGOYDDGDG4FFA34DQWAPCOLBM2RGIX77RZPC3ZSSITG7DZUFYVFE67B`](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCGOYDDGDG4FFA34DQWAPCOLBM2RGIX77RZPC3ZSSITG7DZUFYVFE67B;;) | **Short Round · Mock Oracle (`lab_guard_v2`)** | `4296c07de841b2146f4c3fff6f09a204be803a9a13830848790befd75c3c5ce7` |
| **`lab_guard_v2`** | [`CCJLLXH4URIN53KWR3B5XCDRLXUHJLA5YKEMAC4XWRK6WLLK4NGOALKZ`](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCJLLXH4URIN53KWR3B5XCDRLXUHJLA5YKEMAC4XWRK6WLLK4NGOALKZ;;) | 3-Feed Mock Oracle Guard (`BTC3`, `XLM3`, `XLM2`) | `40c843ed1a1214df6a986674a7f1338535448a967dc995ae56e50f281032838d` |
| **`vault_live_v2`** | [`CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57`](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57;;) | Real `XLM SAC` Collateral / `mUSD` Debt Vault | `4cc21313e384182b5f9f8d4df645a493aa989d72d84ec2622a0fd522d5164401` |
| **`mock_usd_v2`** | [`CBQ7JMF6QW3VCAWK4GBBICO5PJYJHXB44DT6QBDUAM45UDGHMQZ2IG7Z`](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CBQ7JMF6QW3VCAWK4GBBICO5PJYJHXB44DT6QBDUAM45UDGHMQZ2IG7Z;;) | Admin-Minted SEP-41 Testnet Mock USD (`mUSD`) | `c4a438244be31956f04885ce5feeccaedd97b514b3954025592d3bc493a58dcf` |

Full tx hashes (`L1–L3` Binary Market proofs, `S1–S7` Vault Attack Lab, `vault_live_v2`, Stellar Registry publications, and upstream Testnet oracles) are recorded in [`docs/evidence.md`](./docs/evidence.md), [`docs/security-standards.md`](./docs/security-standards.md), and [`docs/market-results-v3.json`](./docs/market-results-v3.json).

### Stellar Registry Packages (Testnet · `stellar-registry-cli v0.3.3`)

- `unverified/triad-price-guard@2.0.0` (`eda225f0...1dcc5`) · tx [`cbc0fcd0...`](https://lab.stellar.org/transaction/dashboard?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&txDashboard$transactionHash=cbc0fcd0c0f1f4c15f9c8e16d52cf1c2537cda6c95b3e5ec4aa5aba99214861a;;)
- `unverified/triad-binary-market@3.0.0` (`2f94307f...6480`) · tx [`a83fb7ca...`](https://lab.stellar.org/transaction/dashboard?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&txDashboard$transactionHash=a83fb7ca3f6dedae3918070ad033950c292ca40eb8e67ecda01b41d4549f454b;;)
- `unverified/triad-lending-vault@2.0.0` (`272b6d41...c08cbf`) · tx [`16668034...`](https://lab.stellar.org/transaction/dashboard?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&txDashboard$transactionHash=16668034b27b831ccdc163c9d058b197a396b2affe7053a777c31312fc3e658c;;)

Verify any package hash directly: `stellar registry fetch-hash unverified/triad-price-guard --network testnet` ([rgstry.xyz](https://rgstry.xyz)).

### Current Live Round Status (`binary_market_live_v3`)

- **Live BTC Round #1 (COMPLETE END-TO-END LIVE 3-ORACLE CYCLE):** `id=1` (`10 Up / 8 Down XLM`) completed `create` (`d158ceba...`) → `bet` Up (`5ec59f70...`) & Down (`131434a8...`) → `lock_strike` at `$45,434.25` (`357c91ca...`) → 1h horizon → `settle` at `$45,738.34` (`119e3393...`, `SettledUp`) → `claim` `18.00 XLM` (`cdc3fa3b...`).
- **Active Exact Top-of-Hour UTC Rounds:** **Round #3** (`17:00 UTC`, `ea5164bb...`), **Round #4** (`18:00 UTC`, `333a0bf0...`), and **Round #2** (`19:00 UTC`, `e2b31693...`, `10 Up / 8 Down XLM`) are Open for betting; new top-of-hour rounds are automatically scheduled by the keeper.
- **Short-Round Void & Refund Proofs (`binary_market_lab_v3`, Mock Oracle):** `L1` (`SettledUp`, `$85k` outlier rejected), `L2` (`void_unlocked`), and `L3` (`void_unsettled`) completed with **`0 stroops` remaining** on the lab contract.

---

## Architecture & Two-Step `lock_strike` Lifecycle

```mermaid
flowchart LR
    R["Reflector (14 dec, 300s sec bucket)"] --> PG["price_guard v2 (Quorum + guarded_price_since)"]
    RS["RedStone (8 dec, pkg_ts_ms / 1000)"] --> PG
    CL["Chainlink Proxy (18 dec, sec latest_round)"] --> PG
    PG -->|"lock_strike (ts > close) & settle (ts > expiry)"| BM["binary_market v3 (BTC 1H Pari-Mutuel · XLM SAC)"]
    PG -->|"SEP-40 Asset::Stellar(XLM_SAC)"| VL["vault_live_v2 & Attack Lab (S1-S7)"]
```

| State | Ledger Condition (`now`) | Valid Actions |
| --- | --- | --- |
| `Open` | `now < betting_close_ts` | `bet` (blind pool, `strike = 0`) |
| `AwaitingStrike` *(derived)* | `betting_close_ts <= now <= lock_deadline` | `lock_strike` (`ts > betting_close_ts` -> `expiry_ts = now + duration`) |
| `Locked` | `now < expiry_ts` | *(waiting 1h round clock)* |
| `AwaitingSettle` *(derived)* | `expiry_ts <= now <= settle_deadline` | `settle` (`ts > expiry_ts`) |
| `Settled` / `Voided` | past deadline or finalized | `void_unlocked`, `void_unsettled`, `claim` (`floor(stake * total_pool / winning_pool)`) |

Default windows stored immutably on each market: `duration = 3600s`, `lock_window = 2400s`, `settle_window = 2400s`, `fee_bps = 0`.

---

## Oracle Timestamp Semantics & Threat Model Limits

Verified directly in `contracts/price_guard/src/lib.rs` and `oracles.rs`:
- **Reflector SEP-40:** Stores integer **seconds** rounded to `300s` periods; exposes historical `price(asset, ts)`, though live `price_guard` preserves uniform quorum rules across all feeds.
- **RedStone:** `package_timestamp` is in **milliseconds** and floored via `package_timestamp / 1000`; **latest price only** on Testnet.
- **Chainlink Proxy:** `round.timestamp` is in **seconds**; **latest round only** on Testnet.
- **Strict `>` Enforcement:** `guard_math` checks `timestamp >= min_timestamp`. Without modifying guard rules, `binary_market` enforces strict `timestamp > boundary` on `lock_strike` and `settle` via `guarded_price_since(asset, boundary + 1)` plus `q.timestamp > boundary`.

### Known Limitations (Threat Model)
1. **Window Timing Choice (`lock_strike` / `settle`):** Any permissionless caller can pick *when* inside the `2400s` (40m) window to submit if no keeper or counterparty races them.
2. **Keeper Liveness Dependency:** If `scripts/binary_market_keeper.py` stops, a disadvantaged bettor can wait past `lock_deadline` / `settle_deadline` to trigger a 100% `void_*` refund.
3. **Latest-Only Oracles on Testnet:** RedStone and Chainlink Proxy only expose latest values, preventing arbitrary retrospective settlement once windows expire.
4. **40m Window vs. 36m Empirical Quorum Lag:** Testnet calibration (`docs/calibration.json`) measured BTC quorum completion `km_p50 = 884s (~15m)`, `km_p95 = 1,977s (33m)`, `max = 2,144s (~36m)`; genuine live rounds can still honestly `void` under slow oracle updates.
5. **2-of-3 Collusion (`S6`):** A median guard tolerates $f < n/2$ (1-of-3 fault), not 2-of-3 oracle collusion.

---

## Quickstart & Judge Verification (Zero Private Keys Required)

### 1-Command Verification (Recommended)

```bash
git clone https://github.com/hoanlv214/triad-guard.git && cd triad-guard
./scripts/judge.sh          # macOS / Linux (add --dev to launch localhost:5173)
# Windows PowerShell: .\scripts\judge.ps1   |   Cross-platform: npm run judge
```

Verifies git provenance & zero secrets (`S...`), all 72 Rust/Soroban tests, 42 Web Vitest tests + TypeScript/Vite build, all 48 Stellar Testnet Horizon deploy/registry/proof tx hashes, and live Vercel + Testnet RPC health.

### Prerequisites
- Rust (`wasm32v1-none` target: `rustup target add wasm32v1-none`), Node.js `v20+`, Python `3.10+`
- Optional for Testnet CLI writes / rebuilds: `stellar-cli` (`v30+`)

```bash
git clone https://github.com/hoanlv214/triad-guard.git && cd triad-guard
npm install

# 1. Run all unit + proptests (72 Rust tests across 7 crates + 42 Web Vitest tests = 114 tests, 0 warnings)
npm test

# 2. Verify all deployed contract & proof tx hashes live against Stellar Testnet Horizon (no keys needed)
npm run verify

# 3. Typecheck & build Web dashboard
npm run web:build

# 4. Launch Web dashboard (connects read-only to live Testnet RPC)
npm run web:dev

# 5. Optional: compile Soroban WASMs (128 KiB limit safe; binary_market.wasm = 16.9 KB)
stellar contract build

# 6. Optional: run the stateless 30s keeper against live binary_market_live_v3
npm run keeper
```

---

## Repository Structure

| Path | Purpose |
| :--- | :--- |
| `crates/guard_math` | Pure `#![no_std]` fixed-point normalization, median, deviation, `min_ts`, and 13 `proptest` invariants |
| `contracts/price_guard` | Soroban SEP-40 guard (`guarded_price_since`, `inspect_price_since`, 24 tests) |
| `contracts/binary_market` | Two-step Lock-after-Close Pari-Mutuel market v3 (real `XLM SAC`, 9 boundary/quorum/floor proptests) |
| `contracts/lending_vault` | Real `XLM SAC` collateral vault (`60%` LTV / `75%` liq / `5%` bonus, 17 tests) |
| `contracts/prediction_amm` | *[Experimental · Excluded from Demo]* Conditional split/merge + FPMM AMM (6 tests) |
| `contracts/mock_oracle` & `mock_usd` | Testnet Attack Lab mock oracle & SEP-41 `mUSD` token (3 tests) |
| `scripts/verify_testnet.py` | Zero-key Horizon API verifier for canonical deploy & proof tx hashes (`npm run verify`) |
| `scripts/binary_market_keeper.py` | Restart-safe 30s keeper writing `data/keeper_log.jsonl` (`npm run keeper`) |
| `scripts/oracle_logger.py` & `analyze_telemetry.py` | Live Testnet + Mainnet 18-feed telemetry sampler & Kaplan-Meier calibration |
| `packages/web` | React + Vite live dashboard (`Live BTC 1h`, `Demo Rounds (Mock Oracle)`, `Oracle Guard`, `Attack Lab S1–S7`, `Latency Data`) |

---

## Market Validation Log (Stellar Ecosystem / Prediction Users)

*Interviews scheduled Dec 18–26, 2026 to validate lock-after-close oracle gating directly with Stellar builders and prediction-market users (entries will be logged here verbatim as conducted — zero fabricated feedback).*

---

## License & Legal

- **Open-Source License:** [MIT License](./LICENSE)
- **DeFi Security Alignment:** [`docs/security-standards.md`](./docs/security-standards.md) (SDF 2026 DeFi security standards, SEP-40 & Blend composability, Stellar Registry provenance, 2026 oracle audit)
- **Terms of Use:** [`docs/TERMS.md`](./docs/TERMS.md) (Testnet experimental software, non-custodial execution, risk & mock disclosures)
- **Privacy Policy:** [`docs/PRIVACY.md`](./docs/PRIVACY.md) (Zero first-party database, client-side RPC & public ledger transparency)
