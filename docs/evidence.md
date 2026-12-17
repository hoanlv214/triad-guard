# TriadGuard — Live Stellar Testnet Evidence

**Recorded:** 2026-12-17T09:59:41.123729Z
**Network:** Stellar Testnet (`soroban-testnet.stellar.org`)
**Deployer / Test Account:** `GCW7HYXJHY2XATQ3P2KJ3MTPKMQXWDV4Q3YVM7VMPKEEPANRDG2W6W4N`

## 1. Deployed Contracts

| Role | Contract ID | WASM Hash | Deploy Tx |
| :--- | :--- | :--- | :--- |
| `price_guard` (Live SEP-40, 3 Real Oracles) | `CD5LFQ2YBH6KRPCRQB53KWEW2QDVRNPNG5H2Y5RN7L4TSKT27MJ6ZTB5` | `fcd9f0380bfcb33f...` | `213cc5391d9d11d9f80e3a4360f17b4a7975754e2f555a5b215b181ef73e767d` |
| `price_guard` (Attack Arena) | `CCJCLGTAT5U2GBXDVGFDIAZHDFT2EK2J65ZZTLDI2H7J5TDQ3XZDZLLJ` | `fcd9f0380bfcb33f...` | `63d638fb3f1607762981f39656e816c6f41128b920c13c869ac94bf8c42a231f` |
| `vault_unprotected` (Single Oracle) | `CCZDPI3W7YOPS4YJD432UGA5HOYL2MQTPVC3MYWFWJW4XGEOWZBDULR3` | `1f29a7c066f52f94...` | `977762075091017614d0c16d2ea63fa2d3833b71f3dccd079050421f21ae52ca` |
| `vault_guarded` (`price_guard` SEP-40) | `CBS57DK6QRZI3EYPURJ3OYRSAANLYHYMICZP7E7UHW2VQ6Q6ZEIEEF65` | `1f29a7c066f52f94...` | `2a0b426b2d0e4298f6b1479a0db378f016a70420f0e05590097eb8a2029374af` |
| `mock_oracle` #1 | `CBDLNHIVJXMADHYEJRRYMDSPD23HJOX2S4IYJ466LNMWVZWFSRAO4HAN` | `cfbed44cdd89fd2f...` | `ed51551cccbc61f8285816b24cc17e8d008211b6457914d07bc5618e6e35be0f` |
| `mock_oracle` #2 | `CDZV5NO2ZKCRVO5VOOBVJ7F47NM3WNJU7FAC32F4IPVSS4JGZJKOPDF3` | `cfbed44cdd89fd2f...` | `a9a0c09f89f4c0bed8e68f4a02b7fb3def7d0e4a8eec1f3c9c27d38c88924a51` |
| `mock_oracle` #3 | `CBBZL6SERZMPN7SLAA47MH4MIIS7N35VFBCQI7UHHVPUKLD7CPYAGUMR` | `cfbed44cdd89fd2f...` | `960ad2984cf9aadc540668dabf3276a921b113c6d6bd875acc1c6800c593910b` |

## 2. Live Production Oracle Reads (`price_guard_live`)

- **BTC/USD (`get_price` / SEP-40 `lastprice`):** `$44,973.51` (`sources_used: 3`, `oldest_timestamp: 1797499843`, raw SEP-40: `{"price": "4497351465411012956", "timestamp": 1797499843}`)
- **XLM/USD (`inspect_price`):** `$0.11776` (`sources_used: 2`, `oldest_timestamp: 1797500490`)

## 3. Live Testnet Attack Arena Results (6 Scenarios)

| Scenario | Unprotected Vault | Guarded Vault | Guarded Verdict (`inspect_price`) | Summary |
| :--- | :--- | :--- | :--- | :--- |
| 1. Stale price during -40% crash | EXPLOITED (`137cf2582e25...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:6, o2:0, o3:0]` | Unprotected borrows $33,750 ($13.5k bad debt); Guard rejects stale o1 (reason 6) & blocks borrow (Error #3) |
| 2a. Single oracle +40% pump (over-borrow) | EXPLOITED (`06f8ff7d2f7a...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:7, o2:0, o3:0]` | Unprotected borrows $47,000 ($13.25k unbacked); Guard excludes o1 (reason 7) & blocks (Error #3) |
| 2b. Single oracle -35% dump (unfair liquidation) | EXPLOITED (`23fbb8d53ee7...`) | BLOCKED (`Error(Contract, #4): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:7, o2:0, o3:0]` | Unprotected liquidates healthy user (1.0 BTC seized); Guard excludes o1 & protects position (Error #4) |
| 3. Two dead / trapping oracles | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | BLOCKED (`Error(Contract, #2): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=False used=0 [o1:1, o2:1, o3:0]` | Both fail closed safely with VaultError::OracleUnavailable (#2); Guard reports CallFailed + InsufficientSources (#2) |
| 4. Wrong decimals (18 vs 14) | EXPLOITED (`2e3c4c80b1a5...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:2, o2:0, o3:0]` | Unprotected borrows $1,000,000 on 1 BTC; Guard rejects wrong decimals (reason 2) & blocks (Error #3) |
| 5. Future timestamp (+600s + 2x price) | EXPLOITED (`c721949e1830...`) | BLOCKED (`Error(Contract, #3): escalating Ok(ScErrorType::Contract) frame-exit to Err`) | `ok=True used=2 [o1:5, o2:0, o3:0]` | Unprotected borrows $40,000 on spoofed $90k feed; Guard rejects future ts (reason 5) & blocks (Error #3) |
| 6. 2-of-3 collusion (Threat Model Limit) | EXPLOITED (`c2c78f9b45ab...`) | EXPLOITED (`d1129868b931...`) | `ok=True used=2 [o1:0, o2:0, o3:7]` | EXPECTED LIMIT: 2 colluding oracles shift median to $63k; both vaults accept $47k borrow |
