# Terms of Use

**Effective Date:** December 17, 2026  
**Project:** TriadGuard  
**Web Interface:** <https://triad-guard.vercel.app>  
**Source Repository:** <https://github.com/hoanlv214/triad-guard>

These Terms of Use ("Terms") govern your access to and use of the TriadGuard web interface, open-source tooling, and smart contract integrations (collectively, the "Interface"). By accessing or using the Interface, or by connecting a Stellar wallet and signing transactions targeting the TriadGuard smart contracts, you agree to be bound by these Terms.

---

## 1. Experimental Testnet Software & Non-Custodial Interface

- **Stellar Testnet Only:** The TriadGuard Interface and deployed contracts operate strictly on the **Stellar Testnet** (`Protocol 30`) for technical evaluation, hackathon demonstration (Stellar Hacks: Full Orbit), and multi-oracle security research. Testnet XLM, `mUSD` (`mock_usd_v2`), and simulated demo positions have **no monetary value**, cannot be redeemed for fiat or mainnet assets, and may be reset if Stellar resets Testnet state.
- **Purely Non-Custodial:** TriadGuard is an open-source client-side interface that constructs unsigned Stellar/Soroban transactions for your independent review. You retain sole custody and control over your wallet keys (e.g., Freighter, Varial, or Reown / WalletConnect-compatible wallets). TriadGuard contributors never take custody of your funds, never hold your secret keys, and cannot reverse, cancel, or recover signed blockchain transactions.

---

## 2. Eligibility & Regulatory Compliance

By using the Interface, you represent and warrant that:

1. You are at least **18 years old** or the age of majority in your jurisdiction, whichever is higher.
2. You are not located in, ordinarily resident in, or acting on behalf of any person or entity in a comprehensively sanctioned jurisdiction (including Cuba, Iran, North Korea, Syria, Crimea, or the Donetsk/Luhansk regions of Ukraine), nor listed on any U.S. OFAC, United Nations, European Union, or UK sanctions list.
3. Your use of blockchain software, multi-oracle prediction interfaces, and non-custodial wallets complies with all applicable laws and regulations in your jurisdiction. Prediction-market mechanics may be restricted or regulated in certain jurisdictions; you are solely responsible for determining whether your use is permitted where you reside.

---

## 3. Protocol Mechanics, Resolution & Refund Rules

Interactions with TriadGuard's on-chain contracts execute deterministically according to deployed Soroban smart contract code rather than human discretion:

- **Two-Step Blind Pari-Mutuel (`binary_market` v3):**
  - Users stake Testnet XLM into a zero-fee (`0%`) Up/Down pool **before** `betting_close_ts`. At the time of staking, the target price (`strike`) is unset (`0`).
  - After `betting_close_ts`, any permissionless caller or keeper may invoke `lock_strike` once `price_guard` v2 obtains a valid 2-of-3 fresh quorum (`Reflector`, `RedStone`, `Chainlink`) with oracle timestamps strictly greater than `betting_close_ts` (`ts > betting_close_ts`).
  - Each active round runs for its immutable `duration` (`3600s` by default) from `strike_locked_ts` (`expiry_ts = strike_locked_ts + duration`). Once `expiry_ts` is reached, `settle` resolves the round using `price_guard` v2 with `ts > expiry_ts`:
    - `settle_price > strike` -> **Up wins**
    - `settle_price < strike` -> **Down wins**
    - `settle_price == strike`, empty winning pool, or oracle window expiration (`void_unlocked` after `lock_deadline` or `void_unsettled` after `settle_deadline`) -> **Voided (100% stake refund eligible via `claim`)**.
  - Winning payouts compute `floor(stake * total_pool / winning_pool)` using checked integer arithmetic; integer division dust remains in the contract.
- **Explicit Mock & Experimental Disclosures:**
  - **Demo Rounds (`binary_market_lab_v3` / `lab_guard_v2`):** Use controllable `mock_oracle` contracts for short-duration demonstrations of settlement and 100% refund paths, visibly labeled *"Mock oracle demo"* in the Interface.
  - **Lending Vault Attack Lab (`lending_vault` v2):** Pairs Testnet `XLM SAC` with admin-minted `mock_usd_v2` (`mUSD`) to compare single-oracle vulnerabilities against `price_guard` protection.
  - **AMM Module (`contracts/prediction_amm`):** Marked **Experimental** in the repository and excluded from the supported demo interface.

---

## 4. Assumption of Risk

By using the Interface, you acknowledge and accept the following technical risks:

1. **Unaudited Software:** TriadGuard smart contracts and frontend code are experimental hackathon software and have **not** undergone a formal third-party security audit. Bugs or unexpected edge cases could cause reverted transactions or loss of Testnet tokens.
2. **Oracle & Liveness Limitations:** As documented in our [README](../README.md) threat model:
   - `price_guard` requires ≥ 2-of-3 healthy feeds within ±200 bps deviation and freshness thresholds; it cannot defend against collusion by 2-of-3 oracle providers.
   - RedStone and Chainlink Testnet feeds return latest values only, so permissionless callers could select execution timing inside the 40-minute `lock_window` / `settle_window` if no keeper races them, or wait out an unguarded deadline to force a `Voided` refund.
   - Because Testnet oracle quorum lag can reach ~33–36 minutes empirically, valid rounds may honestly transition to `Voided` (100% refund) if quorum is not reached within the 40-minute window.
3. **Reference Chart vs. Settlement Price:** The 1-minute live spot price chart displayed in the Interface (sourced from Coinbase Exchange / Binance Vision public APIs for real-time visual context) is **informational only**. On-chain target locking and final settlement are governed **exclusively** by the `price_guard` v2 3-oracle median on Stellar Testnet.
4. **Irreversibility & Network Outages:** Blockchain transactions cannot be undone once finalized, and Soroban RPC or Testnet validators may experience congestion, downtime, or ledger resets.

---

## 5. No Financial, Investment, Legal, or Tax Advice

Nothing in the Interface, documentation, odds displays, payout estimators, or charts constitutes financial, investment, trading, legal, or tax advice. You are solely responsible for all decisions made when interacting with any smart contract or wallet.

---

## 6. Prohibited Conduct

You agree not to:

- Use automated traffic or denial-of-service techniques to overload public Testnet RPC endpoints or hosting infrastructure associated with the Interface;
- Misrepresent mock-oracle demo results (`binary_market_lab_v3`) or `mUSD` values as live Mainnet activity or real-money performance;
- Circumvent sanctions screening, regional restrictions, or exploit vulnerabilities for unauthorized disruption of Testnet demonstrations.

*(Note: Submitting permissionless `lock_strike`, `settle`, or `void_*` calls strictly as designed by the public contract specification is permitted protocol behavior.)*

---

## 7. Intellectual Property & Open-Source License

- **Codebase:** Source code in the TriadGuard repository is licensed under the **[MIT License](../LICENSE)** unless explicitly noted otherwise for third-party dependencies.
- **Third-Party Marks:** References to Stellar, Soroban, Reflector, RedStone, Chainlink, Freighter, Varial, Reown, Coinbase, Binance, or Vercel remain the property of their respective owners and do not imply endorsement.

---

## 8. Disclaimers & Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE INTERFACE AND ASSOCIATED SMART CONTRACTS ARE PROVIDED **"AS IS"** AND **"AS AVAILABLE"** WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, OR UNINTERRUPTED AVAILABILITY.

TO THE FULLEST EXTENT PERMITTED BY LAW, THE TRIADGUARD CONTRIBUTORS SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, TESTNET TOKENS, OR OPPORTUNITY ARISING FROM OR RELATED TO YOUR USE OF THE INTERFACE OR ANY UNDERLYING BLOCKCHAIN NETWORK.

---

## 9. Updates to These Terms

These Terms may be updated from time to time by updating [`docs/TERMS.md`](./TERMS.md) in the public repository with a revised Effective Date. Continued use of the Interface after updates constitutes acceptance of the revised Terms.
