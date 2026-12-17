"""24h+ empirical oracle logger for Stellar Testnet & Mainnet (Reflector, RedStone, Chainlink).

Polls BTC/USD, ETH/USD, and XLM/USD across all 3 oracles on both Testnet and Mainnet (read-only)
and appends JSONL records to data/oracle_telemetry.jsonl without altering historical entries.

Usage:
    python scripts/oracle_logger.py --once
    python scripts/oracle_logger.py --interval 60
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import json
import pathlib
import subprocess
import sys
import time

# Testnet contract IDs
TESTNET_REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
TESTNET_REDSTONE_BTC = "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L"
TESTNET_REDSTONE_ETH = "CBCT7A5D5SBYUNXYD223N7ODZGENYJPEK32XNVWM3DJ4YFIWQGZUHWIM"
TESTNET_REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
TESTNET_CHAINLINK = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"

# Mainnet contract IDs (read-only simulation)
MAINNET_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
MAINNET_RPC_URL = "https://mainnet.sorobanrpc.com"
MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015"
MAINNET_REFLECTOR = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN"
MAINNET_REDSTONE_BTC = "CBLEPHLNPTCW3DY2NF5BYCZVECIP2K6YWBA3JDTU3HMQV6AKXB5GKTXA"
MAINNET_REDSTONE_ETH = "CBC3S2VH7CM3DLGC62QXM4UD4YKCQULRLENAEEO7ZZ6U4OMZIQ5B777O"
MAINNET_REDSTONE_XLM = "CAXRDLYBL7ZNE754UX33XTVGTA7MNTIFWURTFJBTRKHPTNP2P36TU2ZF"
MAINNET_CHAINLINK = "CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ"

# Shared Chainlink 32-byte data_ids (same on Testnet & Mainnet)
CHAINLINK_DATA_IDS = {
    "BTC": "01a0b4d920000332000000000000000000000000000000000000000000000000",
    "ETH": "01d585327c000332000000000000000000000000000000000000000000000000",
    "XLM": "017be2f55a000332000000000000000000000000000000000000000000000000",
}


def invoke_readonly(network: str, contract: str, source_account: str, *args: str):
    if network == "testnet":
        net_flags = ["--source-account", source_account, "--network", "testnet"]
    elif network == "mainnet":
        net_flags = [
            "--source-account",
            MAINNET_SOURCE,
            "--rpc-url",
            MAINNET_RPC_URL,
            "--network-passphrase",
            MAINNET_PASSPHRASE,
        ]
    else:
        raise ValueError(f"unsupported network: {network}")

    cmd = [
        "stellar",
        "contract",
        "invoke",
        "--id",
        contract,
        *net_flags,
        "--send=no",
        "--",
        *args,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip()[-400:])
    return json.loads(proc.stdout)


def read_reflector(network: str, contract: str, source_account: str, sym: str, now_s: int) -> dict:
    try:
        d = invoke_readonly(network, contract, source_account, "lastprice", "--asset", json.dumps({"Other": sym}))
        if not d:
            return {"ok": False, "error": "empty lastprice response"}
        price = int(d["price"]) / 10**14
        ts = int(d["timestamp"])
        return {
            "ok": True,
            "price": price,
            "raw_price": str(d["price"]),
            "decimals": 14,
            "timestamp": ts,
            "age_s": now_s - ts,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def read_redstone_feed(network: str, contract: str, source_account: str, now_s: int) -> dict:
    try:
        d = invoke_readonly(network, contract, source_account, "read_price_data")
        price = int(d["price"]) / 10**8
        pkg_ts = int(d["package_timestamp"]) // 1000
        write_ts = int(d["write_timestamp"]) // 1000
        return {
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
        return {"ok": False, "error": str(exc)}


def read_redstone_adapter(network: str, contract: str, source_account: str, feed_id: str, now_s: int) -> dict:
    try:
        d = invoke_readonly(network, contract, source_account, "read_price_data_for_feed", "--feed_id", feed_id)
        price = int(d["price"]) / 10**8
        pkg_ts = int(d["package_timestamp"]) // 1000
        write_ts = int(d["write_timestamp"]) // 1000
        return {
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
        return {"ok": False, "error": str(exc)}


def read_chainlink(network: str, contract: str, source_account: str, data_id: str, now_s: int) -> dict:
    try:
        d = invoke_readonly(
            network,
            contract,
            source_account,
            "latest_round",
            "--data_id",
            data_id,
            "--decimals",
            "18",
        )
        price = int(d["answer"]) / 10**18
        ts = int(d["timestamp"])
        return {
            "ok": True,
            "price": price,
            "raw_price": str(d["answer"]),
            "decimals": 18,
            "round_id": int(d["round_id"]),
            "timestamp": ts,
            "age_s": now_s - ts,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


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


def poll_once(source_account: str, prev_polled_ts: int | None, interval: int) -> dict:
    now = dt.datetime.now(dt.timezone.utc)
    now_s = int(now.timestamp())

    poll_gap_s = (now_s - prev_polled_ts) if prev_polled_ts is not None else 0
    gap_detected = bool(prev_polled_ts is not None and poll_gap_s > int(interval * 1.5))

    tasks: dict[tuple[str, str, str], tuple] = {
        # Testnet (9 reads)
        ("testnet", "btc", "reflector"): (read_reflector, "testnet", TESTNET_REFLECTOR, source_account, "BTC", now_s),
        ("testnet", "btc", "redstone"): (read_redstone_feed, "testnet", TESTNET_REDSTONE_BTC, source_account, now_s),
        ("testnet", "btc", "chainlink"): (read_chainlink, "testnet", TESTNET_CHAINLINK, source_account, CHAINLINK_DATA_IDS["BTC"], now_s),
        ("testnet", "eth", "reflector"): (read_reflector, "testnet", TESTNET_REFLECTOR, source_account, "ETH", now_s),
        ("testnet", "eth", "redstone"): (read_redstone_feed, "testnet", TESTNET_REDSTONE_ETH, source_account, now_s),
        ("testnet", "eth", "chainlink"): (read_chainlink, "testnet", TESTNET_CHAINLINK, source_account, CHAINLINK_DATA_IDS["ETH"], now_s),
        ("testnet", "xlm", "reflector"): (read_reflector, "testnet", TESTNET_REFLECTOR, source_account, "XLM", now_s),
        ("testnet", "xlm", "redstone"): (read_redstone_adapter, "testnet", TESTNET_REDSTONE_ADAPTER, source_account, "XLM", now_s),
        ("testnet", "xlm", "chainlink"): (read_chainlink, "testnet", TESTNET_CHAINLINK, source_account, CHAINLINK_DATA_IDS["XLM"], now_s),
        # Mainnet read-only (9 reads)
        ("mainnet", "btc", "reflector"): (read_reflector, "mainnet", MAINNET_REFLECTOR, MAINNET_SOURCE, "BTC", now_s),
        ("mainnet", "btc", "redstone"): (read_redstone_feed, "mainnet", MAINNET_REDSTONE_BTC, MAINNET_SOURCE, now_s),
        ("mainnet", "btc", "chainlink"): (read_chainlink, "mainnet", MAINNET_CHAINLINK, MAINNET_SOURCE, CHAINLINK_DATA_IDS["BTC"], now_s),
        ("mainnet", "eth", "reflector"): (read_reflector, "mainnet", MAINNET_REFLECTOR, MAINNET_SOURCE, "ETH", now_s),
        ("mainnet", "eth", "redstone"): (read_redstone_feed, "mainnet", MAINNET_REDSTONE_ETH, MAINNET_SOURCE, now_s),
        ("mainnet", "eth", "chainlink"): (read_chainlink, "mainnet", MAINNET_CHAINLINK, MAINNET_SOURCE, CHAINLINK_DATA_IDS["ETH"], now_s),
        ("mainnet", "xlm", "reflector"): (read_reflector, "mainnet", MAINNET_REFLECTOR, MAINNET_SOURCE, "XLM", now_s),
        ("mainnet", "xlm", "redstone"): (read_redstone_feed, "mainnet", MAINNET_REDSTONE_XLM, MAINNET_SOURCE, now_s),
        ("mainnet", "xlm", "chainlink"): (read_chainlink, "mainnet", MAINNET_CHAINLINK, MAINNET_SOURCE, CHAINLINK_DATA_IDS["XLM"], now_s),
    }

    buckets: dict[str, dict[str, dict[str, dict]]] = {
        "testnet": {"btc": {}, "eth": {}, "xlm": {}},
        "mainnet": {"btc": {}, "eth": {}, "xlm": {}},
    }

    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {
            key: pool.submit(spec[0], *spec[1:])
            for key, spec in tasks.items()
        }
        for (net, asset, oracle), fut in futures.items():
            try:
                buckets[net][asset][oracle] = fut.result(timeout=70)
            except Exception as exc:
                buckets[net][asset][oracle] = {"ok": False, "error": str(exc)}

    return {
        "polled_at": now.isoformat().replace("+00:00", "Z"),
        "polled_ts": now_s,
        "poll_gap_s": poll_gap_s,
        "gap_detected": gap_detected,
        "btc": summarize_asset(buckets["testnet"]["btc"]),
        "eth": summarize_asset(buckets["testnet"]["eth"]),
        "xlm": summarize_asset(buckets["testnet"]["xlm"]),
        "mainnet": {
            "btc": summarize_asset(buckets["mainnet"]["btc"]),
            "eth": summarize_asset(buckets["mainnet"]["eth"]),
            "xlm": summarize_asset(buckets["mainnet"]["xlm"]),
        },
    }


def read_last_polled_ts(out_path: pathlib.Path) -> int | None:
    if not out_path.exists():
        return None
    try:
        lines = out_path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    for line in reversed(lines):
        s = line.strip()
        if not s:
            continue
        try:
            obj = json.loads(s)
            ts = obj.get("polled_ts")
            if isinstance(ts, (int, float)):
                return int(ts)
        except Exception:
            continue
    return None


def fmt_asset_line(label: str, asset_data: dict, precision: int = 2) -> str:
    srcs = asset_data.get("sources", {})
    parts = []
    for k in ("reflector", "redstone", "chainlink"):
        v = srcs.get(k, {})
        if v.get("ok"):
            parts.append(f"{k}={v['price']:.{precision}f}({v['age_s']}s)")
        else:
            parts.append(f"{k}=ERR")
    return f"{label}[{' '.join(parts)} spread={asset_data.get('max_spread_bps')}bps]"


def main() -> int:
    parser = argparse.ArgumentParser(description="Log live Stellar Testnet & Mainnet oracle prices.")
    parser.add_argument("--interval", type=int, default=60, help="Polling interval in seconds")
    parser.add_argument("--once", action="store_true", help="Run a single poll and exit")
    parser.add_argument("--source-account", default="spike", help="Stellar CLI key alias for Testnet")
    parser.add_argument(
        "--out",
        default=str(pathlib.Path(__file__).resolve().parents[1] / "data" / "oracle_telemetry.jsonl"),
        help="Output JSONL path",
    )
    args = parser.parse_args()

    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    prev_polled_ts = read_last_polled_ts(out_path)

    while True:
        started = time.monotonic()
        record = poll_once(args.source_account, prev_polled_ts, args.interval)
        prev_polled_ts = record["polled_ts"]

        with out_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record) + "\n")
            fh.flush()

        gap_tag = f" GAP={record['poll_gap_s']}s" if record["gap_detected"] else ""
        print(
            f"[{record['polled_at']}]{gap_tag} "
            f"T:{fmt_asset_line('BTC', record['btc'], 2)} "
            f"T:{fmt_asset_line('XLM', record['xlm'], 5)} "
            f"M:{fmt_asset_line('BTC', record['mainnet']['btc'], 2)}",
            flush=True,
        )

        if args.once:
            return 0

        elapsed = time.monotonic() - started
        sleep_s = max(1.0, args.interval - elapsed)
        time.sleep(sleep_s)


if __name__ == "__main__":
    sys.exit(main())
