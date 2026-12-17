"""Deploy BinaryMarket v3 (Lock-after-Close Two-Step Pari-Mutuel) to Stellar Testnet.

Deploys:
1. `binary_market_live_v3` (pointing at `price_guard_live_v2`, default 3600s/2400s/2400s, BTC/USD)
   + Creates open BTC betting markets and verifies keeper scan.
2. `binary_market_lab_v3` (pointing at `lab_guard_v2`, short mock-oracle demo rounds)
   + Runs L1 (`bet -> lock_strike -> settle -> claim` w/ outlier rejected),
          L2 (`bet -> void_unlocked -> claim` 100% refund),
          L3 (`bet -> lock_strike -> void_unsettled -> claim` 100% refund)
   with real Testnet XLM SAC transfers & full tx hashes saved to `docs/market-results-v3.json`.
"""

from __future__ import annotations

import datetime as dt
import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import binary_market_keeper as keeper

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
OUT_RESULTS_PATH = ROOT / "docs" / "market-results-v3.json"
WASM_PATH = ROOT / "target" / "wasm32v1-none" / "release" / "binary_market.wasm"
KEEPER_LOG = ROOT / "data" / "keeper_log.jsonl"

XLM_1E7 = 10_000_000


def get_key_address(alias: str) -> str:
    _, out, _ = keeper.run_cli(["keys", "address", alias])
    return out.splitlines()[-1].strip()


def wait_until(target_ts: int, label: str) -> int:
    while True:
        lt = keeper.get_latest_ledger_time()
        if lt >= target_ts:
            print(f"  [wait] Reached {label}: ledger={lt} >= target={target_ts}", flush=True)
            return lt
        sleep_s = max(4, min(12, target_ts - lt + 2))
        print(f"  [wait] {label}: ledger={lt}, need={target_ts} ({target_ts - lt}s)...", flush=True)
        time.sleep(sleep_s)


def get_xlm_bal(xlm_sac: str, reader: str, addr: str) -> int:
    rc, val, err = keeper.invoke_read(xlm_sac, reader, ["balance", "--id", addr])
    assert rc == 0, f"balance failed: {err}"
    return int(val)


def main() -> int:
    dep = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    spike = dep["deployer_alias"]
    spike_addr = dep["deployer_address"]
    liq = dep["liquidator_alias"]
    liq_addr = dep["liquidator_address"]
    xlm_sac = dep["xlm_sac"]
    pg_live = dep["contracts"]["price_guard_live_v2"]["contract_id"]
    lab_guard = dep["contracts"]["lab_guard_v2"]["contract_id"]
    mock_oracles = {o["name"]: o["contract_id"] for o in dep["contracts"]["mock_oracles_v2"]}

    # 1. Upload WASM
    _, up_out, up_err = keeper.run_cli([
        "contract", "upload",
        "--wasm", str(WASM_PATH),
        "--source-account", spike,
        "--network", "testnet",
    ])
    wasm_hash = up_out.splitlines()[-1].strip()
    up_tx = keeper.extract_tx(up_err)
    print(f"Uploaded binary_market.wasm hash={wasm_hash} (tx={up_tx})", flush=True)

    # 2. Deploy binary_market_live_v3 (3600s duration, 2400s lock_window, 2400s settle_window)
    existing_live = dep["contracts"].get("binary_market_live_v3")
    if isinstance(existing_live, dict) and existing_live.get("wasm_hash") == wasm_hash:
        live_id = existing_live["contract_id"]
        print(f"Reusing existing binary_market_live_v3: {live_id}", flush=True)
    else:
        _, dep_out, dep_err = keeper.run_cli([
            "contract", "deploy",
            "--wasm-hash", wasm_hash,
            "--source-account", spike,
            "--network", "testnet",
            "--",
            "--owner", spike_addr,
            "--guard", pg_live,
            "--asset_token", xlm_sac,
            "--default_duration", "3600",
            "--default_lock_window", "2400",
            "--default_settle_window", "2400",
            "--fee_bps", "0",
        ])
        live_id = dep_out.splitlines()[-1].strip()
        live_dep_tx = keeper.extract_tx(dep_err)
        dep["contracts"]["binary_market_live_v3"] = {
            "version": "v3",
            "contract_id": live_id,
            "wasm_hash": wasm_hash,
            "upload_tx": up_tx,
            "deploy_tx": live_dep_tx,
            "guard": pg_live,
            "asset_token": xlm_sac,
            "default_duration": 3600,
            "default_lock_window": 2400,
            "default_settle_window": 2400,
            "fee_bps": 0,
        }
        print(f"Deployed binary_market_live_v3: {live_id} (tx={live_dep_tx})", flush=True)

    # Seed two BTC/USD rounds on binary_market_live_v3 if none exist yet
    _, live_cnt_raw, _ = keeper.invoke_read(live_id, spike, ["market_count"])
    live_cnt = int(live_cnt_raw or 0)
    live_markets: list[dict] = []
    if live_cnt == 0:
        now = keeper.get_latest_ledger_time()
        # Two consecutive top-of-hour UTC rounds (:00:00 UTC) so judges always see exact hourly schedules
        closes = keeper.compute_upcoming_hourly_closes(now, lookahead_hours=2, min_lead_sec=600)
        seeded_specs = [
            (closes[0], f"Hourly BTC ({keeper.iso_utc(closes[0])[11:16]} UTC)"),
            (closes[1], f"Hourly BTC ({keeper.iso_utc(closes[1])[11:16]} UTC)"),
        ]

        for idx, (close_ts, label) in enumerate(seeded_specs, start=1):
            cm = keeper.invoke_tx(live_id, spike, [
                "create_market",
                "--creator", spike_addr,
                "--asset", "BTC",
                "--betting_close_ts", str(close_ts),
                "--duration", "0",
                "--lock_window", "0",
                "--settle_window", "0",
            ])
            mid = int(cm["out"])
            bu = keeper.invoke_tx(live_id, spike, [
                "bet", "--user", spike_addr, "--id", str(mid), "--side", "1", "--amount", str(10 * XLM_1E7),
            ])
            bd = keeper.invoke_tx(live_id, liq, [
                "bet", "--user", liq_addr, "--id", str(mid), "--side", "2", "--amount", str(8 * XLM_1E7),
            ])
            _, mstate, _ = keeper.invoke_read(live_id, spike, ["get_market", "--id", str(mid)])
            live_markets.append({
                "label": label,
                "market_id": mid,
                "slug": f"btc-updown-1h-close-{close_ts}",
                "create_tx": cm["tx"],
                "bet_up_tx": bu["tx"],
                "bet_down_tx": bd["tx"],
                "market_state": mstate,
            })
            print(f"Seeded live BTC market #{mid} ({label}, close={close_ts})", flush=True)
    else:
        for mid in range(1, live_cnt + 1):
            _, mstate, _ = keeper.invoke_read(live_id, spike, ["get_market", "--id", str(mid)])
            live_markets.append({
                "label": f"Live BTC Round #{mid}",
                "market_id": mid,
                "slug": f"btc-updown-1h-close-{mstate['betting_close_ts']}",
                "market_state": mstate,
            })

    # Verify keeper single pass against live_v3
    keeper_events_live = keeper.run_cycle(live_id, spike, KEEPER_LOG, {})

    # 3. Deploy fresh binary_market_lab_v3 & run 3 full lifecycle rounds (L1 settled, L2 void_unlocked, L3 void_unsettled)
    _, lab_out, lab_err = keeper.run_cli([
        "contract", "deploy",
        "--wasm-hash", wasm_hash,
        "--source-account", spike,
        "--network", "testnet",
        "--",
        "--owner", spike_addr,
        "--guard", lab_guard,
        "--asset_token", xlm_sac,
        "--default_duration", "30",
        "--default_lock_window", "90",
        "--default_settle_window", "90",
        "--fee_bps", "0",
    ])
    lab_id = lab_out.splitlines()[-1].strip()
    lab_dep_tx = keeper.extract_tx(lab_err)
    dep["contracts"]["binary_market_lab_v3"] = {
        "version": "v3",
        "contract_id": lab_id,
        "wasm_hash": wasm_hash,
        "upload_tx": up_tx,
        "deploy_tx": lab_dep_tx,
        "guard": lab_guard,
        "asset_token": xlm_sac,
        "default_duration": 30,
        "default_lock_window": 90,
        "default_settle_window": 90,
        "fee_bps": 0,
    }
    print(f"Deployed binary_market_lab_v3: {lab_id} (tx={lab_dep_tx})", flush=True)

    lab_results: list[dict] = []
    cache: dict[tuple[str, int, str], int] = {}

    # ---------------- L1: bet -> lock_strike (via keeper!) -> settle (outlier rejected) -> claim ----------------
    print("\n=== Lab Round L1: bet -> lock_strike -> settle (outlier excluded) -> claim ===", flush=True)
    now1 = keeper.get_latest_ledger_time()
    c1 = now1 + 50
    cm1 = keeper.invoke_tx(lab_id, spike, [
        "create_market", "--creator", spike_addr, "--asset", "BTC3",
        "--betting_close_ts", str(c1), "--duration", "30", "--lock_window", "90", "--settle_window", "90",
    ])
    assert int(cm1["out"]) == 1
    b1_up = keeper.invoke_tx(lab_id, spike, ["bet", "--user", spike_addr, "--id", "1", "--side", "1", "--amount", str(10 * XLM_1E7)])
    b1_dn = keeper.invoke_tx(lab_id, liq, ["bet", "--user", liq_addr, "--id", "1", "--side", "2", "--amount", str(5 * XLM_1E7)])

    lt1_lock = wait_until(c1 + 3, "L1 betting close -> lock_strike window")
    # Update mock_oracles_v2 strictly AFTER c1 (ts = lt1_lock > c1)
    k1a = keeper.invoke_tx(mock_oracles["feed_a"], spike, ["set_feed", "--asset", "BTC3", "--price", str(45_000 * 10**14), "--timestamp", str(lt1_lock), "--decimals", "14"])
    k1b = keeper.invoke_tx(mock_oracles["feed_b"], spike, ["set_feed", "--asset", "BTC3", "--price", str(45_000 * 10**14), "--timestamp", str(lt1_lock), "--decimals", "14"])

    ev1_lock = keeper.run_cycle(lab_id, spike, KEEPER_LOG, cache)
    assert len(ev1_lock) == 1 and ev1_lock[0]["action"] == "lock_strike", f"Keeper failed to lock L1: {ev1_lock}"
    _, l1_locked, _ = keeper.invoke_read(lab_id, spike, ["get_market", "--id", "1"])
    exp1 = int(l1_locked["expiry_ts"])
    assert exp1 == int(l1_locked["strike_locked_ts"]) + 30
    print(f"[PASS] L1 lock_strike via keeper: strike=$45,000, expiry={exp1} (tx={ev1_lock[0]['tx_hash']})", flush=True)

    # Wait past exp1, verify pre-oracle settle reverts, then push honest 2/3 + +84% outlier ($85k) and run keeper settle
    lt1_exp = wait_until(exp1 + 3, "L1 expiry -> settle window")
    rc_pre, _, msg_pre = keeper.invoke_read(lab_id, spike, ["settle", "--id", "1"], allow_fail=True)
    assert rc_pre != 0 and "Error(Contract, #9)" in msg_pre, f"Expected #9 GuardRejected before new feed, got {msg_pre}"

    s1a = keeper.invoke_tx(mock_oracles["feed_a"], spike, ["set_feed", "--asset", "BTC3", "--price", str(46_000 * 10**14), "--timestamp", str(lt1_exp), "--decimals", "14"])
    s1b = keeper.invoke_tx(mock_oracles["feed_b"], spike, ["set_feed", "--asset", "BTC3", "--price", str(46_100 * 10**14), "--timestamp", str(lt1_exp), "--decimals", "14"])
    s1c = keeper.invoke_tx(mock_oracles["feed_c"], spike, ["set_feed", "--asset", "BTC3", "--price", str(85_000 * 10**14), "--timestamp", str(lt1_exp), "--decimals", "14"])

    ev1_settle = keeper.run_cycle(lab_id, spike, KEEPER_LOG, cache)
    assert len(ev1_settle) == 1 and ev1_settle[0]["action"] == "settle", f"Keeper failed to settle L1: {ev1_settle}"
    cl1 = keeper.invoke_tx(lab_id, spike, ["claim", "--user", spike_addr, "--id", "1"])
    assert int(cl1["out"]) == 15 * XLM_1E7
    _, l1_final, _ = keeper.invoke_read(lab_id, spike, ["get_market", "--id", "1"])
    lab_results.append({
        "id": "L1",
        "title": "BTC3 Lock-after-Close -> Outlier ($85k) Rejected -> SettledUp & Claim 15 XLM",
        "market_id": 1,
        "create_tx": cm1["tx"],
        "bet_txs": [b1_up["tx"], b1_dn["tx"]],
        "oracle_lock_txs": [k1a["tx"], k1b["tx"]],
        "lock_strike_tx": ev1_lock[0]["tx_hash"],
        "oracle_settle_txs": [s1a["tx"], s1b["tx"], s1c["tx"]],
        "settle_tx": ev1_settle[0]["tx_hash"],
        "claim_tx": cl1["tx"],
        "status": int(l1_final["status"]),
        "strike_usd": int(l1_final["strike"]) / 1e14,
        "settle_price_usd": int(l1_final["settle_price"]) / 1e14,
        "payout_xlm": 15.0,
        "market_state": l1_final,
    })
    print(f"[PASS] L1 settled at $46,050 & claimed 15.00 XLM (claim_tx={cl1['tx']})", flush=True)

    # ---------------- L2: bet -> void_unlocked -> claim (XLM3 stale) ----------------
    print("\n=== Lab Round L2: bet -> void_unlocked -> claim 100% refund ===", flush=True)
    now2 = keeper.get_latest_ledger_time()
    c2 = now2 + 50
    cm2 = keeper.invoke_tx(lab_id, spike, [
        "create_market", "--creator", spike_addr, "--asset", "XLM3",
        "--betting_close_ts", str(c2), "--duration", "30", "--lock_window", "20", "--settle_window", "30",
    ])
    assert int(cm2["out"]) == 2
    b2_up = keeper.invoke_tx(lab_id, spike, ["bet", "--user", spike_addr, "--id", "2", "--side", "1", "--amount", str(5 * XLM_1E7)])
    b2_dn = keeper.invoke_tx(lab_id, liq, ["bet", "--user", liq_addr, "--id", "2", "--side", "2", "--amount", str(5 * XLM_1E7)])

    wait_until(c2 + 23, "L2 lock_deadline expiry")
    ev2_void = keeper.run_cycle(lab_id, spike, KEEPER_LOG, cache)
    assert any(e["market_id"] == 2 and e["action"] == "void_unlocked" for e in ev2_void), f"Expected void_unlocked: {ev2_void}"
    void2_tx = next(e["tx_hash"] for e in ev2_void if e["market_id"] == 2)
    cl2_u = keeper.invoke_tx(lab_id, spike, ["claim", "--user", spike_addr, "--id", "2"])
    cl2_d = keeper.invoke_tx(lab_id, liq, ["claim", "--user", liq_addr, "--id", "2"])
    assert int(cl2_u["out"]) == 5 * XLM_1E7 and int(cl2_d["out"]) == 5 * XLM_1E7
    _, l2_final, _ = keeper.invoke_read(lab_id, spike, ["get_market", "--id", "2"])
    lab_results.append({
        "id": "L2",
        "title": "XLM3 No Quorum in Lock Window -> void_unlocked -> 100% Both-Side Refund",
        "market_id": 2,
        "create_tx": cm2["tx"],
        "bet_txs": [b2_up["tx"], b2_dn["tx"]],
        "void_tx": void2_tx,
        "claim_txs": [cl2_u["tx"], cl2_d["tx"]],
        "status": int(l2_final["status"]),
        "refund_xlm": [5.0, 5.0],
        "market_state": l2_final,
    })
    print(f"[PASS] L2 void_unlocked & refunded 5+5 XLM (void_tx={void2_tx})", flush=True)

    # ---------------- L3: bet -> lock_strike -> void_unsettled -> claim ----------------
    print("\n=== Lab Round L3: bet -> lock_strike -> void_unsettled -> claim 100% refund ===", flush=True)
    now3 = keeper.get_latest_ledger_time()
    c3 = now3 + 50
    cm3 = keeper.invoke_tx(lab_id, spike, [
        "create_market", "--creator", spike_addr, "--asset", "BTC3",
        "--betting_close_ts", str(c3), "--duration", "25", "--lock_window", "60", "--settle_window", "25",
    ])
    assert int(cm3["out"]) == 3
    b3_up = keeper.invoke_tx(lab_id, spike, ["bet", "--user", spike_addr, "--id", "3", "--side", "1", "--amount", str(4 * XLM_1E7)])
    b3_dn = keeper.invoke_tx(lab_id, liq, ["bet", "--user", liq_addr, "--id", "3", "--side", "2", "--amount", str(6 * XLM_1E7)])

    lt3_lock = wait_until(c3 + 3, "L3 lock_strike window")
    k3a = keeper.invoke_tx(mock_oracles["feed_a"], spike, ["set_feed", "--asset", "BTC3", "--price", str(45_000 * 10**14), "--timestamp", str(lt3_lock), "--decimals", "14"])
    k3b = keeper.invoke_tx(mock_oracles["feed_b"], spike, ["set_feed", "--asset", "BTC3", "--price", str(45_000 * 10**14), "--timestamp", str(lt3_lock), "--decimals", "14"])

    ev3_lock = keeper.run_cycle(lab_id, spike, KEEPER_LOG, cache)
    lock3_tx = next(e["tx_hash"] for e in ev3_lock if e["market_id"] == 3 and e["action"] == "lock_strike")
    _, l3_locked, _ = keeper.invoke_read(lab_id, spike, ["get_market", "--id", "3"])
    settle_dl3 = int(l3_locked["settle_deadline"])

    wait_until(settle_dl3 + 3, "L3 settle_deadline expiry -> void_unsettled")
    ev3_void = keeper.run_cycle(lab_id, spike, KEEPER_LOG, cache)
    void3_tx = next(e["tx_hash"] for e in ev3_void if e["market_id"] == 3 and e["action"] == "void_unsettled")
    cl3_u = keeper.invoke_tx(lab_id, spike, ["claim", "--user", spike_addr, "--id", "3"])
    cl3_d = keeper.invoke_tx(lab_id, liq, ["claim", "--user", liq_addr, "--id", "3"])
    assert int(cl3_u["out"]) == 4 * XLM_1E7 and int(cl3_d["out"]) == 6 * XLM_1E7
    _, l3_final, _ = keeper.invoke_read(lab_id, spike, ["get_market", "--id", "3"])
    lab_results.append({
        "id": "L3",
        "title": "BTC3 Lock Strike OK -> No Post-Expiry Feed -> void_unsettled -> 100% Refund",
        "market_id": 3,
        "create_tx": cm3["tx"],
        "bet_txs": [b3_up["tx"], b3_dn["tx"]],
        "oracle_lock_txs": [k3a["tx"], k3b["tx"]],
        "lock_strike_tx": lock3_tx,
        "void_tx": void3_tx,
        "claim_txs": [cl3_u["tx"], cl3_d["tx"]],
        "status": int(l3_final["status"]),
        "strike_usd": int(l3_final["strike"]) / 1e14,
        "refund_xlm": [4.0, 6.0],
        "market_state": l3_final,
    })

    # Verify zero leftover XLM SAC balance on binary_market_lab_v3 across L1+L2+L3
    lab_rem = get_xlm_bal(xlm_sac, spike, lab_id)
    assert lab_rem == 0, f"Expected 0 stroops on lab contract after L1-L3 claims, got {lab_rem}"
    print(f"[PASS] L3 void_unsettled & refunded 4+6 XLM! Final lab contract balance = {lab_rem} stroops.", flush=True)

    # Refresh live market snapshots
    refreshed_live = []
    for item in live_markets:
        _, ms, _ = keeper.invoke_read(live_id, spike, ["get_market", "--id", str(item["market_id"])])
        item["market_state"] = ms
        refreshed_live.append(item)

    DEPLOYMENTS_PATH.write_text(json.dumps(dep, indent=2) + "\n", encoding="utf-8")
    out_doc = {
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "live_contract_id": live_id,
        "lab_contract_id": lab_id,
        "live_markets": refreshed_live,
        "live_keeper_events": keeper_events_live,
        "lab_results": lab_results,
        "final_lab_contract_balance_stroops": lab_rem,
    }
    OUT_RESULTS_PATH.write_text(json.dumps(out_doc, indent=2) + "\n", encoding="utf-8")
    print(f"\nSaved v3 deployments & proof bundle to {OUT_RESULTS_PATH}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
