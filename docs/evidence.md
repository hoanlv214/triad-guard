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

## 4. v2 Real-Token Lending Vault & Attack Lab (`XLM SAC` + `mUSD` `CBQ7JMF6QW3VCAWK4GBBICO5PJYJHXB44DT6QBDUAM45UDGHMQZ2IG7Z`)

**Recorded:** 2026-12-17T11:25:14.121611Z
- **`vault_live_v2` (`price_guard_live_v2` 3-source XLM/USD):** `CBCNFAQB77OBQGI3JTLUK62VBB6KBMMXRMZP3LDZMSFGPOWZX6R3SX57`
  - `deposit(100 XLM)`: `ae008c88363604f1116f2b1d3c7a8120e0696de76350a31b7879462d493581e2` | `borrow(5 mUSD)`: `29f697d3fa7b6518a68711cb01034042ccf77865a4be8f5304b1be550e43e351` | `repay(5 mUSD)`: `20a5dc3984fbf67613fc525697991e1181de7f833f6763857df76fc49013c5bf` | `withdraw(100 XLM)`: `3c9a1e113e431e551f79af9828f353885f274bdb9f28096f0abec630282644fd`
  - `borrow` simulation resources: `instructions=8433313`, `read_only=20`, `read_write=3`, `minResourceFee=22699` stroops
- **Attack Lab v2 Contracts:** `lab_guard_v2=CCJLLXH4URIN53KWR3B5XCDRLXUHJLA5YKEMAC4XWRK6WLLK4NGOALKZ`, `vu3=CBBFBRQJXBNI4VVRMS2WLX4PAGEYC6YUU53AEOGTU5UCTEKNC7ZV4CQC`, `vg3=CAPMOIG3U5KALJZBNHN7UITNEK65CQXPJPIZBGBWPOC4QNIA5YFWJ36A`, `vu2=CB7CKAWS5Z26Q4544IL5XZFOOLMOL7RZM2VUT5HSAWM4J37TREPJA5JX`, `vg2=CBEI44T4JJWVGJLW7WRQYLRZHU6WSJNJL7ZLN6LZCS6ASFEZQUBMDXY3`

| ID | Attack | Unprotected Vault | Guarded Vault | Impact / Note |
| :--- | :--- | :--- | :--- | :--- |
| S1 | Feed A +40% ($0.168 vs $0.12) | EXPLOITED (`5982eb817dcaff2c3a14155a053e7530da379d9f8f5d03d1c325f5251e4f585e`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | U: Borrowed 100.00 mUSD vs $72 cap (+28.00 mUSD excess; >75% liq threshold) / G: 0.00 mUSD loss (Feed A excluded r7@4000bps; borrow blocked Error #3) |
| S2 | Feed A stale during -20% crash ($0.096) | EXPLOITED (`bd134e034535c26418452a410985ef1aae76289f68e003f153016877183daef4`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | U: Borrowed 70.00 mUSD vs $57.60 real cap (+12.40 mUSD unbacked) / G: 0.00 mUSD loss (Feed A excluded r6 StalePrice; borrow blocked Error #3) |
| S3 | Feed A wrong decimals (18 vs 14) | EXPLOITED (`bf9f62335e95bc22b4bf4020d3184336d1bd8598166afb7e08c0337c6fcc3382`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | U: Borrowed 50,000.00 mUSD on $120 XLM (49,880.00 mUSD bad debt) / G: 0.00 mUSD loss (Feed A excluded r2 InvalidDecimals; borrow blocked Error #3) |
| S4 | Feed A returns 0 | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | EXECUTED (`7bac861601ebd8fa80e7e0bf61a91f7c50f7238b8e91a51f683582851684ed93`) | U: Blocked/DoS (Error #2 OracleUnavailable) / G: Liveness preserved: Feed A excluded r3, safely borrowed 50.00 mUSD |
| S5 | All 3 feeds stale (>4200s) | EXPLOITED (`739d3faa44052f1c3c0501898b26677872de02ac9d4a71d399dca1f150583862`) | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | U: Used stale $0.12 price, allowed extra 10.00 mUSD borrow / G: 0.00 mUSD extra borrow (Error #2); oracle-free repay 50 mUSD + withdraw 1,000 XLM succeeded (repay `818786053d97eb2f72cac342ceede58746704d1464e5e410116fa16223bedd60`, withdraw `83532e77f4afbc012a50a30311cd517b9dc848202700f9ee63b722cc4413f9d2`) |
| S6 | 2-of-3 collusion (+40%, Threat Model Limit) | EXPLOITED (`d3014c078f9bd724b9b47e1c69830338c7855644db2dce7773f23ea133568008`) | EXECUTED (`32314da1c8799462e85a008972e61ea2150e4f5396054d2353b949bf0dc795bc`) | U: Borrowed 100.00 mUSD (+28.00 mUSD excess above $72 cap) / G: EXPECTED LIMIT: Borrowed 100.00 mUSD (+28.00 mUSD excess; honest Feed C excluded r7@2857bps) |
| S7 | 2-source XLM2 divergence (Feed A +40% vs B) | EXPLOITED (`85bc3cfe1a148ef19d29e7e574d13a31e94c6706ac12a4254142eca774c27f11`) | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | U: Borrowed 100.00 mUSD (+28.00 mUSD excess) / G: 0.00 mUSD loss (DeviationExceeded 4000bps -> failed closed Error #2, liveness paused) |
