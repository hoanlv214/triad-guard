"""Stateless, restart-safe Keeper for Two-Step Pari-Mutuel BinaryMarket (v3).

- Polls every `--interval` seconds (default 30s) or runs a single pass with `--once`.
- Reconstructs all state directly from Stellar Testnet RPC (`market_count` + `get_market`).
- Simulates (`--send=no`) `lock_strike` / `settle` before submitting; submits on first quorum.
- Submits `void_unlocked` / `void_unsettled` once deadlines pass.
- Appends structured JSONL audit logs (`first_quorum_observed_at`, `submitted_at`, `tx_hash`).
"""

from __future__ import annotations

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
RPC = "https://soroban-testnet.stellar.org"
DEFAULT_LOG_PATH = ROOT / "data" / "keeper_log.jsonl"


def run_cli(args: list[str], allow_fail: bool = False) -> tuple[int, str, str]:
    transient = ("preflight queue full", "servererror(-32004)", "timed out", "connection reset", "429")
    for attempt in range(5):
        proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=120)
        low = (proc.stderr + "\n" + proc.stdout).lower()
        if proc.returncode != 0 and any(m in low for m in transient) and attempt < 4:
            time.sleep(4 * (attempt + 1))
            continue
        if proc.returncode != 0 and not allow_fail:
            raise RuntimeError(f"stellar {' '.join(args)} failed:\n{proc.stderr}\n{proc.stdout}")
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
    raise RuntimeError("unreachable")


def extract_tx(stderr: str) -> str | None:
    m = re.findall(r"/tx/([0-9a-f]{64})", stderr)
    return m[-1] if m else None


def invoke_read(cid: str, source: str, fn_args: list[str], allow_fail: bool = False) -> tuple[int, object, str]:
    rc, out, err = run_cli(
        ["contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--send=no", "--", *fn_args],
        allow_fail=allow_fail,
    )
    if rc != 0:
        return rc, None, err + "\n" + out
    try:
        return 0, json.loads(out), err
    except Exception:
        return 0, out, err


def invoke_tx(cid: str, source: str, fn_args: list[str]) -> dict:
    _, out, err = run_cli(
        ["contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet", "--", *fn_args]
    )
    tx = extract_tx(err)
    parsed = None
    if out:
        try:
            parsed = json.loads(out)
        except Exception:
            parsed = out
    return {"tx": tx, "out": parsed}


def get_latest_ledger_time() -> int:
    req = urllib.request.Request(
        RPC,
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getLatestLedger"}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "curl/8.0"},
    )
    res = json.loads(urllib.request.urlopen(req, timeout=20).read().decode()).get("result", {})
    seq = int(res.get("sequence", 0))
    req2 = urllib.request.Request(
        RPC,
        data=json.dumps(
            {"jsonrpc": "2.0", "id": 2, "method": "getLedgers", "params": {"startLedger": seq, "pagination": {"limit": 1}}}
        ).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "curl/8.0"},
    )
    r2 = json.loads(urllib.request.urlopen(req2, timeout=20).read().decode()).get("result", {})
    ledgers = r2.get("ledgers", [])
    if ledgers and ledgers[0].get("ledgerCloseTime"):
        return int(ledgers[0]["ledgerCloseTime"])
    return int(time.time())


def iso_utc(ts: float | int) -> str:
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def compute_upcoming_hourly_closes(
    now_ts: int,
    lookahead_hours: int = 2,
    min_lead_sec: int = 600,
) -> list[int]:
    """Return exact top-of-hour UTC close timestamps (:00:00) with >= min_lead_sec lead time."""
    if lookahead_hours <= 0:
        return []
    next_hour = ((now_ts // 3600) + 1) * 3600
    if next_hour - now_ts < min_lead_sec:
        next_hour += 3600
    return [next_hour + 3600 * i for i in range(lookahead_hours)]


def get_source_address(source: str, addr_cache: dict[str, str] | None = None) -> str:
    if addr_cache is not None and source in addr_cache:
        return addr_cache[source]
    _, out, _ = run_cli(["keys", "address", source])
    addr = out.splitlines()[-1].strip()
    if addr_cache is not None:
        addr_cache[source] = addr
    return addr


def append_log(log_path: pathlib.Path, entry: dict) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")


def run_cycle(
    contract_id: str,
    source: str,
    log_path: pathlib.Path,
    first_seen_cache: dict[tuple[str, int, str], int],
    *,
    auto_schedule_hourly: bool = False,
    schedule_asset: str = "BTC",
    lookahead_hours: int = 2,
    min_lead_sec: int = 600,
    final_ids: set[int] | None = None,
    addr_cache: dict[str, str] | None = None,
) -> list[dict]:
    events: list[dict] = []
    now = get_latest_ledger_time()
    rc, count_raw, err = invoke_read(contract_id, source, ["market_count"], allow_fail=True)
    if rc != 0:
        print(f"[keeper] market_count RPC error: {err}", flush=True)
        return events
    count = int(count_raw or 0)
    existing_closes: set[tuple[str, int]] = set()

    for mid in range(1, count + 1):
        if final_ids is not None and mid in final_ids:
            continue
        rc_m, m, _ = invoke_read(contract_id, source, ["get_market", "--id", str(mid)], allow_fail=True)
        if rc_m != 0 or not isinstance(m, dict):
            continue

        asset = str(m.get("asset", schedule_asset))
        status = int(m["status"])
        bet_close = int(m["betting_close_ts"])
        lock_dl = int(m["lock_deadline"])
        exp_ts = int(m["expiry_ts"])
        settle_dl = int(m["settle_deadline"])
        existing_closes.add((asset, bet_close))

        if final_ids is not None and status in (2, 3, 4) and bet_close <= now:
            final_ids.add(mid)
            continue

        action: str | None = None
        needs_quorum_sim = False

        if status == 0:
            if bet_close <= now <= lock_dl:
                action = "lock_strike"
                needs_quorum_sim = True
            elif now > lock_dl:
                action = "void_unlocked"
        elif status == 1:
            if exp_ts <= now <= settle_dl:
                action = "settle"
                needs_quorum_sim = True
            elif now > settle_dl:
                action = "void_unsettled"

        if action is None:
            continue

        if needs_quorum_sim:
            rc_sim, _, sim_msg = invoke_read(contract_id, source, [action, "--id", str(mid)], allow_fail=True)
            if rc_sim != 0:
                print(
                    f"[keeper] market={mid} {action} waiting quorum (ledger={now}): {sim_msg.splitlines()[-1] if sim_msg else 'reverted'}",
                    flush=True,
                )
                continue

        cache_key = (contract_id, mid, action)
        first_obs = first_seen_cache.setdefault(cache_key, int(time.time()))
        submitted_at = int(time.time())
        try:
            res = invoke_tx(contract_id, source, [action, "--id", str(mid)])
            rec = {
                "contract_id": contract_id,
                "market_id": mid,
                "action": action,
                "ledger_ts_before": now,
                "first_quorum_observed_ts": first_obs,
                "first_quorum_observed_at": iso_utc(first_obs),
                "submitted_ts": submitted_at,
                "submitted_at": iso_utc(submitted_at),
                "tx_hash": res["tx"],
                "new_status": int(res["out"]["status"]) if isinstance(res["out"], dict) else None,
            }
            append_log(log_path, rec)
            events.append(rec)
            print(
                f"[keeper] EXECUTED {action} market={mid} tx={res['tx']} "
                f"(first_quorum={rec['first_quorum_observed_at']}, submitted={rec['submitted_at']})",
                flush=True,
            )
        except Exception as exc:
            print(f"[keeper] ERROR executing {action} market={mid}: {exc}", flush=True)

    if auto_schedule_hourly:
        target_closes = compute_upcoming_hourly_closes(now, lookahead_hours, min_lead_sec)
        for close_ts in target_closes:
            if (schedule_asset, close_ts) in existing_closes:
                continue
            try:
                creator_addr = get_source_address(source, addr_cache)
                res = invoke_tx(
                    contract_id,
                    source,
                    [
                        "create_market",
                        "--creator",
                        creator_addr,
                        "--asset",
                        schedule_asset,
                        "--betting_close_ts",
                        str(close_ts),
                        "--duration",
                        "0",
                        "--lock_window",
                        "0",
                        "--settle_window",
                        "0",
                    ],
                )
                mid = int(res["out"]) if res["out"] is not None else None
                submitted_at = int(time.time())
                rec = {
                    "contract_id": contract_id,
                    "market_id": mid,
                    "action": "create_market",
                    "asset": schedule_asset,
                    "betting_close_ts": close_ts,
                    "betting_close_utc": iso_utc(close_ts),
                    "submitted_ts": submitted_at,
                    "submitted_at": iso_utc(submitted_at),
                    "tx_hash": res["tx"],
                }
                append_log(log_path, rec)
                events.append(rec)
                existing_closes.add((schedule_asset, close_ts))
                print(
                    f"[keeper] CREATED hourly market={mid} asset={schedule_asset} "
                    f"close={rec['betting_close_utc']} tx={res['tx']}",
                    flush=True,
                )
            except Exception as exc:
                print(
                    f"[keeper] ERROR creating hourly {schedule_asset} close={close_ts}: {exc}",
                    flush=True,
                )

    return events


def main() -> int:
    parser = argparse.ArgumentParser(description="TriadGuard Two-Step Binary Market Keeper")
    parser.add_argument("--contract", required=True, help="BinaryMarket v3 contract ID")
    parser.add_argument("--source", default="spike", help="Stellar CLI key alias")
    parser.add_argument("--interval", type=int, default=30, help="Polling interval in seconds")
    parser.add_argument("--once", action="store_true", help="Run a single keeper poll pass and exit")
    parser.add_argument("--log", default=str(DEFAULT_LOG_PATH), help="JSONL log file path")
    parser.add_argument(
        "--auto-schedule-hourly",
        action="store_true",
        help="Automatically create exact top-of-hour UTC (:00:00) markets ahead of current ledger time",
    )
    parser.add_argument("--asset", default="BTC", help="Asset symbol for auto-scheduled markets")
    parser.add_argument("--lookahead-hours", type=int, default=2, help="Upcoming hourly closes to keep open")
    parser.add_argument("--min-lead-sec", type=int, default=600, help="Minimum lead time before betting_close_ts")
    args = parser.parse_args()

    log_path = pathlib.Path(args.log)
    cache: dict[tuple[str, int, str], int] = {}
    final_ids: set[int] = set()
    addr_cache: dict[str, str] = {}

    cycle_kwargs = {
        "auto_schedule_hourly": args.auto_schedule_hourly,
        "schedule_asset": args.asset,
        "lookahead_hours": args.lookahead_hours,
        "min_lead_sec": args.min_lead_sec,
        "final_ids": final_ids,
        "addr_cache": addr_cache,
    }

    if args.once:
        run_cycle(args.contract, args.source, log_path, cache, **cycle_kwargs)
        return 0

    print(
        f"[keeper] Polling {args.contract} every {args.interval}s "
        f"(auto_hourly={args.auto_schedule_hourly}, asset={args.asset}, lookahead={args.lookahead_hours}h, log -> {log_path})",
        flush=True,
    )
    while True:
        run_cycle(args.contract, args.source, log_path, cache, **cycle_kwargs)
        time.sleep(max(5, args.interval))


if __name__ == "__main__":
    sys.exit(main())
