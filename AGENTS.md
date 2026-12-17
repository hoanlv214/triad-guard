# AGENTS.md — TriadGuard Judge & Agent Quickstart

## Repository Verification Commands

Run from repository root (`triad-guard/`):

1. **Install Node workspace dependencies (once):**
   ```bash
   npm install
   ```
2. **Run full test suite (Rust `guard_math` proptests + `price_guard` + `mock_oracle` + `lending_vault` + Web Vitest):**
   ```bash
   npm test
   ```
3. **Compile all Soroban contracts (`wasm32v1-none`):**
   ```bash
   stellar contract build
   ```
4. **Launch the Web Dashboard (connects read-only to live Testnet `CA7QSJHCZS26AGVF3PKJQYJFO6ONXFOXSSAC3JRGGOHWSVXFH6CJSM5G`):**
   ```bash
   npm run web:dev
   ```
5. **Query live Testnet `price_guard` via Stellar CLI (requires any funded/generated testnet alias such as `spike`):**
   ```bash
   stellar contract invoke --id CA7QSJHCZS26AGVF3PKJQYJFO6ONXFOXSSAC3JRGGOHWSVXFH6CJSM5G --source-account spike --network testnet --send=no -- inspect_price --asset BTC
   ```

## Important Honest Disclosures

- **Live Testnet contracts:** All IDs in `docs/testnet-deployments.json` are deployed on Stellar Testnet and verified against `target/wasm32v1-none/release/*.wasm`.
- **Empirical telemetry (`data/oracle_telemetry.jsonl` / `packages/web/public/telemetry.json`):** Snapshot exported from `scripts/oracle_logger.py` polling Testnet every 60 seconds.
- **No secrets in repo:** `.stellar/` and local keys are excluded by `.gitignore`.
