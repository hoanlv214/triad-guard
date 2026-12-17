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
  const height = 190;
  const padL = 48;
  const padR = 20;
  const padT = 20;
  const padB = 26;

  const spreadStats = useMemo(() => {
    const btcPts = records
      .map((r) => r.btc?.max_spread_bps)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const maxVal = Math.max(25, ...btcPts);
    const coords = btcPts.map((v, i) => {
      const x =
        btcPts.length <= 1
          ? padL
          : padL + (i / (btcPts.length - 1)) * (width - padL - padR);
      const y = height - padB - (v / maxVal) * (height - padT - padB);
      return { x, y };
    });
    const path =
      coords.length >= 2
        ? coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ")
        : "";
    const areaPath =
      coords.length >= 2
        ? `${path} L${coords[coords.length - 1].x.toFixed(1)},${(height - padB).toFixed(1)} L${coords[0].x.toFixed(1)},${(height - padB).toFixed(1)} Z`
        : "";
    const gridLevels = [0, 0.5, 1].map((f) => ({
      y: height - padB - f * (height - padT - padB),
      label: `${(f * maxVal).toFixed(0)}`,
    }));
    return { pts: btcPts, path, areaPath, maxVal, gridLevels };
  }, [records]);

  return (
    <div className="space-y-5">
      {/* Calibration Summary Header */}
      <div className="terminal-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Activity className="h-4 w-4 text-[#00BEF0]" />
              Oracle Speed &amp; Reliability (<span className="text-[#00BEF0]">Testnet &amp; Mainnet</span>)
            </h3>
            <p className="mt-0.5 font-mono text-xs text-[#909AA4]">
              Measured across 18 live oracle feeds · {calibration.total_polls} samples ({calibration.span_hours}h)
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
                    ? "bg-[#1B2432] text-white"
                    : "text-[#909AA4] hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#22323A] bg-[#17242A]/80 p-3.5">
            <div className="text-xs font-medium text-[#8EA2AA]">Poll interval</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#EEF6F7] tabular-nums">
              p50 {calibration.poll_interval_s.p50}s
            </div>
            <div className="font-mono text-[11px] text-[#8EA2AA]">
              gaps &gt; 90s: {calibration.poll_interval_s.gaps_gt_90s} (max {calibration.poll_interval_s.max}s)
            </div>
          </div>

          <div className="rounded-xl border border-[#22323A] bg-[#17242A]/80 p-3.5">
            <div className="text-xs font-medium text-[#8EA2AA]">RPC reliability</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#ACF47D] tabular-nums">
              {((1 - calibration.rpc_totals.error_rate) * 100).toFixed(2)}%
            </div>
            <div className="font-mono text-[11px] text-[#8EA2AA]">
              {calibration.rpc_totals.total_errors} errors / {calibration.rpc_totals.total_calls} calls
            </div>
          </div>

          <div className="rounded-xl border border-[#22323A] bg-[#17242A]/80 p-3.5">
            <div className="text-xs font-medium text-[#8EA2AA]">
              Max feed age limits
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-[#EEF6F7] tabular-nums">
              RF 15m / RS 60m / CL 70m
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-300">
              <AlertCircle className="h-3 w-3" /> Older feeds are ignored
            </div>
          </div>

          <div className="rounded-xl border border-[#22323A] bg-[#17242A]/80 p-3.5">
            <div className="text-xs font-medium text-[#8EA2AA]">Safety window</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#00BEF0] tabular-nums">
              40 min (2400s)
            </div>
            <div className="text-[11px] text-[#8EA2AA]">
              Lock &amp; settle window (above 33m p95)
            </div>
          </div>
        </div>
      </div>

      {/* Series Matrix */}
      <div className="grid gap-4 lg:grid-cols-3">
        {visibleSeries.map(([key, s]) => {
          const qw = s.time_to_quorum_after_expiry;
          return (
            <div key={key} className="terminal-panel space-y-4 rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      s.network === "mainnet"
                        ? "border-amber-400/30 bg-amber-500/12 text-amber-300"
                        : "border-[#00BEF0]/30 bg-[#00BEF0]/12 text-[#00BEF0]"
                    }`}
                  >
                    {s.network}
                  </span>
                  <h4 className="text-base font-bold text-white">{s.asset} / USD</h4>
                  <span className="font-mono text-xs text-[#909AA4]">
                    ({s.polls} polls · {s.span_hours}h)
                  </span>
                </div>
                <span className="rounded-md bg-[#151C26] px-2 py-0.5 font-mono text-[11px] text-[#ACF47D]">
                  spread p95: {s.spread_bps.p95} bps
                </span>
              </div>

              {/* Kaplan-Meier Quorum Wait & Horizons */}
              <div className="space-y-2.5 rounded-xl border border-white/[0.07] bg-[#151C26]/80 p-3.5 text-xs">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-medium text-[#F4F7FA]">
                    Time to 2-of-3 Quorum
                  </span>
                  <span className="font-mono text-[#00BEF0] tabular-nums">
                    Median {fmtSec(qw.km_p50_s)} · 95th pct {fmtSec(qw.km_p95_s)}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 pt-1 font-mono text-[11px] tabular-nums">
                  {(["1800", "3600", "5400", "7200"] as const).map((h) => {
                    const hz = qw.horizons[h];
                    const pct = hz?.rate != null ? `${(hz.rate * 100).toFixed(0)}%` : "N/A";
                    return (
                      <div
                        key={h}
                        className="rounded-lg border border-white/[0.06] bg-[#0B0E14] px-2 py-1.5 text-center"
                      >
                        <div className="text-[#909AA4]">{Number(h) / 60}m</div>
                        <div className="mt-0.5 font-bold text-[#ACF47D]">{pct}</div>
                        <div className="text-[10px] text-[#64707D]">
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
                    <tr className="border-b border-white/[0.07] text-[#64707D]">
                      <th className="py-1.5 pr-2">Oracle</th>
                      <th className="py-1.5 pr-2">Age p50 / p95 / max</th>
                      <th className="py-1.5 pr-2">Cadence p50 / p95</th>
                      <th className="py-1.5 text-right">Updates</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-[#CBD5E1]">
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
                          <td className="py-1.5 text-right text-[#909AA4]">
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
      <div className="terminal-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-white">
              Testnet BTC Cross-Oracle Spread Over Time ({spreadStats.pts.length} samples)
            </h4>
            <p className="text-xs text-[#909AA4]">
              Empirical max pairwise spread stays far below the 200 bps <code className="font-mono text-[#CBD5E1]">price_guard</code> outlier threshold
            </p>
          </div>
          <span className="font-mono text-xs text-[#ACF47D] tabular-nums">
            max observed: {spreadStats.pts.length ? Math.max(...spreadStats.pts).toFixed(2) : "0"} bps
          </span>
        </div>

        <div className="mt-3 overflow-x-auto">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full min-w-[520px] rounded-xl border border-white/[0.06] bg-[#0B0E14]"
            role="img"
            aria-label="Testnet BTC Cross-Oracle Spread Over Time"
          >
            <defs>
              <linearGradient id="spreadAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ACF47D" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#ACF47D" stopOpacity="0" />
              </linearGradient>
            </defs>

            {spreadStats.gridLevels.map((g, i) => (
              <g key={i}>
                <line
                  x1={padL}
                  y1={g.y}
                  x2={width - padR}
                  y2={g.y}
                  stroke="rgba(144, 154, 164, 0.18)"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 8}
                  y={g.y + 3.5}
                  textAnchor="end"
                  fill="#64707D"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {g.label} bps
                </text>
              </g>
            ))}

            {spreadStats.path ? (
              <>
                <path d={spreadStats.areaPath} fill="url(#spreadAreaGrad)" />
                <path
                  d={spreadStats.path}
                  fill="none"
                  stroke="#ACF47D"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
              </>
            ) : (
              <text
                x={width / 2}
                y={height / 2}
                fill="#909AA4"
                fontSize="12"
                textAnchor="middle"
              >
                Waiting for telemetry records...
              </text>
            )}
          </svg>
        </div>
      </div>
    </div>
  );
};
