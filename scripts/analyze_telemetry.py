"""Summarize empirical oracle telemetry across Testnet and Mainnet (18 feeds + legacy rows).

Handles both the initial 5-feed schema (BTC + XLM on Testnet) and the upgraded 18-feed
schema (BTC, ETH, XLM across Reflector, RedStone, Chainlink on Testnet & Mainnet).

Censoring-aware quorum wait after expiry (`min_sources = 2`, hypothetical expiries every 300s):
  1. Kaplan-Meier survival curve across all expiries (completed + right-censored at `last_ts`).
  2. Horizon-eligible attainment rates for H in {1800s, 3600s, 5400s, 7200s}, using ONLY
     expiries with `expiry + H <= last_ts` so incomplete tails never downward-bias attainment.

Outputs:
  - docs/calibration.json
  - docs/calibration_summary.csv

Usage:
    python scripts/analyze_telemetry.py
"""
import argparse
import csv
import json
import math
import pathlib
import sys

HORIZONS_S = (1800, 3600, 5400, 7200)


def percentile(sorted_vals: list[float], pct: float) -> float | None:
    if not sorted_vals:
        return None
    idx = (len(sorted_vals) - 1) * pct
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return float(sorted_vals[lo])
    return float(sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo))


def confidence_label(span_hours: float, n_events: int) -> str:
    if span_hours >= 24.0 and n_events >= 50:
        return "HIGH"
    if span_hours >= 6.0 and n_events >= 15:
        return "MEDIUM"
    return "LOW"


def fmt_s(val: float | None) -> str:
    return f"{val}s" if val is not None else "N/A"


def extract_asset_container(rec: dict, network: str, asset: str) -> dict | None:
    if network == "testnet":
        val = rec.get(asset)
        return val if isinstance(val, dict) else None
    if network == "mainnet":
        m = rec.get("mainnet")
        if not isinstance(m, dict):
            return None
        val = m.get(asset)
        return val if isinstance(val, dict) else None
    return None


def kaplan_meier_quantile(observations: list[tuple[float, bool]], target_survival: float) -> float | None:
    """Compute smallest observed event time t where KM survival S(t) <= target_survival."""
    if not observations:
        return None
    # Group events and censorings by distinct time ascending
    times = sorted({t for t, _ in observations})
    n_at_risk = len(observations)
    s = 1.0
    for t in times:
        d_i = sum(1 for obs_t, is_ev in observations if obs_t == t and is_ev)
        c_i = sum(1 for obs_t, is_ev in observations if obs_t == t and not is_ev)
        if d_i > 0 and n_at_risk > 0:
            s *= 1.0 - (d_i / n_at_risk)
            if s <= target_survival + 1e-12:
                return round(t, 1)
        n_at_risk -= d_i + c_i
    return None


def compute_time_to_quorum(
    series: list[tuple[int, dict]], min_sources: int = 2, step_s: int = 300
) -> dict:
    """Censoring-aware time-to-quorum (>=2 sources with source.ts >= expiry) for 5-min expiries."""
    empty_horizons = {
        str(h): {"eligible_n": 0, "achieved_n": 0, "rate": None, "confidence": "LOW"}
        for h in HORIZONS_S
    }
    if len(series) < 2:
        return {
            "method": "kaplan_meier_plus_horizon_eligible",
            "step_s": step_s,
            "min_sources": min_sources,
            "total_expiries": 0,
            "completed_n": 0,
            "censored_n": 0,
            "km_p50_s": None,
            "km_p95_s": None,
            "max_observed_wait_s": None,
            "horizons": empty_horizons,
            "confidence": "LOW",
        }

    first_ts = series[0][0]
    last_ts = series[-1][0]
    span_hours = (last_ts - first_ts) / 3600.0
    start_e = ((first_ts + step_s - 1) // step_s) * step_s
    if start_e >= last_ts:
        return {
            "method": "kaplan_meier_plus_horizon_eligible",
            "step_s": step_s,
            "min_sources": min_sources,
            "total_expiries": 0,
            "completed_n": 0,
            "censored_n": 0,
            "km_p50_s": None,
            "km_p95_s": None,
            "max_observed_wait_s": None,
            "horizons": empty_horizons,
            "confidence": "LOW",
        }

    observations: list[tuple[float, bool]] = []
    expiry_records: list[tuple[int, float | None]] = []

    for expiry in range(start_e, last_ts, step_s):
        found_wait: float | None = None
        for polled_ts, srcs in series:
            if polled_ts < expiry:
                continue
            fresh_count = sum(
                1
                for info in srcs.values()
                if info.get("ok") and int(info.get("timestamp", 0)) >= expiry
            )
            if fresh_count >= min_sources:
                found_wait = float(polled_ts - expiry)
                break
        if found_wait is not None:
            observations.append((found_wait, True))
        else:
            observations.append((float(last_ts - expiry), False))
        expiry_records.append((expiry, found_wait))

    completed_waits = [t for t, ev in observations if ev]
    censored_n = sum(1 for _, ev in observations if not ev)

    horizons: dict[str, dict] = {}
    for h in HORIZONS_S:
        # Exclude expiries whose remaining observation window < H (eliminates right-censoring bias)
        eligible = [(e, w) for e, w in expiry_records if e + h <= last_ts]
        achieved = sum(1 for _, w in eligible if w is not None and w <= h)
        el_n = len(eligible)
        rate = round(achieved / el_n, 4) if el_n > 0 else None
        horizons[str(h)] = {
            "eligible_n": el_n,
            "achieved_n": achieved,
            "rate": rate,
            "confidence": confidence_label(span_hours, el_n),
        }

    km_p50 = kaplan_meier_quantile(observations, 0.50)
    km_p95 = kaplan_meier_quantile(observations, 0.05)

    return {
        "method": "kaplan_meier_plus_horizon_eligible",
        "step_s": step_s,
        "min_sources": min_sources,
        "total_expiries": len(observations),
        "completed_n": len(completed_waits),
        "censored_n": censored_n,
        "km_p50_s": km_p50,
        "km_p95_s": km_p95,
        "max_observed_wait_s": round(max(completed_waits), 1) if completed_waits else None,
        "horizons": horizons,
        "confidence": confidence_label(span_hours, len(observations)),
    }


def analyze_network_asset(records: list[dict], network: str, asset: str) -> dict | None:
    series: list[tuple[int, dict]] = []
    spreads: list[float] = []
    per_source_ages: dict[str, list[float]] = {}
    per_source_errs: dict[str, int] = {}
    per_source_ok: dict[str, int] = {}
    per_source_ts: dict[str, list[int]] = {}

    for rec in records:
        polled_ts = int(rec.get("polled_ts", 0))
        box = extract_asset_container(rec, network, asset)
        if not box:
            continue
        srcs = box.get("sources", {})
        if not isinstance(srcs, dict) or not srcs:
            continue
        series.append((polled_ts, srcs))
        sp = box.get("max_spread_bps")
        if sp is not None:
            spreads.append(float(sp))
        for src_name, info in srcs.items():
            if info.get("ok"):
                per_source_ok[src_name] = per_source_ok.get(src_name, 0) + 1
                per_source_ages.setdefault(src_name, []).append(float(info["age_s"]))
                ts = int(info["timestamp"])
                ts_list = per_source_ts.setdefault(src_name, [])
                if not ts_list or ts_list[-1] != ts:
                    ts_list.append(ts)
            else:
                per_source_errs[src_name] = per_source_errs.get(src_name, 0) + 1

    if not series:
        return None

    span_s = series[-1][0] - series[0][0]
    span_hours = span_s / 3600.0
    all_sources = sorted(set(per_source_ok.keys()) | set(per_source_errs.keys()))
    oracle_stats: dict[str, dict] = {}
    for src in all_sources:
        n_ok = per_source_ok.get(src, 0)
        n_err = per_source_errs.get(src, 0)
        total_calls = n_ok + n_err
        err_rate = round(n_err / total_calls, 6) if total_calls else 0.0
        ages = sorted(per_source_ages.get(src, []))
        ts_list = per_source_ts.get(src, [])
        deltas = sorted(float(b - a) for a, b in zip(ts_list, ts_list[1:]) if b > a)
        oracle_stats[src] = {
            "n_ok": n_ok,
            "n_err": n_err,
            "rpc_error_rate": err_rate,
            "age_p50_s": round(percentile(ages, 0.50), 1) if ages else None,
            "age_p95_s": round(percentile(ages, 0.95), 1) if ages else None,
            "age_max_s": round(max(ages), 1) if ages else None,
            "unique_updates": len(ts_list),
            "cadence_deltas_n": len(deltas),
            "cadence_p50_s": round(percentile(deltas, 0.50), 1) if deltas else None,
            "cadence_p95_s": round(percentile(deltas, 0.95), 1) if deltas else None,
            "cadence_max_s": round(max(deltas), 1) if deltas else None,
            "confidence": confidence_label(span_hours, len(deltas)),
        }

    spreads.sort()
    quorum_wait = compute_time_to_quorum(series, min_sources=2, step_s=300)

    return {
        "network": network,
        "asset": asset.upper(),
        "polls": len(series),
        "first_ts": series[0][0],
        "last_ts": series[-1][0],
        "span_hours": round(span_hours, 2),
        "spread_bps": {
            "n": len(spreads),
            "p50": round(percentile(spreads, 0.50), 2) if spreads else None,
            "p95": round(percentile(spreads, 0.95), 2) if spreads else None,
            "p99": round(percentile(spreads, 0.99), 2) if spreads else None,
            "max": round(max(spreads), 2) if spreads else None,
        },
        "time_to_quorum_after_expiry": quorum_wait,
        "oracles": oracle_stats,
    }


def main() -> int:
    root = pathlib.Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="Analyze oracle_telemetry.jsonl")
    parser.add_argument("path", nargs="?", default=str(root / "data" / "oracle_telemetry.jsonl"))
    parser.add_argument("--json-out", default=str(root / "docs" / "calibration.json"))
    parser.add_argument("--csv-out", default=str(root / "docs" / "calibration_summary.csv"))
    args = parser.parse_args()

    p = pathlib.Path(args.path)
    if not p.exists():
        print(f"Telemetry file not found: {p}", file=sys.stderr)
        return 1

    records = [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not records:
        print("Telemetry file is empty.", file=sys.stderr)
        return 1

    poll_deltas = sorted(
        float(records[i]["polled_ts"] - records[i - 1]["polled_ts"])
        for i in range(1, len(records))
        if records[i].get("polled_ts", 0) >= records[i - 1].get("polled_ts", 0)
    )
    gaps_gt_90 = sum(1 for d in poll_deltas if d > 90.0)
    flagged_gaps = sum(1 for r in records if r.get("gap_detected"))

    total_calls = 0
    total_errs = 0
    for r in records:
        for asset in ("btc", "eth", "xlm"):
            for container in (r.get(asset), (r.get("mainnet") or {}).get(asset)):
                if isinstance(container, dict):
                    for info in (container.get("sources") or {}).values():
                        total_calls += 1
                        if not info.get("ok"):
                            total_errs += 1

    summary_rows = []
    pairs: dict[str, dict] = {}
    for net in ("testnet", "mainnet"):
        for asset in ("btc", "eth", "xlm"):
            res = analyze_network_asset(records, net, asset)
            if res is None:
                continue
            key = f"{net}_{asset}"
            pairs[key] = res
            qw = res["time_to_quorum_after_expiry"]
            hz = qw["horizons"]
            for oracle_name, st in res["oracles"].items():
                summary_rows.append({
                    "network": net,
                    "asset": asset.upper(),
                    "oracle": oracle_name,
                    "polls": res["polls"],
                    "span_hours": res["span_hours"],
                    "n_ok": st["n_ok"],
                    "n_err": st["n_err"],
                    "rpc_error_rate": st["rpc_error_rate"],
                    "age_p50_s": st["age_p50_s"],
                    "age_p95_s": st["age_p95_s"],
                    "age_max_s": st["age_max_s"],
                    "cadence_deltas_n": st["cadence_deltas_n"],
                    "cadence_p50_s": st["cadence_p50_s"],
                    "cadence_p95_s": st["cadence_p95_s"],
                    "cadence_max_s": st["cadence_max_s"],
                    "spread_p50_bps": res["spread_bps"]["p50"],
                    "spread_p95_bps": res["spread_bps"]["p95"],
                    "spread_p99_bps": res["spread_bps"]["p99"],
                    "spread_max_bps": res["spread_bps"]["max"],
                    "km_quorum_p50_s": qw["km_p50_s"],
                    "km_quorum_p95_s": qw["km_p95_s"],
                    "quorum_completed_n": qw["completed_n"],
                    "quorum_censored_n": qw["censored_n"],
                    "attain_1800s_rate": hz["1800"]["rate"],
                    "attain_1800s_n": hz["1800"]["eligible_n"],
                    "attain_3600s_rate": hz["3600"]["rate"],
                    "attain_3600s_n": hz["3600"]["eligible_n"],
                    "attain_5400s_rate": hz["5400"]["rate"],
                    "attain_5400s_n": hz["5400"]["eligible_n"],
                    "attain_7200s_rate": hz["7200"]["rate"],
                    "attain_7200s_n": hz["7200"]["eligible_n"],
                    "confidence": st["confidence"],
                })

    span_s = records[-1]["polled_ts"] - records[0]["polled_ts"]
    report = {
        "window_start": records[0]["polled_at"],
        "window_end": records[-1]["polled_at"],
        "total_polls": len(records),
        "span_hours": round(span_s / 3600.0, 2),
        "poll_interval_s": {
            "min": round(min(poll_deltas), 1) if poll_deltas else 0,
            "p50": round(percentile(poll_deltas, 0.50), 1) if poll_deltas else 0,
            "p95": round(percentile(poll_deltas, 0.95), 1) if poll_deltas else 0,
            "max": round(max(poll_deltas), 1) if poll_deltas else 0,
            "gaps_gt_90s": gaps_gt_90,
            "flagged_gaps": flagged_gaps,
        },
        "rpc_totals": {
            "total_calls": total_calls,
            "total_errors": total_errs,
            "error_rate": round(total_errs / total_calls, 6) if total_calls else 0.0,
        },
        "series": pairs,
    }

    json_out = pathlib.Path(args.json_out)
    json_out.parent.mkdir(parents=True, exist_ok=True)
    json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    csv_out = pathlib.Path(args.csv_out)
    csv_out.parent.mkdir(parents=True, exist_ok=True)
    if summary_rows:
        with csv_out.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(summary_rows[0].keys()))
            writer.writeheader()
            writer.writerows(summary_rows)

    print(
        f"Window: {report['window_start']} -> {report['window_end']} "
        f"| polls={report['total_polls']} span={report['span_hours']}h "
        f"| poll_p50={report['poll_interval_s']['p50']}s max={report['poll_interval_s']['max']}s "
        f"gaps>90s={gaps_gt_90} | rpc_err={total_errs}/{total_calls} ({report['rpc_totals']['error_rate']:.4%})"
    )
    for res in pairs.values():
        qw = res["time_to_quorum_after_expiry"]
        sp = res["spread_bps"]
        hz = qw["horizons"]
        print(
            f"\n=== {res['network'].upper()} {res['asset']} "
            f"(polls={res['polls']}, span={res['span_hours']}h, "
            f"spread p50/p95/p99/max={sp['p50']}/{sp['p95']}/{sp['p99']}/{sp['max']} bps) ==="
        )
        hz_parts = []
        for h in HORIZONS_S:
            item = hz[str(h)]
            rate_str = f"{item['rate']*100:.1f}%" if item["rate"] is not None else "N/A"
            hz_parts.append(f"{h}s={rate_str}({item['achieved_n']}/{item['eligible_n']},{item['confidence']})")
        print(
            f"  QuorumWait(>=2, step=300s, method={qw['method']}): "
            f"completed={qw['completed_n']}/{qw['total_expiries']} censored={qw['censored_n']} "
            f"KM_p50={fmt_s(qw['km_p50_s'])} KM_p95={fmt_s(qw['km_p95_s'])} max_obs={fmt_s(qw['max_observed_wait_s'])} [{qw['confidence']}]"
        )
        print("  HorizonAttain(eligible e+H<=end): " + " | ".join(hz_parts))
        for src, st in res["oracles"].items():
            print(
                f"  {src:10s} | ok={st['n_ok']} err={st['n_err']} ({st['rpc_error_rate']:.2%}) "
                f"| age(p50/p95/max)={st['age_p50_s']}/{st['age_p95_s']}/{st['age_max_s']}s "
                f"| cadence(n={st['cadence_deltas_n']} p50/p95/max)={st['cadence_p50_s']}/{st['cadence_p95_s']}/{st['cadence_max_s']}s "
                f"[{st['confidence']}]"
            )
    print(f"\nWrote {json_out} and {csv_out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
