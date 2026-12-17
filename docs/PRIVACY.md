# Privacy Policy

**Effective Date:** December 17, 2026  
**Project:** TriadGuard  
**Web Interface:** <https://triad-guard.vercel.app>  
**Source Repository:** <https://github.com/hoanlv214/triad-guard>

TriadGuard is a non-custodial, client-side Web3 application built for the Stellar Testnet. This Privacy Policy explains plainly what information is (and is not) handled when you visit or use the Interface.

---

## 1. Zero First-Party Backend & Minimal Data Collection

TriadGuard operates **without a proprietary backend API or user database**:

- **No Accounts or KYC:** We do not require account registration, names, email addresses, government IDs, or phone numbers to view markets or inspect Testnet contract states.
- **No Private Keys:** Wallet connection and transaction signing occur entirely inside your browser extension or mobile wallet app. TriadGuard never sees, receives, or stores secret keys or recovery phrases.
- **No Advertising Trackers:** The Interface does not embed third-party ad pixels, cross-site marketing cookies, or behavioral profiling SDKs.

---

## 2. Browser Local Storage

The Interface stores minimal non-personal UI preferences locally in your browser's `localStorage` (which never leaves your device unless inspected by client scripts you approve):

- `triadguard_sidebar_collapsed`: remembers whether the left navigation rail is expanded or collapsed (`"0"` or `"1"`).
- **Wallet Adapter Session Data:** Connecting a wallet via Freighter, Varial, or Reown / WalletConnect causes those respective wallet SDKs to store temporary session state in browser storage strictly to maintain your active connection across page reloads.

Clearing your browser site data removes all locally stored preferences and wallet sessions.

---

## 3. Public Blockchain Data

When you submit a transaction to Stellar Testnet contracts (`price_guard_live_v2`, `binary_market_live_v3`, `binary_market_lab_v3`, `lending_vault`, or `XLM SAC`):

- Your public Stellar address (`G...`), stake sizes, market IDs, contract invocations, and timestamps are broadcast to and permanently recorded on the **public Stellar Testnet ledger**.
- Because public ledgers are immutable and replicated globally, TriadGuard cannot edit, obscure, or delete on-chain transaction records.

---

## 4. Third-Party Services Contacted by Your Browser

Because TriadGuard runs as a static frontend connecting directly to public infrastructure, your browser initiates network requests directly to third-party providers that process standard connection metadata (such as IP address and HTTP user-agent) under their own privacy policies:

| Provider / Service | Purpose |
| :--- | :--- |
| **Vercel** (`triad-guard.vercel.app`) | Static hosting & edge delivery of the web application bundle. |
| **Stellar Testnet Soroban RPC & Horizon** | Read-only contract simulations (`get_market`, `inspect_price`, `prices`), transaction submission, and Testnet proof queries. |
| **Coinbase Exchange API** & **Binance Vision API** | Live 1-minute BTC/ETH/XLM public USD spot candles for the price chart (no API keys or user credentials transmitted). |
| **Google Fonts** | Loading `Sora` and `JetBrains Mono` typography stylesheets. |
| **Wallet Providers (Freighter, Varial, Reown / WalletConnect)** | Wallet discovery, connection approval, and client-side transaction signing when you click *Connect*. |
| **Stellar Expert** *(outbound links only)* | Public block explorer when you click contract or transaction links. |

---

## 5. Security & Children's Privacy

- **Eligibility:** The Interface is intended only for individuals **18 years of age or older** (or the applicable age of majority). We do not knowingly interact with or collect data from minors.
- **Security:** Because TriadGuard holds zero user databases or custodial secrets, always verify contract IDs in [`docs/testnet-deployments.json`](./testnet-deployments.json) and transaction simulation details inside your wallet prompt before signing.

---

## 6. Changes to This Policy

If TriadGuard adds new RPC endpoints, telemetry features, or wallet adapters, this document will be updated in [`docs/PRIVACY.md`](./PRIVACY.md) with an updated Effective Date. For technical questions or repository issues, open an issue on <https://github.com/hoanlv214/triad-guard/issues>.
