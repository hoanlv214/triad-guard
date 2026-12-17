import React, { useMemo, useState } from "react";
import { Activity, AlertCircle } from "lucide-react";

export interface TelemetryRecord {
  polled_at: string;
  polled_ts: number;
  gap_detected?: boolean;
  btc?: {
    sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
    max_spread_bps: number | null;
  } | null;
  eth?: {
    sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
    max_spread_bps: number | null;
  } | null;
  xlm?: {
    sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
    max_spread_bps: number | null;
  } | null;
  mainnet?: Record<
    string,
    {
      sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
      max_spread_bps: number | null;
    } | null
  > | null;
}

export interface CalibrationHorizon {
  eligible_n: number;
  achieved_n: number;
  rate: number | null;
  confidence: string;
}

export interface CalibrationOracleStat {
  n_ok: number;
  n_err: number;
  rpc_error_rate: number;
  age_p50_s: number | null;
  age_p95_s: number | null;
  age_max_s: number | null;
  unique_updates: number;
  cadence_deltas_n: number;
  cadence_p50_s: number | null;
  cadence_p95_s: number | null;
  cadence_max_s: number | null;
  confidence: string;
}

export interface CalibrationSeries {
  network: "testnet" | "mainnet";
  asset: string;
  polls: number;
  span_hours: number;
  spread_bps: { n: number; p50: number; p95: number; p99: number; max: number };
  time_to_quorum_after_expiry: {
    method: string;
    total_expiries: number;
    completed_n: number;
    censored_n: number;
    km_p50_s: number | null;
    km_p95_s: number | null;
    max_observed_wait_s: number | null;
    confidence: string;
    horizons: Record<string, CalibrationHorizon>;
  };
  oracles: Record<string, CalibrationOracleStat>;
}

export interface CalibrationBundle {
  window_start: string;
  window_end: string;
  total_polls: number;
  span_hours: number;
  poll_interval_s: {
    min: number;
    p50: number;
    p95: number;
    max: number;
    gaps_gt_90s: number;
  };
  rpc_totals: {
    total_calls: number;
    total_errors: number;
    error_rate: number;
  };
  series: Record<string, CalibrationSeries>;
}

interface Props {
  records: TelemetryRecord[];
  calibration: CalibrationBundle;
}

type NetworkFilter = "testnet" | "mainnet" | "all";

function fmtSec(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  return `${Math.round(val)}s`;
}

export const TelemetryTab: React.FC<Props> = ({ records, calibration }) => {
  const [netFilter, setNetFilter] = useState<NetworkFilter>("testnet");

  const visibleSeries = useMemo(() => {
    const entries = Object.entries(calibration.series);
    if (netFilter === "all") return entries;
    return entries.filter(([, s]) => s.network === netFilter);
  }, [calibration.series, netFilter]);

  const width = 760;
  const height = 180;
  const pad = 24;

  const spreadStats = useMemo(() => {
    const btcPts = records
      .map((r) => r.btc?.max_spread_bps)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const maxVal = Math.max(25, ...btcPts);
    const path =
      btcPts.length >= 2
        ? btcPts
            .map((v, i) => {
              const x = pad + (i / (btcPts.length - 1)) * (width - pad * 2);
              const y = height - pad - (v / maxVal) * (height - pad * 2);
              return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(" ")
        : "";
    return { pts: btcPts, path, maxVal };
  }, [records]);

  return (
    <div className="space-y-5">
      {/* Calibration Summary Header */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Activity className="h-4 w-4 text-sky-400" />
              18-Feed Empirical Calibration (<span className="text-sky-300">Testnet + Mainnet</span>)
            </h3>
            <p className="mt-0.5 text-xs text-slate-400 font-mono">
              {calibration.window_start} → {calibration.window_end} · {calibration.total_polls} polls ({calibration.span_hours}h)
            </p>
          </div>

          <div className="flex gap-1 rounded-xl border border-white/[0.08] bg-[#0B0E14] p-1">
            {(
              [
                ["testnet", "Testnet (BTC/ETH/XLM)"],
                ["mainnet", "Mainnet (BTC/ETH/XLM)"],
                ["all", "All 6 Series"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setNetFilter(k)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  netFilter === k
                    ? "bg-[#181F2E] text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/80 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Poll Interval</div>
            <div className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
              p50: {calibration.poll_interval_s.p50}s
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              gaps&gt;90s: {calibration.poll_interval_s.gaps_gt_90s} (max {calibration.poll_interval_s.max}s)
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/80 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">RPC Reliability</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#00E599] tabular-nums">
              {((1 - calibration.rpc_totals.error_rate) * 100).toFixed(2)}%
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              err: {calibration.rpc_totals.total_errors} / {calibration.rpc_totals.total_calls} calls
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/80 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Active Guard <code className="font-mono text-slate-300">max_age</code></div>
            <div className="mt-1 font-mono text-sm font-bold text-white tabular-nums">
              Refl 900s · RS 3600s · CL 4200s
            </div>
            <div className="text-[11px] text-amber-300 flex items-center gap-1 mt-0.5">
              <AlertCircle className="h-3 w-3" /> Provisional [LOW] until 24h completes
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/80 p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Market Window</div>
            <div className="mt-1 font-mono text-lg font-bold text-sky-300 tabular-nums">
              5400s (90 min)
            </div>
            <div className="text-[11px] text-slate-400">
              100% KM attainment at ≥3600s so far
            </div>
          </div>
        </div>
      </div>

      {/* Series Matrix (Quorum Wait + Horizons + Per-Oracle Age/Cadence) */}
      <div className="grid gap-4 lg:grid-cols-3">
        {visibleSeries.map(([key, s]) => {
          const qw = s.time_to_quorum_after_expiry;
          return (
            <div key={key} className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                      s.network === "mainnet"
                        ? "bg-amber-500/15 text-amber-300 border border-amber-400/30"
                        : "bg-sky-500/15 text-sky-300 border border-sky-400/30"
                    }`}
                  >
                    {s.network}
                  </span>
                  <h4 className="text-base font-bold text-white">{s.asset} / USD</h4>
                  <span className="font-mono text-xs text-slate-400">({s.polls} polls · {s.span_hours}h)</span>
                </div>
                <span className="rounded-md bg-[#181F2E] px-2 py-0.5 font-mono text-[11px] text-[#00E599]">
                  spread p95: {s.spread_bps.p95} bps
                </span>
              </div>

              {/* Kaplan-Meier Quorum Wait & Horizons */}
              <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/80 p-3.5 text-xs space-y-2.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-medium text-slate-200">
                    Post-Expiry QuorumWait (≥2 feeds)
                  </span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    KM p50={fmtSec(qw.km_p50_s)} · p95={fmtSec(qw.km_p95_s)} · {qw.completed_n}/{qw.total_expiries} done ({qw.censored_n} censored) [{qw.confidence}]
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 pt-1 font-mono text-[11px] tabular-nums">
                  {(["1800", "3600", "5400", "7200"] as const).map((h) => {
                    const hz = qw.horizons[h];
                    const pct = hz?.rate != null ? `${(hz.rate * 100).toFixed(0)}%` : "N/A";
                    return (
                      <div
                        key={h}
                        className="rounded-lg border border-white/[0.06] bg-[#121722] px-2 py-1.5 text-center"
                      >
                        <div className="text-slate-400">{Number(h) / 60}m</div>
                        <div className="mt-0.5 font-bold text-[#00E599]">{pct}</div>
                        <div className="text-[10px] text-slate-500">
                          {hz ? `${hz.achieved_n}/${hz.eligible_n}` : "0/0"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Per-Oracle Age / Cadence Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-slate-400">
                      <th className="py-1.5 pr-2">Oracle</th>
                      <th className="py-1.5 pr-2">Age p50 / p95 / max</th>
                      <th className="py-1.5 pr-2">Cadence p50 / p95</th>
                      <th className="py-1.5 text-right">Updates</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-slate-200">
                    {(["reflector", "redstone", "chainlink"] as const).map((name) => {
                      const o = s.oracles[name];
                      if (!o) return null;
                      return (
                        <tr key={name}>
                          <td className="py-1.5 pr-2 capitalize text-white">{name}</td>
                          <td className="py-1.5 pr-2">
                            {fmtSec(o.age_p50_s)} / {fmtSec(o.age_p95_s)} / {fmtSec(o.age_max_s)}
                          </td>
                          <td className="py-1.5 pr-2">
                            {fmtSec(o.cadence_p50_s)} / {fmtSec(o.cadence_p95_s)}
                          </td>
                          <td className="py-1.5 text-right text-slate-400">
                            {o.unique_updates} ({o.cadence_deltas_n}Δ)
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      {/* Cross-Oracle Spread Chart */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-white">
              Testnet BTC Cross-Oracle Spread Over Time ({spreadStats.pts.length} samples)
            </h4>
            <p className="text-xs text-slate-400">
              Empirical max pairwise spread stays far below the 200 bps <code className="font-mono text-slate-300">price_guard</code> outlier threshold
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400">
            max observed: {spreadStats.pts.length ? Math.max(...spreadStats.pts).toFixed(2) : "0"} bps
          </span>
        </div>

        <div className="mt-3 overflow-x-auto">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full min-w-[520px] rounded-xl border border-white/[0.06] bg-[#0B0E14]"
          >
            <line
              x1={pad}
              y1={height - pad}
              x2={width - pad}
              y2={height - pad}
              stroke="#1E293B"
            />
            <line
              x1={pad}
              y1={pad}
              x2={pad}
              y2={height - pad}
              stroke="#1E293B"
            />
            {spreadStats.path ? (
              <path
                d={spreadStats.path}
                fill="none"
                stroke="#00E599"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
            ) : (
              <text
                x={width / 2}
                y={height / 2}
                fill="#94A3B8"
                fontSize="12"
                textAnchor="middle"
              >
                Waiting for telemetry records...
              </text>
            )}
            <text x={pad + 4} y={pad + 12} fill="#94A3B8" fontSize="10" fontFamily="monospace">
              max {spreadStats.maxVal.toFixed(1)} bps
            </text>
            <text x={pad + 4} y={height - pad - 4} fill="#94A3B8" fontSize="10" fontFamily="monospace">
              0 bps
            </text>
          </svg>
        </div>
      </div>
    </div>
  );
};
