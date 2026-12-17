# TriadGuard — Multi-Oracle Price Guard, SEP-40 Drop-In & Lending Attack Lab on Stellar

**TriadGuard** is a Soroban (Protocol 30) multi-oracle price guard that aggregates **Reflector**, **RedStone**, and **Chainlink** on Stellar, enforces per-oracle staleness (`max_age`), verifies decimals on every read, filters outliers via median + pairwise spread bounds (`max_deviation_bps`), and exposes a **SEP-40 drop-in interface** (`decimals`, `base`, `resolution`, `assets`, `lastprice`) alongside a **2-mode comparative lending vault** and **6 repeatable on-chain attack proofs**.

Built net-new for **Stellar Hacks: Full Orbit** (Idea #1: *Price guard*).

---

## Architecture

```mermaid
flowchart LR
    R["Reflector CEX/DEX (14 dec, s)"] --> PG["price_guard Contract (SEP-40 Drop-in, 14 dec)"]
    RS["RedStone Feed / Adapter (8 dec, ms)"] --> PG
    CL["Chainlink Proxy (18 dec, s)"] --> PG
    MO["mock_oracle #1-#3 (Attackable)"] --> PGA["price_guard_arena"]
    MO -->|"Single Oracle (Unprotected)"| VU["lending_vault (Unprotected)"]
    PGA -->|"SEP-40 Drop-in (Guarded)"| VG["lending_vault (Guarded)"]
    PG --> WEB["packages/web (Live Monitor + Attack Lab + Telemetry)"]
```

### Repository Layout

| Path | Purpose |
| :--- | :--- |
| `crates/guard_math` | Pure `#![no_std]` arithmetic, normalization, median, deviation, and quorum engine + `proptest` invariants |
| `contracts/price_guard` | Soroban `soroban-sdk 30.0.0` (`wasm32v1-none`) cross-contract guard + SEP-40 drop-in + `inspect_price` diagnostics |
| `contracts/mock_oracle` | Attackable SEP-40 oracle supporting arbitrary prices, timestamps, decimals, and deliberate panics |
| `contracts/lending_vault` | 2-mode collateralized lending vault (75% LTV, 85% liq threshold, 10% liq bonus) calling SEP-40 `lastprice` |
| `packages/web` | React + Vite + Tailwind + `@stellar/stellar-sdk` UI (Live 3-Oracle Monitor, 6-Vector Attack Lab, Telemetry Charts) |
| `scripts/` | `oracle_logger.py` (60s sampler), `analyze_telemetry.py`, `deploy_testnet.py`, `run_attacks_testnet.py`, `export_web_data.py` |
| `docs/` | `spec.md`, `testnet-deployments.json`, `attack-results.json`, `evidence.md` |

---

## Compatibility Note: Blend & SEP-40 Protocols

Blend pools consume any oracle implementing SEP-40 `decimals()` and `lastprice(Asset::Stellar(sac_address))`. Because Blend pool oracle addresses are immutable once a pool is created, `price_guard` acts as a **drop-in oracle when deploying new Blend pools or any SEP-40 lending protocol**—only one contract address changes, with zero changes to consumer math. Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) is aliased on `price_guard_live` via `set_asset_alias`.

---

## Threat Model & Calibrated Parameters

| Parameter | Current Value | Basis & Trade-off |
| :--- | :--- | :--- |
| `Reflector max_age` | `900 s` | Reflector pushes every `~300 s` on Testnet; `900 s` tolerates 2 missed heartbeats |
| `RedStone max_age` | `3600 s` | Push deviation feed; observed `1195–1564 s` ages during low BTC volatility |
| `Chainlink max_age` | `3600 s` | Proxy round feed; observed `961–2126 s` ages before 0.5% BTC moves |
| `max_deviation_bps` | `200 bps` (2.0%) | Live 3-oracle spread observed at `3–32 bps`; `200 bps` absorbs normal noise while blocking manipulation |
| `min_sources` | `>= 2` | Rejects single-source fallback; if 2 sources remain, enforces direct pairwise spread `<= max_deviation_bps` |

**Explicit Threat Model Boundary (2-of-3 Collusion):** A 3-oracle median guard tolerates $f = 1$ faulty, stale, panicking, or manipulated oracle. As demonstrated explicitly in **Attack #6**, if **2 of 3 oracles collude simultaneously**, the median shifts to the colluding price and excludes the honest source.

---

## Live Stellar Testnet Deployments

All contract IDs and transaction hashes are recorded in [`docs/testnet-deployments.json`](docs/testnet-deployments.json) and [`docs/evidence.md`](docs/evidence.md):

- **`price_guard_live` (Real Reflector + RedStone + Chainlink):** `CA7QSJHCZS26AGVF3PKJQYJFO6ONXFOXSSAC3JRGGOHWSVXFH6CJSM5G`
- **`price_guard_arena` (Attack Arena):** `CAOLCSQT6RGKANT4CUJID2MXOO264R3IMMXITEZHZI6O5QGWT6F4ER42`
- **`vault_unprotected` (Single Oracle):** `CDVHNCWHGAG7N7HYECCL5N23QZOUMYBTCOFLGGLVP7A2SGOH5TDLMXUV`
- **`vault_guarded` (`price_guard` SEP-40):** `CBDFRH44DOY3UMWTMBKRLPXCHCDFOTY5JMB2SJR7TXPXHA5ZUCBSJCPD`

---

## How to Run

### Prerequisites
- Rust + `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- `stellar-cli` (`v30.1.0+`)
- Node.js (`v20+`) and Python `3.10+`

### 1. Run All Rust Unit Tests, Property Tests (`proptest`), and Web Tests

```bash
npm install
npm test
```

### 2. Build All 3 Soroban WASMs

```bash
stellar contract build
```

### 3. Start the Web Dashboard (Live Testnet RPC + Attack Simulator + Telemetry)

```bash
npm run web:dev
```

*(Reads directly from Stellar Testnet RPC via `@stellar/stellar-sdk` — no browser wallet or API key required.)*

### 4. Re-Run the 6 Live Testnet Attacks (Optional, requires Friendbot-funded `spike` key)

```bash
stellar keys generate spike --network testnet --fund
npm run demo
```

---

## Third-Party Libraries

- `soroban-sdk` `30.0.0`, `proptest` `1.x`
- `@stellar/stellar-sdk` `17.5.0`, React `19`, Vite `6`, TailwindCSS `3`, `lucide-react`, `vitest`
