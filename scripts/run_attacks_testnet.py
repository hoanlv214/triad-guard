"""Run all 6 repeatable oracle attack scenarios live on Stellar Testnet and generate docs/evidence.md."""
import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
EVIDENCE_PATH = ROOT / "docs" / "evidence.md"

ONE_BTC = "10000000"
PRICE_45K = "4500000000000000000"
PRICE_27K = "2700000000000000000"
PRICE_63K = "6300000000000000000"
PRICE_29250 = "2925000000000000000"
PRICE_90K = "9000000000000000000"
PRICE_45K_18DEC = "45000000000000000000000"


def run_cli(args: list[str], allow_fail: bool = False) -> tuple[int, str, str]:
    proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=90)
    if proc.returncode != 0 and not allow_fail:
        raise RuntimeError(f"stellar {' '.join(args)} failed:\n{proc.stderr}\n{proc.stdout}")
    return proc.returncode, proc.stdout.strip(), proc.stderr.strip()


def extract_tx(stderr: str) -> str | None:
    m = re.findall(r"/tx/([0-9a-f]{64})", stderr)
    return m[-1] if m else None


def invoke_tx(cid: str, source: str, fn_args: list[str], allow_fail: bool = False) -> dict:
    rc, out, err = run_cli(
        ["contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--", *fn_args],
        allow_fail=allow_fail,
    )
    tx = extract_tx(err)
    err_line = ""
    if rc != 0:
        for line in reversed((err + "\n" + out).splitlines()):
            if "Error(" in line or "error:" in line.lower() or "trap" in line.lower():
                err_line = line.strip()
                break
        if not err_line:
            err_line = (err or out)[-180:]
    return {"ok": rc == 0, "tx": tx, "out": out, "err": err_line}


def invoke_read(cid: str, source: str, fn_args: list[str]) -> dict:
    _, out, _ = run_cli([
        "contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--send=no", "--", *fn_args
    ])
    return json.loads(out)


def set_healthy_baseline(o1: str, o2: str, o3: str, vu: str, vg: str, user: str, source: str) -> int:
    now = int(time.time())
    for o in (o1, o2, o3):
        invoke_tx(o, source, ["set_feed", "--asset", "BTC", "--price", PRICE_45K, "--timestamp", str(now - 30), "--decimals", "14"])
    invoke_tx(vu, source, ["reset_position", "--user", user])
    invoke_tx(vg, source, ["reset_position", "--user", user])
    invoke_tx(vu, source, ["deposit_collateral", "--user", user, "--amount_1e7", ONE_BTC])
    invoke_tx(vg, source, ["deposit_collateral", "--user", user, "--amount_1e7", ONE_BTC])
    return now


def main() -> int:
    dep = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    source = dep["deployer_alias"]
    user = dep["deployer_address"]
    pg_live = dep["contracts"]["price_guard_live"]["contract_id"]
    o1 = dep["contracts"]["mock_oracles"][0]["contract_id"]
    o2 = dep["contracts"]["mock_oracles"][1]["contract_id"]
    o3 = dep["contracts"]["mock_oracles"][2]["contract_id"]
    pg_arena = dep["contracts"]["price_guard_arena"]["contract_id"]
    vu = dep["contracts"]["vault_unprotected"]["contract_id"]
    vg = dep["contracts"]["vault_guarded"]["contract_id"]

    print("Checking live SEP-40 production price_guard...")
    live_btc = invoke_read(pg_live, source, ["inspect_price", "--asset", "BTC"])
    live_xlm = invoke_read(pg_live, source, ["inspect_price", "--asset", "XLM"])
    live_sep40_btc = invoke_read(pg_live, source, ["lastprice", "--asset", '{"Other":"BTC"}'])
    print(f"  Live BTC median: ${int(live_btc['price'])/1e14:,.2f} ({live_btc['sources_used']} sources)")
    print(f"  Live XLM median: ${int(live_xlm['price'])/1e14:,.5f} ({live_xlm['sources_used']} sources)")

    results = []

    # Attack 1: Stale price during crash
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(o1, source, ["set_feed", "--asset", "BTC", "--price", PRICE_45K, "--timestamp", str(now - 2000), "--decimals", "14"])
    invoke_tx(o2, source, ["set_feed", "--asset", "BTC", "--price", PRICE_27K, "--timestamp", str(now - 10), "--decimals", "14"])
    invoke_tx(o3, source, ["set_feed", "--asset", "BTC", "--price", PRICE_27K, "--timestamp", str(now - 10), "--decimals", "14"])
    insp1 = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u1 = invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "337500000000"], allow_fail=True)
    g1 = invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "337500000000"], allow_fail=True)
    results.append(("1. Stale price during -40% crash", u1, g1, insp1, "Unprotected borrows $33,750 ($13.5k bad debt); Guard rejects stale o1 (reason 6) & blocks borrow (Error #3)"))

    # Attack 2a: Single oracle +40% pump
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(o1, source, ["set_feed", "--asset", "BTC", "--price", PRICE_63K, "--timestamp", str(now - 5), "--decimals", "14"])
    insp2a = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u2a = invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "470000000000"], allow_fail=True)
    g2a = invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "470000000000"], allow_fail=True)
    results.append(("2a. Single oracle +40% pump (over-borrow)", u2a, g2a, insp2a, "Unprotected borrows $47,000 ($13.25k unbacked); Guard excludes o1 (reason 7) & blocks (Error #3)"))

    # Attack 2b: Single oracle -35% dump -> unfair liquidation
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "300000000000"])
    invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "300000000000"])
    invoke_tx(o1, source, ["set_feed", "--asset", "BTC", "--price", PRICE_29250, "--timestamp", str(now - 5), "--decimals", "14"])
    insp2b = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u2b = invoke_tx(vu, source, ["liquidate", "--liquidator", source, "--borrower", user], allow_fail=True)
    g2b = invoke_tx(vg, source, ["liquidate", "--liquidator", source, "--borrower", user], allow_fail=True)
    results.append(("2b. Single oracle -35% dump (unfair liquidation)", u2b, g2b, insp2b, "Unprotected liquidates healthy user (1.0 BTC seized); Guard excludes o1 & protects position (Error #4)"))

    # Attack 3: Two dead oracles
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(o1, source, ["set_panic", "--panic", "true"])
    invoke_tx(o2, source, ["set_panic", "--panic", "true"])
    insp3 = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u3 = invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "10000000000"], allow_fail=True)
    g3 = invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "10000000000"], allow_fail=True)
    results.append(("3. Two dead / trapping oracles", u3, g3, insp3, "Both fail closed safely with VaultError::OracleUnavailable (#2); Guard reports CallFailed + InsufficientSources (#2)"))

    # Attack 4: Wrong decimals (18 instead of 14)
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(o1, source, ["set_feed", "--asset", "BTC", "--price", PRICE_45K_18DEC, "--timestamp", str(now - 5), "--decimals", "18"])
    insp4 = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u4 = invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "10000000000000"], allow_fail=True)
    g4 = invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "10000000000000"], allow_fail=True)
    results.append(("4. Wrong decimals (18 vs 14)", u4, g4, insp4, "Unprotected borrows $1,000,000 on 1 BTC; Guard rejects wrong decimals (reason 2) & blocks (Error #3)"))

    # Attack 5: Future timestamp
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(o1, source, ["set_feed", "--asset", "BTC", "--price", PRICE_90K, "--timestamp", str(now + 600), "--decimals", "14"])
    insp5 = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u5 = invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "400000000000"], allow_fail=True)
    g5 = invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "400000000000"], allow_fail=True)
    results.append(("5. Future timestamp (+600s + 2x price)", u5, g5, insp5, "Unprotected borrows $40,000 on spoofed $90k feed; Guard rejects future ts (reason 5) & blocks (Error #3)"))

    # Attack 6: 2-of-3 collusion (documented Threat Model boundary)
    now = set_healthy_baseline(o1, o2, o3, vu, vg, user, source)
    invoke_tx(o1, source, ["set_feed", "--asset", "BTC", "--price", PRICE_63K, "--timestamp", str(now - 5), "--decimals", "14"])
    invoke_tx(o2, source, ["set_feed", "--asset", "BTC", "--price", PRICE_63K, "--timestamp", str(now - 5), "--decimals", "14"])
    insp6 = invoke_read(pg_arena, source, ["inspect_price", "--asset", "BTC"])
    u6 = invoke_tx(vu, source, ["borrow", "--user", user, "--usd_amount_1e7", "470000000000"], allow_fail=True)
    g6 = invoke_tx(vg, source, ["borrow", "--user", user, "--usd_amount_1e7", "470000000000"], allow_fail=True)
    results.append(("6. 2-of-3 collusion (Threat Model Limit)", u6, g6, insp6, "EXPECTED LIMIT: 2 colluding oracles shift median to $63k; both vaults accept $47k borrow"))

    # Restore healthy baseline after suite
    set_healthy_baseline(o1, o2, o3, vu, vg, user, source)

    lines = [
        "# TriadGuard — Live Stellar Testnet Evidence",
        "",
        f"**Recorded:** {dt.datetime.now(dt.timezone.utc).isoformat().replace('+00:00', 'Z')}",
        "**Network:** Stellar Testnet (`soroban-testnet.stellar.org`)",
        f"**Deployer / Test Account:** `{user}`",
        "",
        "## 1. Deployed Contracts",
        "",
        "| Role | Contract ID | WASM Hash | Deploy Tx |",
        "| :--- | :--- | :--- | :--- |",
        f"| `price_guard` (Live SEP-40, 3 Real Oracles) | `{pg_live}` | `{dep['contracts']['price_guard_live']['wasm_hash'][:16]}...` | `{dep['contracts']['price_guard_live']['deploy_tx']}` |",
        f"| `price_guard` (Attack Arena) | `{pg_arena}` | `{dep['contracts']['price_guard_arena']['wasm_hash'][:16]}...` | `{dep['contracts']['price_guard_arena']['deploy_tx']}` |",
        f"| `vault_unprotected` (Single Oracle) | `{vu}` | `{dep['contracts']['vault_unprotected']['wasm_hash'][:16]}...` | `{dep['contracts']['vault_unprotected']['deploy_tx']}` |",
        f"| `vault_guarded` (`price_guard` SEP-40) | `{vg}` | `{dep['contracts']['vault_guarded']['wasm_hash'][:16]}...` | `{dep['contracts']['vault_guarded']['deploy_tx']}` |",
        f"| `mock_oracle` #1 | `{o1}` | `{dep['contracts']['mock_oracles'][0]['wasm_hash'][:16]}...` | `{dep['contracts']['mock_oracles'][0]['deploy_tx']}` |",
        f"| `mock_oracle` #2 | `{o2}` | `{dep['contracts']['mock_oracles'][1]['wasm_hash'][:16]}...` | `{dep['contracts']['mock_oracles'][1]['deploy_tx']}` |",
        f"| `mock_oracle` #3 | `{o3}` | `{dep['contracts']['mock_oracles'][2]['wasm_hash'][:16]}...` | `{dep['contracts']['mock_oracles'][2]['deploy_tx']}` |",
        "",
        "## 2. Live Production Oracle Reads (`price_guard_live`)",
        "",
        f"- **BTC/USD (`get_price` / SEP-40 `lastprice`):** `${int(live_btc['price'])/1e14:,.2f}` (`sources_used: {live_btc['sources_used']}`, `oldest_timestamp: {live_btc['oldest_timestamp']}`, raw SEP-40: `{json.dumps(live_sep40_btc)}`)",
        f"- **XLM/USD (`inspect_price`):** `${int(live_xlm['price'])/1e14:,.5f}` (`sources_used: {live_xlm['sources_used']}`, `oldest_timestamp: {live_xlm['oldest_timestamp']}`)",
        "",
        "## 3. Live Testnet Attack Arena Results (6 Scenarios)",
        "",
        "| Scenario | Unprotected Vault | Guarded Vault | Guarded Verdict (`inspect_price`) | Summary |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]

    for title, u_res, g_res, insp, note in results:
        u_col = f"EXPLOITED (`{u_res['tx'][:12]}...`)" if u_res["ok"] and u_res["tx"] else f"BLOCKED (`{u_res['err']}`)"
        g_col = f"EXPLOITED (`{g_res['tx'][:12]}...`)" if g_res["ok"] and g_res["tx"] else f"BLOCKED (`{g_res['err']}`)"
        reasons = ", ".join(
            f"{r['id']}:r{r['reason']}@{r.get('deviation_bps', 0)}bps"
            for r in insp["reports"]
        )
        g_verdict = f"ok={insp['ok']} used={insp['sources_used']} [{reasons}]"
        lines.append(f"| {title} | {u_col} | {g_col} | `{g_verdict}` | {note} |")
        print(f"\n{title}\n  Unprotected: {u_col}\n  Guarded:     {g_col}\n  Inspect:     {g_verdict}")

    lines.append("")
    EVIDENCE_PATH.write_text("\n".join(lines), encoding="utf-8")
    structured = {
        "recorded_at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "live_btc": live_btc,
        "live_xlm": live_xlm,
        "live_sep40_btc": live_sep40_btc,
        "scenarios": [
            {
                "title": title,
                "unprotected": u_res,
                "guarded": g_res,
                "inspect": insp,
                "summary": note,
            }
            for title, u_res, g_res, insp, note in results
        ],
    }
    (ROOT / "docs" / "attack-results.json").write_text(
        json.dumps(structured, indent=2) + "\n", encoding="utf-8"
    )
    print(f"\nWrote live evidence to {EVIDENCE_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
