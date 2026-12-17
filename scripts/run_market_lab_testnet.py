"""Execute Binary Market tests M1-M5 live on Testnet (binary_market_lab_v2) + open 1 live BTC/USD market (binary_market_live_v2)."""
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
MARKET_RESULTS_PATH = ROOT / "docs" / "market-results-v2.json"
EVIDENCE_PATH = ROOT / "docs" / "evidence.md"

RPC = "https://soroban-testnet.stellar.org"
XLM_1E7 = 10_000_000
BTC_45K = "4500000000000000000"
BTC_46K = "4600000000000000000"
BTC_44500 = "4450000000000000000"
BTC_63K = "6300000000000000000"


def run_cli(args: list[str], allow_fail: bool = False) -> tuple[int, str, str]:
    transient = ("preflight queue full", "servererror(-32004)", "timed out", "connection reset", "429")
    for attempt in range(5):
        proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=90)
        low = (proc.stderr + "\n" + proc.stdout).lower()
        if proc.returncode != 0 and any(m in low for m in transient) and attempt < 4:
            time.sleep(5 * (attempt + 1))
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
    parsed = None
    if rc == 0 and out:
        try:
            parsed = json.loads(out)
        except Exception:
            parsed = out
    return {"ok": rc == 0, "tx": tx, "out": parsed, "err": err_line}


def invoke_read(cid: str, source: str, fn_args: list[str]):
    _, out, _ = run_cli([
        "contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--send=no", "--", *fn_args
    ])
    return json.loads(out)


def get_latest_ledger_time() -> int:
    req = urllib.request.Request(
        RPC,
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getLatestLedger"}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "curl/8.0"},
    )
    res = json.loads(urllib.request.urlopen(req, timeout=20).read().decode()).get("result", {})
    # Fallback to local wall clock if ledgerCloseTime missing
    seq = int(res.get("sequence", 0))
    req2 = urllib.request.Request(
        RPC,
        data=json.dumps({"jsonrpc": "2.0", "id": 2, "method": "getLedgers", "params": {"startLedger": seq, "pagination": {"limit": 1}}}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "curl/8.0"},
    )
    try:
        r2 = json.loads(urllib.request.urlopen(req2, timeout=20).read().decode()).get("result", {})
        ledgers = r2.get("ledgers", [])
        if ledgers and ledgers[0].get("ledgerCloseTime"):
            return int(ledgers[0]["ledgerCloseTime"])
    except Exception:
        pass
    return int(time.time())


def wait_until_ledger_after(target_ts: int) -> int:
    while True:
        lts = get_latest_ledger_time()
        if lts >= target_ts:
            return lts
        rem = target_ts - lts
        time.sleep(min(max(rem, 3), 10))


def set_btc3(fa: str, fb: str, fc: str, admin: str, pa: str, ta: int, pb: str, tb: int, pc: str, tc: int):
    for cid, p, t in ((fa, pa, ta), (fb, pb, tb), (fc, pc, tc)):
        invoke_tx(cid, admin, ["set_feed", "--asset", "BTC3", "--price", p, "--timestamp", str(t), "--decimals", "14"])


def main() -> int:
    dep = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    admin = dep["deployer_alias"]
    admin_addr = dep["deployer_address"]
    liq = dep["liquidator_alias"]
    liq_addr = dep["liquidator_address"]
    c = dep["contracts"]

    fa = c["mock_oracles_v2"][0]["contract_id"]
    fb = c["mock_oracles_v2"][1]["contract_id"]
    fc = c["mock_oracles_v2"][2]["contract_id"]
    pg_live = c["price_guard_live_v2"]["contract_id"]
    bm_lab = c["binary_market_lab_v2"]["contract_id"]
    bm_live = c["binary_market_live_v2"]["contract_id"]

    # Check market_count before starting so repeated runs are idempotent
    results = []

    # ---------------- M1: Normal settlement UP wins ----------------
    t0 = get_latest_ledger_time()
    set_btc3(fa, fb, fc, admin, BTC_45K, t0 - 30, BTC_45K, t0 - 30, BTC_45K, t0 - 30)
    lt = get_latest_ledger_time()
    close1, exp1 = lt + 28, lt + 40
    cm1 = invoke_tx(bm_lab, admin, ["create_market", "--creator", admin_addr, "--asset", "BTC3", "--strike", BTC_45K, "--betting_close_ts", str(close1), "--expiry_ts", str(exp1)])
    id1 = int(cm1["out"])
    b1_up = invoke_tx(bm_lab, admin, ["bet", "--user", admin_addr, "--id", str(id1), "--side", "1", "--amount", str(2 * XLM_1E7)])
    b1_dn = invoke_tx(bm_lab, liq, ["bet", "--user", liq_addr, "--id", str(id1), "--side", "2", "--amount", str(3 * XLM_1E7)])
    wait_until_ledger_after(exp1 + 3)
    set_btc3(fa, fb, fc, admin, BTC_46K, exp1 + 1, BTC_46K, exp1 + 2, BTC_46K, exp1 + 2)
    s1 = invoke_tx(bm_lab, admin, ["settle", "--id", str(id1)])
    c1 = invoke_tx(bm_lab, admin, ["claim", "--user", admin_addr, "--id", str(id1)])
    results.append({
        "id": "M1", "title": "Normal settlement (UP wins, 5 XLM payout)", "market_id": id1,
        "create_tx": cm1["tx"], "bet_txs": [b1_up["tx"], b1_dn["tx"]],
        "settle_tx": s1["tx"], "claim_tx": c1["tx"],
        "status": s1["out"]["status"], "payout_xlm": int(c1["out"]) / 1e7,
    })
    print("Completed M1", flush=True)

    # ---------------- M2: Oracle stale throughout window -> Voided & 100% refund ----------------
    t0 = get_latest_ledger_time()
    set_btc3(fa, fb, fc, admin, BTC_45K, t0 - 60, BTC_45K, t0 - 60, BTC_45K, t0 - 60)
    lt = get_latest_ledger_time()
    close2, exp2 = lt + 28, lt + 40
    cm2 = invoke_tx(bm_lab, admin, ["create_market", "--creator", admin_addr, "--asset", "BTC3", "--strike", BTC_45K, "--betting_close_ts", str(close2), "--expiry_ts", str(exp2)])
    id2 = int(cm2["out"])
    b2_up = invoke_tx(bm_lab, admin, ["bet", "--user", admin_addr, "--id", str(id2), "--side", "1", "--amount", str(2 * XLM_1E7)])
    b2_dn = invoke_tx(bm_lab, liq, ["bet", "--user", liq_addr, "--id", str(id2), "--side", "2", "--amount", str(3 * XLM_1E7)])
    wait_until_ledger_after(exp2 + 50)  # Past 45s settlement window
    v2 = invoke_tx(bm_lab, admin, ["void_expired", "--id", str(id2)])
    c2_up = invoke_tx(bm_lab, admin, ["claim", "--user", admin_addr, "--id", str(id2)])
    c2_dn = invoke_tx(bm_lab, liq, ["claim", "--user", liq_addr, "--id", str(id2)])
    results.append({
        "id": "M2", "title": "Stale oracle past settlement_window -> Voided (100% refund)", "market_id": id2,
        "create_tx": cm2["tx"], "bet_txs": [b2_up["tx"], b2_dn["tx"]],
        "void_tx": v2["tx"], "claim_txs": [c2_up["tx"], c2_dn["tx"]],
        "status": v2["out"]["status"], "refund_xlm": [int(c2_up["out"]) / 1e7, int(c2_dn["out"]) / 1e7],
    })
    print("Completed M2", flush=True)

    # ---------------- M3: Single feed manipulated at expiry -> excluded, honest side wins ----------------
    t0 = get_latest_ledger_time()
    set_btc3(fa, fb, fc, admin, BTC_45K, t0 - 30, BTC_45K, t0 - 30, BTC_45K, t0 - 30)
    lt = get_latest_ledger_time()
    close3, exp3 = lt + 28, lt + 40
    cm3 = invoke_tx(bm_lab, admin, ["create_market", "--creator", admin_addr, "--asset", "BTC3", "--strike", BTC_45K, "--betting_close_ts", str(close3), "--expiry_ts", str(exp3)])
    id3 = int(cm3["out"])
    b3_up = invoke_tx(bm_lab, admin, ["bet", "--user", admin_addr, "--id", str(id3), "--side", "1", "--amount", str(2 * XLM_1E7)])
    b3_dn = invoke_tx(bm_lab, liq, ["bet", "--user", liq_addr, "--id", str(id3), "--side", "2", "--amount", str(3 * XLM_1E7)])
    wait_until_ledger_after(exp3 + 3)
    # Manipulate feed_a +40% ($63k), while feed_b & feed_c report honest $44,500
    set_btc3(fa, fb, fc, admin, BTC_63K, exp3 + 1, BTC_44500, exp3 + 1, BTC_44500, exp3 + 2)
    s3 = invoke_tx(bm_lab, admin, ["settle", "--id", str(id3)])
    c3 = invoke_tx(bm_lab, liq, ["claim", "--user", liq_addr, "--id", str(id3)])
    results.append({
        "id": "M3", "title": "Manipulated feed at expiry excluded -> honest DOWN wins (5 XLM)", "market_id": id3,
        "create_tx": cm3["tx"], "bet_txs": [b3_up["tx"], b3_dn["tx"]],
        "settle_tx": s3["tx"], "claim_tx": c3["tx"],
        "status": s3["out"]["status"], "settle_price_usd": int(s3["out"]["settle_price"]) / 1e14, "payout_xlm": int(c3["out"]) / 1e7,
    })
    print("Completed M3", flush=True)

    # ---------------- M4: Settle with <2 post-expiry feeds reverts, then succeeds when 2nd feed arrives ----------------
    t0 = get_latest_ledger_time()
    set_btc3(fa, fb, fc, admin, BTC_45K, t0 - 60, BTC_45K, t0 - 60, BTC_45K, t0 - 60)
    lt = get_latest_ledger_time()
    close4, exp4 = lt + 28, lt + 40
    cm4 = invoke_tx(bm_lab, admin, ["create_market", "--creator", admin_addr, "--asset", "BTC3", "--strike", BTC_45K, "--betting_close_ts", str(close4), "--expiry_ts", str(exp4)])
    id4 = int(cm4["out"])
    b4_up = invoke_tx(bm_lab, admin, ["bet", "--user", admin_addr, "--id", str(id4), "--side", "1", "--amount", str(2 * XLM_1E7)])
    wait_until_ledger_after(exp4 + 3)
    # Only feed_a updated >= exp4; b & c still < exp4 -> GuardRejected (#9)!
    invoke_tx(fa, admin, ["set_feed", "--asset", "BTC3", "--price", BTC_46K, "--timestamp", str(exp4 + 1), "--decimals", "14"])
    s4_fail = invoke_tx(bm_lab, admin, ["settle", "--id", str(id4)], allow_fail=True)
    # Now feed_b updates >= exp4 -> settle succeeds!
    invoke_tx(fb, admin, ["set_feed", "--asset", "BTC3", "--price", BTC_46K, "--timestamp", str(exp4 + 2), "--decimals", "14"])
    s4_ok = invoke_tx(bm_lab, admin, ["settle", "--id", str(id4)])
    c4 = invoke_tx(bm_lab, admin, ["claim", "--user", admin_addr, "--id", str(id4)])
    results.append({
        "id": "M4", "title": "Pre-quorum post-expiry settle reverts (#9) then succeeds on 2nd feed", "market_id": id4,
        "create_tx": cm4["tx"], "bet_txs": [b4_up["tx"]],
        "early_settle_err": s4_fail["err"], "settle_tx": s4_ok["tx"], "claim_tx": c4["tx"],
        "status": s4_ok["out"]["status"], "payout_xlm": int(c4["out"]) / 1e7,
    })
    print("Completed M4", flush=True)

    # ---------------- M5: Winning pool empty -> Voided & loser refunded ----------------
    t0 = get_latest_ledger_time()
    set_btc3(fa, fb, fc, admin, BTC_45K, t0 - 30, BTC_45K, t0 - 30, BTC_45K, t0 - 30)
    lt = get_latest_ledger_time()
    close5, exp5 = lt + 28, lt + 40
    cm5 = invoke_tx(bm_lab, admin, ["create_market", "--creator", admin_addr, "--asset", "BTC3", "--strike", BTC_45K, "--betting_close_ts", str(close5), "--expiry_ts", str(exp5)])
    id5 = int(cm5["out"])
    b5_dn = invoke_tx(bm_lab, liq, ["bet", "--user", liq_addr, "--id", str(id5), "--side", "2", "--amount", str(2 * XLM_1E7)])
    wait_until_ledger_after(exp5 + 3)
    set_btc3(fa, fb, fc, admin, BTC_46K, exp5 + 1, BTC_46K, exp5 + 2, BTC_46K, exp5 + 2)
    s5 = invoke_tx(bm_lab, admin, ["settle", "--id", str(id5)])
    c5 = invoke_tx(bm_lab, liq, ["claim", "--user", liq_addr, "--id", str(id5)])
    results.append({
        "id": "M5", "title": "Empty winning side (pool_up == 0 on UP outcome) -> Voided refund (2 XLM)", "market_id": id5,
        "create_tx": cm5["tx"], "bet_txs": [b5_dn["tx"]],
        "settle_tx": s5["tx"], "claim_tx": c5["tx"],
        "status": s5["out"]["status"], "refund_xlm": int(c5["out"]) / 1e7,
    })
    print("Completed M5", flush=True)

    # ---------------- Live BTC/USD Market on binary_market_live_v2 ----------------
    live_q = invoke_read(pg_live, admin, ["get_price", "--asset", "BTC"])
    spot_usd = int(live_q["price"]) / 1e14
    strike_usd = round(spot_usd / 10.0) * 10
    strike_14 = str(int(strike_usd * (10**14)))

    lt_live = get_latest_ledger_time()
    live_close = lt_live + 1800   # 30 minutes
    live_expiry = lt_live + 4500  # 75 minutes (>= 70 min requirement)
    cm_live = invoke_tx(bm_live, admin, [
        "create_market", "--creator", admin_addr, "--asset", "BTC",
        "--strike", strike_14, "--betting_close_ts", str(live_close), "--expiry_ts", str(live_expiry),
    ])
    live_id = int(cm_live["out"])
    live_bet_up = invoke_tx(bm_live, admin, ["bet", "--user", admin_addr, "--id", str(live_id), "--side", "1", "--amount", str(5 * XLM_1E7)])
    live_bet_dn = invoke_tx(bm_live, liq, ["bet", "--user", liq_addr, "--id", str(live_id), "--side", "2", "--amount", str(5 * XLM_1E7)])
    live_state = invoke_read(bm_live, admin, ["get_market", "--id", str(live_id)])

    live_record = {
        "contract_id": bm_live,
        "market_id": live_id,
        "asset": "BTC",
        "live_spot_at_create_usd": round(spot_usd, 2),
        "strike_usd": strike_usd,
        "strike_14": strike_14,
        "betting_close_ts": live_close,
        "expiry_ts": live_expiry,
        "settlement_window": 5400,
        "expiry_utc": dt.datetime.fromtimestamp(live_expiry, tz=dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "window_end_utc": dt.datetime.fromtimestamp(live_expiry + 5400, tz=dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "create_tx": cm_live["tx"],
        "bet_up_tx": live_bet_up["tx"],
        "bet_down_tx": live_bet_dn["tx"],
        "market_state": live_state,
    }
    print(f"Opened live BTC market #{live_id} strike=${strike_usd} expiry={live_record['expiry_utc']} window_end={live_record['window_end_utc']}", flush=True)

    payload = {
        "recorded_at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "lab_contract": bm_lab,
        "lab_results": results,
        "live_market": live_record,
    }
    MARKET_RESULTS_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    write_evidence_section(payload)
    return 0


STATUS_LABELS = {0: "Open", 1: "SettledUp", 2: "SettledDown", 3: "Voided"}


def status_label(val) -> str:
    return STATUS_LABELS.get(val, str(val))


def write_evidence_section(payload: dict) -> None:
    bm_lab = payload["lab_contract"]
    results = payload["lab_results"]
    live_record = payload["live_market"]
    bm_live = live_record["contract_id"]
    live_id = live_record["market_id"]
    strike_usd = live_record["strike_usd"]
    spot_usd = live_record["live_spot_at_create_usd"]
    live_state = live_record["market_state"]

    ev = EVIDENCE_PATH.read_text(encoding="utf-8")
    m5_marker = "## 5. Binary Market"
    if m5_marker in ev:
        ev = ev[:ev.index(m5_marker)].rstrip() + "\n"

    lines = [
        "",
        m5_marker + f" (`binary_market_lab_v2={bm_lab}`, `binary_market_live_v2={bm_live}`)",
        "",
        f"**Recorded:** {payload['recorded_at']}",
        "",
        "| ID | Scenario | Market ID | Outcome | Create Tx | Settle / Void Tx | Claim Tx(s) |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for r in results:
        sv_tx = r.get("settle_tx") or r.get("void_tx")
        c_txs = f"`{r['claim_tx']}`" if "claim_tx" in r else ", ".join(f"`{x}`" for x in r.get("claim_txs", []))
        note = status_label(r["status"])
        if "early_settle_err" in r:
            note += f" (1st attempt reverted: `{r['early_settle_err']}`)"
        lines.append(f"| {r['id']} | {r['title']} | #{r['market_id']} | {note} | `{r['create_tx']}` | `{sv_tx}` | {c_txs} |")

    lines.extend([
        "",
        f"### Live BTC/USD Market on `binary_market_live_v2` (`{bm_live}`)",
        f"- **Market #{live_id}:** `strike = ${strike_usd}` (spot at open `${spot_usd:,.2f}`), `pool_up = 5 XLM`, `pool_down = 5 XLM`, `status = {status_label(live_state['status'])}`",
        f"- **Create Tx:** `{live_record['create_tx']}` | **Bet UP (`5 XLM`):** `{live_record['bet_up_tx']}` | **Bet DOWN (`5 XLM`):** `{live_record['bet_down_tx']}`",
        f"- **Settlement Window:** `{live_record['expiry_utc']}` -> `{live_record['window_end_utc']}` (`settlement_window = 5400s`; `settle` calls `guarded_price_since(\"BTC\", expiry_ts)` once live time passes expiry, otherwise `void_expired` after window closes).",
        "",
    ])
    EVIDENCE_PATH.write_text(ev + "\n".join(lines), encoding="utf-8")
    print(f"Saved {MARKET_RESULTS_PATH} and updated {EVIDENCE_PATH}")


if __name__ == "__main__":
    if "--render-only" in sys.argv:
        write_evidence_section(json.loads(MARKET_RESULTS_PATH.read_text(encoding="utf-8")))
        sys.exit(0)
    sys.exit(main())
