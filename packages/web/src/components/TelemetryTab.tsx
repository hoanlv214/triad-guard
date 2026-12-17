import React, { useMemo } from "react";
import { Activity } from "lucide-react";

export interface TelemetryRecord {
  polled_at: string;
  polled_ts: number;
  btc: {
    sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
    max_spread_bps: number | null;
  };
  xlm: {
    sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
    max_spread_bps: number | null;
  };
}

interface Props {
  records: TelemetryRecord[];
}

function percentile(sorted: number[], pct: number): number {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * pct;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export const TelemetryTab: React.FC<Props> = ({ records }) => {
  const stats = useMemo(() => {
    const ages: Record<string, number[]> = { reflector: [], redstone: [], chainlink: [] };
    const spreads: number[] = [];

    for (const r of records) {
      if (r.btc?.max_spread_bps != null) spreads.push(r.btc.max_spread_bps);
      for (const k of ["reflector", "redstone", "chainlink"]) {
        const s = r.btc?.sources?.[k];
        if (s?.ok && typeof s.age_s === "number") ages[k].push(s.age_s);
      }
    }

    const summary = Object.entries(ages).map(([name, arr]) => {
      const sorted = [...arr].sort((a, b) => a - b);
      return {
        name,
        n: sorted.length,
        p50: percentile(sorted, 0.5),
        p95: percentile(sorted, 0.95),
        max: sorted.length ? sorted[sorted.length - 1] : 0,
      };
    });

    const sortedSpreads = [...spreads].sort((a, b) => a - b);
    return {
      summary,
      spreadP50: percentile(sortedSpreads, 0.5),
      spreadP95: percentile(sortedSpreads, 0.95),
      spreadMax: sortedSpreads.length ? sortedSpreads[sortedSpreads.length - 1] : 0,
      spreads,
    };
  }, [records]);

  const width = 760;
  const height = 180;
  const pad = 24;

  const spreadPath = useMemo(() => {
    const pts = stats.spreads;
    if (pts.length < 2) return "";
    const maxVal = Math.max(25, ...pts);
    return pts
      .map((v, i) => {
        const x = pad + (i / (pts.length - 1)) * (width - pad * 2);
        const y = height - pad - (v / maxVal) * (height - pad * 2);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [stats.spreads]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Activity className="h-4 w-4 text-sky-400" /> Empirical Testnet Telemetry (`oracle_telemetry.jsonl`)
            </h3>
            <p className="text-xs text-slate-400">
              {records.length} samples · Parameter calibration basis for per-source `max_age` and `max_deviation_bps`
            </p>
          </div>
          {records.length > 0 && (
            <div className="text-xs font-mono text-slate-400">
              {records[0].polled_at} → {records[records.length - 1].polled_at}
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-4">
          {stats.summary.map((s) => (
            <div key={s.name} className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
              <div className="text-xs font-semibold uppercase text-slate-300">{s.name}</div>
              <div className="mt-2 font-mono text-sm text-white">
                p50: {Math.round(s.p50)}s · p95: {Math.round(s.p95)}s
              </div>
              <div className="text-xs font-mono text-slate-400">
                max: {Math.round(s.max)}s ({s.n} polls)
              </div>
            </div>
          ))}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="text-xs font-semibold uppercase text-sky-300">Cross-Oracle Spread</div>
            <div className="mt-2 font-mono text-sm text-white">
              p50: {stats.spreadP50.toFixed(1)} bps · p95: {stats.spreadP95.toFixed(1)} bps
            </div>
            <div className="text-xs font-mono text-slate-400">
              max: {stats.spreadMax.toFixed(1)} bps (guard = 200 bps)
            </div>
          </div>
        </div>

        <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/80 p-4">
          <div className="mb-2 text-xs font-mono text-slate-400">
            BTC/USD Max Pairwise Spread (bps) across Reflector / RedStone / Chainlink
          </div>
          {spreadPath ? (
            <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44">
              <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="#334155" />
              <line x1={pad} y1={pad} x2={pad} y2={height - pad} stroke="#334155" />
              <path d={spreadPath} fill="none" stroke="#38bdf8" strokeWidth="2" />
            </svg>
          ) : (
            <div className="py-10 text-center text-xs text-slate-500">
              Collect at least 2 samples via `python scripts/oracle_logger.py` &amp; `npm run export:data`.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
