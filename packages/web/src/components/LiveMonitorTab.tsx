import React, { useState } from "react";
import { RefreshCw, ShieldAlert, ShieldCheck, ExternalLink, Clock, AlertTriangle } from "lucide-react";
import { REJECT_LABELS, RejectReason } from "../lib/guardMath";
import { formatUsd, stellarExpertContractUrl } from "../lib/marketMath";
import {
  fetchInspectPriceSince,
  type GuardedAsset,
  type OnChainGuardReport,
  type Sep40Quote,
} from "../lib/stellarClient";
import { AssetIcon } from "./BrandIcons";
import { OracleCardSkeleton } from "./Skeletons";

interface Props {
  contractId: string;
  sourceAddress: string;
  xlmSac: string;
  btcReport: OnChainGuardReport | null;
  ethReport: OnChainGuardReport | null;
  xlmReport: OnChainGuardReport | null;
  sep40XlmSac: Sep40Quote | null;
  solReflectorQuote: Sep40Quote | null;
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
  asset,
  title,
  report,
  extraBadge,
}: {
  asset: string;
  title: string;
  report: OnChainGuardReport | null;
  extraBadge?: string;
}) {
  if (!report) {
    return <OracleCardSkeleton />;
  }

  return (
    <div className="terminal-panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div className="flex items-start gap-3">
          <AssetIcon asset={asset} className="h-9 w-9 shrink-0 mt-0.5" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-white">{title}</h3>
              {report.ok ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#ACF47D]/30 bg-[#ACF47D]/12 px-2.5 py-0.5 text-xs font-semibold text-[#ACF47D]">
                  <ShieldCheck className="h-3.5 w-3.5" /> Protected ({report.sources_used}/3)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FF4D6A]/30 bg-[#FF4D6A]/12 px-2.5 py-0.5 text-xs font-semibold text-[#FF4D6A]">
                  <ShieldAlert className="h-3.5 w-3.5" /> Paused
                </span>
              )}
              {extraBadge && (
                <span className="rounded-full border border-[#00BEF0]/30 bg-[#00BEF0]/12 px-2.5 py-0.5 text-xs text-[#00BEF0]">
                  {extraBadge}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#909AA4]">
              3 independent price feeds aggregated on-chain
            </p>
          </div>
        </div>
        <div className="text-right tabular-nums">
          <div className="font-mono text-2xl font-bold text-[#ACF47D]">
            {report.ok ? formatUsd(report.priceUsd, report.asset) : "PAUSED"}
          </div>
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
                  ? "border-white/[0.07] bg-[#151C26]/80"
                  : "border-[#FF4D6A]/40 bg-[#FF4D6A]/5"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-white">{meta.name}</div>
                  <div className="text-[11px] text-[#909AA4]">{meta.role}</div>
                </div>
                <span
                  className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    accepted
                      ? "bg-[#ACF47D]/15 text-[#ACF47D]"
                      : "bg-[#FF4D6A]/15 text-[#FF6B84]"
                  }`}
                >
                  {reasonLabel}
                </span>
              </div>

              <div className="mt-3 font-mono text-base font-bold text-white tabular-nums">
                {src.priceUsd > 0 ? formatUsd(src.priceUsd, report.asset) : "—"}
              </div>

              <div className="mt-2 space-y-1.5 font-mono text-xs text-[#CBD5E1] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#909AA4]">Freshness</span>
                  <span>
                    {src.age}s / {meta.maxAge}s
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0E14]">
                  <div
                    className={`h-full rounded-full ${
                      pct > 100 || !accepted ? "bg-[#FF4D6A]" : "bg-[#ACF47D]"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-[#909AA4]">Spread vs median</span>
                  <span>{(src.deviation_bps / 100).toFixed(2)}% (max 2.00%)</span>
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
  ethReport,
  xlmReport,
  sep40XlmSac,
  solReflectorQuote,
  loading,
  error,
  lastUpdated,
  onRefresh,
}) => {
  const [sinceOffset, setSinceOffset] = useState<number>(-600);
  const [sinceAsset, setSinceAsset] = useState<GuardedAsset>("BTC");
  const [sinceReport, setSinceReport] = useState<OnChainGuardReport | null>(null);
  const [sinceMinTs, setSinceMinTs] = useState<number | null>(null);
  const [sinceLoading, setSinceLoading] = useState(false);
  const [sinceErr, setSinceErr] = useState<string | null>(null);

  async function runSinceProbe(offsetSec: number, asset: GuardedAsset) {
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
      <div className="terminal-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 sm:p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
            <span>Live 3-Oracle Prices (BTC, ETH &amp; XLM)</span>
            <a
              href={stellarExpertContractUrl(contractId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#151C26] px-2.5 py-0.5 font-mono text-xs text-[#00BEF0] hover:border-[#00BEF0]/40 transition"
            >
              {contractId.slice(0, 8)}…{contractId.slice(-6)} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p className="mt-0.5 text-xs text-[#909AA4]">
            Live on Stellar Testnet · Last updated: {lastUpdated ?? "syncing..."}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#ACF47D] px-3.5 py-2 text-xs font-bold text-[#090B0F] hover:brightness-110 disabled:opacity-50 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Syncing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#FF4D6A]/40 bg-[#FF4D6A]/10 p-3 text-xs text-[#FF6B84]">
          RPC Error: {error}
        </div>
      )}

      <AssetSection asset="BTC" title="Bitcoin (BTC / USD)" report={btcReport} />

      <AssetSection
        asset="ETH"
        title="Ethereum (ETH / USD)"
        report={ethReport}
      />

      <AssetSection
        asset="XLM"
        title="Stellar Lumens (XLM / USD)"
        report={xlmReport}
        extraBadge="SEP-40 Ready"
      />

      {/* Honest SOL Fail-Closed Card */}
      <div className="terminal-panel rounded-2xl border-amber-400/25 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
          <div className="flex items-start gap-3">
            <AssetIcon asset="SOL" className="h-9 w-9 shrink-0 mt-0.5" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-white">
                  Solana (SOL / USD) — Paused for Safety
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/12 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" /> Needs 2+ Sources
                </span>
              </div>
              <p className="mt-1 text-xs text-[#909AA4]">
                Only Reflector publishes SOL/USD on Stellar Testnet right now. Single-oracle markets are paused by default.
              </p>
            </div>
          </div>
          <div className="text-right font-mono tabular-nums">
            <div className="text-lg font-bold text-amber-300">QUARANTINED</div>
            <div className="text-xs text-[#909AA4]">
              Reflector spot: {solReflectorQuote ? formatUsd(solReflectorQuote.priceUsd, "ETH") : "—"}
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3 font-mono text-xs">
          <div className="rounded-xl border border-[#ACF47D]/30 bg-[#151C26]/80 p-4">
            <div className="flex justify-between">
              <span className="font-sans text-sm font-semibold text-white">Reflector CEX/DEX</span>
              <span className="rounded bg-[#ACF47D]/15 px-2 py-0.5 text-[11px] font-semibold text-[#ACF47D]">
                Live (1/3)
              </span>
            </div>
            <div className="mt-2 text-base font-bold text-[#ACF47D] tabular-nums">
              {solReflectorQuote ? formatUsd(solReflectorQuote.priceUsd, "ETH") : "—"}
            </div>
            <div className="mt-1 text-[11px] text-[#909AA4]">
              ts={solReflectorQuote?.timestamp ?? "—"} · Other(&quot;SOL&quot;)
            </div>
          </div>

          <div className="rounded-xl border border-[#FF4D6A]/30 bg-[#FF4D6A]/5 p-4">
            <div className="flex justify-between">
              <span className="font-sans text-sm font-semibold text-white">RedStone Adapter</span>
              <span className="rounded bg-[#FF4D6A]/15 px-2 py-0.5 text-[11px] font-semibold text-[#FF6B84]">
                Not Deployed
              </span>
            </div>
            <div className="mt-2 text-base font-bold text-[#64707D]">—</div>
            <div className="mt-1 text-[11px] text-[#909AA4]">No SOL feed on Testnet adapter</div>
          </div>

          <div className="rounded-xl border border-[#FF4D6A]/30 bg-[#FF4D6A]/5 p-4">
            <div className="flex justify-between">
              <span className="font-sans text-sm font-semibold text-white">Chainlink Proxy</span>
              <span className="rounded bg-[#FF4D6A]/15 px-2 py-0.5 text-[11px] font-semibold text-[#FF6B84]">
                Not Deployed
              </span>
            </div>
            <div className="mt-2 text-base font-bold text-[#64707D]">—</div>
            <div className="mt-1 text-[11px] text-[#909AA4]">No SOL/USD data_id on Testnet</div>
          </div>
        </div>
      </div>

      {/* Interactive guarded_price_since Probe */}
      <div className="terminal-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Clock className="h-4 w-4 text-[#00BEF0]" />
              Freshness Gate Tester
            </h4>
            <p className="text-xs text-[#909AA4]">
              Test how the guard accepts or rejects feeds based on minimum timestamp rules.
            </p>
          </div>
          <div className="flex gap-1.5">
            {(["BTC", "ETH", "XLM"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => void runSinceProbe(sinceOffset, a)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  sinceAsset === a
                    ? "border border-[#00BEF0]/35 bg-[#00BEF0]/15 text-[#00BEF0]"
                    : "border border-white/[0.06] bg-[#151C26] text-[#909AA4] hover:text-white"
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
              className={`rounded-xl border px-3 py-1.5 font-mono text-xs transition ${
                sinceOffset === b.offset && sinceReport
                  ? "border-[#ACF47D]/40 bg-[#ACF47D]/12 text-[#ACF47D]"
                  : "border-white/[0.08] bg-[#151C26] text-[#CBD5E1] hover:text-white"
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
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-[#151C26]/80 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[#CBD5E1]">
                inspect_price_since(&quot;{sinceAsset}&quot;, {sinceMinTs})
              </span>
              <span
                className={`font-mono font-semibold ${
                  sinceReport.ok ? "text-[#ACF47D]" : "text-[#FF6B84]"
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
                  className="rounded-lg border border-white/[0.06] bg-[#0B0E14] px-3 py-2 font-mono"
                >
                  <div className="flex justify-between">
                    <span className="text-[#F4F7FA]">{SOURCE_META[r.id]?.name ?? r.id}</span>
                    <span
                      className={
                        r.reason === RejectReason.Accepted ? "text-[#ACF47D]" : "text-[#FF6B84]"
                      }
                    >
                      #{r.reason} {REJECT_LABELS[r.reason as RejectReason] ?? ""}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#909AA4]">
                    ts={r.timestamp} (age {r.age}s)
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SEP-40 Native Verification Card */}
      <div className="terminal-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-white">
              SEP-40 Standard Compatibility
            </h4>
            <p className="mt-0.5 break-all font-mono text-xs text-[#909AA4]">
              XLM SAC: {xlmSac}
            </p>
            <p className="mt-1.5 text-xs text-[#909AA4]">
              Drop-in SEP-40 feed ready for new Soroban lending pools and vaults.
            </p>
          </div>
          <div className="text-right font-mono text-xs tabular-nums">
            <div className="text-[#909AA4]">lastprice(Stellar(XLM_SAC))</div>
            <div className="mt-1 text-base font-bold text-[#00BEF0]">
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
