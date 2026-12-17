import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Flame,
  Info,
  ShieldCheck,
} from "lucide-react";
import {
  evaluateGuardSimulation,
  REJECT_LABELS,
  RejectReason,
  simulateVaultComparison,
  type SimSourceInput,
} from "../lib/guardMath";
import { stellarExpertContractUrl, stellarExpertTxUrl } from "../lib/marketMath";

export interface VerifiedAttackScenarioV2 {
  id: string;
  title: string;
  unprotected: { ok: boolean; tx: string | null; err: string };
  guarded: { ok: boolean; tx: string | null; err: string };
  inspect: {
    asset?: string;
    ok: boolean;
    error_code?: number;
    sources_used: number;
    reports: { id: string; reason: number; deviation_bps?: number }[];
  };
  extra_txs?: Record<string, string>;
  unprotected_impact: string;
  guarded_impact: string;
}

interface Props {
  verifiedScenarios: VerifiedAttackScenarioV2[];
  vaultLiveId: string;
  vaultUnprotectedId: string;
  vaultGuardedId: string;
  vaultUnprotected2SrcId: string;
  vaultGuarded2SrcId: string;
}

const CATEGORY_MAP: Record<string, { label: string; cls: string }> = {
  S1: {
    label: "Dollar Loss Prevented",
    cls: "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30",
  },
  S2: {
    label: "Dollar Loss Prevented",
    cls: "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30",
  },
  S3: {
    label: "Pool Cap Prevented",
    cls: "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30",
  },
  S4: {
    label: "Liveness Benefit",
    cls: "bg-sky-500/15 text-sky-300 border-sky-400/30",
  },
  S5: {
    label: "Stale Acceptance + Exit",
    cls: "bg-sky-500/15 text-sky-300 border-sky-400/30",
  },
  S6: {
    label: "Documented Limit",
    cls: "bg-amber-500/15 text-amber-300 border-amber-400/30",
  },
  S7: {
    label: "Fail-Closed 2-Source",
    cls: "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30",
  },
};

const DEFAULT_SOURCES: SimSourceInput[] = [
  {
    id: "o1",
    label: "Oracle 1 (Single-Vault Source)",
    priceUsd: 45_000,
    decimals: 14,
    expectedDecimals: 14,
    ageSeconds: 60,
    maxAgeSeconds: 900,
    panics: false,
  },
  {
    id: "o2",
    label: "Oracle 2 (RedStone-style)",
    priceUsd: 45_020,
    decimals: 8,
    expectedDecimals: 8,
    ageSeconds: 200,
    maxAgeSeconds: 3600,
    panics: false,
  },
  {
    id: "o3",
    label: "Oracle 3 (Chainlink-style)",
    priceUsd: 44_980,
    decimals: 18,
    expectedDecimals: 18,
    ageSeconds: 350,
    maxAgeSeconds: 4200,
    panics: false,
  },
];

type PresetId =
  | "healthy"
  | "stale"
  | "pump"
  | "dump"
  | "two_dead"
  | "decimals"
  | "future"
  | "collusion"
  | "two_source_div";

const PRESETS: { id: PresetId; label: string; trueUsd: number; build: () => SimSourceInput[] }[] = [
  {
    id: "healthy",
    label: "0. Healthy Baseline",
    trueUsd: 45_000,
    build: () => structuredClone(DEFAULT_SOURCES),
  },
  {
    id: "pump",
    label: "S1. 1-Feed +40% Pump",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 63_000;
      return s;
    },
  },
  {
    id: "stale",
    label: "S2. Stale Price (-20% Crash)",
    trueUsd: 36_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 45_000;
      s[0].ageSeconds = 2000;
      s[1].priceUsd = 36_000;
      s[2].priceUsd = 36_000;
      return s;
    },
  },
  {
    id: "decimals",
    label: "S3. Wrong Decimals (18 vs 14)",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].decimals = 18;
      return s;
    },
  },
  {
    id: "two_dead",
    label: "S4/3. Feed Returns 0 / Dead",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].panics = true;
      s[1].panics = true;
      return s;
    },
  },
  {
    id: "dump",
    label: "Unfair -35% Dump Liquidation",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 29_250;
      return s;
    },
  },
  {
    id: "future",
    label: "Future Timestamp (+600s)",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 90_000;
      s[0].ageSeconds = -600;
      return s;
    },
  },
  {
    id: "collusion",
    label: "S6. 2-of-3 Collusion (Limit!)",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 63_000;
      s[1].priceUsd = 63_000;
      return s;
    },
  },
  {
    id: "two_source_div",
    label: "S7. 2-Source Divergence (Fail Closed)",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 63_000;
      s[2].panics = true;
      return s;
    },
  },
];

export const AttackArenaTab: React.FC<Props> = ({
  verifiedScenarios,
  vaultLiveId,
  vaultUnprotectedId,
  vaultGuardedId,
  vaultUnprotected2SrcId,
  vaultGuarded2SrcId,
}) => {
  const [activePreset, setActivePreset] = useState<PresetId>("pump");
  const [sources, setSources] = useState<SimSourceInput[]>(() => PRESETS[1].build());
  const [trueMarketUsd, setTrueMarketUsd] = useState<number>(45_000);
  const [maxDeviationBps, setMaxDeviationBps] = useState<number>(200);

  const selectPreset = (p: (typeof PRESETS)[number]) => {
    setActivePreset(p.id);
    setTrueMarketUsd(p.trueUsd);
    setSources(p.build());
  };

  const guardEval = useMemo(
    () => evaluateGuardSimulation(sources, maxDeviationBps, 2),
    [sources, maxDeviationBps],
  );
  const comparison = useMemo(
    () =>
      simulateVaultComparison(
        PRESETS.find((x) => x.id === activePreset)?.label ?? "Custom",
        sources,
        trueMarketUsd,
        maxDeviationBps,
      ),
    [activePreset, sources, trueMarketUsd, maxDeviationBps],
  );

  const updateSource = (idx: number, patch: Partial<SimSourceInput>) => {
    setSources((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  return (
    <div className="space-y-6">
      {/* Honest Disclosure Banner */}
      <div className="rounded-2xl border border-amber-400/20 bg-amber-500/5 p-4 text-xs text-amber-100/90">
        <div className="flex flex-wrap items-center gap-2 font-semibold text-amber-300">
          <Info className="h-4 w-4" /> Real-XLM Collateral Vault Disclosures (v2 On-Chain Proofs)
        </div>
        <p className="mt-1.5 leading-relaxed text-slate-300">
          <strong className="text-white">Collateral vs. Debt:</strong> Each scenario deposits <strong className="text-sky-300">1,000 real Testnet XLM</strong> (<span className="font-mono">XLM SAC</span>) into the vault and borrows <span className="font-mono text-amber-300">mUSD</span> (an admin-minted mock SEP-41 token fixed at $1). <strong className="text-white">Damage definition:</strong> Excess borrow above true-price 60% LTV limit (<span className="font-mono">borrowed − max_borrow(true_price)</span>); S3 max loss equals seeded pool liquidity (<span className="font-mono">50,000 mUSD</span>), S4 demonstrates liveness, S5 proves oracle-free <span className="font-mono">repay</span> + <span className="font-mono">withdraw</span>, and S6 documents the honest 2-of-3 collusion limit.
        </p>
      </div>

      {/* Verified On-Chain Testnet Table (S1-S7) */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div>
            <h3 className="text-base font-bold text-white">
              Verified Stellar Testnet Real-XLM Proofs (S1–S7)
            </h3>
            <p className="text-xs text-slate-400">
              Executed via isolated accounts (<code className="font-mono text-slate-300">lab_s1</code>..<code className="font-mono text-slate-300">lab_s7</code>) against <code className="font-mono text-slate-300">lending_vault</code> v2
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] font-mono">
            <a
              href={stellarExpertContractUrl(vaultLiveId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/25 bg-sky-500/10 px-2.5 py-1 text-sky-300"
            >
              vault_live_v2 <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={stellarExpertContractUrl(vaultUnprotectedId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#FF4D6A]/25 bg-[#FF4D6A]/10 px-2.5 py-1 text-[#FF6B84]"
            >
              Unprotected v2 <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={stellarExpertContractUrl(vaultGuardedId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#00E599]/25 bg-[#00E599]/10 px-2.5 py-1 text-[#00E599]"
            >
              Guarded v2 <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={stellarExpertContractUrl(vaultGuarded2SrcId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#181F2E] px-2.5 py-1 text-slate-300"
            >
              2-Src Guard ({vaultUnprotected2SrcId.slice(0, 4)} / {vaultGuarded2SrcId.slice(0, 4)})
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-2.5 pr-3">ID &amp; Scenario</th>
                <th className="py-2.5 pr-3">Category</th>
                <th className="py-2.5 pr-3">Unprotected Vault</th>
                <th className="py-2.5 pr-3">TriadGuard Vault</th>
                <th className="py-2.5 text-right">Reject Codes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {verifiedScenarios.map((sc) => {
                const cat = CATEGORY_MAP[sc.id] ?? CATEGORY_MAP.S1;
                return (
                  <tr key={sc.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 pr-3 align-top">
                      <div className="font-semibold text-white">
                        <span className="font-mono text-sky-400 mr-1.5">{sc.id}</span>
                        {sc.title}
                      </div>
                      <div className="mt-1 space-y-0.5 text-[11px] text-slate-400">
                        <div>
                          <span className="text-[#FF6B84] font-medium">Unprotected:</span>{" "}
                          {sc.unprotected_impact}
                        </div>
                        <div>
                          <span className="text-[#00E599] font-medium">Guarded:</span>{" "}
                          {sc.guarded_impact}
                        </div>
                      </div>
                    </td>

                    <td className="py-3 pr-3 align-top">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${cat.cls}`}
                      >
                        {cat.label}
                      </span>
                    </td>

                    <td className="py-3 pr-3 align-top font-mono">
                      {sc.unprotected.tx ? (
                        <a
                          href={stellarExpertTxUrl(sc.unprotected.tx)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#FF6B84] hover:underline"
                        >
                          {sc.id === "S4" ? "Halted" : "EXPLOITED"} ({sc.unprotected.tx.slice(0, 8)})
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-amber-300">BLOCKED (DoS #2)</span>
                      )}
                    </td>

                    <td className="py-3 pr-3 align-top font-mono">
                      {sc.guarded.ok && sc.guarded.tx ? (
                        <a
                          href={stellarExpertTxUrl(sc.guarded.tx)}
                          target="_blank"
                          rel="noreferrer"
                          className={`inline-flex items-center gap-1 hover:underline ${
                            sc.id === "S6" ? "text-amber-300" : "text-[#00E599]"
                          }`}
                        >
                          EXECUTED ({sc.guarded.tx.slice(0, 8)})
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-[#00E599]">BLOCKED (Safe)</span>
                      )}
                      {sc.extra_txs?.repay && (
                        <div className="mt-1 flex flex-wrap gap-2 text-[10px]">
                          <a
                            href={stellarExpertTxUrl(sc.extra_txs.repay)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-400 hover:underline"
                          >
                            repay tx <ExternalLink className="inline h-2.5 w-2.5" />
                          </a>
                          {sc.extra_txs.withdraw && (
                            <a
                              href={stellarExpertTxUrl(sc.extra_txs.withdraw)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-400 hover:underline"
                            >
                              withdraw tx <ExternalLink className="inline h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 text-right align-top font-mono text-[11px] text-slate-300 whitespace-nowrap">
                      {sc.inspect.reports.map((r) => `${r.id}:r${r.reason}`).join(" · ")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Interactive 2-Mode Simulator */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div>
            <h3 className="text-base font-bold text-white">
              Interactive 2-Mode Lending Vault Attack Simulator
            </h3>
            <p className="text-xs text-slate-400">
              1.0 BTC Collateral · 75% LTV · 85% Liq Threshold · Safe Debt = $30,000 · Mirrors Rust <code className="font-mono text-slate-300">guard_math</code>
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono">
            <span className="text-slate-400">max_deviation_bps:</span>
            <input
              type="number"
              min={10}
              max={2000}
              step={10}
              value={maxDeviationBps}
              onChange={(e) => setMaxDeviationBps(Math.max(10, Number(e.target.value) || 200))}
              className="w-20 rounded-lg border border-white/[0.1] bg-[#0B0E14] px-2.5 py-1 text-slate-100 tabular-nums"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => selectPreset(p)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                activePreset === p.id
                  ? p.id === "collusion"
                    ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                    : "border-[#00E599]/50 bg-[#00E599]/15 text-[#00E599]"
                  : "border-white/[0.08] bg-[#0B0E14] text-slate-300 hover:border-white/20"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Editable 3 Oracles */}
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {sources.map((src, idx) => {
            const evalSrc = guardEval.sources[idx];
            const accepted = evalSrc.reason === RejectReason.Accepted;
            return (
              <div
                key={src.id}
                className={`rounded-xl border p-4 ${
                  accepted
                    ? "border-white/[0.08] bg-[#0B0E14]/80"
                    : "border-[#FF4D6A]/45 bg-[#FF4D6A]/5"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">{src.label}</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-mono font-semibold ${
                      accepted
                        ? "bg-[#00E599]/15 text-[#00E599]"
                        : "bg-[#FF4D6A]/15 text-[#FF6B84]"
                    }`}
                  >
                    {REJECT_LABELS[evalSrc.reason]}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Price (USD)</span>
                    <input
                      type="number"
                      value={src.priceUsd}
                      onChange={(e) => updateSource(idx, { priceUsd: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#121722] px-2 py-1 font-mono text-white tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Age (s, &lt;0 future)</span>
                    <input
                      type="number"
                      value={src.ageSeconds}
                      onChange={(e) => updateSource(idx, { ageSeconds: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#121722] px-2 py-1 font-mono text-white tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Decimals (exp {src.expectedDecimals})</span>
                    <input
                      type="number"
                      value={src.decimals}
                      onChange={(e) => updateSource(idx, { decimals: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#121722] px-2 py-1 font-mono text-white tabular-nums"
                    />
                  </label>
                  <label className="flex items-end gap-2 pb-1 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={src.panics}
                      onChange={(e) => updateSource(idx, { panics: e.target.checked })}
                      className="rounded border-white/20 bg-[#121722]"
                    />
                    Simulate Panic
                  </label>
                </div>
              </div>
            );
          })}
        </div>

        {/* Comparison Cards */}
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-[#FF4D6A]/35 bg-[#FF4D6A]/5 p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-bold text-[#FF6B84]">
                <Flame className="h-4 w-4" /> Unprotected Vault (Oracle 1 Only)
              </span>
              <span className="font-mono text-xs text-[#FF6B84]">VULNERABLE</span>
            </div>
            <div className="mt-3 space-y-1.5 text-xs font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-400">Vault Oracle Read:</span>
                <span className="text-white">
                  {comparison.unprotectedError ??
                    `$${comparison.unprotectedPriceUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Max Borrow Allowed:</span>
                <span className="text-white">
                  ${comparison.unprotectedMaxBorrowUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Simulated Loss:</span>
                <span className="text-base font-bold text-[#FF6B84]">
                  ${comparison.unprotectedLossUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </span>
              </div>
            </div>
          </div>

          <div
            className={`rounded-xl border p-4 ${
              comparison.guardedLossUsd > 0
                ? "border-amber-400/45 bg-amber-500/10"
                : "border-[#00E599]/35 bg-[#00E599]/5"
            }`}
          >
            <div className="flex items-center justify-between">
              <span
                className={`flex items-center gap-1.5 text-sm font-bold ${
                  comparison.guardedLossUsd > 0 ? "text-amber-300" : "text-[#00E599]"
                }`}
              >
                {comparison.guardedLossUsd > 0 ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                TriadGuard Vault (3-Oracle Median)
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-xs text-[#00E599]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {comparison.guardedLossUsd > 0 ? "LIMIT (2/3)" : "PROTECTED"}
              </span>
            </div>
            <div className="mt-3 space-y-1.5 text-xs font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-400">Guard Result:</span>
                <span className="text-white">
                  {comparison.guardedPriceUsd !== null
                    ? `$${comparison.guardedPriceUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })} (${guardEval.sourcesUsed}/3 sources)`
                    : comparison.guardedError}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Max Borrow Allowed:</span>
                <span className="text-white">
                  {comparison.guardedMaxBorrowUsd !== null
                    ? `$${comparison.guardedMaxBorrowUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
                    : "HALTED (Fail-Closed)"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Simulated Loss:</span>
                <span
                  className={`text-base font-bold ${
                    comparison.guardedLossUsd > 0 ? "text-amber-300" : "text-[#00E599]"
                  }`}
                >
                  ${comparison.guardedLossUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
