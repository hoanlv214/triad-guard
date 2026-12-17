# TriadGuard — Live Stellar Testnet Evidence

**Recorded:** 2026-12-17T10:15:10.151615Z
**Network:** Stellar Testnet (`soroban-testnet.stellar.org`)
**Deployer / Test Account:** `GCW7HYXJHY2XATQ3P2KJ3MTPKMQXWDV4Q3YVM7VMPKEEPANRDG2W6W4N`

## 1. Deployed Contracts

| Role | Contract ID | WASM Hash | Deploy Tx |
| :--- | :--- | :--- | :--- |
| `price_guard` (Live SEP-40, 3 Real Oracles) | `CA7QSJHCZS26AGVF3PKJQYJFO6ONXFOXSSAC3JRGGOHWSVXFH6CJSM5G` | `e2f6cb0f2df0d6e6...` | `e91ade64ce2d78b8f65005927d335ecc32b658af1e45a73b0e17e41fce2e28e0` |
| `price_guard` (Attack Arena) | `CAOLCSQT6RGKANT4CUJID2MXOO264R3IMMXITEZHZI6O5QGWT6F4ER42` | `e2f6cb0f2df0d6e6...` | `a177a451f0b07fc0457b2b830591557f44c230a76ce59c74732bf48160b681af` |
| `vault_unprotected` (Single Oracle) | `CDVHNCWHGAG7N7HYECCL5N23QZOUMYBTCOFLGGLVP7A2SGOH5TDLMXUV` | `1f29a7c066f52f94...` | `8b51a62b00214dcaef5669b0c90d49da0a55ab8cb87dcbb0a8c6f70bf898fc9b` |
| `vault_guarded` (`price_guard` SEP-40) | `CBDFRH44DOY3UMWTMBKRLPXCHCDFOTY5JMB2SJR7TXPXHA5ZUCBSJCPD` | `1f29a7c066f52f94...` | `34591d0cf4522a2b7e84d1e963deeee03a9c70828578e5aad2ea19bd4d9c91fa` |
| `mock_oracle` #1 | `CBUAGAKCLVWZ6RX4UUL3FHMYRU77VUGONT7PUUP75FHKB7U5HKHTQ6BD` | `cfbed44cdd89fd2f...` | `deaa026f2f1f622bdfb22562012f65f6e3b2bfba9f658c670cb8cae3d9b57489` |
| `mock_oracle` #2 | `CAT3NH64CWYFTJ7XLAMCFYWYU24XADS7O6PCCXOMVTDIZ3YHUBRVHFQY` | `cfbed44cdd89fd2f...` | `3633fab68909506a9c3fcb53f5db54c24a7e164f83fd5ad8645776ed3552dda9` |
| `mock_oracle` #3 | `CAWXNROGQ3Y2WQ4PBMLS5FSHSQV3WXG5WP42TJI7YVH2U5IEENIH2XUH` | `cfbed44cdd89fd2f...` | `80f48d71dbc82b11cf3d4f9cb5d2b60d6f0b2edd9511287e3c0e1641ead73afa` |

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
