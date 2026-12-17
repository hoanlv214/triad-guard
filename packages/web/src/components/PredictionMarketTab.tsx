import React, { useEffect, useMemo, useState } from "react";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Info,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { REJECT_LABELS, RejectReason } from "../lib/guardMath";
import {
  computePariMutuelPreview,
  deriveMarketPhase,
  formatCountdown,
  formatUsd,
  MarketStatus,
  shortAddr,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  type MarketSide,
  type OnChainMarket,
  type OnChainPosition,
} from "../lib/marketMath";
import {
  buildAndSubmitContractTx,
  type OnChainGuardReport,
} from "../lib/stellarClient";

export interface LabMarketResult {
  id: string;
  title: string;
  market_id: number;
  create_tx: string;
  bet_txs: string[];
  settle_tx?: string;
  void_tx?: string;
  claim_tx?: string;
  claim_txs?: string[];
  early_settle_err?: string;
  status: number;
  payout_xlm?: number;
  refund_xlm?: number | number[];
  settle_price_usd?: number;
}

interface Props {
  liveMarketContractId: string;
  labMarketContractId: string;
  priceGuardId: string;
  xlmSacId: string;
  marketCount: number;
  selectedMarketId: number;
  onSelectMarketId: (id: number) => void;
  market: OnChainMarket | null;
  position: OnChainPosition | null;
  btcReport: OnChainGuardReport | null;
  expiryReadiness: OnChainGuardReport | null;
  labResults: LabMarketResult[];
  walletAddress: string | null;
  onConnectWallet: () => Promise<void>;
  onSignTx: (txXdr: string) => Promise<string>;
  onRefreshMarket: () => Promise<void>;
  loading: boolean;
}

type InfoSubTab = "rules" | "proofs" | "contracts";
type TicketMode = "trade" | "settle";

const STATUS_BADGE: Record<number, { label: string; cls: string }> = {
  [MarketStatus.Open]: {
    label: "OPEN",
    cls: "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30",
  },
  [MarketStatus.SettledUp]: {
    label: "SETTLED UP",
    cls: "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30",
  },
  [MarketStatus.SettledDown]: {
    label: "SETTLED DOWN",
    cls: "bg-[#FF4D6A]/15 text-[#FF4D6A] border-[#FF4D6A]/30",
  },
  [MarketStatus.Voided]: {
    label: "VOIDED · 100% REFUND",
    cls: "bg-sky-500/15 text-sky-300 border-sky-400/30",
  },
};

const FEED_NAMES: Record<string, string> = {
  refl: "Reflector",
  reds: "RedStone",
  chnl: "Chainlink",
};

function CopyChip({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#181F2E] px-2.5 py-1 text-xs font-mono text-slate-300 hover:border-white/20 hover:text-white transition"
    >
      <span>{label}:</span>
      <span className="text-slate-100">{shortAddr(value, 6, 5)}</span>
      {copied ? <Check className="h-3 w-3 text-[#00E599]" /> : <Copy className="h-3 w-3 text-slate-400" />}
    </button>
  );
}

export const PredictionMarketTab: React.FC<Props> = ({
  liveMarketContractId,
  labMarketContractId,
  priceGuardId,
  xlmSacId,
  marketCount,
  selectedMarketId,
  onSelectMarketId,
  market,
  position,
  btcReport,
  expiryReadiness,
  labResults,
  walletAddress,
  onConnectWallet,
  onSignTx,
  onRefreshMarket,
  loading,
}) => {
  const [side, setSide] = useState<MarketSide>("Up");
  const [stakeInput, setStakeInput] = useState<string>("5");
  const [ticketMode, setTicketMode] = useState<TicketMode>("trade");
  const [subTab, setSubTab] = useState<InfoSubTab>("rules");
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));
  const [txBusy, setTxBusy] = useState(false);
  const [txMessage, setTxMessage] = useState<{ kind: "ok" | "err"; text: string; hash?: string } | null>(null);
  const [cliCopied, setCliCopied] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const stakeXlm = useMemo(() => {
    const parsed = Number(stakeInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [stakeInput]);

  const poolUp = market?.poolUpXlm ?? 5;
  const poolDown = market?.poolDownXlm ?? 5;
  const preview = useMemo(
    () => computePariMutuelPreview(poolUp, poolDown, side, stakeXlm),
    [poolUp, poolDown, side, stakeXlm],
  );

  const phase = useMemo(
    () =>
      market
        ? deriveMarketPhase(market, nowSec)
        : "OPEN",
    [market, nowSec],
  );

  const strikeUsd = market?.strikeUsd ?? 45_700;
  const spotUsd = btcReport?.ok ? btcReport.priceUsd : 0;
  const deltaUsd = spotUsd > 0 ? spotUsd - strikeUsd : 0;
  const deltaPct = spotUsd > 0 && strikeUsd > 0 ? (deltaUsd / strikeUsd) * 100 : 0;

  const marketIds = useMemo(() => {
    const count = Math.max(1, marketCount);
    return Array.from({ length: Math.min(count, 8) }, (_, i) => i + 1);
  }, [marketCount]);

  const phaseHeadline = useMemo(() => {
    if (!market) return { label: "Loading", ts: nowSec };
    if (phase === "OPEN") return { label: "Betting Closes In", ts: market.betting_close_ts };
    if (phase === "AWAITING_EXPIRY") return { label: "Expires In", ts: market.expiry_ts };
    if (phase === "SETTLING") {
      return { label: "Settlement Window Ends", ts: market.expiry_ts + market.settlement_window };
    }
    return { label: "Expiry (UTC)", ts: market.expiry_ts };
  }, [market, phase, nowSec]);

  const expiryUtcLabel = market
    ? new Date(market.expiry_ts * 1000).toISOString().slice(11, 16) + " UTC"
    : "13:40 UTC";

  // SVG Oracle Band Chart coordinates
  const bandGeometry = useMemo(() => {
    const reports = btcReport?.reports ?? [];
    const vals = [strikeUsd];
    if (btcReport?.ok && btcReport.priceUsd > 0) vals.push(btcReport.priceUsd);
    for (const r of reports) {
      if (r.priceUsd > 0) vals.push(r.priceUsd);
    }
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const padPrice = Math.max(strikeUsd * 0.024, (maxVal - minVal) * 0.38, 350);
    const yMin = minVal - padPrice;
    const yMax = maxVal + padPrice;
    const span = Math.max(1, yMax - yMin);

    const h = 210;
    const topPad = 24;
    const botPad = 30;
    const toY = (price: number) =>
      h - botPad - ((price - yMin) / span) * (h - topPad - botPad);

    const medianUsd = btcReport?.ok ? btcReport.priceUsd : strikeUsd;
    const bandHiY = toY(medianUsd * 1.02);
    const bandLoY = toY(medianUsd * 0.98);

    const xSlots = [165, 345, 525];
    const dots = reports.map((r, i) => ({
      ...r,
      label: FEED_NAMES[r.id] ?? r.id,
      x: xSlots[i] ?? 165 + i * 160,
      y: toY(r.priceUsd > 0 ? r.priceUsd : strikeUsd),
      accepted: r.reason === RejectReason.Accepted,
    }));

    return {
      strikeY: toY(strikeUsd),
      medianY: toY(medianUsd),
      bandTopY: Math.min(bandHiY, bandLoY),
      bandHeight: Math.max(8, Math.abs(bandLoY - bandHiY)),
      medianUsd,
      dots,
    };
  }, [btcReport, strikeUsd]);

  const cliBetCmd = useMemo(() => {
    const amt = Math.round(stakeXlm * 1e7);
    const sideNum = side === "Up" ? 1 : 2;
    const userArg = walletAddress ?? "<YOUR_STELLAR_ADDRESS>";
    return `stellar contract invoke --id ${liveMarketContractId} --source-account spike --network testnet -- bet --user ${userArg} --id ${market?.id ?? selectedMarketId} --side ${sideNum} --amount ${amt}`;
  }, [liveMarketContractId, market?.id, selectedMarketId, side, stakeXlm, walletAddress]);

  async function submitBet() {
    if (!walletAddress) {
      await onConnectWallet();
      return;
    }
    if (!market) return;
    if (stakeXlm < 1) {
      setTxMessage({ kind: "err", text: "Minimum bet is 1 XLM." });
      return;
    }
    setTxBusy(true);
    setTxMessage(null);
    try {
      const amountStroops = BigInt(Math.round(stakeXlm * 1e7));
      const res = await buildAndSubmitContractTx({
        contractId: liveMarketContractId,
        sourceAddress: walletAddress,
        method: "bet",
        args: [
          new Address(walletAddress).toScVal(),
          xdr.ScVal.scvU32(market.id),
          xdr.ScVal.scvU32(side === "Up" ? 1 : 2),
          nativeToScVal(amountStroops, { type: "i128" }),
        ],
        signTransaction: onSignTx,
      });
      setTxMessage({
        kind: "ok",
        text: `Placed ${stakeXlm} XLM on ${side.toUpperCase()} (${res.status})`,
        hash: res.hash,
      });
      await onRefreshMarket();
    } catch (err) {
      setTxMessage({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTxBusy(false);
    }
  }

  async function submitLifecycleAction(method: "settle" | "void_expired" | "claim") {
    if (!walletAddress) {
      await onConnectWallet();
      return;
    }
    if (!market) return;
    setTxBusy(true);
    setTxMessage(null);
    try {
      const args =
        method === "claim"
          ? [new Address(walletAddress).toScVal(), xdr.ScVal.scvU32(market.id)]
          : [xdr.ScVal.scvU32(market.id)];
      const res = await buildAndSubmitContractTx({
        contractId: liveMarketContractId,
        sourceAddress: walletAddress,
        method,
        args,
        signTransaction: onSignTx,
      });
      setTxMessage({
        kind: "ok",
        text: `${method} confirmed (${res.status})`,
        hash: res.hash,
      });
      await onRefreshMarket();
    } catch (err) {
      setTxMessage({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTxBusy(false);
    }
  }

  const badge = STATUS_BADGE[market?.status ?? MarketStatus.Open] ?? STATUS_BADGE[MarketStatus.Open];

  return (
    <div className="space-y-5">
      {/* Top Market Switcher Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#121722] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Live Markets
          </span>
          {marketIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectMarketId(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                selectedMarketId === id
                  ? "bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/35"
                  : "bg-[#181F2E] text-slate-300 border border-white/[0.06] hover:text-white"
              }`}
            >
              BTC/USD #{id}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span className="rounded-md bg-[#181F2E] px-2.5 py-1 font-mono text-[11px] text-slate-300 border border-white/[0.06]">
            Settlement: <span className="text-[#00E599]">guarded_price_since</span>
          </span>
          <span className="rounded-md bg-[#181F2E] px-2.5 py-1 font-mono text-[11px] text-slate-300 border border-white/[0.06]">
            Fee: <span className="text-white">0%</span>
          </span>
          <span className="rounded-md bg-[#181F2E] px-2.5 py-1 font-mono text-[11px] text-slate-300 border border-white/[0.06]">
            Stake: <span className="text-sky-300">Real XLM SAC</span>
          </span>
        </div>
      </div>

      {/* Main 2-Column Polymarket x Jupiter Grid */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* LEFT COLUMN: Hero, Probability Bar, Oracle Integrity Chart, Sub-Tabs */}
        <div className="space-y-5">
          {/* Market Hero Card */}
          <section className="glass-card rounded-2xl p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-500/10 text-lg font-extrabold text-amber-300">
                  ₿
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      BTC / USD · Pari-Mutuel Binary · Market #{market?.id ?? selectedMarketId}
                    </span>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-xl font-bold tracking-tight text-white sm:text-2xl">
                    Will BTC/USD settle above{" "}
                    <span className="font-mono text-[#00E599]">{formatUsd(strikeUsd)}</span> at{" "}
                    <span className="font-mono">{expiryUtcLabel}</span>?
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void onRefreshMarket()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#181F2E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-white/20 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                Sync RPC
              </button>
            </div>

            {/* 4-Stat Bar */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-4 sm:grid-cols-4">
              <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/70 px-3.5 py-2.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Guarded BTC Spot
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
                  {spotUsd > 0 ? formatUsd(spotUsd) : "—"}
                </div>
                <div
                  className={`text-[11px] font-mono tabular-nums ${
                    deltaUsd >= 0 ? "text-[#00E599]" : "text-[#FF4D6A]"
                  }`}
                >
                  {spotUsd > 0
                    ? `${deltaUsd >= 0 ? "+" : ""}${deltaUsd.toFixed(2)} (${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(2)}%) vs strike`
                    : "Fetching guard..."}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/70 px-3.5 py-2.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Strike Target
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-amber-300 tabular-nums">
                  {formatUsd(strikeUsd)}
                </div>
                <div className="text-[11px] text-slate-400">Strictly &gt; strike wins UP</div>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/70 px-3.5 py-2.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Total Liquidity
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
                  {(poolUp + poolDown).toFixed(2)} <span className="text-xs text-sky-300">XLM</span>
                </div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {poolUp.toFixed(1)} UP · {poolDown.toFixed(1)} DOWN
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]/70 px-3.5 py-2.5">
                <div className="flex items-center gap-1 text-[11px] uppercase tracking-wider text-slate-400">
                  <Clock className="h-3 w-3 text-sky-400" /> {phaseHeadline.label}
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-sky-300 tabular-nums">
                  {phase === "OPEN" || phase === "AWAITING_EXPIRY" || phase === "SETTLING"
                    ? formatCountdown(phaseHeadline.ts, nowSec)
                    : phase.replace("_", " ")}
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  Window: {(market?.settlement_window ?? 5400) / 60}m after expiry
                </div>
              </div>
            </div>

            {/* Tactile Split Probability Bar */}
            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-[#00E599]">
                  <TrendingUp className="h-3.5 w-3.5" />
                  UP (YES) · {preview.upPct.toFixed(1)}% · {poolUp.toFixed(2)} XLM
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#FF4D6A]">
                  {poolDown.toFixed(2)} XLM · {preview.downPct.toFixed(1)}% · DOWN (NO)
                  <TrendingDown className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#0B0E14] p-0.5 border border-white/[0.08]">
                <div
                  className="h-full rounded-l-full bg-gradient-to-r from-[#00C482] to-[#00E599] transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(96, preview.upPct))}%` }}
                />
                <div
                  className="h-full rounded-r-full bg-gradient-to-r from-[#FF4D6A] to-[#E03A56] transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(96, preview.downPct))}%` }}
                />
              </div>
            </div>
          </section>

          {/* Oracle Guard Price Band & Post-Expiry Quorum Readiness Chart */}
          <section className="glass-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  3-Oracle Consensus Band vs. Market Strike (±200 bps Guard Corridor)
                </h3>
                <p className="text-xs text-slate-400">
                  Live on-chain readings from <span className="font-mono text-slate-300">price_guard_live_v2</span>
                </p>
              </div>
              {btcReport && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    btcReport.ok
                      ? "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/30"
                      : "bg-[#FF4D6A]/15 text-[#FF4D6A] border-[#FF4D6A]/30"
                  }`}
                >
                  {btcReport.ok ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5" /> {btcReport.sources_used}/3 Quorum Valid
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5" /> Guard Halted (#{btcReport.error_code})
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="mt-3 overflow-x-auto">
              <svg viewBox="0 0 680 210" className="w-full min-w-[480px]">
                {/* ±200 bps Guard Corridor */}
                <rect
                  x="70"
                  y={bandGeometry.bandTopY}
                  width="540"
                  height={bandGeometry.bandHeight}
                  rx="6"
                  fill="rgba(0, 229, 153, 0.08)"
                  stroke="rgba(0, 229, 153, 0.22)"
                  strokeDasharray="4 4"
                />
                <text x="78" y={bandGeometry.bandTopY + 13} fill="#00E599" fontSize="10" fontFamily="monospace">
                  ±200 bps median corridor
                </text>

                {/* Guarded Median Line */}
                <line
                  x1="70"
                  y1={bandGeometry.medianY}
                  x2="610"
                  y2={bandGeometry.medianY}
                  stroke="#00E599"
                  strokeWidth="1.75"
                />
                <text x="10" y={bandGeometry.medianY + 4} fill="#00E599" fontSize="11" fontFamily="monospace">
                  Guard
                </text>

                {/* Strike Line */}
                <line
                  x1="70"
                  y1={bandGeometry.strikeY}
                  x2="610"
                  y2={bandGeometry.strikeY}
                  stroke="#F59E0B"
                  strokeWidth="1.5"
                  strokeDasharray="6 4"
                />
                <text x="618" y={bandGeometry.strikeY + 4} fill="#F59E0B" fontSize="11" fontFamily="monospace">
                  Strike
                </text>

                {/* Oracle Dots */}
                {bandGeometry.dots.map((d) => (
                  <g key={d.id}>
                    <line
                      x1={d.x}
                      y1={bandGeometry.medianY}
                      x2={d.x}
                      y2={d.y}
                      stroke={d.accepted ? "rgba(0, 229, 153, 0.45)" : "rgba(255, 77, 106, 0.6)"}
                      strokeWidth="1.5"
                    />
                    <circle
                      cx={d.x}
                      cy={d.y}
                      r="7"
                      fill={d.accepted ? "#00E599" : "#FF4D6A"}
                      stroke="#0B0E14"
                      strokeWidth="2.5"
                    />
                    <text
                      x={d.x}
                      y={d.y - 13}
                      textAnchor="middle"
                      fill="#F8FAFC"
                      fontSize="11"
                      fontWeight="600"
                    >
                      {d.label} ({formatUsd(d.priceUsd)})
                    </text>
                    <text
                      x={d.x}
                      y={d.y + 20}
                      textAnchor="middle"
                      fill={d.accepted ? "#94A3B8" : "#FF6B84"}
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      {d.age}s · {d.deviation_bps}bps · {d.accepted ? "OK" : `#${d.reason}`}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            {/* Post-expiry guarded_price_since readiness */}
            {expiryReadiness && (
              <div className="mt-3 rounded-xl border border-white/[0.06] bg-[#0B0E14]/80 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-200">
                    Post-Expiry Settlement Gate{" "}
                    <span className="font-mono text-slate-400">
                      (guarded_price_since(&quot;BTC&quot;, {market?.expiry_ts ?? 0}))
                    </span>
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      expiryReadiness.ok ? "text-[#00E599]" : "text-amber-300"
                    }`}
                  >
                    {expiryReadiness.ok
                      ? `SETTLE READY (${expiryReadiness.sources_used} post-expiry feeds)`
                      : `WAITING FOR QUORUM (${expiryReadiness.sources_used}/2 post-expiry)`}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {expiryReadiness.reports.map((r) => {
                    const ok = r.reason === RejectReason.Accepted;
                    return (
                      <span
                        key={r.id}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-mono ${
                          ok
                            ? "border-[#00E599]/30 bg-[#00E599]/10 text-[#00E599]"
                            : "border-white/[0.08] bg-[#181F2E] text-slate-300"
                        }`}
                      >
                        {FEED_NAMES[r.id] ?? r.id}: {ok ? "ts >= expiry ✓" : REJECT_LABELS[r.reason as RejectReason] ?? `#${r.reason}`}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Bottom Sub-Tabs: Rules | M1-M5 Proofs | Contracts */}
          <section className="glass-card rounded-2xl p-5">
            <div className="flex flex-wrap gap-1.5 border-b border-white/[0.06] pb-3">
              {(
                [
                  ["rules", "Resolution & Guard Rules"],
                  ["proofs", `M1–M5 Testnet Proofs (${labResults.length})`],
                  ["contracts", "Contract Specs"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSubTab(k)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    subTab === k
                      ? "bg-[#181F2E] text-white border border-white/15"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {subTab === "rules" && (
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-300">
                <p>
                  <strong className="text-white">Pari-Mutuel Settlement:</strong> Both UP and DOWN stakes are escrowed in real native Testnet XLM (<span className="font-mono text-sky-300">XLM SAC</span>). Winners share the combined pool proportionally with <strong className="text-[#00E599]">0% protocol fee</strong>; the final claimer sweeps rounding dust so 0 stroops remain locked.
                </p>
                <p>
                  <strong className="text-white">Oracle Guard Enforcement:</strong> Calling <span className="font-mono text-[#00E599]">settle(id)</span> invokes <span className="font-mono">price_guard.guarded_price_since(asset, market.expiry_ts)</span> reading <span className="font-mono">expiry_ts</span> strictly from contract storage (never user input). Pre-expiry feeds are rejected with <span className="font-mono text-amber-300">#8 PreMinTimestamp</span>; if fewer than 2 fresh feeds converge within <span className="font-mono">200 bps</span> before the settlement window closes, <span className="font-mono text-sky-300">void_expired(id)</span> refunds 100% of stakes.
                </p>
                <div className="rounded-xl border border-amber-400/20 bg-amber-500/5 p-3 text-amber-200/90">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                    <Info className="h-3.5 w-3.5" /> Honest Settlement Constraints
                  </div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-amber-100/80">
                    <li>
                      Chainlink updates on 0.5% moves / 24h heartbeat, so live post-expiry quorum (<span className="font-mono">min_sources=2</span>) practically depends on Reflector + RedStone (up to <span className="font-mono">200 bps</span> spread tolerance).
                    </li>
                    <li>
                      Reflector timestamps quantize to 300s intervals; valid settlement can trail expiry by up to ~5 minutes, and tie (<span className="font-mono">settle_price == strike</span>) or empty winning pool cleanly voids and refunds 100%.
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {subTab === "proofs" && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 pr-3">Scenario</th>
                      <th className="py-2 pr-3">Outcome</th>
                      <th className="py-2 text-right">Stellar Expert Proof</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {labResults.map((r) => {
                      const st = STATUS_BADGE[r.status] ?? STATUS_BADGE[MarketStatus.Open];
                      const tx = r.settle_tx || r.void_tx || r.create_tx;
                      const claim = r.claim_tx || r.claim_txs?.[0];
                      return (
                        <tr key={r.id} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 pr-3 font-mono font-semibold text-white">
                            {r.id} <span className="text-slate-500">#{r.market_id}</span>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-300">
                            <div>{r.title}</div>
                            {r.early_settle_err && (
                              <div className="mt-0.5 font-mono text-[10px] text-amber-300">
                                1st settle reverted: {r.early_settle_err}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-mono">
                            <div className="flex justify-end gap-2">
                              {tx && (
                                <a
                                  href={stellarExpertTxUrl(tx)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                                >
                                  Settle/Void <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              {claim && (
                                <a
                                  href={stellarExpertTxUrl(claim)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[#00E599] hover:opacity-80"
                                >
                                  Claim <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {subTab === "contracts" && (
              <div className="mt-4 flex flex-wrap gap-2.5">
                <CopyChip label="binary_market_live_v2" value={liveMarketContractId} />
                <CopyChip label="binary_market_lab_v2" value={labMarketContractId} />
                <CopyChip label="price_guard_live_v2" value={priceGuardId} />
                <CopyChip label="XLM SAC" value={xlmSacId} />
                <a
                  href={stellarExpertContractUrl(liveMarketContractId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/25 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-300 hover:bg-sky-500/20"
                >
                  Explore Live Contract <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}
          </section>
        </div>

        {/* RIGHT STICKY COLUMN: Jupiter / Polymarket Order Ticket */}
        <aside className="glass-card rounded-2xl p-5 lg:sticky lg:top-20">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#0B0E14] p-1">
            <button
              type="button"
              onClick={() => setTicketMode("trade")}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                ticketMode === "trade" ? "bg-[#181F2E] text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              Trade
            </button>
            <button
              type="button"
              onClick={() => setTicketMode("settle")}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                ticketMode === "settle" ? "bg-[#181F2E] text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              Settle &amp; Claim
            </button>
          </div>

          {ticketMode === "trade" ? (
            <div className="mt-4 space-y-4">
              {/* Side Selector Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSide("Up")}
                  className={`rounded-xl border p-3 text-left transition ${
                    side === "Up"
                      ? "border-[#00E599]/60 bg-[#00E599]/12 shadow-[0_0_20px_-6px_rgba(0,229,153,0.45)]"
                      : "border-white/[0.08] bg-[#0B0E14]/70 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#00E599]">UP (YES)</span>
                    <TrendingUp className="h-3.5 w-3.5 text-[#00E599]" />
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold text-white tabular-nums">
                    {preview.upPct.toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {poolUp.toFixed(1)} XLM staked
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSide("Down")}
                  className={`rounded-xl border p-3 text-left transition ${
                    side === "Down"
                      ? "border-[#FF4D6A]/60 bg-[#FF4D6A]/12 shadow-[0_0_20px_-6px_rgba(255,77,106,0.45)]"
                      : "border-white/[0.08] bg-[#0B0E14]/70 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#FF4D6A]">DOWN (NO)</span>
                    <TrendingDown className="h-3.5 w-3.5 text-[#FF4D6A]" />
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold text-white tabular-nums">
                    {preview.downPct.toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {poolDown.toFixed(1)} XLM staked
                  </div>
                </button>
              </div>

              {/* Stake Input */}
              <div>
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Stake Amount</span>
                  <span className="font-mono text-[11px]">Min 1 XLM</span>
                </div>
                <div className="mt-1.5 flex items-center rounded-xl border border-white/[0.1] bg-[#0B0E14] px-3.5 py-2.5 focus-within:border-[#00E599]/50">
                  <input
                    type="number"
                    min="1"
                    step="0.5"
                    aria-label="Stake Amount (XLM)"
                    value={stakeInput}
                    onChange={(e) => setStakeInput(e.target.value)}
                    className="w-full bg-transparent font-mono text-lg font-bold text-white outline-none tabular-nums"
                  />
                  <span className="ml-2 rounded-md bg-[#181F2E] px-2 py-0.5 font-mono text-xs font-semibold text-sky-300">
                    XLM
                  </span>
                </div>

                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {["1", "5", "10", "25"].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStakeInput(preset)}
                      className={`rounded-lg border py-1 text-xs font-mono transition ${
                        stakeInput === preset
                          ? "border-white/25 bg-[#181F2E] text-white"
                          : "border-white/[0.06] bg-[#0B0E14] text-slate-400 hover:text-white"
                      }`}
                    >
                      {preset} XLM
                    </button>
                  ))}
                </div>
              </div>

              {/* Payout Preview Breakdown */}
              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#0B0E14]/80 p-3.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Est. Multiplier</span>
                  <span className="font-mono font-semibold text-white tabular-nums">
                    {preview.multiplier.toFixed(2)}x
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Est. Payout if {side.toUpperCase()}</span>
                  <span className="font-mono font-bold text-[#00E599] tabular-nums">
                    {preview.estPayoutXlm.toFixed(2)} XLM
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Est. Net Profit</span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    +{preview.estProfitXlm.toFixed(2)} XLM
                  </span>
                </div>
                <div className="flex justify-between border-t border-white/[0.06] pt-2 text-[11px]">
                  <span className="text-slate-400">Oracle Rejection Protection</span>
                  <span className="font-medium text-sky-300">100% Voided Refund</span>
                </div>
              </div>

              {/* Primary CTA */}
              <button
                type="button"
                disabled={txBusy || (phase !== "OPEN" && Boolean(walletAddress))}
                onClick={() => void submitBet()}
                className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition ${
                  !walletAddress
                    ? "bg-sky-400 text-slate-950 hover:bg-sky-300"
                    : side === "Up"
                      ? "bg-[#00E599] text-slate-950 hover:bg-[#1FF0A8] disabled:opacity-45"
                      : "bg-[#FF4D6A] text-white hover:bg-[#FF6B84] disabled:opacity-45"
                }`}
              >
                <Wallet className="h-4 w-4" />
                {!walletAddress
                  ? "Connect Freighter to Trade"
                  : txBusy
                    ? "Submitting to Stellar Testnet..."
                    : phase !== "OPEN"
                      ? `Betting Closed (${phase})`
                      : `Bet ${side.toUpperCase()} · ${stakeXlm} XLM`}
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-3.5 text-xs">
              <div className="rounded-xl border border-white/[0.07] bg-[#0B0E14]/80 p-3.5 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Your On-Chain Position
                </div>
                {walletAddress && position ? (
                  <div className="space-y-1.5 font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-400">UP Stake</span>
                      <span className="text-[#00E599]">{position.upXlm.toFixed(4)} XLM</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">DOWN Stake</span>
                      <span className="text-[#FF4D6A]">{position.downXlm.toFixed(4)} XLM</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Claimed</span>
                      <span className="text-white">{position.claimed ? "Yes" : "No"}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-400">Connect Freighter to inspect your wallet stake.</p>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={txBusy || (Boolean(walletAddress) && phase !== "SETTLING")}
                  onClick={() => void submitLifecycleAction("settle")}
                  className="w-full rounded-xl bg-[#00E599] py-2.5 text-xs font-bold text-slate-950 hover:bg-[#1FF0A8] disabled:opacity-40"
                >
                  Settle via guarded_price_since
                </button>
                <button
                  type="button"
                  disabled={txBusy || (Boolean(walletAddress) && phase !== "VOIDABLE")}
                  onClick={() => void submitLifecycleAction("void_expired")}
                  className="w-full rounded-xl border border-sky-400/35 bg-sky-500/15 py-2.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
                >
                  Void Expired Window (Enable 100% Refund)
                </button>
                <button
                  type="button"
                  disabled={
                    txBusy ||
                    (Boolean(walletAddress) &&
                      phase !== "SETTLED_UP" &&
                      phase !== "SETTLED_DOWN" &&
                      phase !== "VOIDED")
                  }
                  onClick={() => void submitLifecycleAction("claim")}
                  className="w-full rounded-xl border border-white/15 bg-[#181F2E] py-2.5 text-xs font-bold text-white hover:border-white/30 disabled:opacity-40"
                >
                  Claim Payout / Refund
                </button>
              </div>
            </div>
          )}

          {/* Tx Status Banner */}
          {txMessage && (
            <div
              className={`mt-3 rounded-xl border p-3 text-xs ${
                txMessage.kind === "ok"
                  ? "border-[#00E599]/35 bg-[#00E599]/10 text-[#00E599]"
                  : "border-[#FF4D6A]/35 bg-[#FF4D6A]/10 text-[#FF6B84]"
              }`}
            >
              <div>{txMessage.text}</div>
              {txMessage.hash && (
                <a
                  href={stellarExpertTxUrl(txMessage.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono underline"
                >
                  View Tx on Stellar Expert <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}

          {/* Judge CLI Fallback */}
          <details className="mt-4 rounded-xl border border-white/[0.06] bg-[#0B0E14]/70 px-3 py-2 text-xs text-slate-400">
            <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-300 select-none">
              <Terminal className="h-3.5 w-3.5 text-sky-400" /> Stellar CLI Command (No Extension Needed)
            </summary>
            <div className="mt-2 space-y-2">
              <pre className="overflow-x-auto rounded-lg bg-black/50 p-2 font-mono text-[10px] text-slate-300">
                {cliBetCmd}
              </pre>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(cliBetCmd);
                  setCliCopied(true);
                  setTimeout(() => setCliCopied(false), 1500);
                }}
                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
              >
                {cliCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {cliCopied ? "Copied!" : "Copy CLI command"}
              </button>
            </div>
          </details>
        </aside>
      </div>
    </div>
  );
};
