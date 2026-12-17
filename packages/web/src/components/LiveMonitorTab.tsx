import React, { useState } from "react";
import { RefreshCw, ShieldAlert, ShieldCheck, ExternalLink, Clock } from "lucide-react";
import { REJECT_LABELS, RejectReason } from "../lib/guardMath";
import { formatUsd, stellarExpertContractUrl } from "../lib/marketMath";
import {
  fetchInspectPriceSince,
  type OnChainGuardReport,
  type Sep40Quote,
} from "../lib/stellarClient";

interface Props {
  contractId: string;
  sourceAddress: string;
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
    maxAge: 4200,
    role: "Proxy DataID Feed (18 -> 14 dec)",
  },
};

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
      <div className="glass-card rounded-2xl p-6 text-sm text-slate-400">
        Loading {title} from Stellar Testnet RPC...
      </div>
    );
  }

  return (
    <div className="glass-card rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold text-white">{title}</h3>
            {report.ok ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#00E599]/15 px-2.5 py-0.5 text-xs font-semibold text-[#00E599] border border-[#00E599]/30">
                <ShieldCheck className="h-3.5 w-3.5" /> GUARDED ({report.sources_used} sources)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FF4D6A]/15 px-2.5 py-0.5 text-xs font-semibold text-[#FF4D6A] border border-[#FF4D6A]/30">
                <ShieldAlert className="h-3.5 w-3.5" /> REJECTED (Err #{report.error_code})
              </span>
            )}
            {extraBadge && (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs text-sky-300 border border-sky-400/30">
                {extraBadge}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            oldest_timestamp={report.oldest_timestamp} · normalized=14 decimals
          </p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-2xl font-bold font-mono text-[#00E599]">
            {report.ok ? formatUsd(report.priceUsd, report.asset) : "HALTED"}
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
              className={`rounded-xl border p-4 ${
                accepted
                  ? "border-white/[0.08] bg-[#0B0E14]/80"
                  : "border-[#FF4D6A]/40 bg-[#FF4D6A]/5"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-white">{meta.name}</div>
                  <div className="text-[11px] text-slate-400">{meta.role}</div>
                </div>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-mono font-semibold ${
                    accepted
                      ? "bg-[#00E599]/15 text-[#00E599]"
                      : "bg-[#FF4D6A]/15 text-[#FF6B84]"
                  }`}
                >
                  {reasonLabel}
                </span>
              </div>

              <div className="mt-3 font-mono text-base font-bold text-white tabular-nums">
                {src.priceUsd > 0 ? formatUsd(src.priceUsd, report.asset) : "—"}
              </div>

              <div className="mt-2 space-y-1.5 text-xs text-slate-300 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-400">age / max_age</span>
                  <span>
                    {src.age}s / {meta.maxAge}s
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#181F2E] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      pct > 100 || !accepted ? "bg-[#FF4D6A]" : "bg-[#00E599]"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">deviation vs median</span>
                  <span>{src.deviation_bps} bps (max 200)</span>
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
  sourceAddress,
  xlmSac,
  btcReport,
  xlmReport,
  sep40XlmSac,
  loading,
  error,
  lastUpdated,
  onRefresh,
}) => {
  const [sinceOffset, setSinceOffset] = useState<number>(-600);
  const [sinceAsset, setSinceAsset] = useState<"BTC" | "XLM">("BTC");
  const [sinceReport, setSinceReport] = useState<OnChainGuardReport | null>(null);
  const [sinceMinTs, setSinceMinTs] = useState<number | null>(null);
  const [sinceLoading, setSinceLoading] = useState(false);
  const [sinceErr, setSinceErr] = useState<string | null>(null);

  async function runSinceProbe(offsetSec: number, asset: "BTC" | "XLM") {
    setSinceOffset(offsetSec);
    setSinceAsset(asset);
    setSinceLoading(true);
    setSinceErr(null);
    const minTs = Math.floor(Date.now() / 1000) + offsetSec;
    setSinceMinTs(minTs);
    try {
      const res = await fetchInspectPriceSince(contractId, sourceAddress, asset, minTs);
      setSinceReport(res);
    } catch (err) {
      setSinceErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSinceLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
            <span>Live <code className="font-mono text-[#00E599]">price_guard</code> v2 (3-Oracle BTC &amp; XLM)</span>
            <a
              href={stellarExpertContractUrl(contractId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-[#181F2E] border border-white/[0.08] px-2.5 py-0.5 font-mono text-xs text-sky-400 hover:text-sky-300"
            >
              {contractId.slice(0, 8)}…{contractId.slice(-6)} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Simulated live on Soroban Testnet RPC (with exponential retry) · Last sync:{" "}
            {lastUpdated ?? "pending"}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#00E599] px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-[#1FF0A8] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Querying RPC..." : "Refresh Live Quotes"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#FF4D6A]/40 bg-[#FF4D6A]/10 p-3 text-xs text-[#FF6B84]">
          RPC Error: {error}
        </div>
      )}

      <AssetSection title="BTC / USD — Live 3-Oracle Guard" report={btcReport} />

      <AssetSection
        title="XLM / USD — Live 3-Oracle Guard"
        report={xlmReport}
        extraBadge="SEP-40 Asset::Stellar Alias Verified"
      />

      {/* Interactive guarded_price_since Probe */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Clock className="h-4 w-4 text-sky-400" />
              Live <code className="font-mono text-sky-300">inspect_price_since(asset, min_ts)</code> Tester — PreMinTimestamp (#8)
            </h4>
            <p className="text-xs text-slate-400">
              Simulate post-expiry market settlement gating live against{" "}
              <span className="font-mono text-slate-300">price_guard_live_v2</span>
            </p>
          </div>
          <div className="flex gap-1.5">
            {(["BTC", "XLM"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => void runSinceProbe(sinceOffset, a)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  sinceAsset === a
                    ? "bg-sky-500/20 text-sky-300 border border-sky-400/35"
                    : "bg-[#181F2E] text-slate-400 border border-white/[0.06]"
                }`}
              >
                {a}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {[
            { label: "min_ts = now - 3600s", offset: -3600 },
            { label: "min_ts = now - 1800s", offset: -1800 },
            { label: "min_ts = now - 600s (Early Settle)", offset: -600 },
            { label: "min_ts = now + 600s (Future)", offset: 600 },
          ].map((b) => (
            <button
              key={b.offset}
              type="button"
              disabled={sinceLoading}
              onClick={() => void runSinceProbe(b.offset, sinceAsset)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-mono transition ${
                sinceOffset === b.offset && sinceReport
                  ? "border-[#00E599]/40 bg-[#00E599]/10 text-[#00E599]"
                  : "border-white/[0.08] bg-[#0B0E14] text-slate-300 hover:text-white"
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        {sinceErr && (
          <div className="mt-3 rounded-lg border border-[#FF4D6A]/40 bg-[#FF4D6A]/10 p-2.5 text-xs text-[#FF6B84]">
            {sinceErr}
          </div>
        )}

        {sinceReport && (
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-[#0B0E14]/80 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-slate-300">
                inspect_price_since(&quot;{sinceAsset}&quot;, {sinceMinTs})
              </span>
              <span
                className={`font-mono font-semibold ${
                  sinceReport.ok ? "text-[#00E599]" : "text-[#FF6B84]"
                }`}
              >
                {sinceReport.ok
                  ? `OK ${formatUsd(sinceReport.priceUsd, sinceAsset)} (${sinceReport.sources_used} sources)`
                  : `FAIL-CLOSED Err #${sinceReport.error_code} (${sinceReport.sources_used}/2 eligible)`}
              </span>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {sinceReport.reports.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg border border-white/[0.06] bg-[#121722] px-3 py-2 font-mono"
                >
                  <div className="flex justify-between">
                    <span className="text-slate-200">{SOURCE_META[r.id]?.name ?? r.id}</span>
                    <span
                      className={
                        r.reason === RejectReason.Accepted ? "text-[#00E599]" : "text-[#FF6B84]"
                      }
                    >
                      #{r.reason} {REJECT_LABELS[r.reason as RejectReason] ?? ""}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    ts={r.timestamp} (age {r.age}s)
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SEP-40 Native Verification Card */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-white">
              SEP-40 Interface (<code className="font-mono text-sky-300">Asset::Stellar(XLM_SAC)</code>) Live Verification
            </h4>
            <p className="mt-0.5 text-xs font-mono text-slate-400 break-all">
              XLM SAC: {xlmSac}
            </p>
            <p className="mt-1.5 text-xs text-slate-400">
              Verified for new Blend pools (<code className="font-mono text-slate-300">PoolConfig.oracle</code> is immutable once created on Blend v2, so existing deployed pools cannot swap in-place).
            </p>
          </div>
          <div className="text-right font-mono text-xs tabular-nums">
            <div className="text-slate-400">lastprice(Stellar(XLM_SAC))</div>
            <div className="mt-1 text-base font-bold text-sky-400">
              {sep40XlmSac
                ? `$${sep40XlmSac.priceUsd.toFixed(5)} @ ts=${sep40XlmSac.timestamp}`
                : "Unavailable / Halted"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
