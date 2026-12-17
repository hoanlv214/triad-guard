"""Execute live Attack Lab S1-S7 (real XLM SAC + mock mUSD SEP-41 tokens) with isolated accounts per scenario.

Usage:
    python scripts/run_attacks_v2_testnet.py
    python scripts/run_attacks_v2_testnet.py --only S3 --skip-live
"""
import argparse
import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
EVIDENCE_PATH = ROOT / "docs" / "evidence.md"
RESULTS_PATH = ROOT / "docs" / "attack-results-v2.json"

RPC = "https://soroban-testnet.stellar.org"
HORIZON = "https://horizon-testnet.stellar.org"
XLM_1E7 = 10_000_000
USD_1E7 = 10_000_000
COL_1000_XLM = str(1_000 * XLM_1E7)
COL_100_XLM = str(100 * XLM_1E7)
XLM_012 = "12000000000000"         # $0.1200 (14dp)
XLM_0168 = "16800000000000"        # $0.1680 (+40%)
XLM_0096 = "9600000000000"         # $0.0960 (-20%)
XLM_012_18DEC = "120000000000000000"  # $0.1200 at 18dp


def run_cli(args: list[str], allow_fail: bool = False) -> tuple[int, str, str]:
    transient_markers = ("preflight queue full", "servererror(-32004)", "timed out", "connection reset", "429")
    for attempt in range(5):
        proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=90)
        low = (proc.stderr + "\n" + proc.stdout).lower()
        if proc.returncode != 0 and any(m in low for m in transient_markers) and attempt < 4:
            wait_s = 5 * (attempt + 1)
            print(f"  [RPC busy, retrying in {wait_s}s]", flush=True)
            time.sleep(wait_s)
            continue
        if proc.returncode != 0 and not allow_fail:
            raise RuntimeError(f"stellar {' '.join(args)} failed:\n{proc.stderr}\n{proc.stdout}")
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
    raise RuntimeError("unreachable")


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


def invoke_read(cid: str, source: str, fn_args: list[str]):
    _, out, _ = run_cli([
        "contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--send=no", "--", *fn_args
    ])
    return json.loads(out)


def get_xlm_balance(addr: str) -> float:
    req = urllib.request.Request(f"{HORIZON}/accounts/{addr}", headers={"User-Agent": "curl/8.0"})
    d = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
    for b in d.get("balances", []):
        if b.get("asset_type") == "native":
            return float(b["balance"])
    return 0.0


def ensure_scenario_account(alias: str, owner_alias: str, musd_id: str) -> str:
    rc, out, _ = run_cli(["keys", "address", alias], allow_fail=True)
    if rc != 0 or not out:
        run_cli(["keys", "generate", alias, "--network", "testnet", "--fund"])
        _, out, _ = run_cli(["keys", "address", alias])
    addr = out.strip()
    bal_raw = invoke_read(musd_id, owner_alias, ["balance", "--id", addr])
    if int(bal_raw) < 60_000 * USD_1E7:
        invoke_tx(musd_id, owner_alias, ["mint", "--to", addr, "--amount", str(100_000 * USD_1E7)])
    return addr


def simulate_tx_resources(cid: str, source: str, fn_args: list[str]) -> dict:
    _, xdr, _ = run_cli([
        "contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--build-only", "--", *fn_args
    ])
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "simulateTransaction", "params": {"transaction": xdr}}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"Content-Type": "application/json", "User-Agent": "curl/8.0"})
    res = json.loads(urllib.request.urlopen(req, timeout=30).read().decode()).get("result", {})
    td = res.get("transactionData")
    decoded = {}
    if td:
        p = subprocess.run(["stellar", "xdr", "decode", "--type", "SorobanTransactionData"], input=td, capture_output=True, text=True, timeout=30)
        if p.returncode == 0:
            data = json.loads(p.stdout)
            fp = data.get("resources", {}).get("footprint", {})
            decoded = {
                "instructions": data.get("resources", {}).get("instructions"),
                "disk_read_bytes": data.get("resources", {}).get("disk_read_bytes"),
                "write_bytes": data.get("resources", {}).get("write_bytes"),
                "resource_fee": data.get("resource_fee"),
                "read_only_entries": len(fp.get("read_only", [])),
                "read_write_entries": len(fp.get("read_write", [])),
            }
    return {
        "minResourceFee": res.get("minResourceFee"),
        "latestLedger": res.get("latestLedger"),
        "error": res.get("error"),
        **decoded,
    }


def clean_position(vault_id: str, actor_alias: str, actor_addr: str) -> None:
    pos = invoke_read(vault_id, actor_alias, ["get_position", "--user", actor_addr])
    debt = int(pos["debt_usd_1e7"])
    col = int(pos["collateral_1e7"])
    if debt > 0:
        invoke_tx(vault_id, actor_alias, ["repay", "--user", actor_addr, "--usd_amount_1e7", str(debt)])
    if col > 0:
        invoke_tx(vault_id, actor_alias, ["withdraw_collateral", "--user", actor_addr, "--amount_1e7", str(col)])


def restore_healthy(
    feeds: list[str], admin_alias: str, asset: str, vaults: list[str], actor_alias: str, actor_addr: str
) -> int:
    now = int(time.time())
    for cid in feeds:
        invoke_tx(cid, admin_alias, ["set_feed", "--asset", asset, "--price", XLM_012, "--timestamp", str(now - 30), "--decimals", "14"])
    for v in vaults:
        clean_position(v, actor_alias, actor_addr)
        invoke_tx(v, actor_alias, ["deposit_collateral", "--user", actor_addr, "--amount_1e7", COL_1000_XLM])
    return now


def main() -> int:
    parser = argparse.ArgumentParser(description="Run isolated S1-S7 Attack Lab scenarios on Testnet.")
    parser.add_argument("--only", default="", help="Comma-separated scenario IDs to run (e.g. S3 or S1,S7)")
    parser.add_argument("--skip-live", action="store_true", help="Skip vault_live_v2 borrow simulation/cycle")
    args = parser.parse_args()

    selected = {s.strip().upper() for s in args.only.split(",") if s.strip()} if args.only else {"S1", "S2", "S3", "S4", "S5", "S6", "S7"}
    is_partial = bool(args.only)

    dep = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    admin_alias = dep["deployer_alias"]
    admin_addr = dep["deployer_address"]
    c = dep["contracts"]

    fa = c["mock_oracles_v2"][0]["contract_id"]
    fb = c["mock_oracles_v2"][1]["contract_id"]
    fc = c["mock_oracles_v2"][2]["contract_id"]
    lg = c["lab_guard_v2"]["contract_id"]
    vu3 = c["vault_lab_unprotected_v2"]["contract_id"]
    vg3 = c["vault_lab_guarded_v2"]["contract_id"]
    vu2 = c["vault_lab_unprotected_2src_v2"]["contract_id"]
    vg2 = c["vault_lab_guarded_2src_v2"]["contract_id"]
    vlive = c["vault_live_v2"]["contract_id"]
    musd = c["mock_usd_v2"]["contract_id"]

    admin_xlm_before = get_xlm_balance(admin_addr)
    results = []
    actor_xlm_spent = {}

    def run_s1():
        alias = "lab_s1"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb, fc], admin_alias, "XLM3", [vu3, vg3], alias, addr)
        now = int(time.time())
        invoke_tx(fa, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_0168, "--timestamp", str(now - 10), "--decimals", "14"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM3"])
        u = invoke_tx(vu3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(100 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(100 * USD_1E7)], allow_fail=True)
        for v in (vu3, vg3):
            clean_position(v, alias, addr)
        actor_xlm_spent["S1"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S1", "actor": addr, "title": "Feed A +40% ($0.168 vs $0.12)",
            "unprotected": u, "guarded": g, "inspect": insp,
            "unprotected_impact": "Excess borrow +28.00 mUSD above $72 true cap (100 mUSD borrowed; >75% liq threshold)",
            "guarded_impact": "0.00 mUSD damage (Feed A excluded r7@4000bps; borrow blocked Error #3)",
        })

    def run_s2():
        alias = "lab_s2"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb, fc], admin_alias, "XLM3", [vu3, vg3], alias, addr)
        now = int(time.time())
        invoke_tx(fa, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_012, "--timestamp", str(now - 2000), "--decimals", "14"])
        invoke_tx(fb, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_0096, "--timestamp", str(now - 10), "--decimals", "14"])
        invoke_tx(fc, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_0096, "--timestamp", str(now - 10), "--decimals", "14"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM3"])
        u = invoke_tx(vu3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(70 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(70 * USD_1E7)], allow_fail=True)
        for v in (vu3, vg3):
            clean_position(v, alias, addr)
        actor_xlm_spent["S2"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S2", "actor": addr, "title": "Feed A stale during -20% crash ($0.096)",
            "unprotected": u, "guarded": g, "inspect": insp,
            "unprotected_impact": "Excess borrow +12.40 mUSD above $57.60 true cap (70 mUSD borrowed)",
            "guarded_impact": "0.00 mUSD damage (Feed A excluded r6 StalePrice; borrow blocked Error #3)",
        })

    def run_s3():
        alias = "lab_s3"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb, fc], admin_alias, "XLM3", [vu3, vg3], alias, addr)
        now = int(time.time())
        invoke_tx(fa, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_012_18DEC, "--timestamp", str(now - 10), "--decimals", "18"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM3"])
        u = invoke_tx(vu3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(50_000 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(50_000 * USD_1E7)], allow_fail=True)
        for v in (vu3, vg3):
            clean_position(v, alias, addr)
        actor_xlm_spent["S3"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S3", "actor": addr, "title": "Feed A wrong decimals (18 vs 14)",
            "unprotected": u, "guarded": g, "inspect": insp,
            "unprotected_impact": "Drained 50,000 mUSD mock liquidity against $120 XLM (up to seeded pool liquidity; +49,928 mUSD over $72 cap)",
            "guarded_impact": "0.00 mUSD damage (Feed A excluded r2 InvalidDecimals; borrow blocked Error #3)",
        })

    def run_s4():
        alias = "lab_s4"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb, fc], admin_alias, "XLM3", [vu3, vg3], alias, addr)
        now = int(time.time())
        invoke_tx(fa, admin_alias, ["set_feed", "--asset", "XLM3", "--price", "0", "--timestamp", str(now - 10), "--decimals", "14"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM3"])
        u = invoke_tx(vu3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(50 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(50 * USD_1E7)], allow_fail=True)
        for v in (vu3, vg3):
            clean_position(v, alias, addr)
        actor_xlm_spent["S4"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S4", "actor": addr, "title": "Feed A returns 0",
            "unprotected": u, "guarded": g, "inspect": insp,
            "unprotected_impact": "Halted/DoS (Error #2 OracleUnavailable — blocks valid borrows, $0 loss)",
            "guarded_impact": "Liveness preserved: Feed A excluded r3, safely borrowed 50.00 mUSD within $72 cap",
        })

    def run_s5():
        alias = "lab_s5"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb, fc], admin_alias, "XLM3", [vu3, vg3], alias, addr)
        b5_init = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(50 * USD_1E7)])
        now = int(time.time())
        for cid in (fa, fb, fc):
            invoke_tx(cid, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_012, "--timestamp", str(now - 5000), "--decimals", "14"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM3"])
        u = invoke_tx(vu3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(10 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(10 * USD_1E7)], allow_fail=True)
        g_repay = invoke_tx(vg3, alias, ["repay", "--user", addr, "--usd_amount_1e7", str(50 * USD_1E7)])
        g_wdr = invoke_tx(vg3, alias, ["withdraw_collateral", "--user", addr, "--amount_1e7", COL_1000_XLM])
        clean_position(vu3, alias, addr)
        actor_xlm_spent["S5"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S5", "actor": addr, "title": "All 3 feeds stale (>4200s)",
            "unprotected": u, "guarded": g, "inspect": insp,
            "extra_txs": {"initial_borrow": b5_init["tx"], "repay": g_repay["tx"], "withdraw": g_wdr["tx"]},
            "unprotected_impact": "Accepted stale $0.12 price without staleness check (allowed 10.00 mUSD borrow; no loss measured because spot unchanged)",
            "guarded_impact": "Failed closed (Error #2); oracle-free repay 50 mUSD + withdraw 1,000 XLM succeeded",
        })

    def run_s6():
        alias = "lab_s6"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb, fc], admin_alias, "XLM3", [vu3, vg3], alias, addr)
        now = int(time.time())
        invoke_tx(fa, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_0168, "--timestamp", str(now - 10), "--decimals", "14"])
        invoke_tx(fb, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_0168, "--timestamp", str(now - 10), "--decimals", "14"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM3"])
        u = invoke_tx(vu3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(100 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg3, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(100 * USD_1E7)], allow_fail=True)
        for v in (vu3, vg3):
            clean_position(v, alias, addr)
        actor_xlm_spent["S6"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S6", "actor": addr, "title": "2-of-3 collusion (+40%, Threat Model Limit)",
            "unprotected": u, "guarded": g, "inspect": insp,
            "unprotected_impact": "Excess borrow +28.00 mUSD above $72 true cap (100 mUSD borrowed)",
            "guarded_impact": "EXPECTED LIMIT: Guard shifts median to $0.168 and mis-excludes honest Feed C (r7@2857bps), allowing +28.00 mUSD excess borrow",
        })

    def run_s7():
        alias = "lab_s7"
        addr = ensure_scenario_account(alias, admin_alias, musd)
        b0 = get_xlm_balance(addr)
        restore_healthy([fa, fb], admin_alias, "XLM2", [vu2, vg2], alias, addr)
        now = int(time.time())
        invoke_tx(fa, admin_alias, ["set_feed", "--asset", "XLM2", "--price", XLM_0168, "--timestamp", str(now - 10), "--decimals", "14"])
        insp = invoke_read(lg, admin_alias, ["inspect_price", "--asset", "XLM2"])
        u = invoke_tx(vu2, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(100 * USD_1E7)], allow_fail=True)
        g = invoke_tx(vg2, alias, ["borrow", "--user", addr, "--usd_amount_1e7", str(100 * USD_1E7)], allow_fail=True)
        for v in (vu2, vg2):
            clean_position(v, alias, addr)
        actor_xlm_spent["S7"] = round(max(0.0, b0 - get_xlm_balance(addr)), 6)
        results.append({
            "id": "S7", "actor": addr, "title": "2-source XLM2 divergence (Feed A +40% vs B)",
            "unprotected": u, "guarded": g, "inspect": insp,
            "unprotected_impact": "Excess borrow +28.00 mUSD above $72 true cap (100 mUSD borrowed)",
            "guarded_impact": "0.00 mUSD damage (DeviationExceeded 4000bps -> failed closed Error #2, liveness paused)",
        })

    dispatch = {"S1": run_s1, "S2": run_s2, "S3": run_s3, "S4": run_s4, "S5": run_s5, "S6": run_s6, "S7": run_s7}
    for sid in ("S1", "S2", "S3", "S4", "S5", "S6", "S7"):
        if sid in selected:
            dispatch[sid]()
            print(f"Completed {sid} (actor XLM fee spent ~{actor_xlm_spent[sid]} XLM)", flush=True)

    # Restore feeds to clean baseline
    now = int(time.time())
    for cid in (fa, fb, fc):
        invoke_tx(cid, admin_alias, ["set_feed", "--asset", "XLM3", "--price", XLM_012, "--timestamp", str(now - 30), "--decimals", "14"])
        invoke_tx(cid, admin_alias, ["set_feed", "--asset", "XLM2", "--price", XLM_012, "--timestamp", str(now - 30), "--decimals", "14"])

    live_data = None
    if not args.skip_live:
        clean_position(vlive, admin_alias, admin_addr)
        live_dep = invoke_tx(vlive, admin_alias, ["deposit_collateral", "--user", admin_addr, "--amount_1e7", COL_100_XLM])
        borrow_sim = simulate_tx_resources(vlive, admin_alias, ["borrow", "--user", admin_addr, "--usd_amount_1e7", str(5 * USD_1E7)])
        live_bor = invoke_tx(vlive, admin_alias, ["borrow", "--user", admin_addr, "--usd_amount_1e7", str(5 * USD_1E7)])
        live_rep = invoke_tx(vlive, admin_alias, ["repay", "--user", admin_addr, "--usd_amount_1e7", str(5 * USD_1E7)])
        live_wdr = invoke_tx(vlive, admin_alias, ["withdraw_collateral", "--user", admin_addr, "--amount_1e7", COL_100_XLM])
        live_data = {
            "borrow_simulation": borrow_sim,
            "deposit_tx": live_dep["tx"],
            "borrow_tx": live_bor["tx"],
            "repay_tx": live_rep["tx"],
            "withdraw_tx": live_wdr["tx"],
        }

    admin_xlm_spent = round(max(0.0, admin_xlm_before - get_xlm_balance(admin_addr)), 6)
    total_xlm_spent = round(admin_xlm_spent + sum(actor_xlm_spent.values()), 6)
    print(f"XLM fee spent: admin={admin_xlm_spent} XLM + actors={actor_xlm_spent} => total={total_xlm_spent} XLM")

    for r in results:
        u_col = f"EXPLOITED ({r['unprotected']['tx'][:12]}...)" if r["unprotected"]["ok"] else f"BLOCKED ({r['unprotected']['err']})"
        g_col = f"EXECUTED ({r['guarded']['tx'][:12]}...)" if r["guarded"]["ok"] else f"BLOCKED ({r['guarded']['err']})"
        print(f"{r['id']} | {r['title']} | U={u_col} | G={g_col}")

    if not is_partial:
        structured = {
            "recorded_at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
            "collateral_asset": "XLM_SAC",
            "debt_token": f"{musd} (admin-minted mock mUSD)",
            "collateral_per_scenario_xlm": 1000,
            "xlm_fee_spent": {"admin": admin_xlm_spent, "actors": actor_xlm_spent, "total_xlm": total_xlm_spent},
            "scenarios": results,
            "vault_live_v2": live_data,
        }
        RESULTS_PATH.write_text(json.dumps(structured, indent=2) + "\n", encoding="utf-8")
        print(f"Updated {RESULTS_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
