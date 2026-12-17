# TriadGuard — Live Stellar Testnet Evidence

**Network:** Stellar Testnet (`soroban-testnet.stellar.org`)
**Deployer / Test Account:** `GCW7HYXJHY2XATQ3P2KJ3MTPKMQXWDV4Q3YVM7VMPKEEPANRDG2W6W4N`

## 1. Versioned Deployed Contracts

| Version / Role | Contract ID | WASM Hash | Deploy / Config Tx |
| :--- | :--- | :--- | :--- |
| `price_guard` **v2** (Live SEP-40 + `guarded_price_since`, BTC 3-src & XLM 3-src) | `CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW` | `eda225f0a5ab95e8...` | deploy `93f3afe9dfca3fa81331457955fb490ee1f87e6e54306127ae65c0f4d81d91d4` / BTC `5807a2658e535dcc0e7d354d6ae4367df6f838c233bf2bab6d99c10324557e09` / XLM `ffcee8f3615e0acb66adf6dc9d243a86908cae6cb30108793cb7b484b16c2552` / alias `6ce236697fc6fa885bb2cdb4002d5859d97da7cd53648764a22d695b52e0e586` |
| `price_guard` **v1** (Preserved — initial 3-src BTC & 2-src XLM) | `CA7QSJHCZS26AGVF3PKJQYJFO6ONXFOXSSAC3JRGGOHWSVXFH6CJSM5G` | `e2f6cb0f2df0d6e6...` | deploy `e91ade64ce2d78b8f65005927d335ecc32b658af1e45a73b0e17e41fce2e28e0` |
| `price_guard_arena` **v1** (Attack Arena, 3 mock feeds) | `CAOLCSQT6RGKANT4CUJID2MXOO264R3IMMXITEZHZI6O5QGWT6F4ER42` | `e2f6cb0f2df0d6e6...` | deploy `a177a451f0b07fc0457b2b830591557f44c230a76ce59c74732bf48160b681af` |
| `vault_unprotected` **v1** (Single Oracle, internal ledger baseline) | `CDVHNCWHGAG7N7HYECCL5N23QZOUMYBTCOFLGGLVP7A2SGOH5TDLMXUV` | `1f29a7c066f52f94...` | deploy `8b51a62b00214dcaef5669b0c90d49da0a55ab8cb87dcbb0a8c6f70bf898fc9b` |
| `vault_guarded` **v1** (`price_guard` SEP-40, internal ledger baseline) | `CBDFRH44DOY3UMWTMBKRLPXCHCDFOTY5JMB2SJR7TXPXHA5ZUCBSJCPD` | `1f29a7c066f52f94...` | deploy `34591d0cf4522a2b7e84d1e963deeee03a9c70828578e5aad2ea19bd4d9c91fa` |

### Live Reads on `price_guard` v2 (`CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW`)

- `get_price("BTC")`: `{"decimals":14,"price":"4548492305299314000","sources_used":3,"timestamp":1797503429}`
- `get_price("XLM")`: `{"decimals":14,"price":"11826997560745","sources_used":3,"timestamp":1797503474}`
- `lastprice(Stellar(CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC))`: `{"price":"11826997560745","timestamp":1797503474}`

### Previous v1 Reads & Attack Arena Baseline (`price_guard` v1 + `price_guard_arena` v1)

## 2. Live Production Oracle Reads (`price_guard_live`)

- **BTC/USD (`get_price` / SEP-40 `lastprice`):** `$44,948.05` (`sources_used: 3`, `oldest_timestamp: 1797499843`, raw SEP-40: `{"price": "4494805385114000000", "timestamp": 1797499843}`)
- **XLM/USD (`inspect_price`):** `$0.11759` (`sources_used: 2`, `oldest_timestamp: 1797500490`)

## 3. Live Testnet Attack Arena Results (6 Scenarios)

| Scenario | Unprotected Vault | Guarded Vault | Guarded Verdict (`inspect_price`) | Summary |
| :--- | :--- | :--- | :--- | :--- |
| 1. Stale price during -40% crash | EXPLOITED (`9f6937d4db1c...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:r6@0bps, o2:r0@0bps, o3:r0@0bps]` | Unprotected borrows $33,750 ($13.5k bad debt); Guard rejects stale o1 (reason 6) & blocks borrow (Error #3) |
| 2a. Single oracle +40% pump (over-borrow) | EXPLOITED (`88864812d0ba...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:r7@4000bps, o2:r0@0bps, o3:r0@0bps]` | Unprotected borrows $47,000 ($13.25k unbacked); Guard excludes o1 (reason 7) & blocks (Error #3) |
| 2b. Single oracle -35% dump (unfair liquidation) | EXPLOITED (`464731f4d425...`) | BLOCKED (`Error(Contract, #4): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:r7@3500bps, o2:r0@0bps, o3:r0@0bps]` | Unprotected liquidates healthy user (1.0 BTC seized); Guard excludes o1 & protects position (Error #4) |
| 3. Two dead / trapping oracles | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=False used=0 [o1:r1@0bps, o2:r1@0bps, o3:r0@0bps]` | Both fail closed safely with VaultError::OracleUnavailable (#2); Guard reports CallFailed + InsufficientSources (#2) |
| 4. Wrong decimals (18 vs 14) | EXPLOITED (`b67958ae6f75...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:r2@0bps, o2:r0@0bps, o3:r0@0bps]` | Unprotected borrows $1,000,000 on 1 BTC; Guard rejects wrong decimals (reason 2) & blocks (Error #3) |
| 5. Future timestamp (+600s + 2x price) | EXPLOITED (`c637a1edc78b...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:r5@0bps, o2:r0@0bps, o3:r0@0bps]` | Unprotected borrows $40,000 on spoofed $90k feed; Guard rejects future ts (reason 5) & blocks (Error #3) |
| 6. 2-of-3 collusion (Threat Model Limit) | EXPLOITED (`ad4870fea6b8...`) | EXPLOITED (`5d58f30a9fbe...`) | `ok=True used=2 [o1:r0@0bps, o2:r0@0bps, o3:r7@2857bps]` | EXPECTED LIMIT: 2 colluding oracles shift median to $63k; both vaults accept $47k borrow |

## 4. v2 Real-Token Lending Vault & Attack Lab (`XLM SAC` Collateral + Admin-Minted Testnet `mUSD` `CBQ7JMF6QW3VCAWK4GBBICO5PJYJHXB44DT6QBDUAM45UDGHMQZ2IG7Z`)

> **Important Disclosure:** Only the collateral (`XLM SAC` `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) uses real native Testnet XLM tokens. Debt (`mUSD`) is an admin-minted Testnet SEP-41 mock USD token (`1 mUSD = $1`) seeded into vault liquidity pools.
> **Damage Definition ("thiệt hại"):** Dollar loss / excess credit = `borrowed_mUSD - max_borrow(true_reference_price)`. Scenarios **S4** (liveness benefit) and **S5** (stale-price acceptance with no price move measured) are separated from dollar-loss scenarios.

**Recorded:** 2026-12-17T11:25:14.121611Z
- **`vault_live_v2` (`price_guard_live_v2` 3-source XLM/USD):** `CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57`
  - `deposit(100 XLM)`: `ae008c88363604f1116f2b1d3c7a8120e0696de76350a31b7879462d493581e2` | `borrow(5 mUSD)`: `29f697d3fa7b6518a68711cb01034042ccf77865a4be8f5304b1be550e43e351` (`fee_charged=17744`, `non_refundable=11403`, `refundable=6241`, `rent=6006` stroops) | `repay(5 mUSD)`: `20a5dc3984fbf67613fc525697991e1181de7f833f6763857df76fc49013c5bf` | `withdraw(100 XLM)`: `3c9a1e113e431e551f79af9828f353885f274bdb9f28096f0abec630282644fd`
  - Same-ledger-window `simulateTransaction` (ledgers `6297149–6297150`): `get_price("XLM") = 204,253` stroops (`6,566,295` CPU, `15` ro), `lastprice(Stellar(XLM_SAC)) = 204,503` stroops (`6,635,376` CPU, `16` ro), `borrow(5 mUSD) = 210,798` stroops (`8,434,854` CPU, `20` ro, `3` rw). Note: `Chainlink XLM` alone charges `~202,175` stroops in TTL rent when its ~35 KB entries decay between relayer pushes vs `6,006` rent immediately after a relayer update.
- **Attack Lab v2 Contracts:** `lab_guard_v2=CCJLLXH4URIN53KWR3B5XCDRLXUHJLA5YKEMAC4XWRK6WLLK4NGOALKZ`, `vu3=CBBFBRQJXBNI4VVRMS2WLX4PAGEYC6YUU53AEOGTU5UCTEKNC7ZV4CQC`, `vg3=CAPMOIG3U5KALJZBNHN7UITNEK65CQXPJPIZBGBWPOC4QNIA5YFWJ36A`, `vu2=CB7CKAWS5Z26Q4544IL5XZFOOLMOL7RZM2VUT5HSAWM4J37TREPJA5JX`, `vg2=CBEI44T4JJWVGJLW7WRQYLRZHU6WSJNJL7ZLN6LZCS6ASFEZQUBMDXY3`

| ID | Category | Attack | Unprotected Vault | Guarded Vault | Damage / Outcome (`mUSD` vs True Cap `$72.00` on `1,000 XLM @ $0.12`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **S1** | Dollar Loss Prevented | Feed A +40% (`$0.168`) | `EXPLOITED` (`5982eb817dca...`) | `BLOCKED` (`Error(Contract, #3)`) | **U:** `+28.00 mUSD` excess borrow (`100 mUSD` borrowed; immediately >75% liq threshold) / **G:** `0.00 mUSD` (Feed A excluded `r7@4000bps`) |
| **S2** | Dollar Loss Prevented | Feed A stale (`$0.12`), B/C `-20%` (`$0.096`) | `EXPLOITED` (`bd134e034535...`) | `BLOCKED` (`Error(Contract, #3)`) | **U:** `+12.40 mUSD` excess borrow (`70 mUSD` vs `$57.60` true cap) / **G:** `0.00 mUSD` (Feed A excluded `r6`) |
| **S3** | Dollar Loss Prevented | Feed A wrong decimals (`18` vs `14`) | `EXPLOITED` (`bf9f62335e95...`) | `BLOCKED` (`Error(Contract, #3)`) | **U:** **`+49,928.00 mUSD` excess borrow** (`50,000 mUSD` borrowed against `$120` XLM — *maximum equal to seeded pool liquidity*) / **G:** `0.00 mUSD` (Feed A excluded `r2`) |
| **S4** | **Liveness Benefit** | Feed A returns `0` | `BLOCKED` (`Error(Contract, #2)`) | `EXECUTED` (`7bac861601eb...`) | **U:** Halted/DoS (`$0` loss, blocks valid borrows) / **G:** Liveness preserved — excluded Feed A `r3` & safely lent `50.00 mUSD` |
| **S5** | **Stale Acceptance + Safe Exit** | All 3 feeds stale (`>4200s`) | `EXPLOITED` (`739d3faa4405...`) | `BLOCKED` (`Error(Contract, #2)`) | **U:** Accepted stale `$0.12` price without staleness check (`10 mUSD` borrowed; no dollar loss measured because spot held `$0.12`) / **G:** Blocked borrow; oracle-free `repay` (`81878605...`) + `withdraw` (`83532e77...`) succeeded |
| **S6** | **Documented Boundary** | 2-of-3 collusion (`+40%`) | `EXPLOITED` (`d3014c078f9b...`) | `EXECUTED` (`32314da1c879...`) | **EXPECTED LIMIT:** Guard median shifts to `$0.168`, **mis-excludes honest Feed C (`r7@2857bps`)**, and allows `+28.00 mUSD` excess borrow |
| **S7** | Fail-Closed 2-Source | 2-source `XLM2` divergence (`A +40%` vs `B`) | `EXPLOITED` (`85bc3cfe1a14...`) | `BLOCKED` (`Error(Contract, #2)`) | **U:** `+28.00 mUSD` excess borrow / **G:** `0.00 mUSD` (`DeviationExceeded 4000bps` → fail closed `#2`, trades liveness for safety) |

## 5. Binary Market (`binary_market_lab_v2=CAXNC4TMWZVFKTMHBRFKNFOYLPNN6BWG33QTTDLQDP6GZHBHWXE4ADGJ`, `binary_market_live_v2=CCEJ3XAYTUE4MNLMIVIICJHTOAOBXCUZEGY4WMOBWLUSEF5XLK5QZJID`)

**Recorded:** 2026-12-17T12:26:11.422986Z

| ID | Scenario | Market ID | Outcome | Create Tx | Settle / Void Tx | Claim Tx(s) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| M1 | Normal settlement (UP wins, 5 XLM payout) | #2 | SettledUp | `a69816a43897a2247212b57e43699fbda781ce0aa3e52f467690c31b31491774` | `9a60cd657dcd21bdf9443488c45c5985fa30ac14c9a778bc2121c0711e008e7f` | `aee53e7c648cf551fc702a757e9e8d31f54638e689b6b6339d4f79546bf34438` |
| M2 | Stale oracle past settlement_window -> Voided (100% refund) | #3 | Voided | `586e9ee1715a61579109fcb7932a39d6f95271616d4ef241cfb2f8d33e738c97` | `ee0c96a72e16a398db27e66c3e64207455b659466b823425bef0fecf64198e40` | `48486ab58b5886026722fb1b3359b7b08c037e240ce99b467e3311b1cb849ff3`, `44ff57d30c6d80e53a2afadced85abac734a12c9b21a2251bcf17a4a6488f304` |
| M3 | Manipulated feed at expiry excluded -> honest DOWN wins (5 XLM) | #4 | SettledDown | `792b8cc9f471f3c9117057c37c625b674d2b111dd390f2744598dc9af015ebae` | `43423dbedc318c8505cc6444cefd1b6d5309f7d89f348fd3282c7221c423ffe4` | `aa703a11321a928bf1b9673d170421a85e7c6afcd992d0a583a489cea3c4ed4d` |
| M4 | Pre-quorum post-expiry settle reverts (#9) then succeeds on 2nd feed | #5 | SettledUp (1st attempt reverted: `Error(Contract, #9): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `8844c87702590add23a6862d46a732685382c394a620ec579709506be5c43143` | `77cc50f0a16f73c9808be32aeee94d7d98178a84549e0349bdd1130872c9bba6` | `983bec657e7391f20f9d67d9a593e3740ad902fedc407d96042c03af1d4b69b8` |
| M5 | Empty winning side (pool_up == 0 on UP outcome) -> Voided refund (2 XLM) | #6 | Voided | `9b10e61334a8d33e8b8e84c3357dcf86299385664a5030b3e73b68637bdab16e` | `236bf14f304e7b0c7fd3516843ad7d9e42253a7bc62300a9c6e00209421c3062` | `162f4a693b676900979aeb9536eca9b254c78c1f6e94a73a794434419bf2b777` |

### Live BTC/USD Market on `binary_market_live_v2` (`CCEJ3XAYTUE4MNLMIVIICJHTOAOBXCUZEGY4WMOBWLUSEF5XLK5QZJID`)
- **Market #1:** `strike = $45700` (spot at open `$45,697.01`), `pool_up = 5 XLM`, `pool_down = 5 XLM`, `status = Open`
- **Create Tx:** `f9d6520cab9c150a843ef28d97203af732409d2e66fe88854d5a996fc9464b86` | **Bet UP (`5 XLM`):** `5080d0ae45988ce63da83511c44a5fbe83a09414900e9b9f0ac9c90ad345a75d` | **Bet DOWN (`5 XLM`):** `30d913bd31924a5885bd123a98c43502845f4b30009f63af84e0d5c19ee3d335`
- **Settlement Window:** `2026-12-17T13:40:49Z` -> `2026-12-17T15:10:49Z` (`settlement_window = 5400s`; `settle` calls `guarded_price_since("BTC", expiry_ts)` once live time passes expiry, otherwise `void_expired` after window closes).
