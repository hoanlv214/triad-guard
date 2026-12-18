import {
  formatHhMm,
  resolveTimeZoneOffsetMinutes,
  type TimeZoneMode,
} from "./timeFormat";

export enum MarketStatus {
  Open = 0,
  Locked = 1,
  SettledUp = 2,
  SettledDown = 3,
  Voided = 4,
}

export type MarketSide = "Up" | "Down";

export type MarketPhase =
  | "OPEN"
  | "AWAITING_STRIKE"
  | "VOIDABLE_UNLOCKED"
  | "LOCKED"
  | "AWAITING_SETTLE"
  | "VOIDABLE_UNSETTLED"
  | "SETTLED_UP"
  | "SETTLED_DOWN"
  | "VOIDED";

export interface OnChainMarket {
  id: number;
  creator: string;
  asset: string;
  betting_close_ts: number;
  duration: number;
  lock_window: number;
  settle_window: number;
  lock_deadline: number;
  strike_14: bigint;
  strikeUsd: number;
  strike_locked_ts: number;
  strike_oracle_ts: number;
  expiry_ts: number;
  settle_deadline: number;
  status: MarketStatus;
  pool_up_1e7: bigint;
  pool_down_1e7: bigint;
  poolUpXlm: number;
  poolDownXlm: number;
  settle_price_14: bigint;
  settlePriceUsd: number;
  settle_ts: number;
  total_paid_out_1e7: bigint;
}

export interface OnChainPosition {
  up_stake_1e7: bigint;
  down_stake_1e7: bigint;
  upXlm: number;
  downXlm: number;
  claimed: boolean;
}

export interface OnChainAmmMarket {
  id: number;
  creator: string;
  asset: string;
  strike_14: bigint;
  strikeUsd: number;
  betting_close_ts: number;
  expiry_ts: number;
  settlement_window: number;
  status: MarketStatus;
  reserve_up_1e7: bigint;
  reserve_down_1e7: bigint;
  reserveUpXlm: number;
  reserveDownXlm: number;
  total_lp_shares_1e7: bigint;
  totalLpSharesXlm: number;
  collateral_xlm_1e7: bigint;
  collateralXlm: number;
  acc_fee_per_lp: bigint;
  accumulated_fees_xlm_1e7: bigint;
  accumulatedFeesXlm: number;
  volume_xlm_1e7: bigint;
  volumeXlm: number;
  settle_price_14: bigint;
  settlePriceUsd: number;
  settle_ts: number;
}

export interface OnChainAmmPosition {
  up_shares_1e7: bigint;
  down_shares_1e7: bigint;
  lp_shares_1e7: bigint;
  fee_debt: bigint;
  upSharesXlm: number;
  downSharesXlm: number;
  lpSharesXlm: number;
}

export interface AmmPriceQuote {
  upPct: number;
  downPct: number;
  upPriceXlm: number;
  downPriceXlm: number;
}

export interface AmmBuyPreview {
  sharesOut: number;
  avgPriceXlm: number;
  feeXlm: number;
  priceImpactPct: number;
  newUpPct: number;
  maxPayoutXlm: number;
  estProfitXlm: number;
}

export interface AmmSellPreview {
  grossXlmOut: number;
  feeXlm: number;
  netXlmOut: number;
  avgExitPriceXlm: number;
  newUpPct: number;
}

export function computeAmmPrices(reserveUpXlm: number, reserveDownXlm: number): AmmPriceQuote {
  const ru = Math.max(0, Number.isFinite(reserveUpXlm) ? reserveUpXlm : 0);
  const rd = Math.max(0, Number.isFinite(reserveDownXlm) ? reserveDownXlm : 0);
  const total = ru + rd;
  if (total <= 0) {
    return { upPct: 50, downPct: 50, upPriceXlm: 0.5, downPriceXlm: 0.5 };
  }
  const upPriceXlm = rd / total;
  const downPriceXlm = ru / total;
  return {
    upPct: upPriceXlm * 100,
    downPct: downPriceXlm * 100,
    upPriceXlm,
    downPriceXlm,
  };
}

export function previewAmmBuy(
  reserveUpXlm: number,
  reserveDownXlm: number,
  side: MarketSide,
  xlmIn: number,
  feeBps = 30,
): AmmBuyPreview {
  const ru = Math.max(0, Number.isFinite(reserveUpXlm) ? reserveUpXlm : 0);
  const rd = Math.max(0, Number.isFinite(reserveDownXlm) ? reserveDownXlm : 0);
  const amount = Math.max(0, Number.isFinite(xlmIn) ? xlmIn : 0);
  const spotBefore = computeAmmPrices(ru, rd);

  if (ru <= 0 || rd <= 0 || amount <= 0) {
    return {
      sharesOut: 0,
      avgPriceXlm: side === "Up" ? spotBefore.upPriceXlm : spotBefore.downPriceXlm,
      feeXlm: 0,
      priceImpactPct: 0,
      newUpPct: spotBefore.upPct,
      maxPayoutXlm: 0,
      estProfitXlm: 0,
    };
  }

  const feeXlm = (amount * feeBps) / 10_000;
  const netIn = Math.max(0, amount - feeXlm);
  const rSide = side === "Up" ? ru : rd;
  const rOpp = side === "Up" ? rd : ru;

  const newROpp = rOpp + netIn;
  const newRSide = (rSide * rOpp) / newROpp;
  const sharesOut = netIn + (rSide - newRSide);
  const avgPriceXlm = sharesOut > 0 ? amount / sharesOut : 0;

  const newUp = side === "Up" ? newRSide : newROpp;
  const newDown = side === "Up" ? newROpp : newRSide;
  const newUpPct = newUp + newDown > 0 ? (newDown / (newUp + newDown)) * 100 : 50;

  const spotSideBefore = side === "Up" ? spotBefore.upPriceXlm : spotBefore.downPriceXlm;
  const priceImpactPct =
    spotSideBefore > 0 ? Math.max(0, ((avgPriceXlm - spotSideBefore) / spotSideBefore) * 100) : 0;

  return {
    sharesOut,
    avgPriceXlm,
    feeXlm,
    priceImpactPct,
    newUpPct,
    maxPayoutXlm: sharesOut,
    estProfitXlm: Math.max(0, sharesOut - amount),
  };
}

export function previewAmmSell(
  reserveUpXlm: number,
  reserveDownXlm: number,
  side: MarketSide,
  sharesIn: number,
  feeBps = 30,
): AmmSellPreview {
  const ru = Math.max(0, Number.isFinite(reserveUpXlm) ? reserveUpXlm : 0);
  const rd = Math.max(0, Number.isFinite(reserveDownXlm) ? reserveDownXlm : 0);
  const shares = Math.max(0, Number.isFinite(sharesIn) ? sharesIn : 0);
  const spotBefore = computeAmmPrices(ru, rd);

  if (ru <= 0 || rd <= 0 || shares <= 0) {
    return {
      grossXlmOut: 0,
      feeXlm: 0,
      netXlmOut: 0,
      avgExitPriceXlm: side === "Up" ? spotBefore.upPriceXlm : spotBefore.downPriceXlm,
      newUpPct: spotBefore.upPct,
    };
  }

  const rSide = side === "Up" ? ru : rd;
  const rOpp = side === "Up" ? rd : ru;
  const b = rSide + rOpp + shares;
  const disc = Math.max(0, b * b - 4 * shares * rOpp);
  const grossXlmOut = Math.max(0, (b - Math.sqrt(disc)) / 2);
  const feeXlm = (grossXlmOut * feeBps) / 10_000;
  const netXlmOut = Math.max(0, grossXlmOut - feeXlm);
  const avgExitPriceXlm = shares > 0 ? netXlmOut / shares : 0;

  const newRSide = rSide + shares - grossXlmOut;
  const newROpp = rOpp - grossXlmOut;
  const newUp = side === "Up" ? newRSide : newROpp;
  const newDown = side === "Up" ? newROpp : newRSide;
  const newUpPct = newUp + newDown > 0 ? (newDown / (newUp + newDown)) * 100 : 50;

  return {
    grossXlmOut,
    feeXlm,
    netXlmOut,
    avgExitPriceXlm,
    newUpPct,
  };
}

export interface PariMutuelPreview {
  upPct: number;
  downPct: number;
  multiplier: number;
  estPayoutXlm: number;
  estProfitXlm: number;
  totalPoolBeforeXlm: number;
  totalPoolAfterXlm: number;
}

export function computePariMutuelPreview(
  poolUpXlm: number,
  poolDownXlm: number,
  side: MarketSide,
  stakeXlm: number,
): PariMutuelPreview {
  const safeUp = Math.max(0, Number.isFinite(poolUpXlm) ? poolUpXlm : 0);
  const safeDown = Math.max(0, Number.isFinite(poolDownXlm) ? poolDownXlm : 0);
  const safeStake = Math.max(0, Number.isFinite(stakeXlm) ? stakeXlm : 0);

  const totalBefore = safeUp + safeDown;
  const upPct = totalBefore > 0 ? (safeUp / totalBefore) * 100 : 50;
  const downPct = totalBefore > 0 ? (safeDown / totalBefore) * 100 : 50;

  const sideBefore = side === "Up" ? safeUp : safeDown;
  const sideAfter = sideBefore + safeStake;
  const totalAfter = totalBefore + safeStake;

  if (safeStake <= 0 || sideAfter <= 0) {
    const impliedMult = sideBefore > 0 && totalBefore > 0 ? totalBefore / sideBefore : 2;
    return {
      upPct,
      downPct,
      multiplier: impliedMult,
      estPayoutXlm: 0,
      estProfitXlm: 0,
      totalPoolBeforeXlm: totalBefore,
      totalPoolAfterXlm: totalBefore,
    };
  }

  const multiplier = totalAfter / sideAfter;
  const estPayoutXlm = safeStake * multiplier;
  const estProfitXlm = Math.max(0, estPayoutXlm - safeStake);

  return {
    upPct,
    downPct,
    multiplier,
    estPayoutXlm,
    estProfitXlm,
    totalPoolBeforeXlm: totalBefore,
    totalPoolAfterXlm: totalAfter,
  };
}

export function deriveMarketPhase(
  market: Pick<
    OnChainMarket,
    "status" | "betting_close_ts" | "lock_deadline" | "expiry_ts" | "settle_deadline"
  >,
  nowSec: number,
): MarketPhase {
  if (market.status === MarketStatus.SettledUp) return "SETTLED_UP";
  if (market.status === MarketStatus.SettledDown) return "SETTLED_DOWN";
  if (market.status === MarketStatus.Voided) return "VOIDED";

  if (market.status === MarketStatus.Open) {
    if (nowSec < market.betting_close_ts) return "OPEN";
    if (nowSec <= market.lock_deadline) return "AWAITING_STRIKE";
    return "VOIDABLE_UNLOCKED";
  }

  // MarketStatus.Locked
  if (nowSec < market.expiry_ts) return "LOCKED";
  if (nowSec <= market.settle_deadline) return "AWAITING_SETTLE";
  return "VOIDABLE_UNSETTLED";
}

export function formatCountdown(targetTs: number, nowSec: number): string {
  const diff = Math.max(0, Math.floor(targetTs - nowSec));
  if (diff <= 0) return "00:00";
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatUsd(val: number, asset = "BTC"): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (asset.toUpperCase().startsWith("XLM")) {
    return `$${val.toFixed(5)}`;
  }
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatAxisUsd(val: number, asset = "BTC"): string {
  if (!Number.isFinite(val) || val <= 0) return "$0";
  const upper = asset.toUpperCase();
  if (upper.startsWith("XLM")) {
    return `$${val.toFixed(4)}`;
  }
  return `$${Math.round(val).toLocaleString("en-US")}`;
}

export function formatSignedDeltaUsd(delta: number, asset = "BTC"): string {
  if (!Number.isFinite(delta)) return "$0.00";
  const sign = delta >= 0 ? "+" : "-";
  const abs = Math.abs(delta);
  if (asset.toUpperCase().startsWith("XLM")) {
    return `${sign}$${abs.toFixed(4)}`;
  }
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function shortAddr(addr: string, head = 5, tail = 5): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

const STELLAR_LAB_TESTNET_NET =
  "$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;";

export function stellarLabTxUrl(txHash: string): string {
  return `https://lab.stellar.org/transaction/dashboard?${STELLAR_LAB_TESTNET_NET}&txDashboard$transactionHash=${encodeURIComponent(txHash)};;`;
}

export function stellarLabContractUrl(contractId: string): string {
  return `https://lab.stellar.org/smart-contracts/contract-explorer?${STELLAR_LAB_TESTNET_NET}&smartContracts$explorer$contractId=${encodeURIComponent(contractId)};;`;
}

export function stellarExpertTxUrl(txHash: string): string {
  return stellarLabTxUrl(txHash);
}

export function stellarExpertContractUrl(contractId: string): string {
  return stellarLabContractUrl(contractId);
}

export function formatCents(pct: number): string {
  if (!Number.isFinite(pct)) return "50.0¢";
  const clamped = Math.max(0, Math.min(100, pct));
  return `${clamped.toFixed(1)}¢`;
}

export interface PriceSeriesPoint {
  ts: number;
  medianUsd: number;
  reflectorUsd?: number;
  redstoneUsd?: number;
  chainlinkUsd?: number;
  spreadBps: number | null;
  isLive?: boolean;
}

export interface TelemetryAssetBlock {
  sources: Record<string, { ok: boolean; price?: number; age_s?: number }>;
  max_spread_bps: number | null;
}

export interface TelemetryPriceSample {
  polled_ts: number;
  btc?: TelemetryAssetBlock | null;
  eth?: TelemetryAssetBlock | null;
  xlm?: TelemetryAssetBlock | null;
}

export type TelemetryBtcSample = TelemetryPriceSample;

function computeMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function buildAssetPriceSeries(
  records: TelemetryPriceSample[],
  asset: "BTC" | "ETH" | "XLM",
  liveReport: {
    ok: boolean;
    priceUsd: number;
    reports: { id: string; priceUsd: number; reason: number }[];
  } | null,
  windowSeconds: number | null,
  nowSec?: number,
): PriceSeriesPoint[] {
  const points: PriceSeriesPoint[] = [];
  const blockKey = asset.toLowerCase() as "btc" | "eth" | "xlm";

  for (const rec of records) {
    const block = rec?.[blockKey];
    if (!block?.sources || !Number.isFinite(rec.polled_ts)) continue;
    const src = block.sources;
    const validPrices: number[] = [];

    const refl =
      src.reflector?.ok && Number.isFinite(src.reflector.price) && (src.reflector.price ?? 0) > 0
        ? src.reflector.price!
        : undefined;
    const reds =
      src.redstone?.ok && Number.isFinite(src.redstone.price) && (src.redstone.price ?? 0) > 0
        ? src.redstone.price!
        : undefined;
    const chnl =
      src.chainlink?.ok && Number.isFinite(src.chainlink.price) && (src.chainlink.price ?? 0) > 0
        ? src.chainlink.price!
        : undefined;

    if (refl !== undefined) validPrices.push(refl);
    if (reds !== undefined) validPrices.push(reds);
    if (chnl !== undefined) validPrices.push(chnl);

    if (validPrices.length === 0) continue;

    points.push({
      ts: rec.polled_ts,
      medianUsd: computeMedian(validPrices),
      reflectorUsd: refl,
      redstoneUsd: reds,
      chainlinkUsd: chnl,
      spreadBps: block.max_spread_bps ?? null,
    });
  }

  points.sort((a, b) => a.ts - b.ts);

  if (liveReport?.ok && Number.isFinite(liveReport.priceUsd) && liveReport.priceUsd > 0) {
    const lastTs = points.length > 0 ? points[points.length - 1].ts : 0;
    const liveTs = Math.max(nowSec ?? Math.floor(Date.now() / 1000), lastTs + 1);
    const findSrc = (id: string) => {
      const match = liveReport.reports.find((r) => r.id === id);
      return match && Number.isFinite(match.priceUsd) && match.priceUsd > 0
        ? match.priceUsd
        : undefined;
    };
    const liveSrcPrices = liveReport.reports
      .map((r) => r.priceUsd)
      .filter((p) => Number.isFinite(p) && p > 0);
    const liveSpreadBps =
      liveSrcPrices.length >= 2
        ? ((Math.max(...liveSrcPrices) - Math.min(...liveSrcPrices)) /
            Math.min(...liveSrcPrices)) *
          10_000
        : null;

    points.push({
      ts: liveTs,
      medianUsd: liveReport.priceUsd,
      reflectorUsd: findSrc("refl"),
      redstoneUsd: findSrc("reds"),
      chainlinkUsd: findSrc("chnl"),
      spreadBps: liveSpreadBps,
      isLive: true,
    });
  }

  if (windowSeconds !== null && points.length > 0) {
    const latestTs = points[points.length - 1].ts;
    const cutoff = latestTs - windowSeconds;
    const sliced = points.filter((p) => p.ts >= cutoff);
    if (sliced.length >= 2) return sliced;
    return points.slice(-Math.min(2, points.length));
  }

  return points;
}

export function buildBtcPriceSeries(
  records: TelemetryPriceSample[],
  liveReport: {
    ok: boolean;
    priceUsd: number;
    reports: { id: string; priceUsd: number; reason: number }[];
  } | null,
  windowSeconds: number | null,
  nowSec?: number,
): PriceSeriesPoint[] {
  return buildAssetPriceSeries(records, "BTC", liveReport, windowSeconds, nowSec);
}

/**
 * Generates clean human-readable axis ticks spanning [minVal, maxVal] using
 * standard 1 / 2 / 2.5 / 5 * 10^k intervals.
 */
export function computeNicePriceTicks(
  minVal: number,
  maxVal: number,
  targetCount = 5,
): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [];
  const lo = Math.min(minVal, maxVal);
  const hi = Math.max(minVal, maxVal);
  const span = hi - lo;
  if (span <= 0) return [lo];

  const count = Math.max(2, Math.floor(targetCount));
  const rawStep = span / (count - 1);
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * mag;

  const first = Math.ceil(lo / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = first; v <= hi + step * 1e-6; v += step) {
    // Round floating point noise
    const rounded = Number(v.toPrecision(12));
    if (rounded >= lo - step * 1e-6 && rounded <= hi + step * 1e-6) {
      ticks.push(rounded);
    }
    if (ticks.length > 12) break;
  }

  if (ticks.length < 2) {
    return Array.from({ length: count }, (_, i) => Number((lo + (i / (count - 1)) * span).toPrecision(12)));
  }
  return ticks;
}

export interface TimeTick {
  ts: number;
  x: number;
  label: string;
}

/**
 * Generates evenly spaced clock time ticks inside [minTs, maxTs]
 * that never collide or crowd plot boundaries.
 */
export function computeEvenTimeTicks(
  minTs: number,
  maxTs: number,
  plotLeft: number,
  plotWidth: number,
  minGapPx = 72,
  timeZoneMode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): TimeTick[] {
  if (!Number.isFinite(minTs) || !Number.isFinite(maxTs) || maxTs <= minTs || plotWidth <= 0) {
    return [];
  }
  const span = maxTs - minTs;
  const interval =
    span <= 2400 ? 300 : span <= 5400 ? 900 : span <= 14_400 ? 1800 : 3600;

  const offsetSec =
    resolveTimeZoneOffsetMinutes(timeZoneMode, maxTs, offsetMinutes)
      .offsetMinutes * 60;
  const firstTick =
    Math.ceil((minTs + offsetSec) / interval) * interval - offsetSec;
  const kept: TimeTick[] = [];
  let lastX = -Infinity;

  for (let ts = firstTick; ts <= maxTs; ts += interval) {
    const x = plotLeft + ((ts - minTs) / span) * plotWidth;
    if (x < plotLeft + 24 || x > plotLeft + plotWidth - 28) continue;
    if (x - lastX < minGapPx) continue;
    kept.push({ ts, x, label: formatHhMm(ts, timeZoneMode, offsetMinutes) });
    lastX = x;
  }

  return kept;
}

/**
 * Slices an ascending time-series to the trailing `windowSeconds` relative to the
 * latest point, always retaining at least 2 points when available.
 */
export function slicePointsByWindow<T extends { ts: number }>(
  points: T[],
  windowSeconds: number,
): T[] {
  if (points.length <= 2) return points;
  const latestTs = points[points.length - 1].ts;
  const cutoff = latestTs - windowSeconds;
  const sliced = points.filter((p) => p.ts >= cutoff);
  if (sliced.length >= 2) return sliced;
  return points.slice(-2);
}

/**
 * Sorts live markets chronologically: active (Open / Locked) rounds first by
 * `betting_close_ts` ascending, followed by finalized rounds most-recent first.
 */
export function sortLiveMarkets<
  T extends Pick<OnChainMarket, "id" | "status" | "betting_close_ts">,
>(markets: T[]): T[] {
  const isActive = (s: MarketStatus) => s === MarketStatus.Open || s === MarketStatus.Locked;
  return [...markets].sort((a, b) => {
    const aActive = isActive(a.status);
    const bActive = isActive(b.status);
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (aActive) {
      const closeDiff = a.betting_close_ts - b.betting_close_ts;
      return closeDiff !== 0 ? closeDiff : a.id - b.id;
    }
    const closeDiff = b.betting_close_ts - a.betting_close_ts;
    return closeDiff !== 0 ? closeDiff : b.id - a.id;
  });
}
