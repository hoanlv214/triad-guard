import React from "react";
import { RefreshCw, ShieldAlert, ShieldCheck, ExternalLink } from "lucide-react";
import { REJECT_LABELS, RejectReason } from "../lib/guardMath";
import type { OnChainGuardReport, Sep40Quote } from "../lib/stellarClient";

interface Props {
  contractId: string;
  xlmSac: string;
  btcReport: OnChainGuardReport | null;
  xlmReport: OnChainGuardReport | null;
  sep40XlmSac: Sep40Quote | null;
  loading: boolean;
  error: string | null;
  lastUpdated: string | null;
  onRefresh: () => void;
}

const SOURCE_META: Record<
  string,
  { name: string; decimals: number; maxAge: number; role: string }
> = {
  refl: {
    name: "Reflector CEX/DEX",
    decimals: 14,
    maxAge: 900,
    role: "SEP-40 Fixed Heartbeat (~300s)",
  },
  reds: {
    name: "RedStone Feed / Adapter",
    decimals: 8,
    maxAge: 3600,
    role: "Push Deviation Feed (ms -> s)",
  },
  chnl: {
    name: "Chainlink Data Feeds",
    decimals: 18,
    maxAge: 3600,
    role: "Proxy DataID Feed (18 -> 14 dec)",
  },
};

function fmtUsd(val: number, asset: string): string {
  if (val <= 0) return "$0.00";
  return asset === "XLM"
    ? `$${val.toFixed(5)}`
    : `$${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function AssetSection({
  title,
  report,
  extraBadge,
}: {
  title: string;
  report: OnChainGuardReport | null;
  extraBadge?: string;
}) {
  if (!report) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
        Loading {title} from Stellar Testnet RPC...
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold text-white">{title}</h3>
            {report.ok ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 border border-emerald-500/30">
                <ShieldCheck className="h-3.5 w-3.5" /> GUARDED ({report.sources_used} sources)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300 border border-rose-500/30">
                <ShieldAlert className="h-3.5 w-3.5" /> REJECTED (Err #{report.error_code})
              </span>
            )}
            {extraBadge && (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs text-sky-300 border border-sky-500/30">
                {extraBadge}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400 font-mono">
            oldest_timestamp={report.oldest_timestamp} · normalized=14 decimals
          </p>
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold font-mono text-emerald-400">
            {report.ok ? fmtUsd(report.priceUsd, report.asset) : "HALTED"}
          </div>
          <div className="text-xs text-slate-400 font-mono">raw: {report.price_14.toString()}</div>
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {report.reports.map((src) => {
          const meta = SOURCE_META[src.id] ?? {
            name: src.id,
            decimals: 14,
            maxAge: 3600,
            role: "Oracle",
          };
          const accepted = src.reason === RejectReason.Accepted;
          const pct = Math.min(100, Math.round((src.age / meta.maxAge) * 100));
          const reasonLabel = REJECT_LABELS[src.reason as RejectReason] ?? `Reason #${src.reason}`;

          return (
            <div
              key={src.id}
              className={`rounded-lg border p-4 ${
                accepted
                  ? "border-slate-800 bg-slate-950/70"
                  : "border-rose-500/40 bg-rose-950/20"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-white">{meta.name}</div>
                  <div className="text-[11px] text-slate-400">{meta.role}</div>
                </div>
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-mono ${
                    accepted
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-rose-500/20 text-rose-300"
                  }`}
                >
                  {reasonLabel}
                </span>
              </div>

              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-lg font-mono font-semibold text-slate-100">
                  {fmtUsd(src.priceUsd, report.asset)}
                </span>
                <span className="text-xs font-mono text-slate-400">
                  dev: {src.deviation_bps} bps
                </span>
              </div>

              <div className="mt-3">
                <div className="flex justify-between text-[11px] text-slate-400 font-mono">
                  <span>age: {src.age}s</span>
                  <span>max_age: {meta.maxAge}s</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full ${
                      pct > 100 || !accepted
                        ? "bg-rose-500"
                        : pct > 75
                        ? "bg-amber-400"
                        : "bg-emerald-400"
                    }`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const LiveMonitorTab: React.FC<Props> = ({
  contractId,
  xlmSac,
  btcReport,
  xlmReport,
  sep40XlmSac,
  loading,
  error,
  lastUpdated,
  onRefresh,
}) => {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-slate-400">
            Live Stellar Testnet Contract (`price_guard_live`)
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-sky-300">
            <span>{contractId}</span>
            <a
              href={`https://stellar.expert/explorer/testnet/contract/${contractId}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
            >
              Stellar Expert <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="text-xs text-slate-400 font-mono">
              Updated {lastUpdated}
            </span>
          )}
          <button
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Poll Testnet RPC
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200 font-mono">
          RPC Error: {error}
        </div>
      )}

      <AssetSection title="BTC / USD (3 Independent Oracles)" report={btcReport} />

      <AssetSection
        title="XLM / USD (2 Independent Oracles + SEP-40 SAC Alias)"
        report={xlmReport}
        extraBadge={
          sep40XlmSac
            ? `SEP-40 lastprice(Stellar(SAC)) = ${fmtUsd(sep40XlmSac.priceUsd, "XLM")}`
            : `SAC Alias: ${xlmSac.slice(0, 8)}...`
        }
      />
    </div>
  );
};
