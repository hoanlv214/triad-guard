# TriadGuard — Verified Stellar Testnet Evidence Register

**Network:** Stellar Testnet (`https://soroban-testnet.stellar.org` / Horizon `https://horizon-testnet.stellar.org`)  
**Deployer / Keeper Account:** `GCW7HYXJHY2XATQ3P2KJ3MTPKMQXWDV4Q3YVM7VMPKEEPANRDG2W6W4N`  
**Zero-Key Verification:** Run `npm run verify` (`python scripts/verify_testnet.py`) to re-check every transaction hash below live against Horizon.

---

## 1. Canonical Active Contracts (`v2` / `v3`)

| Role | Contract ID | WASM Hash (`sha256`) | Deploy Tx |
| :--- | :--- | :--- | :--- |
| **`price_guard_live_v2`** | `CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW` | `eda225f0a5ab95e895790b84e8828002f28bc22768c6f694192d9cdfddc1dcc5` | `93f3afe9dfca3fa81331457955fb490ee1f87e6e54306127ae65c0f4d81d91d4` |
| **`binary_market_live_v3`** | `CALU5XAAECTB5ZTHYLVUSB57D52CNTGZDNOTO333S3RKXTPPTIZIGJRV` | `2f94307f72b206858e8ecd36b8826e82498d993529fcf777e7d6ade7b3676480` | `c8756c40c10057614b0eaf39579762286897e6f8306563f5a1d577d0cfcbff26` |
| **`binary_market_lab_v3`** *(Mock Oracle)* | `CCGOYDDGDG4FFA34DQWAPCOLBM2RGIX77RZPC3ZSSITG7DZUFYVFE67B` | `2f94307f72b206858e8ecd36b8826e82498d993529fcf777e7d6ade7b3676480` | `4296c07de841b2146f4c3fff6f09a204be803a9a13830848790befd75c3c5ce7` |
| **`lab_guard_v2`** *(Mock Feeds)* | `CCJLLXH4URIN53KWR3B5XCDRLXUHJLA5YKEMAC4XWRK6WLLK4NGOALKZ` | `eda225f0a5ab95e895790b84e8828002f28bc22768c6f694192d9cdfddc1dcc5` | `40c843ed1a1214df6a986674a7f1338535448a967dc995ae56e50f281032838d` |
| **`vault_live_v2`** | `CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57` | `272b6d4117d99b7f85a57d392ee2168067c7882d5857fd8562a43e23cce08cbf` | `4cc21313e384182b5f9f8d4df645a493aa989d72d84ec2622a0fd522d5164401` |
| **`mock_usd_v2`** *(Admin Mock `mUSD`)* | `CBQ7JMF6QW3VCAWK4GBBICO5PJYJHXB44DT6QBDUAM45UDGHMQZ2IG7Z` | `abbaa5cef11e92d80745e889743440aed42e28699eb7509dcd9b057bd87ce85f` | `c4a438244be31956f04885ce5feeccaedd97b514b3954025592d3bc493a58dcf` |

### Upstream Live Testnet Oracle Feeds (`price_guard_live_v2`)

- **Reflector CEX (`14` dec):** `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`
- **RedStone BTC Feed (`8` dec):** `CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L` · **Multi-Feed Adapter:** `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3`
- **Chainlink Proxy (`18` dec):** `CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4`
- **SOL Audit:** Reflector lists `SOL/USD`, while RedStone Adapter and Chainlink Testnet proxy do not — `price_guard` fails closed (`FailClosed_MinSources2`) rather than accepting a 1-of-3 oracle market.

### Stellar Registry Publication (Testnet · `stellar-registry-cli v0.3.3`)

Registry Contract: `CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S` ([rgstry.xyz](https://rgstry.xyz))

| Package (`--wasm-name`) | Version | Verified WASM SHA-256 | Publish Tx (Horizon-Verified) |
| :--- | :--- | :--- | :--- |
| `unverified/triad-price-guard` | `2.0.0` | `eda225f0a5ab95e895790b84e8828002f28bc22768c6f694192d9cdfddc1dcc5` | `cbc0fcd0c0f1f4c15f9c8e16d52cf1c2537cda6c95b3e5ec4aa5aba99214861a` |
| `unverified/triad-binary-market` | `3.0.0` | `2f94307f72b206858e8ecd36b8826e82498d993529fcf777e7d6ade7b3676480` | `a83fb7ca3f6dedae3918070ad033950c292ca40eb8e67ecda01b41d4549f454b` |
| `unverified/triad-lending-vault` | `2.0.0` | `272b6d4117d99b7f85a57d392ee2168067c7882d5857fd8562a43e23cce08cbf` | `16668034b27b831ccdc163c9d058b197a396b2affe7053a777c31312fc3e658c` |

---

## 2. Option A `binary_market` v3 Proofs

### A. Live 3-Oracle BTC Rounds (`binary_market_live_v3` · `CALU5XAAECTB5ZTHYLVUSB57D52CNTGZDNOTO333S3RKXTPPTIZIGJRV`)

- **Round #1 (`id=1`, `BTC`, 1h — COMPLETE END-TO-END LIVE 3-ORACLE CYCLE):**
  - `betting_close_ts = 1797520929`, `lock_window = 2400`, `duration = 3600`, `settle_window = 2400`
  - **Pool:** `10.00 XLM` Up (`spike`) vs `8.00 XLM` Down (`lab_liq`) → **Winner payout:** `18.00 XLM` (`0` stroops fee)
  - **Target (`lock_strike`):** `$45,434.2526` at `15:49:49 UTC` (`strike_oracle_ts = 1797522014`) → `expiry_ts = 1797526189` (`16:49:49 UTC`)
  - **Final (`settle`):** `$45,738.3424` (`settle_ts = 1797526200 > expiry_ts`) → **`SettledUp`** (`status = 2`) → `claim` returned **`180000000` stroops (`18.00 XLM`)**
  - **Tx hashes:**
    - `create_market`: `d158ceba1241b7f0f227a0df7a727b6ea6f4c7b2db210b45cdc1f3044c11f08e`
    - `bet (Up 10 XLM)`: `5ec59f70c527d696fe22cc5b93c92d04d7d62c635ec9c0a4de7a4f9eace6623b`
    - `bet (Down 8 XLM)`: `131434a81a1bc7c69b2d59d9f5bea56d9ee7ad40a3b8a0427bcd331d06873948`
    - `lock_strike`: `357c91caedde8a15594b4b0a29a8fd98e1b27a7c22825481c81c19e39741165c`
    - `settle`: `119e3393763eb53b77ebbcd9aeeed373268b24103863a842dab41e7c73a17313`
    - `claim (18 XLM)`: `cdc3fa3bfdf4ddddbcfe3daf0e5141226a4401c7c89573ea422d5781e1d7772f`
- **Round #2 (`id=2`, `BTC`, `19:00:00 UTC`):** `betting_close_ts = 1797534000`, `pool_up = 10 XLM`, `pool_down = 8 XLM`, `Open` (`create_tx`: `e2b31693478df5ce7de4e7a8cc2f67067795c9e87946810ca280233c218234f9`).
- **Auto-Scheduled Top-of-Hour Rounds:** **#3** (`17:00:00 UTC`, `ea5164bb7a0d30063976e3add6fdb8b15a825596a36cbb07ef554171b11c4d06`) and **#4** (`18:00:00 UTC`, `333a0bf0c0f132ab3b962ab17eeb6a36dcda2d845979c1525b5d0c751f9e22ac`), maintained by `scripts/binary_market_keeper.py --auto-schedule-hourly`.

### B. Short-Round Mock-Oracle Proofs (`binary_market_lab_v3` · Real `XLM SAC`)

Final `binary_market_lab_v3` contract balance after `L1–L3`: **`0 stroops`**.

| ID | Scenario | Outcome | Create Tx | Lock Strike Tx | Settle / Void Tx | Claim Tx(s) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **L1** | `BTC3` Lock-after-Close -> `$85k` outlier rejected -> Settled (`$46,050` vs `$45,000`) -> Claim `15 XLM` | `SettledUp` | `7699011c3af22936f970ec123c593d83b243232e28ccda1ca9a867fb11162a7c` | `801e58bbc1d1def7df95a3c4cb603798bd6f54503cc7e69b49ea5a7290b15904` | `ad5465d5176fb2210308c79ced65f550f52db4f26e2243ab38746f6c2d6aa701` | `49a82aa3eecbfd8da74860c224352d49cc630372bc35c5c2da8d7e67186a42de` |
| **L2** | `XLM3` No Quorum in Lock Window -> `void_unlocked` -> 100% Both-Side Refund (`5 + 5 XLM`) | `Voided` | `44a948672ad56c8b0319607357028d8bede03e6724feb7c6d20e69cb7517cfdb` | `—` | `3efe2abb2d0f6e2ba1286db555b7f2dfc6cbd69c5030fe8e7c73fda508464d9b` | `8bcf6e5f330d6272d2ede94b6e781e9114988e7a72bf7dff55422e89cf714945`, `0aa708988963dca2b7682cb5be425c8d9a1a34239ffbf649d219f307e3e7d47f` |
| **L3** | `BTC3` Lock Strike OK -> No Post-Expiry Feed -> `void_unsettled` -> 100% Refund (`4 + 6 XLM`) | `Voided` | `7e27045ded5e2dc5dd0d15aeb8143b59c80ade7cc135225d3eae3cc3921d82ad` | `6da23f323eb4eeb17fecfb4821671624588c17051a76c668cda751d5d04b5675` | `94ff2b51d7cc9a087996e7de8b4fd04f77d2134f634473f25e7763bfd54c0edb` | `55bf460751d6c42aa3c9ed281aa1a217371318c6984ef6abbfe5a52874c5ff4b`, `73631caefc2c3df2558a0cde206658c9f3c87efe08e6c7c2596ceb9ddd9eebd7` |

---

## 3. `vault_live_v2` & Attack Lab (`S1–S7`)

- **`vault_live_v2` (`CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57`) Real XLM SAC Lifecycle:**
  - `deposit(100 XLM)`: `ae008c88363604f1116f2b1d3c7a8120e0696de76350a31b7879462d493581e2`
  - `borrow(5 mUSD)`: `29f697d3fa7b6518a68711cb01034042ccf77865a4be8f5304b1be550e43e351`
  - `repay(5 mUSD)`: `20a5dc3984fbf67613fc525697991e1181de7f833f6763857df76fc49013c5bf`
  - `withdraw(100 XLM)`: `3c9a1e113e431e551f79af9828f353885f274bdb9f28096f0abec630282644fd`

| ID | Attack Vector (`1,000 XLM @ $0.12`, True Cap `$72`) | Unprotected Tx / Outcome | Guarded Outcome |
| :--- | :--- | :--- | :--- |
| **S1** | Feed A `+40%` (`$0.168`) | `5982eb817dcaff2c3a14155a053e7530da379d9f8f5d03d1c325f5251e4f585e` (`100 mUSD` borrowed, `+28` excess) | **Blocked (`Error #3`)** · Feed A excluded `r7@4000bps` |
| **S2** | Feed A stale (`$0.12`), B/C `-20%` (`$0.096`) | `bd134e034535c26418452a410985ef1aae76289f68e003f153016877183daef4` (`70 mUSD` vs `$57.60` cap) | **Blocked (`Error #3`)** · Feed A excluded `r6 StalePrice` |
| **S3** | Feed A wrong decimals (`18` vs `14`) | `bf9f62335e95bc22b4bf4020d3184336d1bd8598166afb7e08c0337c6fcc3382` (`50,000 mUSD` drained on `$120` XLM) | **Blocked (`Error #3`)** · Feed A excluded `r2 InvalidDecimals` |
| **S4** | Feed A returns `0` | Halted (`Error #2` DoS) | **Executed (`7bac861601ebd8fa80e7e0bf61a91f7c50f7238b8e91a51f683582851684ed93`)** · safely borrowed `50 mUSD` |
| **S5** | All 3 feeds stale (`>4200s`) + Oracle-Free Exit | `739d3faa44052f1c3c0501898b26677872de02ac9d4a71d399dca1f150583862` (stale borrow) | **Blocked (`Error #2`)** · `repay` (`818786053d97eb2f72cac342ceede58746704d1464e5e410116fa16223bedd60`) & `withdraw` (`83532e77f4afbc012a50a30311cd517b9dc848202700f9ee63b722cc4413f9d2`) succeeded |
| **S6** | 2-of-3 collusion (`+40%` — Threat Model Limit) | `d3014c078f9bd724b9b47e1c69830338c7855644db2dce7773f23ea133568008` (`100 mUSD`) | **Expected Limit (`32314da1c8799462e85a008972e61ea2150e4f5396054d2353b949bf0dc795bc`)** · honest Feed C mis-excluded `r7@2857bps` |
| **S7** | 2-source `XLM2` divergence (`A +40%` vs `B`) | `85bc3cfe1a148ef19d29e7e574d13a31e94c6706ac12a4254142eca774c27f11` (`100 mUSD`) | **Blocked (`Error #2`)** · `DeviationExceeded 4000bps` fail closed |

---

## 4. Empirical 18-Feed Calibration Snapshot (`docs/calibration.json`)

- **Span:** `153` polls over `2.86 hours` (`1,779` RPC calls, `0.0562%` error rate).
- **Testnet BTC Spread (`bps`):** `p50 = 17.11`, `p95 = 40.41`, `max = 72.14`.
- **Testnet BTC Quorum Latency (`time_to_quorum_after_expiry`, 2-of-3):** `km_p50 = 884s (~15m)`, `km_p95 = 1,977s (33m)`, `max_observed = 2,144s (~36m)`.

---

## Legacy Superseded Deployments (Pre-v3 Archive)

Preserved in `docs/testnet-deployments.json` for historical reference only (`price_guard_live_v1`, `binary_market_live_v2`, `binary_market_lab_v2`, and Experimental `prediction_amm_live_v3`); superseded by the canonical v2/v3 contracts in Section 1.
