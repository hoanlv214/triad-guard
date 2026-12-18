import React, { useEffect, useMemo, useState } from "react";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  FlaskConical,
  Lock,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { formatContractError, summarizeGuardBlocker } from "../lib/marketErrors";
import {
  buildAssetPriceSeries,
  computePariMutuelPreview,
  deriveMarketPhase,
  formatCents,
  formatCountdown,
  formatSignedDeltaUsd,
  formatUsd,
  MarketStatus,
  shortAddr,
  slicePointsByWindow,
  sortLiveMarkets,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  type MarketSide,
  type OnChainMarket,
  type OnChainPosition,
} from "../lib/marketMath";
import {
  buildFinalizedChartSeries,
  computeFinalizedRoundWindow,
  fetchLiveMarketCandles,
  type LiveCandlePoint,
  type LiveFeedResult,
  type LiveFeedSource,
} from "../lib/livePriceFeed";
import { classifyMarketSchedule } from "../lib/marketSchedule";
import {
  formatDateTimeWithZone,
  formatHhMmWithZone,
  type TimeZoneMode,
} from "../lib/timeFormat";
import {
  buildAndSubmitContractTx,
  type OnChainGuardReport,
  type Sep40Quote,
} from "../lib/stellarClient";
import { AssetIcon, XlmIcon } from "./BrandIcons";
import { MarketPriceChart, type ChartTimeframe } from "./MarketPriceChart";
import { MarketViewSkeleton, SkeletonBlock } from "./Skeletons";
import { TimezoneSelector } from "./TimezoneSelector";
import type { TelemetryRecord } from "./TelemetryTab";

export interface LabResultV3 {
  id: string;
  title: string;
  market_id: number;
  create_tx: string;
  bet_txs: string[];
  lock_strike_tx?: string;
  settle_tx?: string;
  void_tx?: string;
  claim_tx?: string;
  claim_txs?: string[];
  status: number;
  strike_usd?: number;
  settle_price_usd?: number;
  payout_xlm?: number;
  refund_xlm?: number | number[];
}

export interface MarketMetaV3 {
  label?: string;
  slug?: string;
  create_tx?: string;
  bet_up_tx?: string;
  bet_down_tx?: string;
}

interface Props {
  marketMode: "live" | "lab";
  onChangeMarketMode: (mode: "live" | "lab") => void;
  activeContractId: string;
  liveMarketContractId: string;
  labMarketContractId: string;
  priceGuardId: string;
  labGuardId: string;
  xlmSacId: string;
  markets: OnChainMarket[];
  selectedMarketId: number;
  onSelectMarketId: (id: number) => void;
  market: OnChainMarket | null;
  position: OnChainPosition | null;
  guardReport: OnChainGuardReport | null;
  quorumReadiness: OnChainGuardReport | null;
  labResults: LabResultV3[];
  marketMetaById?: Record<number, MarketMetaV3>;
  walletAddress: string | null;
  walletProviderName?: string | null;
  walletXlmBalance?: number | null;
  onConnectWallet: () => void;
  onSignTx: (txXdr: string) => Promise<string>;
  onRefreshMarket: () => Promise<void>;
  loading: boolean;
  telemetry?: TelemetryRecord[];
  onChainHistory?: Sep40Quote[];
  xlmUsd?: number;
  onNavigateTab?: (tab: "market" | "guard" | "attacks" | "calibration") => void;
  timeZoneMode: TimeZoneMode;
  onChangeTimeZoneMode: (mode: TimeZoneMode) => void;
}

type TicketMode = "bet" | "lifecycle";
type DockTab = "proofs" | "threat" | "position" | "contracts";

const STATUS_BADGE: Record<number, { label: string; cls: string }> = {
  [MarketStatus.Open]: {
    label: "Open",
    cls: "bg-[#ACF47D]/12 text-[#ACF47D] border-[#ACF47D]/30",
  },
  [MarketStatus.Locked]: {
    label: "Live",
    cls: "bg-[#00BEF0]/12 text-[#00BEF0] border-[#00BEF0]/30",
  },
  [MarketStatus.SettledUp]: {
    label: "Up won",
    cls: "bg-[#ACF47D]/12 text-[#ACF47D] border-[#ACF47D]/30",
  },
  [MarketStatus.SettledDown]: {
    label: "Down won",
    cls: "bg-[#00BEF0]/12 text-[#00BEF0] border-[#00BEF0]/30",
  },
  [MarketStatus.Voided]: {
    label: "Refunded",
    cls: "bg-amber-500/12 text-amber-300 border-amber-400/30",
  },
};

const PHASE_LABEL: Record<string, string> = {
  OPEN: "Open",
  AWAITING_STRIKE: "Locking price",
  VOIDABLE_UNLOCKED: "Refund ready",
  LOCKED: "Live",
  AWAITING_SETTLE: "Settling",
  VOIDABLE_UNSETTLED: "Refund ready",
  SETTLED_UP: "Up won",
  SETTLED_DOWN: "Down won",
  VOIDED: "Refunded",
};

const TIMEFRAME_SEC: Record<ChartTimeframe, number> = {
  "15M": 900,
  "30M": 1800,
  "1H": 3600,
  "3H": 10800,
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
      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#151C26] px-3.5 py-2.5 text-xs font-mono text-[#909AA4] hover:border-white/20 hover:text-white transition"
    >
      <div className="min-w-0 text-left">
        <div className="text-[10px] uppercase tracking-wider text-[#64707D]">{label}</div>
        <div className="mt-0.5 truncate text-xs text-[#F4F7FA]">{shortAddr(value, 8, 6)}</div>
      </div>
      {copied ? (
        <Check className="h-3.5 w-3.5 shrink-0 text-[#ACF47D]" />
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0 text-[#64707D]" />
      )}
    </button>
  );
}

export const PredictionMarketTab: React.FC<Props> = ({
  marketMode,
  onChangeMarketMode,
  activeContractId,
  liveMarketContractId,
  labMarketContractId,
  priceGuardId,
  labGuardId,
  xlmSacId,
  markets,
  selectedMarketId,
  onSelectMarketId,
  market,
  position,
  guardReport,
  quorumReadiness,
  labResults,
  marketMetaById = {},
  walletAddress,
  walletProviderName,
  walletXlmBalance = null,
  onConnectWallet,
  onSignTx,
  onRefreshMarket,
  loading,
  telemetry = [],
  onChainHistory = [],
  xlmUsd,
  onNavigateTab,
  timeZoneMode,
  onChangeTimeZoneMode,
}) => {
  const [side, setSide] = useState<MarketSide>("Up");
  const [stakeInput, setStakeInput] = useState<string>("5");
  const [ticketMode, setTicketMode] = useState<TicketMode>("bet");
  const [unitMode, setUnitMode] = useState<"cents" | "pct">("cents");
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("1H");
  const [oddsExpanded, setOddsExpanded] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>("proofs");
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));
  const [liveFeed, setLiveFeed] = useState<{
    cacheKey: string;
    result: LiveFeedResult;
  } | null>(null);
  const [txBusy, setTxBusy] = useState(false);
  const [txMessage, setTxMessage] = useState<{
    kind: "ok" | "err";
    text: string;
    detail?: string;
    raw?: string;
    hash?: string;
  } | null>(null);
  const [cliCopied, setCliCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const formatDateTime = (ts: number) => formatDateTimeWithZone(ts, timeZoneMode);

  useEffect(() => {
    setTxMessage(null);
  }, [selectedMarketId, marketMode]);

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const activeAsset = (market?.asset ?? "BTC").toUpperCase();
  const displayAsset = activeAsset.startsWith("XLM") ? "XLM" : "BTC";
  const assetName = displayAsset === "XLM" ? "Stellar Lumens (XLM)" : "Bitcoin (BTC)";
  const schedule = useMemo(
    () => (market ? classifyMarketSchedule(market, timeZoneMode) : null),
    [market, timeZoneMode],
  );
  const displayedMarkets = useMemo(
    () => (marketMode === "live" ? sortLiveMarkets(markets) : markets),
    [marketMode, markets],
  );

  const isFinalized = Boolean(
    market &&
      (market.status === MarketStatus.SettledUp ||
        market.status === MarketStatus.SettledDown ||
        market.status === MarketStatus.Voided),
  );
  const historicalWindow = useMemo(
    () =>
      market && marketMode === "live" && isFinalized
        ? computeFinalizedRoundWindow(market)
        : null,
    [market, marketMode, isFinalized],
  );
  const feedCacheKey =
    isFinalized && market
      ? `${marketMode}:${market.id}:${market.status}:${market.settle_ts}`
      : `live:${displayAsset}`;

  // Fetch historical candles once for finalized live rounds, or live 1m candles every 15s for active rounds
  useEffect(() => {
    let cancelled = false;
    const assetKey = displayAsset as "BTC" | "XLM";

    if (isFinalized) {
      if (!historicalWindow) return;
      const loadHistorical = async () => {
        const result = await fetchLiveMarketCandles(assetKey, historicalWindow);
        if (!cancelled && result) {
          setLiveFeed({ cacheKey: feedCacheKey, result });
        }
      };
      void loadHistorical();
      return () => {
        cancelled = true;
      };
    }

    const loadCandles = async () => {
      const result = await fetchLiveMarketCandles(assetKey);
      if (!cancelled && result) {
        setLiveFeed({ cacheKey: feedCacheKey, result });
      }
    };

    void loadCandles();
    const timer = setInterval(() => {
      void loadCandles();
    }, 15_000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [displayAsset, isFinalized, historicalWindow, feedCacheKey]);

  const stakeXlm = useMemo(() => {
    const parsed = Number(stakeInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [stakeInput]);

  const poolUp = market?.poolUpXlm ?? 0;
  const poolDown = market?.poolDownXlm ?? 0;
  const totalPool = poolUp + poolDown;

  const preview = useMemo(
    () => computePariMutuelPreview(poolUp, poolDown, side, stakeXlm),
    [poolUp, poolDown, side, stakeXlm],
  );

  const phase = useMemo(
    () => (market ? deriveMarketPhase(market, nowSec) : "OPEN"),
    [market, nowSec],
  );

  const liveGuardSummary = useMemo(
    () => summarizeGuardBlocker(guardReport, "live"),
    [guardReport],
  );

  const quorumContext: "lock" | "settle" =
    phase === "AWAITING_SETTLE" || phase === "LOCKED" ? "settle" : "lock";
  const quorumDeadlineTs =
    phase === "AWAITING_SETTLE" ? (market?.settle_deadline ?? 0) : (market?.lock_deadline ?? 0);
  const quorumDeadlineLabel =
    quorumDeadlineTs > 0 ? formatDateTime(quorumDeadlineTs) : undefined;
  const quorumSummary = useMemo(
    () => summarizeGuardBlocker(quorumReadiness, quorumContext, quorumDeadlineLabel),
    [quorumReadiness, quorumContext, quorumDeadlineLabel],
  );
  const isQuorumGatedPhase = phase === "AWAITING_STRIKE" || phase === "AWAITING_SETTLE";
  const quorumBlocked = isQuorumGatedPhase && quorumReadiness !== null && !quorumReadiness.ok;
  const quorumChecking = isQuorumGatedPhase && quorumReadiness === null && loading;

  const strikeUsd = market?.strikeUsd ?? 0;
  const hasStrike = strikeUsd > 0;
  const settledUsd = market?.settlePriceUsd && market.settlePriceUsd > 0 ? market.settlePriceUsd : 0;
  const spotUsd = guardReport?.ok ? guardReport.priceUsd : 0;
  const compareUsd = settledUsd > 0 ? settledUsd : spotUsd;
  const deltaUsd = hasStrike && compareUsd > 0 ? compareUsd - strikeUsd : 0;
  const deltaPct = hasStrike && compareUsd > 0 ? (deltaUsd / strikeUsd) * 100 : 0;

  const phaseHeadline = useMemo(() => {
    if (!market) return { label: "Loading", ts: nowSec };
    if (phase === "OPEN") return { label: "Closes In", ts: market.betting_close_ts };
    if (phase === "AWAITING_STRIKE") return { label: "Lock Window", ts: market.lock_deadline };
    if (phase === "LOCKED") return { label: "Ends In", ts: market.expiry_ts };
    if (phase === "AWAITING_SETTLE") return { label: "Settle Window", ts: market.settle_deadline };
    return { label: "Status", ts: nowSec };
  }, [market, phase, nowSec]);

  const { chartSeries, feedSource } = useMemo<{
    chartSeries: LiveCandlePoint[];
    feedSource: LiveFeedSource;
  }>(() => {
    const activeFeed =
      liveFeed && liveFeed.cacheKey === feedCacheKey ? liveFeed.result : null;

    if (isFinalized && market) {
      const built = buildFinalizedChartSeries(
        activeFeed?.points ?? [],
        market,
        marketMode === "lab",
      );
      return {
        chartSeries: built.points,
        feedSource: built.usedSynthetic
          ? "reflector"
          : (activeFeed?.source ?? "reflector"),
      };
    }

    const winSec = TIMEFRAME_SEC[timeframe];
    if (activeFeed && activeFeed.points.length >= 2) {
      return {
        chartSeries: slicePointsByWindow(activeFeed.points, winSec),
        feedSource: activeFeed.source,
      };
    }

    if (onChainHistory && onChainHistory.length >= 2) {
      const pts: LiveCandlePoint[] = onChainHistory.map((q) => ({
        ts: q.timestamp,
        priceUsd: q.priceUsd,
      }));
      if (guardReport?.ok && guardReport.priceUsd > 0) {
        const lastTs = pts[pts.length - 1]?.ts ?? 0;
        pts.push({
          ts: Math.max(nowSec, lastTs + 1),
          priceUsd: guardReport.priceUsd,
          isLive: true,
        });
      }
      return {
        chartSeries: slicePointsByWindow(pts, winSec),
        feedSource: "reflector",
      };
    }

    const fallback = buildAssetPriceSeries(
      telemetry,
      displayAsset as "BTC" | "ETH" | "XLM",
      guardReport,
      winSec,
      nowSec,
    );
    return {
      chartSeries: fallback.map((p) => ({
        ts: p.ts,
        priceUsd: p.medianUsd,
        isLive: p.isLive,
      })),
      feedSource: "telemetry",
    };
  }, [
    liveFeed,
    feedCacheKey,
    isFinalized,
    market,
    marketMode,
    onChainHistory,
    telemetry,
    displayAsset,
    guardReport,
    timeframe,
    nowSec,
  ]);

  const depthBars = useMemo(() => {
    const totalBars = 36;
    const splitIdx = Math.max(
      2,
      Math.min(totalBars - 2, Math.round((preview.upPct / 100) * totalBars)),
    );
    return Array.from({ length: totalBars }, (_, idx) => {
      const isUp = idx < splitIdx;
      const distFromSplit = isUp ? splitIdx - idx : idx - splitIdx + 1;
      const maxDist = isUp ? splitIdx : totalBars - splitIdx;
      const norm = maxDist > 0 ? distFromSplit / maxDist : 0.5;
      const weight = isUp ? Math.max(1, poolUp) : Math.max(1, poolDown);
      const scale = Math.min(1, 0.35 + (weight / Math.max(1, poolUp + poolDown)) * 0.9);
      const heightPct = Math.round(Math.max(18, Math.min(96, (22 + norm * 74) * scale)));
      return { idx, isUp, heightPct };
    });
  }, [preview.upPct, poolUp, poolDown]);

  const cliCmd = useMemo(() => {
    const mid = market?.id ?? selectedMarketId;
    const userArg = walletAddress ?? "<YOUR_STELLAR_ADDRESS>";
    if (ticketMode === "lifecycle") {
      if (phase === "AWAITING_STRIKE") {
        return `stellar contract invoke --id ${activeContractId} --source-account spike --network testnet -- lock_strike --id ${mid}`;
      }
      if (phase === "VOIDABLE_UNLOCKED") {
        return `stellar contract invoke --id ${activeContractId} --source-account spike --network testnet -- void_unlocked --id ${mid}`;
      }
      if (phase === "VOIDABLE_UNSETTLED") {
        return `stellar contract invoke --id ${activeContractId} --source-account spike --network testnet -- void_unsettled --id ${mid}`;
      }
      if (phase === "SETTLED_UP" || phase === "SETTLED_DOWN" || phase === "VOIDED") {
        return `stellar contract invoke --id ${activeContractId} --source-account spike --network testnet -- claim --user ${userArg} --id ${mid}`;
      }
      return `stellar contract invoke --id ${activeContractId} --source-account spike --network testnet -- settle --id ${mid}`;
    }
    const amt = Math.round(stakeXlm * 1e7);
    const sideNum = side === "Up" ? 1 : 2;
    return `stellar contract invoke --id ${activeContractId} --source-account spike --network testnet -- bet --user ${userArg} --id ${mid} --side ${sideNum} --amount ${amt}`;
  }, [activeContractId, market?.id, phase, selectedMarketId, side, stakeXlm, ticketMode, walletAddress]);

  async function submitBet() {
    if (!walletAddress) {
      onConnectWallet();
      return;
    }
    if (!market) return;
    if (stakeXlm < 1) {
      setTxMessage({ kind: "err", text: "Minimum bet is 1.00 XLM." });
      return;
    }
    if (walletXlmBalance !== null && stakeXlm > walletXlmBalance) {
      setTxMessage({
        kind: "err",
        text: `Insufficient balance (${walletXlmBalance.toFixed(2)} XLM available).`,
      });
      return;
    }
    setTxBusy(true);
    setTxMessage(null);
    try {
      const amountStroops = BigInt(Math.round(stakeXlm * 1e7));
      const res = await buildAndSubmitContractTx({
        contractId: activeContractId,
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
        text: `Predicted ${stakeXlm} XLM on ${side} (${res.status})`,
        hash: res.hash,
      });
      await onRefreshMarket();
    } catch (err) {
      const decoded = formatContractError(err, { method: "bet" });
      setTxMessage({
        kind: "err",
        text: decoded.title,
        detail: decoded.detail,
        raw: decoded.raw,
      });
    } finally {
      setTxBusy(false);
    }
  }

  async function submitLifecycleAction(
    method: "lock_strike" | "settle" | "void_unlocked" | "void_unsettled" | "claim",
  ) {
    if (!walletAddress) {
      onConnectWallet();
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
        contractId: activeContractId,
        sourceAddress: walletAddress,
        method,
        args,
        signTransaction: onSignTx,
      });
      setTxMessage({
        kind: "ok",
        text: `Transaction confirmed (${res.status})`,
        hash: res.hash,
      });
      await onRefreshMarket();
    } catch (err) {
      const decoded = formatContractError(err, {
        method,
        quorumReport: quorumReadiness,
        deadlineLabel: quorumDeadlineLabel,
      });
      setTxMessage({
        kind: "err",
        text: decoded.title,
        detail: decoded.detail,
        raw: decoded.raw,
      });
    } finally {
      setTxBusy(false);
    }
  }

  const badge = STATUS_BADGE[market?.status ?? MarketStatus.Open] ?? STATUS_BADGE[MarketStatus.Open];
  const stakeUsdApprox = xlmUsd && xlmUsd > 0 && stakeXlm > 0 ? stakeXlm * xlmUsd : null;
  const isCountingPhase =
    phase === "OPEN" ||
    phase === "AWAITING_STRIKE" ||
    phase === "LOCKED" ||
    phase === "AWAITING_SETTLE";
  const activeMeta = market ? marketMetaById[market.id] : undefined;
  void activeMeta;

  if (!market) {
    return <MarketViewSkeleton />;
  }

  const primaryLifecycleAction: {
    method: "lock_strike" | "settle" | "void_unlocked" | "void_unsettled" | "claim";
    label: string;
    cls: string;
  } | null =
    phase === "AWAITING_STRIKE"
      ? { method: "lock_strike", label: "Lock Target Price", cls: "bg-[#ACF47D] text-[#090B0F]" }
      : phase === "VOIDABLE_UNLOCKED"
        ? { method: "void_unlocked", label: "Trigger 100% Refund", cls: "border border-amber-400/40 bg-amber-500/15 text-amber-300" }
        : phase === "AWAITING_SETTLE"
          ? { method: "settle", label: "Settle Round", cls: "bg-[#00BEF0] text-[#090B0F]" }
          : phase === "VOIDABLE_UNSETTLED"
            ? { method: "void_unsettled", label: "Trigger 100% Refund", cls: "border border-amber-400/40 bg-amber-500/15 text-amber-300" }
            : phase === "SETTLED_UP" || phase === "SETTLED_DOWN"
              ? { method: "claim", label: "Claim Winnings", cls: "bg-[#ACF47D] text-[#090B0F]" }
              : phase === "VOIDED"
                ? { method: "claim", label: "Claim 100% Refund", cls: "bg-amber-400 text-[#090B0F]" }
                : null;

  return (
    <div className="space-y-4">
      {/* Mode Switcher + Clean Round Bar (direct on canvas, separated by 1px rule) */}
      <section className="border-b border-[#22323A] pb-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeMarketMode("live")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
                marketMode === "live"
                  ? "border-[#ACF47D]/50 bg-[#ACF47D]/15 text-[#ACF47D]"
                  : "border-[#22323A] bg-[#121D22] text-[#8EA2AA] hover:text-[#EEF6F7]"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Live BTC (1h)</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeMarketMode("lab")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
                marketMode === "lab"
                  ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                  : "border-[#22323A] bg-[#121D22] text-[#8EA2AA] hover:text-[#EEF6F7]"
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Demo rounds (mock oracle)</span>
            </button>
          </div>

          <div className="text-xs font-medium text-[#8EA2AA]">
            Guarded by 3 live oracles, zero fee
          </div>
        </div>

        {marketMode === "lab" && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/[0.08] px-3.5 py-2 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              <strong className="text-amber-300">Mock Oracle Demo:</strong> Short 30s Testnet rounds using simulated price feeds and real Testnet XLM to demonstrate Settlement and 100% Refunds.
            </span>
          </div>
        )}

        {/* Horizontal Round Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {displayedMarkets.map((m) => {
            const isSelected = m.id === selectedMarketId;
            const ph = deriveMarketPhase(m, nowSec);
            const odds = computePariMutuelPreview(m.poolUpXlm, m.poolDownXlm, "Up", 0);
            const meta = marketMetaById[m.id];
            const pool = m.poolUpXlm + m.poolDownXlm;
            const pillAsset = m.asset.startsWith("XLM") ? "XLM" : "BTC";
            const closeHhMm = formatHhMmWithZone(m.betting_close_ts, timeZoneMode);
            const pillTitle =
              marketMode === "live"
                ? `${pillAsset} ${closeHhMm}`
                : meta?.label
                  ? meta.label.replace("BTC3", "BTC").replace("XLM3", "XLM")
                  : `${pillAsset} Round #${m.id}`;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onSelectMarketId(m.id)}
                className={`flex min-w-[225px] shrink-0 items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                  isSelected
                    ? marketMode === "lab"
                      ? "border-amber-400/60 bg-[#141B24]"
                      : "border-[#ACF47D]/55 bg-[#141B24]"
                    : "border-white/[0.07] bg-[#151C26]/70 hover:border-white/20 hover:bg-[#151C26]"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AssetIcon asset={pillAsset} className="h-6 w-6 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-white">{pillTitle}</span>
                      <span className="rounded bg-[#0B0E14] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#00BEF0]">
                        {PHASE_LABEL[ph] ?? ph}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[10px] text-[#F59E0B] tabular-nums">
                      {m.strikeUsd > 0 ? `Target ${formatUsd(m.strikeUsd, m.asset)}` : "Target locks at close"}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono text-[10px] tabular-nums shrink-0">
                  <div className="font-bold text-[#ACF47D]">{formatCents(odds.upPct)}</div>
                  <div className="text-[#64707D]">{pool.toFixed(0)} XLM</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main 2-Column Split */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_376px]">
        {/* LEFT COLUMN */}
        <div className="min-w-0 space-y-4">
          {/* Clean Hero Header */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="inline-flex h-6 items-center rounded-md border border-[#22323A] bg-[#121D22] px-2 text-xs font-semibold text-[#00BEF0]">
                  {marketMode === "lab" ? "Mock oracle demo" : "1h round"}
                </span>
                <span
                  className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[10px] font-bold ${badge.cls}`}
                >
                  {market?.status === MarketStatus.Open && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#ACF47D]" />
                  )}
                  {badge.label}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(window.location.href);
                    setLinkCopied(true);
                    setTimeout(() => setLinkCopied(false), 1500);
                  }}
                  title="Copy direct round link"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-white/[0.07] bg-[#0F141C] px-2 text-[10px] font-medium text-[#909AA4] hover:border-white/20 hover:text-white transition"
                >
                  {linkCopied ? <Check className="h-3 w-3 text-[#ACF47D]" /> : <Share2 className="h-3 w-3" />}
                  <span>{linkCopied ? "Copied" : "Share"}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <TimezoneSelector
                  value={timeZoneMode}
                  onChange={onChangeTimeZoneMode}
                  nowSec={nowSec}
                />

                <div
                  role="group"
                  aria-label="Odds display unit"
                  className="inline-flex h-7 items-center rounded-lg border border-white/[0.08] bg-[#0F141C] p-0.5 font-mono text-[11px] font-bold"
                >
                  <button
                    type="button"
                    aria-pressed={unitMode === "cents"}
                    onClick={() => setUnitMode("cents")}
                    className={`h-full rounded-md px-2 transition ${
                      unitMode === "cents" ? "bg-[#1B2432] text-[#ACF47D]" : "text-[#64707D] hover:text-white"
                    }`}
                  >
                    ¢
                  </button>
                  <button
                    type="button"
                    aria-pressed={unitMode === "pct"}
                    onClick={() => setUnitMode("pct")}
                    className={`h-full rounded-md px-2 transition ${
                      unitMode === "pct" ? "bg-[#1B2432] text-[#00BEF0]" : "text-[#64707D] hover:text-white"
                    }`}
                  >
                    %
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void onRefreshMarket()}
                  disabled={loading}
                  aria-label="Sync Stellar Testnet"
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0F141C] px-2.5 text-xs font-semibold text-[#CBD5E1] hover:border-white/20 hover:text-white disabled:opacity-50 transition"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loading ? "animate-spin text-[#ACF47D]" : "text-[#909AA4]"}`}
                  />
                  <span>Sync</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <AssetIcon asset={displayAsset} className="h-10 w-10 shrink-0" />
                <h1 className="min-w-0 text-lg font-bold leading-snug tracking-tight text-white sm:text-[21px]">
                  {schedule?.question ?? `Will ${assetName} go Up or Down in 1 hour?`}
                </h1>
              </div>

              <div className="flex shrink-0 items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0F141C] px-3.5 py-2 sm:flex-col sm:items-end sm:gap-0.5 sm:text-right">
                <div className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#909AA4]">
                  <Clock className="h-3 w-3 text-[#00BEF0]" />
                  <span>{phaseHeadline.label}</span>
                </div>
                <div className="font-mono text-base font-bold leading-tight text-[#00BEF0] tabular-nums">
                  {isCountingPhase
                    ? formatCountdown(phaseHeadline.ts, nowSec)
                    : PHASE_LABEL[phase] ?? phase}
                </div>
              </div>
            </div>
          </div>

          {/* 3-Column KPI Strip: Target price | Live or Final price | Total pool */}
          <div className="grid grid-cols-1 gap-3 border-y border-[#22323A] py-3 sm:grid-cols-3">
            <div>
              <div className="text-xs font-medium text-[#8EA2AA]">
                Target price
              </div>
              {hasStrike ? (
                <>
                  <div className="mt-0.5 font-mono text-xl font-bold text-[#F59E0B] tabular-nums">
                    {formatUsd(strikeUsd, activeAsset)}
                  </div>
                  <div className="text-xs text-[#8EA2AA]">
                    Locked {formatDateTime(market?.strike_locked_ts ?? 0)}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-base font-bold text-[#F59E0B]">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>Set at close</span>
                  </div>
                  <div className="text-xs text-[#8EA2AA]">
                    Locks after {formatDateTime(market?.betting_close_ts ?? 0)}
                  </div>
                </>
              )}
            </div>

            <div>
              <div className="text-xs font-medium text-[#8EA2AA]">
                {settledUsd > 0 ? "Final price" : `${displayAsset} live price`}
              </div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                {compareUsd > 0 ? (
                  <span className="font-mono text-xl font-bold text-[#EEF6F7] tabular-nums">
                    {formatUsd(compareUsd, displayAsset)}
                  </span>
                ) : guardReport && !guardReport.ok ? (
                  <span className="font-mono text-base font-bold text-[#FF6B84]">
                    Paused
                  </span>
                ) : loading ? (
                  <SkeletonBlock className="h-7 w-28" />
                ) : (
                  <span className="font-mono text-xl font-bold text-[#EEF6F7] tabular-nums">—</span>
                )}
                {hasStrike && compareUsd > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                      deltaUsd >= 0 ? "bg-[#ACF47D]/12 text-[#ACF47D]" : "bg-[#00BEF0]/12 text-[#00BEF0]"
                    }`}
                  >
                    {formatSignedDeltaUsd(deltaUsd, displayAsset)} ({deltaPct >= 0 ? "+" : ""}
                    {deltaPct.toFixed(2)}%)
                  </span>
                )}
              </div>
              <div className="text-xs text-[#8EA2AA]">
                {settledUsd > 0
                  ? "Settled via 3 oracles"
                  : spotUsd > 0
                    ? "3-oracle median"
                    : guardReport && !guardReport.ok
                      ? liveGuardSummary.state === "paused_deviation"
                        ? "Spread > ±2% · fail-closed"
                        : `${liveGuardSummary.readyCount}/${liveGuardSummary.totalCount} fresh · need ≥2 oracles`
                      : "Syncing 3-oracle median..."}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-[#8EA2AA]">
                Total pool
              </div>
              <div className="mt-0.5 flex items-center gap-2 font-mono text-base font-bold tabular-nums">
                <span className="text-[#EEF6F7]">{totalPool.toFixed(2)} XLM</span>
                {guardReport?.ok ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[#ACF47D]/12 px-1.5 py-0.5 text-[11px] text-[#ACF47D]">
                    <ShieldCheck className="h-3.5 w-3.5" /> {guardReport.sources_used}/{liveGuardSummary.totalCount}
                  </span>
                ) : guardReport ? (
                  <button
                    type="button"
                    onClick={() => onNavigateTab?.("guard")}
                    title={liveGuardSummary.detail}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition ${
                      liveGuardSummary.state === "paused_deviation"
                        ? "bg-[#FF4D6A]/15 text-[#FF6B84] hover:bg-[#FF4D6A]/25"
                        : "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                    }`}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> {liveGuardSummary.shortBadge}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-[#8EA2AA]">
                    <Clock className="h-3.5 w-3.5" /> Checking
                  </span>
                )}
              </div>
              <div className="text-xs text-[#8EA2AA]">
                Winners split the pool, zero fee
              </div>
            </div>
          </div>

          {/* Chart */}
          <MarketPriceChart
            asset={displayAsset}
            series={chartSeries}
            feedSource={feedSource}
            onChainHistory={onChainHistory}
            strikeUsd={strikeUsd}
            strikeLockedTs={market?.strike_locked_ts}
            guardReport={guardReport}
            poolUpXlm={poolUp}
            poolDownXlm={poolDown}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            bettingCloseTs={market?.betting_close_ts}
            expiryTs={market?.expiry_ts}
            isFinalized={isFinalized}
            settlePriceUsd={settledUsd}
            settleTs={market?.settle_ts}
            timeZoneMode={timeZoneMode}
          />

          {/* Side Quick Buttons */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setSide("Up");
                setTicketMode("bet");
              }}
              className={`min-h-[46px] flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition tabular-nums ${
                side === "Up"
                  ? "bg-[#ACF47D] text-[#0C1418]"
                  : "border border-[#ACF47D]/30 bg-[#ACF47D]/10 text-[#ACF47D] hover:bg-[#ACF47D]/18"
              }`}
            >
              <TrendingUp className="h-4 w-4" />
              <span>Up</span>
              <span className="font-mono">
                {unitMode === "cents" ? formatCents(preview.upPct) : `${preview.upPct.toFixed(1)}%`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSide("Down");
                setTicketMode("bet");
              }}
              className={`min-h-[46px] flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition tabular-nums ${
                side === "Down"
                  ? "bg-[#00BEF0] text-[#0C1418]"
                  : "border border-[#00BEF0]/30 bg-[#00BEF0]/10 text-[#00BEF0] hover:bg-[#00BEF0]/18"
              }`}
            >
              <TrendingDown className="h-4 w-4" />
              <span>Down</span>
              <span className="font-mono">
                {unitMode === "cents" ? formatCents(preview.downPct) : `${preview.downPct.toFixed(1)}%`}
              </span>
            </button>
          </div>

          {/* Pool Split & Oracle Price Check */}
          <section className="terminal-panel rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-white">Pool Split</span>
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span className="text-[#ACF47D]">Up {poolUp.toFixed(2)} XLM</span>
                <span className="text-[#00BEF0]">Down {poolDown.toFixed(2)} XLM</span>
              </div>
            </div>

            <div>
              <div className="flex h-12 items-end gap-[3px] rounded-xl border border-white/[0.05] bg-[#0B0E14] px-2.5 pt-2 pb-1">
                {depthBars.map((bar) => (
                  <div
                    key={bar.idx}
                    className={`flex-1 rounded-t-[2px] transition-all duration-300 ${
                      bar.isUp ? "bg-[#ACF47D]/85" : "bg-[#00BEF0]/80"
                    }`}
                    style={{ height: `${bar.heightPct}%` }}
                  />
                ))}
              </div>
              <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-[#64707D]">
                <span>{preview.upPct.toFixed(0)}% Up</span>
                <span>{totalPool.toFixed(2)} XLM Total</span>
                <span>{preview.downPct.toFixed(0)}% Down</span>
              </div>
            </div>

            {(market.status === MarketStatus.Open || market.status === MarketStatus.Locked) &&
              quorumReadiness && (
                <div className="border-t border-white/[0.07] pt-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#F4F7FA]">Oracle Price Check</span>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        quorumReadiness.ok ? "text-[#ACF47D]" : "text-amber-300"
                      }`}
                    >
                      {quorumReadiness.ok
                        ? `Ready (${quorumReadiness.sources_used}/${quorumSummary.totalCount} feeds)`
                        : `${quorumSummary.readyCount}/${quorumSummary.totalCount} fresh · need ≥2 after ${formatDateTime(
                            market.status === MarketStatus.Open
                              ? market.betting_close_ts
                              : market.expiry_ts,
                          )}`}
                    </span>
                  </div>

                  <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                    {quorumSummary.perSource.map((src) => (
                      <div
                        key={src.id}
                        title={`${src.name}: ${src.statusText}`}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                          src.ok
                            ? "border-[#ACF47D]/30 bg-[#ACF47D]/10 text-[#ACF47D]"
                            : src.isWaiting
                              ? "border-amber-400/25 bg-amber-500/[0.06] text-amber-200"
                              : "border-[#FF4D6A]/30 bg-[#FF4D6A]/10 text-[#FF6B84]"
                        }`}
                      >
                        <span className="font-semibold">{src.name}</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                          {src.ok ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : src.isWaiting ? (
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>{src.statusText}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
          </section>

          {/* How it works: open step row on canvas */}
          <section className="space-y-2.5 border-t border-[#22323A] pt-4">
            <h2 className="text-sm font-semibold text-[#EEF6F7]">How it works</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="border-l-2 border-[#ACF47D]/60 pl-3 py-0.5">
                <div className="text-xs font-semibold text-[#ACF47D]">1. Predict</div>
                <p className="mt-1 text-xs leading-relaxed text-[#8EA2AA]">
                  Pick Up or Down with XLM before betting closes.
                </p>
              </div>
              <div className="border-l-2 border-[#00BEF0]/60 pl-3 py-0.5">
                <div className="text-xs font-semibold text-[#00BEF0]">2. Lock target</div>
                <p className="mt-1 text-xs leading-relaxed text-[#8EA2AA]">
                  Target price locks from 3 oracles right after close.
                </p>
              </div>
              <div className="border-l-2 border-amber-400/60 pl-3 py-0.5">
                <div className="text-xs font-semibold text-amber-300">3. Win or refund</div>
                <p className="mt-1 text-xs leading-relaxed text-[#8EA2AA]">
                  Winners split the pool. Oracle delays refund 100%.
                </p>
              </div>
            </div>

            {market && (
              <details className="rounded-xl border border-white/[0.07] bg-[#0F141C] px-4 py-2.5 text-xs">
                <summary className="cursor-pointer font-semibold text-[#CBD5E1] select-none hover:text-white">
                  Round Schedule &amp; Settlement Details
                </summary>
                <div className="mt-3 space-y-2.5 border-t border-white/[0.06] pt-3 text-[#909AA4]">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>Betting closes</span>
                    <span className="font-mono text-white">{formatDateTime(market.betting_close_ts)}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>Target lock deadline</span>
                    <span className="font-mono text-white">{formatDateTime(market.lock_deadline)}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>Round end time</span>
                    <span className="font-mono text-white">
                      {market.expiry_ts > 0 ? formatDateTime(market.expiry_ts) : "1 hour after Target locks"}
                    </span>
                  </div>
                  {market.settle_ts > 0 && (
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>Settled at</span>
                      <span className="font-mono text-white">{formatDateTime(market.settle_ts)}</span>
                    </div>
                  )}
                  <p className="pt-1 text-[11px] leading-relaxed text-[#64707D]">
                    Payouts round down to the nearest stroop; ties or one-sided pools trigger a full 100% refund.
                  </p>
                </div>
              </details>
            )}
          </section>
        </div>

        {/* RIGHT STICKY COLUMN: Predict | Settle & Claim */}
        <aside className="space-y-4 lg:sticky lg:top-[72px]">
          <div className="terminal-panel rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AssetIcon asset={displayAsset} className="h-8 w-8 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{assetName}</div>
                  <div className={`text-xs font-semibold ${side === "Up" ? "text-[#ACF47D]" : "text-[#00BEF0]"}`}>
                    {ticketMode === "bet"
                      ? `Predict ${side} · 0% Fee`
                      : PHASE_LABEL[phase] ?? phase}
                  </div>
                </div>
              </div>

              <div className="shrink-0 rounded-lg border border-white/[0.08] bg-[#151C26] px-2.5 py-1 font-mono text-[11px] font-semibold text-white tabular-nums">
                {preview.multiplier.toFixed(2)}x est.
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-[#0B0E14] p-1">
              {(
                [
                  ["bet", "Predict"],
                  ["lifecycle", "Settle & Claim"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setTicketMode(mode);
                    setTxMessage(null);
                  }}
                  className={`min-h-[32px] rounded-lg px-2 text-xs font-bold transition ${
                    ticketMode === mode ? "bg-[#ACF47D] text-[#090B0F]" : "text-[#909AA4] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {ticketMode === "bet" ? (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSide("Up")}
                    className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold transition tabular-nums ${
                      side === "Up"
                        ? "border-[#ACF47D]/60 bg-[#ACF47D]/15 text-[#ACF47D]"
                        : "border-white/[0.07] bg-[#151C26] text-[#909AA4] hover:text-white"
                    }`}
                  >
                    Up {formatCents(preview.upPct)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide("Down")}
                    className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold transition tabular-nums ${
                      side === "Down"
                        ? "border-[#00BEF0]/60 bg-[#00BEF0]/15 text-[#00BEF0]"
                        : "border-white/[0.07] bg-[#151C26] text-[#909AA4] hover:text-white"
                    }`}
                  >
                    Down {formatCents(preview.downPct)}
                  </button>
                </div>

                <div className="terminal-well rounded-xl p-3 focus-within:border-[#ACF47D]/60 transition-colors">
                  <div className="flex items-center justify-between text-xs text-[#909AA4]">
                    <span>Amount (XLM)</span>
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      {walletXlmBalance !== null && (
                        <span className="text-[#CBD5E1]">Bal: {walletXlmBalance.toFixed(2)}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setStakeInput("1")}
                        className="text-[#909AA4] hover:text-white"
                      >
                        Min 1 XLM
                      </button>
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-3">
                    <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/[0.08] bg-[#1B2432] px-2.5 py-1">
                      <XlmIcon className="h-4 w-4" />
                      <span className="text-xs font-bold text-white">XLM</span>
                    </div>

                    <div className="min-w-0 flex-1 text-right">
                      <input
                        type="number"
                        min="1"
                        step="1"
                        aria-label="Amount in XLM"
                        value={stakeInput}
                        onChange={(e) => setStakeInput(e.target.value)}
                        className="w-full bg-transparent text-right font-mono text-2xl font-bold text-white outline-none tabular-nums"
                        placeholder="0.00"
                      />
                      <div className="font-mono text-[10px] text-[#64707D] tabular-nums">
                        {stakeUsdApprox !== null
                          ? `≈ $${stakeUsdApprox.toFixed(2)} USD · 0% fee`
                          : "Testnet XLM · 0% fee"}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {["1", "5", "10", "25"].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStakeInput(preset)}
                      className={`min-h-[32px] rounded-lg border font-mono text-xs font-semibold transition ${
                        stakeInput === preset
                          ? "border-[#ACF47D]/45 bg-[#ACF47D]/12 text-[#ACF47D]"
                          : "border-white/[0.06] bg-[#151C26] text-[#909AA4] hover:border-white/15 hover:text-white"
                      }`}
                    >
                      {preset} XLM
                    </button>
                  ))}
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14] px-3 py-2 text-xs">
                  <button
                    type="button"
                    aria-expanded={oddsExpanded}
                    onClick={() => setOddsExpanded((v) => !v)}
                    className="flex w-full items-center justify-between text-[#909AA4] hover:text-white transition"
                  >
                    <span className="inline-flex items-center gap-1 font-medium">
                      Est. Return
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${oddsExpanded ? "rotate-180" : ""}`} />
                    </span>
                    <span className="font-mono font-semibold text-[#ACF47D] tabular-nums">
                      {preview.estPayoutXlm.toFixed(2)} XLM
                    </span>
                  </button>

                  {oddsExpanded && (
                    <div className="mt-2 space-y-1 border-t border-white/[0.06] pt-2 font-mono text-[11px] tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-[#909AA4]">Protocol Fee</span>
                        <span className="text-white">0%</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#909AA4]">Est. Profit</span>
                        <span className="text-[#ACF47D]">+{preview.estProfitXlm.toFixed(2)} XLM</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#909AA4]">Oracle Unreachable</span>
                        <span className="text-[#00BEF0]">100% Refund</span>
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={txBusy || (phase !== "OPEN" && Boolean(walletAddress))}
                  onClick={() => void submitBet()}
                  className="min-h-[44px] w-full rounded-xl jup-cta-gradient px-4 py-2.5 text-sm font-bold text-[#090B0F] transition hover:brightness-110 disabled:opacity-45 tabular-nums"
                >
                  {txBusy
                    ? "Confirming on Stellar..."
                    : !walletAddress
                      ? `Connect Wallet (${walletProviderName ?? "Varial / Reown"})`
                      : phase !== "OPEN"
                        ? `Betting Closed (${PHASE_LABEL[phase] ?? phase})`
                        : `Predict ${side} · ${stakeXlm} XLM`}
                </button>
              </div>
            ) : (
              <div className="mt-3 space-y-3 text-xs">
                <div className="space-y-2 rounded-xl border border-[#22323A] bg-[#0C1418] p-3.5">
                  <div className="text-xs font-medium text-[#8EA2AA]">
                    Your position
                  </div>
                  {walletAddress && position ? (
                    <div className="space-y-1.5 font-mono tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-[#909AA4]">Up Bet</span>
                        <span className="text-[#ACF47D]">{position.upXlm.toFixed(2)} XLM</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#909AA4]">Down Bet</span>
                        <span className="text-[#00BEF0]">{position.downXlm.toFixed(2)} XLM</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#909AA4]">Status</span>
                        <span className="text-white">{position.claimed ? "Claimed" : "Active"}</span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[#909AA4]">Connect your wallet to see your bets and claim payouts.</p>
                  )}
                </div>

                {isQuorumGatedPhase && (
                  quorumReadiness === null ? (
                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#151C26]/70 px-3 py-2.5 text-[11px] text-[#909AA4]">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-[#00BEF0]" />
                      <span>Checking 3-oracle quorum on Stellar Testnet...</span>
                    </div>
                  ) : quorumReadiness.ok ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ACF47D]/30 bg-[#ACF47D]/[0.07] px-3 py-2.5 text-[11px] text-[#ACF47D]">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Quorum ready ({quorumReadiness.sources_used}/{quorumSummary.totalCount} feeds)
                        </span>
                      </span>
                      <span className="font-mono font-bold tabular-nums">
                        {formatUsd(quorumReadiness.priceUsd, activeAsset)}
                      </span>
                    </div>
                  ) : (
                    <div
                      className={`space-y-2.5 rounded-xl border p-3 text-[11px] ${
                        quorumSummary.state === "paused_deviation"
                          ? "border-[#FF4D6A]/35 bg-[#FF4D6A]/[0.08] text-[#FFD1D9]"
                          : "border-amber-400/35 bg-amber-500/[0.07] text-amber-100"
                      }`}
                    >
                      <div className="flex items-start gap-2 font-semibold text-white">
                        <ShieldAlert
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            quorumSummary.state === "paused_deviation"
                              ? "text-[#FF6B84]"
                              : "text-amber-300"
                          }`}
                        />
                        <span>{quorumSummary.headline}</span>
                      </div>

                      <div className="space-y-1 rounded-lg border border-white/[0.07] bg-[#0B0E14]/80 px-2.5 py-2 font-mono text-[10px]">
                        {quorumSummary.perSource.map((src) => (
                          <div key={src.id} className="flex items-center justify-between gap-2">
                            <span className="text-[#CBD5E1]">{src.name}</span>
                            <span
                              className={
                                src.ok
                                  ? "text-[#ACF47D]"
                                  : src.isWaiting
                                    ? "text-amber-300"
                                    : "text-[#FF6B84]"
                              }
                            >
                              {src.statusText}
                            </span>
                          </div>
                        ))}
                      </div>

                      <p className="leading-relaxed text-[#CBD5E1]">{quorumSummary.detail}</p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void onRefreshMarket()}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#151C26] px-2.5 py-1 text-[10px] font-semibold text-white hover:border-white/25 disabled:opacity-50 transition"
                        >
                          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
                          <span>Re-check oracles</span>
                        </button>
                        {onNavigateTab && (
                          <button
                            type="button"
                            onClick={() => onNavigateTab("guard")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#00BEF0]/30 bg-[#00BEF0]/10 px-2.5 py-1 text-[10px] font-semibold text-[#00BEF0] hover:bg-[#00BEF0]/20 transition"
                          >
                            <span>Oracle Guard</span>
                          </button>
                        )}
                        {marketMode === "live" && (
                          <button
                            type="button"
                            onClick={() => onChangeMarketMode("lab")}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/20 transition"
                          >
                            <FlaskConical className="h-3 w-3" />
                            <span>30s Mock Demo</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )
                )}

                {primaryLifecycleAction ? (
                  <button
                    type="button"
                    disabled={txBusy || quorumBlocked || quorumChecking}
                    onClick={() => void submitLifecycleAction(primaryLifecycleAction.method)}
                    className={`min-h-[42px] w-full rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                      quorumBlocked || quorumChecking
                        ? "border border-amber-400/30 bg-[#151C26] text-amber-200/80 cursor-not-allowed"
                        : `${primaryLifecycleAction.cls} hover:brightness-110 disabled:opacity-45`
                    }`}
                  >
                    {txBusy
                      ? "Confirming on Stellar..."
                      : quorumChecking
                        ? "Checking Oracle Quorum..."
                        : quorumBlocked
                          ? quorumSummary.state === "paused_deviation"
                            ? `${phase === "AWAITING_SETTLE" ? "Settle" : "Lock"} Blocked · Oracle Spread > ±2%`
                            : `${phase === "AWAITING_SETTLE" ? "Settle" : "Lock"} Blocked · Waiting for ≥2 Oracles (${quorumSummary.readyCount}/${quorumSummary.totalCount})`
                          : primaryLifecycleAction.label}
                  </button>
                ) : (
                  <div className="rounded-xl border border-white/[0.07] bg-[#151C26]/70 p-3 text-[#909AA4]">
                    {phase === "OPEN"
                      ? "Betting is open. Target price locks automatically after close."
                      : `Round is live. Settlement opens at ${formatDateTime(market?.expiry_ts ?? 0)}.`}
                  </div>
                )}

                <details className="rounded-xl border border-white/[0.06] bg-[#0B0E14] px-3 py-2">
                  <summary className="cursor-pointer text-[11px] font-medium text-[#909AA4] hover:text-white select-none">
                    All round actions
                  </summary>
                  <div className="mt-2.5 space-y-1.5">
                    {(
                      [
                        [
                          "lock_strike",
                          "Lock Target Price",
                          phase !== "AWAITING_STRIKE",
                          phase === "AWAITING_STRIKE" && quorumBlocked,
                        ],
                        ["void_unlocked", "Refund (Missed Lock Window)", phase !== "VOIDABLE_UNLOCKED", false],
                        [
                          "settle",
                          "Settle Round",
                          phase !== "AWAITING_SETTLE",
                          phase === "AWAITING_SETTLE" && quorumBlocked,
                        ],
                        ["void_unsettled", "Refund (Missed Settle Window)", phase !== "VOIDABLE_UNSETTLED", false],
                        [
                          "claim",
                          "Claim Payout / Refund",
                          phase !== "SETTLED_UP" && phase !== "SETTLED_DOWN" && phase !== "VOIDED",
                          false,
                        ],
                      ] as const
                    ).map(([action, label, lockedByPhase, blockedByQuorum]) => (
                      <button
                        key={action}
                        type="button"
                        disabled={
                          txBusy ||
                          (Boolean(walletAddress) && (lockedByPhase || blockedByQuorum))
                        }
                        onClick={() => void submitLifecycleAction(action)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#151C26] px-3 py-1.5 text-left text-[11px] font-semibold text-[#CBD5E1] hover:border-white/25 hover:text-white disabled:opacity-40 transition"
                      >
                        <span>{label}</span>
                        {blockedByQuorum && (
                          <span className="font-mono text-[10px] text-amber-300">
                            Need ≥2 oracles
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </details>
              </div>
            )}

            {txMessage && (
              <div
                className={`mt-3 rounded-xl border p-3 text-xs space-y-1 ${
                  txMessage.kind === "ok"
                    ? "border-[#ACF47D]/35 bg-[#ACF47D]/10 text-[#ACF47D]"
                    : "border-[#FF4D6A]/35 bg-[#FF4D6A]/10 text-[#FF6B84]"
                }`}
              >
                <div className="font-semibold">{txMessage.text}</div>
                {txMessage.detail && (
                  <p className="text-[11px] leading-relaxed text-[#FFD1D9]">{txMessage.detail}</p>
                )}
                {txMessage.raw &&
                  txMessage.raw !== txMessage.text &&
                  txMessage.raw !== txMessage.detail && (
                    <div className="truncate font-mono text-[10px] opacity-75" title={txMessage.raw}>
                      {txMessage.raw}
                    </div>
                  )}
                {txMessage.hash && (
                  <a
                    href={stellarExpertTxUrl(txMessage.hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 font-mono underline"
                  >
                    View on Stellar Expert <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}

            <details className="mt-3 rounded-xl border border-white/[0.06] bg-[#0B0E14] px-3 py-2 text-xs text-[#909AA4]">
              <summary className="flex items-center gap-1.5 font-medium text-[#CBD5E1] select-none cursor-pointer">
                <Terminal className="h-3.5 w-3.5 text-[#00BEF0]" /> Developer CLI
              </summary>
              <div className="mt-2 space-y-2">
                <pre className="overflow-x-auto rounded-lg bg-black/50 p-2 font-mono text-[10px] text-[#CBD5E1]">
                  {cliCmd}
                </pre>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(cliCmd);
                    setCliCopied(true);
                    setTimeout(() => setCliCopied(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[#00BEF0] hover:underline"
                >
                  {cliCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {cliCopied ? "Copied!" : "Copy CLI command"}
                </button>
              </div>
            </details>
          </div>
        </aside>
      </div>

      {/* Bottom Dock: Verified Rounds | Safety & Limits | My Bets | Contracts */}
      <section className="terminal-panel rounded-2xl p-4 sm:p-5">
        <div
          role="tablist"
          aria-label="Market Details"
          className="flex flex-wrap items-center gap-5 border-b border-white/[0.07] pb-3"
        >
          {(
            [
              ["proofs", `Verified Rounds (${labResults.length})`],
              ["threat", "Safety & Limits"],
              ["position", "My Bets"],
              ["contracts", "Contracts"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={dockTab === key}
              onClick={() => setDockTab(key)}
              className={`relative pb-1 text-xs font-semibold transition ${
                dockTab === key
                  ? "text-white after:absolute after:-bottom-[13px] after:left-0 after:right-0 after:h-[2px] after:bg-[#ACF47D]"
                  : "text-[#909AA4] hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {dockTab === "proofs" && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#22323A] text-xs font-medium text-[#8EA2AA]">
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Testnet demo round (mock oracle, real XLM)</th>
                  <th className="py-2 pr-3">Result</th>
                  <th className="py-2 text-right">Explorer proofs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {labResults.map((r) => {
                  const st = STATUS_BADGE[r.status] ?? STATUS_BADGE[MarketStatus.Open];
                  const txFinal = r.settle_tx || r.void_tx;
                  const claim = r.claim_tx || r.claim_txs?.[0];
                  return (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-3 font-mono font-semibold text-white">
                        {r.id} <span className="text-[#64707D]">#{r.market_id}</span>
                      </td>
                      <td className="py-2.5 pr-3 text-[#CBD5E1]">{r.title}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono">
                        <div className="flex flex-wrap justify-end gap-3">
                          {r.bet_txs?.[0] && (
                            <a href={stellarExpertTxUrl(r.bet_txs[0])} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#CBD5E1] hover:underline">
                              Bet <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {r.lock_strike_tx && (
                            <a href={stellarExpertTxUrl(r.lock_strike_tx)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-amber-300 hover:underline">
                              Lock <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {txFinal && (
                            <a href={stellarExpertTxUrl(txFinal)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#00BEF0] hover:underline">
                              {r.settle_tx ? "Settle" : "Refund"} <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {claim && (
                            <a href={stellarExpertTxUrl(claim)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#ACF47D] hover:underline">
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

        {dockTab === "threat" && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 text-xs text-[#CBD5E1]">
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E14] p-3.5 space-y-1.5">
              <div className="font-semibold text-amber-300">Timing &amp; Keeper Limits</div>
              <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#909AA4]">
                <li>A caller can still pick when to lock or settle within the 40-minute window if the keeper is offline.</li>
                <li>If no keeper submits before the deadline, anyone can trigger a 100% refund.</li>
              </ul>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#0B0E14] p-3.5 space-y-1.5">
              <div className="font-semibold text-[#00BEF0]">Testnet Oracle Reality</div>
              <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#909AA4]">
                <li>RedStone and Chainlink Testnet proxies only provide latest prices (no historical timestamps).</li>
                <li>Oracle quorum delays can reach ~36m, so a 40m window may still safely trigger refunds.</li>
              </ul>
            </div>
          </div>
        )}

        {dockTab === "position" && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#22323A] text-xs font-medium text-[#8EA2AA]">
                  <th className="py-2 pr-3">Round</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Up bet</th>
                  <th className="py-2 pr-3">Down bet</th>
                  <th className="py-2 pr-3">Claim</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {walletAddress && position ? (
                  <tr className="border-b border-white/[0.04] font-mono tabular-nums">
                    <td className="py-3 pr-3 font-sans font-semibold text-white">
                      {displayAsset} #{market?.id ?? selectedMarketId}
                    </td>
                    <td className="py-3 pr-3 text-[#00BEF0]">{PHASE_LABEL[phase] ?? phase}</td>
                    <td className="py-3 pr-3 text-[#ACF47D]">{position.upXlm.toFixed(2)} XLM</td>
                    <td className="py-3 pr-3 text-[#00BEF0]">{position.downXlm.toFixed(2)} XLM</td>
                    <td className="py-3 pr-3 text-[#909AA4]">{position.claimed ? "Claimed" : "Unclaimed"}</td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setTicketMode("lifecycle")}
                        className="rounded-lg border border-white/[0.1] bg-[#151C26] px-2.5 py-1 font-sans text-xs font-semibold text-white hover:border-[#ACF47D]/40 transition"
                      >
                        Open Ticket
                      </button>
                    </td>
                  </tr>
                ) : (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-xs text-[#909AA4]">
                      <div className="flex flex-col items-center justify-center gap-2 sm:flex-row">
                        <span>Connect your wallet to see your predictions and claim rewards.</span>
                        {!walletAddress && (
                          <button
                            type="button"
                            onClick={onConnectWallet}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#ACF47D]/30 bg-[#ACF47D]/12 px-3 py-1 text-xs font-semibold text-[#ACF47D] hover:bg-[#ACF47D]/20 transition"
                          >
                            <Wallet className="h-3.5 w-3.5" /> Connect Wallet
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {dockTab === "contracts" && (
          <div className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <CopyChip label="Live Market (v3)" value={liveMarketContractId} />
              <CopyChip label="Demo Market (Mock Oracle)" value={labMarketContractId} />
              <CopyChip label="Live 3-Oracle Guard" value={priceGuardId} />
              <CopyChip label="Demo Guard (Mock Feeds)" value={labGuardId} />
              <CopyChip label="XLM Token (SAC)" value={xlmSacId} />
            </div>
            <div className="flex justify-end">
              <a
                href={stellarExpertContractUrl(activeContractId)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#00BEF0]/30 bg-[#00BEF0]/10 px-3 py-1.5 text-xs font-semibold text-[#00BEF0] hover:bg-[#00BEF0]/20 transition"
              >
                Explore Active Contract on Stellar Expert <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
