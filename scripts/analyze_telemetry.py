"""Summarize empirical oracle telemetry (p50/p95/max age, update cadence, spread bps)."""
import argparse
import json
import math
import pathlib
import sys


def percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = (len(sorted_vals) - 1) * pct
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


def analyze_asset(records: list[dict], asset_key: str) -> None:
    print(f"\n=== {asset_key.upper()} ({len(records)} polls) ===")
    ages: dict[str, list[int]] = {}
    timestamps: dict[str, list[int]] = {}
    spreads: list[float] = []

    for rec in records:
        asset = rec.get(asset_key, {})
        sp = asset.get("max_spread_bps")
        if sp is not None:
            spreads.append(float(sp))
        for src, info in asset.get("sources", {}).items():
            if not info.get("ok"):
                continue
            ages.setdefault(src, []).append(int(info["age_s"]))
            ts = int(info["timestamp"])
            ts_list = timestamps.setdefault(src, [])
            if not ts_list or ts_list[-1] != ts:
                ts_list.append(ts)

    for src in sorted(ages.keys()):
        vals = sorted(ages[src])
        ts_list = timestamps[src]
        deltas = [b - a for a, b in zip(ts_list, ts_list[1:]) if b > a]
        avg_cadence = sum(deltas) / len(deltas) if deltas else 0.0
        max_cadence = max(deltas) if deltas else 0
        print(
            f"  {src:10s} | n={len(vals):4d} | age p50={percentile(vals, 0.5):.0f}s "
            f"p95={percentile(vals, 0.95):.0f}s max={max(vals)}s | "
            f"updates={len(ts_list)} avg_cadence={avg_cadence:.0f}s max_cadence={max_cadence}s"
        )

    if spreads:
        s_sorted = sorted(spreads)
        print(
            f"  spread_bps | p50={percentile(s_sorted, 0.5):.2f} "
            f"p95={percentile(s_sorted, 0.95):.2f} max={max(s_sorted):.2f}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyze oracle_telemetry.jsonl")
    parser.add_argument(
        "path",
        nargs="?",
        default=str(pathlib.Path(__file__).resolve().parents[1] / "data" / "oracle_telemetry.jsonl"),
    )
    args = parser.parse_args()
    p = pathlib.Path(args.path)
    if not p.exists():
        print(f"Telemetry file not found: {p}", file=sys.stderr)
        return 1

    records = [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not records:
        print("Telemetry file is empty.", file=sys.stderr)
        return 1

    print(f"Window: {records[0]['polled_at']} -> {records[-1]['polled_at']} ({len(records)} samples)")
    analyze_asset(records, "btc")
    analyze_asset(records, "xlm")
    return 0


if __name__ == "__main__":
    sys.exit(main())
