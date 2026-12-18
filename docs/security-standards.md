# TriadGuard — SDF DeFi Security Standards & 2026 Ecosystem Alignment

**Target Network:** Stellar Protocol 30 ("Bell") · `soroban-sdk 30.0.0` (`wasm32v1-none`) · `@stellar/stellar-sdk 17.5.0`  
**Audit & Verification Entry Point:** `npm run judge` (`scripts/judge.py`)

This document maps TriadGuard's on-chain implementation against the **Stellar Development Foundation (SDF) DeFi Security Standards & Best Practices (2026)**, **Stellar Fuzzing & Property Testing**, **SEP-40 Oracle Composability**, and **Stellar Registry** provenance.

---

## 1. DeFi Security Standards Matrix

| Standard Area | Requirement | TriadGuard Enforcement | Proof / Source |
| :--- | :--- | :--- | :--- |
| **Oracle Integrity & Manipulation Defense** | Multi-source feeds, deviation limits, strict freshness, DoS isolation | `price_guard` v2 aggregates Reflector (`14` dec, `900s` max age), RedStone (`8` dec, `3600s`), Chainlink (`18` dec, `4200s`); enforces `min_sources >= 2`, `max_deviation_bps = 200`, `FUTURE_GRACE = 60s`, `try_*` call isolation, and `guarded_price_since(asset, boundary + 1)` | [`contracts/price_guard/src/lib.rs`](../contracts/price_guard/src/lib.rs), [`crates/guard_math/src/lib.rs`](../crates/guard_math/src/lib.rs) |
| **Circuit Breakers & Safe User Exits** | Fail-closed halt on anomaly + oracle-free exit paths | Any `< 2` valid sources or `> 200 bps` spread returns `GuardError` fail-closed; `binary_market` exposes permissionless `void_unlocked` / `void_unsettled` 100% refunds; `lending_vault` runs `repay` and `withdraw_collateral` **without** calling the oracle | `L2`/`L3` in [`docs/evidence.md`](./evidence.md), `S5` in `docs/attack-results-v2.json` |
| **Arithmetic & Solvency Invariants** | Checked fixed-point math, zero overflow, invariant fuzzing | Workspace `overflow-checks = true`; `U256`/`I256` normalization to `14` decimals; integer `floor(stake * total_pool / winning_pool)` payout; `22` `proptest` suites across `guard_math` (13) and `binary_market` (9), `72` total Rust tests | [`Cargo.toml`](../Cargo.toml), [`crates/guard_math/src/lib.rs`](../crates/guard_math/src/lib.rs), [`contracts/binary_market/src/lib.rs`](../contracts/binary_market/src/lib.rs) |
| **SEP-40 & Blend Composability** | Standard lending/vault oracle interface | Exposes `decimals() -> 14`, `base() -> Other("USD")`, `resolution() -> 300`, `assets() -> [BTC, XLM, ETH, Stellar(XLM_SAC)]`, and `lastprice(Asset)` as a drop-in feed for Blend pools & vaults | [`contracts/price_guard/src/lib.rs`](../contracts/price_guard/src/lib.rs), verified live in `Oracle Guard` UI tab |
| **Immutable Build Provenance** | Reproducible, verifiable contract artifacts | Exact SHA-256 WASMs published on-chain to Stellar Registry (`stellar-registry-cli v0.3.3`) and verified against Horizon in `npm run verify` | [`docs/testnet-deployments.json`](./testnet-deployments.json), [`scripts/verify_testnet.py`](../scripts/verify_testnet.py) |

---

## 2. Stellar Registry Provenance (Testnet)

Published on Stellar Testnet registry (`CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S`, explorer: [rgstry.xyz](https://rgstry.xyz)) matching exact deployed canonical contract WASM hashes:

| Package (`--wasm-name`) | Version | Verified WASM SHA-256 | Publish Tx (Horizon-Verified) |
| :--- | :--- | :--- | :--- |
| `unverified/triad-price-guard` | `2.0.0` | `eda225f0a5ab95e895790b84e8828002f28bc22768c6f694192d9cdfddc1dcc5` | `cbc0fcd0c0f1f4c15f9c8e16d52cf1c2537cda6c95b3e5ec4aa5aba99214861a` |
| `unverified/triad-binary-market` | `3.0.0` | `2f94307f72b206858e8ecd36b8826e82498d993529fcf777e7d6ade7b3676480` | `a83fb7ca3f6dedae3918070ad033950c292ca40eb8e67ecda01b41d4549f454b` |
| `unverified/triad-lending-vault` | `2.0.0` | `272b6d4117d99b7f85a57d392ee2168067c7882d5857fd8562a43e23cce08cbf` | `16668034b27b831ccdc163c9d058b197a396b2affe7053a777c31312fc3e658c` |

Any judge or builder can verify locally:

```bash
stellar registry fetch-hash unverified/triad-price-guard --network testnet
stellar registry fetch-hash unverified/triad-binary-market --network testnet
stellar registry fetch-hash unverified/triad-lending-vault --network testnet
```

---

## 3. 2026 Stellar Testnet Ecosystem Audit (Probed December 18, 2026)

Every relevant item from the **Stellar Hacks: Full Orbit 2026 Resources** guide was probed against live Stellar Testnet (`https://soroban-testnet.stellar.org`) before deciding what to adopt:

| Resource / Tool | Live Probe Result | Decision for TriadGuard |
| :--- | :--- | :--- |
| **Protocol 30 "Bell" Toolchain** | Active: `soroban-sdk 30.0.0`, `wasm32v1-none`, `stellar 30.1.0`, `@stellar/stellar-sdk 17.5.0`, Varial v7 + Stellar Wallets Kit v2.8 | **Active in production** across all contracts and Web UI |
| **Stellar Registry (`stellar-registry-cli v0.3.3`)** | Published all 3 canonical WASMs on Testnet; `fetch-hash` + Horizon verification pass `100%` | **Applied & verified** (`docs/testnet-deployments.json`, `verify_testnet.py`, UI) |
| **SEP-40 / Blend Integration** | Verified `decimals()`, `base()`, `resolution()`, `assets()`, `lastprice(Stellar(XLM_SAC))` live via RPC | **Applied & surfaced** in `Oracle Guard` tab |
| **RedStone Pull (`@redstone-finance/sdk@1.0.0`)** | Probed `oracle-gateway.a.redstone.finance` & `oracle-gateway-api.b.redstone.finance` -> HTTP `403 Forbidden` without `x-api-key` | **Kept Push Adapter** (`CBIH...6BK3`) so zero API keys or privileged relays are needed by public judges/users |
| **Pyth Pro (`CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52`)** | Contract ABI verified (`verify_update(Bytes)`); off-chain Lazer feed requires Bearer API token | **Skipped on public Testnet**; documented as clean 4th-source extension when an API token is configured |
| **Soroban RPC `queryEvents` (beta)** | Tested `POST https://soroban-testnet.stellar.org` (`method: "queryEvents"`) -> `-32601 method not found` | **Skipped**; rely on standard `getEvents` / Horizon tx verification |
| **Smart Account Kit / OZ Relayer** | Hackathon resources note client kits lack a public audit; Channels relayer requires server API keys; Friendbot targets `G...` EOAs for `XLM SAC` | **Kept audited EOA wallet flows** (`Varial`, `xBull`, `Albedo`, `Hana`, `LOBSTR`, `Rabet`, `WalletConnect`) |

---

## 4. Residual Threat Model Limits

1. **2-of-3 Collusion (`S6`):** A threshold median guard tolerates $f < n/2$ (1 malicious/stale source out of 3), not simultaneous collusion of 2-of-3 feeds.
2. **Testnet Push Oracle Staleness (`Error #9` / `LockWindowExpired`):** Public Testnet RedStone & Chainlink feeds occasionally pause longer than `3600s`–`4200s`; `binary_market` v3 handles this honestly by gating `lock_strike` / `settle` behind `GuardRejected (#9)` and offering permissionless `void_unlocked` / `void_unsettled` 100% refunds.
3. **Keeper Liveness:** If `scripts/binary_market_keeper.py` is offline across a `2400s` window, any participant can submit `lock_strike`, `settle`, or `void_*` permissionlessly.
