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
): Promise<LiveFeedResult | null> {
  const upper = asset.toUpperCase() as "BTC" | "ETH" | "XLM";

  // 1. Coinbase Exchange Exchange public candles (newest first: [time, low, high, open, close, volume])
  try {
    const raw = await fetchJsonWithTimeout(
      `https://api.exchange.coinbase.com/products/${upper}-USD/candles?granularity=60`,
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
      const points = normalizeCandles(mapped);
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
    const raw = await fetchJsonWithTimeout(
      `https://data-api.binance.vision/api/v3/klines?symbol=${upper}USDT&interval=1m&limit=300`,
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
      const points = normalizeCandles(mapped);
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
