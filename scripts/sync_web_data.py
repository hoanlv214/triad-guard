"""Sync v2 Stellar Testnet deployments, Attack Lab S1-S7, Binary Market M1-M5, and Calibration into packages/web."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
ATTACKS_V2_PATH = ROOT / "docs" / "attack-results-v2.json"
MARKETS_V2_PATH = ROOT / "docs" / "market-results-v2.json"
MARKETS_V3_PATH = ROOT / "docs" / "market-results-v3.json"
CALIBRATION_PATH = ROOT / "docs" / "calibration.json"
TELEMETRY_JSONL_PATH = ROOT / "data" / "oracle_telemetry.jsonl"

WEB_TESTNET_JSON = ROOT / "packages" / "web" / "src" / "data" / "testnet.json"
WEB_TELEMETRY_JSON = ROOT / "packages" / "web" / "public" / "telemetry.json"


def compact_asset_block(block: dict | None) -> dict | None:
    if not isinstance(block, dict):
        return None
    sources = {}
    for name, src in (block.get("sources") or {}).items():
        if not isinstance(src, dict):
            continue
        sources[name] = {
            "ok": bool(src.get("ok")),
            "price": src.get("price"),
            "age_s": src.get("age_s"),
        }
    return {
        "sources": sources,
        "max_spread_bps": block.get("max_spread_bps"),
    }


def compact_telemetry_records(jsonl_path: pathlib.Path, limit: int = 500) -> list[dict]:
    if not jsonl_path.exists():
        return []
    records = []
    with jsonl_path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            mainnet_raw = row.get("mainnet") or {}
            mainnet = None
            if isinstance(mainnet_raw, dict) and mainnet_raw:
                mainnet = {
                    k: compact_asset_block(mainnet_raw.get(k))
                    for k in ("btc", "eth", "xlm")
                    if mainnet_raw.get(k)
                }
            records.append(
                {
                    "polled_at": row.get("polled_at"),
                    "polled_ts": row.get("polled_ts"),
                    "gap_detected": bool(row.get("gap_detected", False)),
                    "btc": compact_asset_block(row.get("btc")),
                    "eth": compact_asset_block(row.get("eth")),
                    "xlm": compact_asset_block(row.get("xlm")),
                    "mainnet": mainnet,
                }
            )
    return records[-limit:] if len(records) > limit else records


def main() -> int:
    deployments = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    attacks_v2 = json.loads(ATTACKS_V2_PATH.read_text(encoding="utf-8"))
    markets_v2 = (
        json.loads(MARKETS_V2_PATH.read_text(encoding="utf-8"))
        if MARKETS_V2_PATH.exists()
        else None
    )
    markets_v3 = (
        json.loads(MARKETS_V3_PATH.read_text(encoding="utf-8"))
        if MARKETS_V3_PATH.exists()
        else None
    )
    calibration = json.loads(CALIBRATION_PATH.read_text(encoding="utf-8"))

    bundle = {
        "deployments": deployments,
        "attacks_v2": attacks_v2,
        "markets_v2": markets_v2,
        "markets_v3": markets_v3,
        "calibration": calibration,
    }
    WEB_TESTNET_JSON.parent.mkdir(parents=True, exist_ok=True)
    WEB_TESTNET_JSON.write_text(json.dumps(bundle, indent=2) + "\n", encoding="utf-8")

    records = compact_telemetry_records(TELEMETRY_JSONL_PATH)
    WEB_TELEMETRY_JSON.parent.mkdir(parents=True, exist_ok=True)
    WEB_TELEMETRY_JSON.write_text(
        json.dumps(
            {
                "count": len(records),
                "window_start": calibration.get("window_start"),
                "window_end": calibration.get("window_end"),
                "records": records,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {WEB_TESTNET_JSON} and {WEB_TELEMETRY_JSON} ({len(records)} telemetry rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
