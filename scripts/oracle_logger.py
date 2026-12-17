"""24h+ empirical oracle logger for Stellar Testnet (Reflector, RedStone, Chainlink).

Usage:
    python scripts/oracle_logger.py --once
    python scripts/oracle_logger.py --interval 60
"""
import argparse
import datetime as dt
import json
import pathlib
import subprocess
import sys
import time

REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
REDSTONE_BTC = "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L"
REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
CHAINLINK = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"
BTC_DATA_ID = "01a0b4d920000332000000000000000000000000000000000000000000000000"


def invoke_readonly(contract: str, source_account: str, *args: str):
    cmd = [
        "stellar",
        "contract",
        "invoke",
        "--id",
        contract,
        "--source-account",
        source_account,
        "--network",
        "testnet",
        "--send=no",
        "--",
        *args,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip()[-400:])
    return json.loads(proc.stdout)


def poll_btc(source_account: str, now_s: int) -> dict:
    sources = {}

    # 1. Reflector BTC/USD (14 decimals)
    try:
        d = invoke_readonly(REFLECTOR, source_account, "lastprice", "--asset", '{"Other":"BTC"}')
        price = int(d["price"]) / 10**14
        ts = int(d["timestamp"])
        sources["reflector"] = {
            "ok": True,
            "price": price,
            "raw_price": str(d["price"]),
            "decimals": 14,
            "timestamp": ts,
            "age_s": now_s - ts,
        }
    except Exception as exc:
        sources["reflector"] = {"ok": False, "error": str(exc)}

    # 2. RedStone BTC/USD (8 decimals, ms timestamps)
    try:
        d = invoke_readonly(REDSTONE_BTC, source_account, "read_price_data")
        price = int(d["price"]) / 10**8
        pkg_ts = int(d["package_timestamp"]) // 1000
        write_ts = int(d["write_timestamp"]) // 1000
        sources["redstone"] = {
            "ok": True,
            "price": price,
            "raw_price": str(d["price"]),
            "decimals": 8,
            "timestamp": pkg_ts,
            "write_timestamp": write_ts,
            "age_s": now_s - pkg_ts,
            "write_age_s": now_s - write_ts,
        }
    except Exception as exc:
        sources["redstone"] = {"ok": False, "error": str(exc)}

    # 3. Chainlink BTC/USD (18 decimals, s timestamp)
    try:
        d = invoke_readonly(
            CHAINLINK,
            source_account,
            "latest_round",
            "--data_id",
            BTC_DATA_ID,
            "--decimals",
            "18",
        )
        price = int(d["answer"]) / 10**18
        ts = int(d["timestamp"])
        sources["chainlink"] = {
            "ok": True,
            "price": price,
            "raw_price": str(d["answer"]),
            "decimals": 18,
            "round_id": int(d["round_id"]),
            "timestamp": ts,
            "age_s": now_s - ts,
        }
    except Exception as exc:
        sources["chainlink"] = {"ok": False, "error": str(exc)}

    return summarize_asset(sources)


def poll_xlm(source_account: str, now_s: int) -> dict:
    sources = {}

    # 1. Reflector XLM/USD (14 decimals)
    try:
        d = invoke_readonly(REFLECTOR, source_account, "lastprice", "--asset", '{"Other":"XLM"}')
        price = int(d["price"]) / 10**14
        ts = int(d["timestamp"])
        sources["reflector"] = {
            "ok": True,
            "price": price,
            "raw_price": str(d["price"]),
            "decimals": 14,
            "timestamp": ts,
            "age_s": now_s - ts,
        }
    except Exception as exc:
        sources["reflector"] = {"ok": False, "error": str(exc)}

    # 2. RedStone Adapter XLM/USD (8 decimals, ms timestamps)
    try:
        d = invoke_readonly(
            REDSTONE_ADAPTER,
            source_account,
            "read_price_data_for_feed",
            "--feed_id",
            "XLM",
        )
        price = int(d["price"]) / 10**8
        pkg_ts = int(d["package_timestamp"]) // 1000
        write_ts = int(d["write_timestamp"]) // 1000
        sources["redstone"] = {
            "ok": True,
            "price": price,
            "raw_price": str(d["price"]),
            "decimals": 8,
            "timestamp": pkg_ts,
            "write_timestamp": write_ts,
            "age_s": now_s - pkg_ts,
            "write_age_s": now_s - write_ts,
        }
    except Exception as exc:
        sources["redstone"] = {"ok": False, "error": str(exc)}

    return summarize_asset(sources)


def summarize_asset(sources: dict) -> dict:
    valid_prices = {k: v["price"] for k, v in sources.items() if v.get("ok") and v.get("price", 0) > 0}
    pairwise_bps = {}
    keys = sorted(valid_prices.keys())
    for i in range(len(keys)):
        for j in range(i + 1, len(keys)):
            a, b = keys[i], keys[j]
            pa, pb = valid_prices[a], valid_prices[b]
            lo, hi = min(pa, pb), max(pa, pb)
            pairwise_bps[f"{a}_vs_{b}"] = round(((hi - lo) / lo) * 10_000, 2) if lo > 0 else None
    max_spread_bps = max(pairwise_bps.values()) if pairwise_bps else None
    return {
        "sources": sources,
        "pairwise_spread_bps": pairwise_bps,
        "max_spread_bps": max_spread_bps,
    }


def poll_once(source_account: str) -> dict:
    now = dt.datetime.now(dt.timezone.utc)
    now_s = int(now.timestamp())
    return {
        "polled_at": now.isoformat().replace("+00:00", "Z"),
        "polled_ts": now_s,
        "btc": poll_btc(source_account, now_s),
        "xlm": poll_xlm(source_account, now_s),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Log live Stellar Testnet oracle prices.")
    parser.add_argument("--interval", type=int, default=60, help="Polling interval in seconds")
    parser.add_argument("--once", action="store_true", help="Run a single poll and exit")
    parser.add_argument("--source-account", default="spike", help="Stellar CLI key alias")
    parser.add_argument(
        "--out",
        default=str(pathlib.Path(__file__).resolve().parents[1] / "data" / "oracle_telemetry.jsonl"),
        help="Output JSONL path",
    )
    args = parser.parse_args()

    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    while True:
        started = time.monotonic()
        record = poll_once(args.source_account)
        with out_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record) + "\n")
            fh.flush()

        btc_s = record["btc"]["sources"]
        btc_str = " ".join(
            f"{k}={v['price']:.2f}({v['age_s']}s)" if v.get("ok") else f"{k}=ERR"
            for k, v in btc_s.items()
        )
        print(
            f"[{record['polled_at']}] BTC[{btc_str} spread={record['btc']['max_spread_bps']}bps]",
            flush=True,
        )

        if args.once:
            return 0

        elapsed = time.monotonic() - started
        sleep_s = max(1.0, args.interval - elapsed)
        time.sleep(sleep_s)


if __name__ == "__main__":
    sys.exit(main())
