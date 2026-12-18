export type LiveFeedSource = "coinbase" | "binance" | "reflector" | "telemetry";

export interface LiveCandlePoint {
  ts: number;
  priceUsd: number;
  highUsd?: number;
  lowUsd?: number;
  isLive?: boolean;
}

export interface LiveFeedResult {
  source: LiveFeedSource;
  points: LiveCandlePoint[];
  fetchedAt: number;
}

export interface CandleWindow {
  startTs: number;
  endTs: number;
}

const MAX_WINDOW_SEC = 16_800; // 280m <= Coinbase 300-candle limit per call

export function computeFinalizedRoundWindow(market: {
  status: number;
  betting_close_ts: number;
  lock_deadline: number;
  strike_locked_ts: number;
  expiry_ts: number;
  settle_ts: number;
}): CandleWindow | null {
  if (market.status === 0 || market.status === 1) {
    return null;
  }

  if (market.status === 2 || market.status === 3) {
    const anchorStart =
      market.strike_locked_ts > 0 ? market.strike_locked_ts : market.betting_close_ts;
    const anchorEnd =
      market.settle_ts > 0
        ? market.settle_ts
        : Math.max(market.expiry_ts, market.betting_close_ts + 3600);
    if (anchorStart <= 0 || anchorEnd - anchorStart < 120) {
      return null;
    }
    const startTs = Math.max(anchorStart - 900, anchorEnd - MAX_WINDOW_SEC);
    return { startTs, endTs: anchorEnd };
  }

  // Voided (status === 4)
  if (market.strike_locked_ts > 0) {
    const anchorEnd = Math.max(market.expiry_ts, market.strike_locked_ts + 3600);
    if (anchorEnd - market.strike_locked_ts < 120) {
      return null;
    }
    const startTs = Math.max(market.strike_locked_ts - 900, anchorEnd - MAX_WINDOW_SEC);
    return { startTs, endTs: anchorEnd };
  }

  const anchorEnd =
    market.lock_deadline > market.betting_close_ts
      ? market.lock_deadline
      : market.betting_close_ts + 2400;
  if (market.betting_close_ts <= 0 || anchorEnd - market.betting_close_ts < 120) {
    return null;
  }
  const startTs = Math.max(market.betting_close_ts - 1800, anchorEnd - MAX_WINDOW_SEC);
  return { startTs, endTs: anchorEnd };
}

export function buildFinalizedChartSeries(
  candles: LiveCandlePoint[],
  market: {
    status: number;
    betting_close_ts: number;
    strike_locked_ts: number;
    strikeUsd: number;
    expiry_ts: number;
    settle_ts: number;
    settlePriceUsd: number;
  },
  isLabMode: boolean,
): { points: LiveCandlePoint[]; usedSynthetic: boolean } {
  const buildSyntheticSettled = (): LiveCandlePoint[] => {
    const pts: LiveCandlePoint[] = [];
    const lockTs =
      market.strike_locked_ts > 0 ? market.strike_locked_ts : market.betting_close_ts;
    const rawSettleTs = market.settle_ts > 0 ? market.settle_ts : market.expiry_ts;
    if (
      market.betting_close_ts > 0 &&
      lockTs > market.betting_close_ts &&
      market.strikeUsd > 0
    ) {
      pts.push({ ts: market.betting_close_ts, priceUsd: market.strikeUsd, isLive: false });
    }
    if (lockTs > 0 && market.strikeUsd > 0) {
      pts.push({ ts: lockTs, priceUsd: market.strikeUsd, isLive: false });
    }
    if (market.settlePriceUsd > 0) {
      const endTs = Math.max(rawSettleTs, lockTs > 0 ? lockTs + 1 : 1);
      pts.push({ ts: endTs, priceUsd: market.settlePriceUsd, isLive: false });
    }
    return pts;
  };

  if (isLabMode && market.settlePriceUsd > 0 && market.strikeUsd > 0) {
    return { points: buildSyntheticSettled(), usedSynthetic: true };
  }

  if (market.settlePriceUsd > 0 && market.settle_ts > 0) {
    const beforeSettle = candles.filter((pt) => pt.ts < market.settle_ts);
    if (beforeSettle.length >= 1) {
      return {
        points: [
          ...beforeSettle,
          { ts: market.settle_ts, priceUsd: market.settlePriceUsd, isLive: false },
        ],
        usedSynthetic: false,
      };
    }
    if (market.strikeUsd > 0) {
      return { points: buildSyntheticSettled(), usedSynthetic: true };
    }
  }

  return { points: candles, usedSynthetic: false };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeCandles(rawPoints: LiveCandlePoint[]): LiveCandlePoint[] {
  const byTs = new Map<number, LiveCandlePoint>();
  for (const pt of rawPoints) {
    if (
      !Number.isFinite(pt.ts) ||
      pt.ts <= 0 ||
      !Number.isFinite(pt.priceUsd) ||
      pt.priceUsd <= 0
    ) {
      continue;
    }
    byTs.set(pt.ts, pt);
  }
  return Array.from(byTs.values()).sort((a, b) => a.ts - b.ts);
}

/**
 * Fetches 1-minute USD spot candles for BTC, ETH, or XLM with automatic fallback:
 * Coinbase Exchange (USD) -> Binance Vision global mirror (USDT) -> null (caller uses Reflector 5m).
 */
export async function fetchLiveMarketCandles(
  asset: "BTC" | "ETH" | "XLM",
  window?: CandleWindow,
): Promise<LiveFeedResult | null> {
  const upper = asset.toUpperCase() as "BTC" | "ETH" | "XLM";
  const hasWindow = Boolean(window);
  const startTs = window ? Math.floor(Math.max(0, window.startTs)) : 0;
  const endTs = window ? Math.floor(Math.max(startTs + 60, window.endTs)) : 0;

  const filterWindow = (pts: LiveCandlePoint[]) =>
    hasWindow ? pts.filter((pt) => pt.ts >= startTs - 60 && pt.ts <= endTs) : pts;

  // 1. Coinbase Exchange public candles (newest first: [time, low, high, open, close, volume])
  try {
    const query = hasWindow
      ? `granularity=60&start=${encodeURIComponent(new Date(startTs * 1000).toISOString())}&end=${encodeURIComponent(new Date(endTs * 1000).toISOString())}`
      : "granularity=60";
    const raw = await fetchJsonWithTimeout(
      `https://api.exchange.coinbase.com/products/${upper}-USD/candles?${query}`,
      6000,
    );
    if (Array.isArray(raw)) {
      const mapped: LiveCandlePoint[] = [];
      for (const row of raw) {
        if (!Array.isArray(row) || row.length < 5) continue;
        mapped.push({
          ts: Number(row[0]),
          lowUsd: Number(row[1]),
          highUsd: Number(row[2]),
          priceUsd: Number(row[4]),
        });
      }
      const points = filterWindow(normalizeCandles(mapped));
      if (points.length >= 2) {
        return {
          source: "coinbase",
          points,
          fetchedAt: Math.floor(Date.now() / 1000),
        };
      }
    }
  } catch {
    // Fall through to Binance Vision mirror
  }

  // 2. Binance Vision global market data mirror ([openTimeMs, open, high, low, close, ...])
  try {
    const query = hasWindow
      ? `symbol=${upper}USDT&interval=1m&startTime=${startTs * 1000}&endTime=${endTs * 1000}&limit=300`
      : `symbol=${upper}USDT&interval=1m&limit=300`;
    const raw = await fetchJsonWithTimeout(
      `https://data-api.binance.vision/api/v3/klines?${query}`,
      6000,
    );
    if (Array.isArray(raw)) {
      const mapped: LiveCandlePoint[] = [];
      for (const row of raw) {
        if (!Array.isArray(row) || row.length < 5) continue;
        mapped.push({
          ts: Math.floor(Number(row[0]) / 1000),
          highUsd: Number(row[2]),
          lowUsd: Number(row[3]),
          priceUsd: Number(row[4]),
        });
      }
      const points = filterWindow(normalizeCandles(mapped));
      if (points.length >= 2) {
        return {
          source: "binance",
          points,
          fetchedAt: Math.floor(Date.now() / 1000),
        };
      }
    }
  } catch {
    // Caller falls back to Reflector 5-minute on-chain history
  }

  return null;
}
