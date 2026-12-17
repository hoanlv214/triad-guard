import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Flame, ShieldCheck } from "lucide-react";
import {
  evaluateGuardSimulation,
  REJECT_LABELS,
  RejectReason,
  simulateVaultComparison,
  type SimSourceInput,
} from "../lib/guardMath";

export interface VerifiedAttackScenario {
  title: string;
  unprotected: { ok: boolean; tx: string | null; err: string };
  guarded: { ok: boolean; tx: string | null; err: string };
  inspect: {
    ok: boolean;
    sources_used: number;
    reports: { id: string; reason: number; deviation_bps?: number }[];
  };
  summary: string;
}

interface Props {
  verifiedScenarios: VerifiedAttackScenario[];
  vaultUnprotectedId: string;
  vaultGuardedId: string;
}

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
    maxAgeSeconds: 3600,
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
  | "collusion";

const PRESETS: { id: PresetId; label: string; trueUsd: number; build: () => SimSourceInput[] }[] = [
  {
    id: "healthy",
    label: "0. Healthy Baseline",
    trueUsd: 45_000,
    build: () => structuredClone(DEFAULT_SOURCES),
  },
  {
    id: "stale",
    label: "1. Stale Price (-40% Crash)",
    trueUsd: 27_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 45_000;
      s[0].ageSeconds = 2000;
      s[1].priceUsd = 27_000;
      s[2].priceUsd = 27_000;
      return s;
    },
  },
  {
    id: "pump",
    label: "2a. 1-Oracle +40% Pump",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 63_000;
      return s;
    },
  },
  {
    id: "dump",
    label: "2b. 1-Oracle -35% Dump",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 29_250;
      return s;
    },
  },
  {
    id: "two_dead",
    label: "3. Two Dead / Panicking",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].panics = true;
      s[1].panics = true;
      return s;
    },
  },
  {
    id: "decimals",
    label: "4. Wrong Decimals (18 vs 14)",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].decimals = 18;
      return s;
    },
  },
  {
    id: "future",
    label: "5. Future Timestamp (+600s)",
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
    label: "6. 2-of-3 Collusion (Limit!)",
    trueUsd: 45_000,
    build: () => {
      const s = structuredClone(DEFAULT_SOURCES);
      s[0].priceUsd = 63_000;
      s[1].priceUsd = 63_000;
      return s;
    },
  },
];

export const AttackArenaTab: React.FC<Props> = ({
  verifiedScenarios,
  vaultUnprotectedId,
  vaultGuardedId,
}) => {
  const [activePreset, setActivePreset] = useState<PresetId>("pump");
  const [sources, setSources] = useState<SimSourceInput[]>(() => PRESETS[2].build());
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
      {/* Interactive Simulator */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-lg font-semibold text-white">
              Interactive 2-Mode Lending Vault Attack Simulator
            </h3>
            <p className="text-xs text-slate-400">
              1.0 BTC Collateral · 75% LTV · 85% Liq Threshold · Safe Borrower Debt = $30,000 · Mirrors `guard_math` 1:1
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
              className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => selectPreset(p)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                activePreset === p.id
                  ? p.id === "collusion"
                    ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                    : "border-sky-500 bg-sky-500/20 text-sky-200"
                  : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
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
            const accepted = evalSrc?.reason === RejectReason.Accepted;
            return (
              <div
                key={src.id}
                className={`rounded-lg border p-3.5 ${
                  accepted ? "border-slate-800 bg-slate-950/70" : "border-rose-500/40 bg-rose-950/20"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">{src.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                      accepted ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                    }`}
                  >
                    {evalSrc ? REJECT_LABELS[evalSrc.reason] : "-"} ({evalSrc?.deviationBps ?? 0} bps)
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-mono">
                  <label className="block">
                    <span className="text-[10px] text-slate-400">Price (USD)</span>
                    <input
                      type="number"
                      value={src.priceUsd}
                      onChange={(e) => updateSource(idx, { priceUsd: Number(e.target.value) })}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-400">Age (s, &lt;0 future)</span>
                    <input
                      type="number"
                      value={src.ageSeconds}
                      onChange={(e) => updateSource(idx, { ageSeconds: Number(e.target.value) })}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-400">
                      Decimals (exp {src.expectedDecimals})
                    </span>
                    <input
                      type="number"
                      value={src.decimals}
                      onChange={(e) => updateSource(idx, { decimals: Number(e.target.value) })}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                  </label>
                  <label className="flex items-center gap-2 pt-4 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={src.panics}
                      onChange={(e) => updateSource(idx, { panics: e.target.checked })}
                      className="rounded border-slate-700"
                    />
                    Trap / Dead
                  </label>
                </div>
              </div>
            );
          })}
        </div>

        {/* Side-by-side Vault Outcome */}
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/15 p-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-300">
                <Flame className="h-4 w-4" /> Unprotected Vault (Single Oracle #1)
              </span>
              <span className="font-mono text-xs text-slate-400">
                {comparison.unprotectedError ?? `$${comparison.unprotectedPriceUsd.toLocaleString("en-US")}`}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs font-mono">
              <div>
                <div className="text-slate-400">Max Borrow</div>
                <div className="text-sm font-bold text-slate-100">
                  {comparison.unprotectedError
                    ? "HALTED"
                    : `$${Math.round(comparison.unprotectedMaxBorrowUsd).toLocaleString("en-US")}`}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Healthy $30k Loan</div>
                <div
                  className={`text-sm font-bold ${
                    comparison.unprotectedLiquidatable ? "text-rose-400" : "text-slate-200"
                  }`}
                >
                  {comparison.unprotectedError
                    ? "HALTED"
                    : comparison.unprotectedLiquidatable
                    ? "LIQUIDATED!"
                    : "Not liquidated"}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Protocol / User Loss</div>
                <div
                  className={`text-sm font-bold ${
                    comparison.unprotectedLossUsd > 0 ? "text-rose-400" : "text-emerald-300"
                  }`}
                >
                  ${Math.round(comparison.unprotectedLossUsd).toLocaleString("en-US")}
                </div>
              </div>
            </div>
          </div>

          <div
            className={`rounded-lg border p-4 ${
              comparison.guardedLossUsd > 0
                ? "border-amber-500/40 bg-amber-950/20"
                : "border-emerald-500/30 bg-emerald-950/15"
            }`}
          >
            <div className="flex items-center justify-between">
              <span
                className={`inline-flex items-center gap-1.5 text-sm font-semibold ${
                  comparison.guardedLossUsd > 0 ? "text-amber-300" : "text-emerald-300"
                }`}
              >
                {comparison.guardedLossUsd > 0 ? (
                  <>
                    <AlertTriangle className="h-4 w-4" /> Guarded Vault — Threat Model Boundary!
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" /> Guarded Vault (`price_guard` SEP-40)
                  </>
                )}
              </span>
              <span className="font-mono text-xs text-slate-300">
                {comparison.guardedPriceUsd !== null
                  ? `$${comparison.guardedPriceUsd.toLocaleString("en-US")}`
                  : "FAIL-CLOSED"}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs font-mono">
              <div>
                <div className="text-slate-400">Max Borrow</div>
                <div className="text-sm font-bold text-slate-100">
                  {comparison.guardedMaxBorrowUsd !== null
                    ? `$${Math.round(comparison.guardedMaxBorrowUsd).toLocaleString("en-US")}`
                    : "BLOCKED"}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Healthy $30k Loan</div>
                <div className="text-sm font-bold text-emerald-300">
                  {comparison.guardedError ? "FAIL-CLOSED" : comparison.guardedLiquidatable ? "LIQUIDATED" : "SAFE"}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Protocol / User Loss</div>
                <div
                  className={`text-sm font-bold ${
                    comparison.guardedLossUsd > 0 ? "text-amber-300" : "text-emerald-300"
                  }`}
                >
                  ${Math.round(comparison.guardedLossUsd).toLocaleString("en-US")}
                </div>
              </div>
            </div>
            {comparison.guardedError && (
              <div className="mt-2 text-[11px] font-mono text-emerald-200">
                {comparison.guardedError}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Verified On-Chain Testnet Attack Ledger */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-semibold text-white">
              Verified Live Stellar Testnet Attack Proofs (`scripts/run_attacks_testnet.py`)
            </h3>
            <p className="text-xs text-slate-400 font-mono">
              Unprotected: {vaultUnprotectedId} · Guarded: {vaultGuardedId}
            </p>
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2 pr-3">Scenario</th>
                <th className="py-2 pr-3">Unprotected Vault</th>
                <th className="py-2 pr-3">Guarded Vault</th>
                <th className="py-2 pr-3">Per-Source Verdict</th>
                <th className="py-2">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {verifiedScenarios.map((sc) => (
                <tr key={sc.title} className="align-top">
                  <td className="py-2.5 pr-3 font-medium text-white">{sc.title}</td>
                  <td className="py-2.5 pr-3 font-mono">
                    {sc.unprotected.ok && sc.unprotected.tx ? (
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${sc.unprotected.tx}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-rose-400 hover:underline"
                      >
                        EXPLOITED ({sc.unprotected.tx.slice(0, 8)}…) <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-slate-400">BLOCKED</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 font-mono">
                    {sc.guarded.ok && sc.guarded.tx ? (
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${sc.guarded.tx}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-amber-300 hover:underline"
                      >
                        LIMIT ({sc.guarded.tx.slice(0, 8)}…) <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" /> BLOCKED
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-300">
                    {sc.inspect.reports
                      .map((r) => `${r.id}:${REJECT_LABELS[r.reason as RejectReason] ?? r.reason}`)
                      .join(" · ")}
                  </td>
                  <td className="py-2.5 text-slate-300">{sc.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
