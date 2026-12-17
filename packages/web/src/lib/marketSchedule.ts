import { formatUsd, type OnChainMarket } from "./marketMath";

export type MarketCadence = "1h" | "4h" | "daily" | "weekly";

export const CADENCE_RANK: Record<MarketCadence, number> = {
  "1h": 1,
  "4h": 2,
  daily: 3,
  weekly: 4,
};

export const ASSET_RANK: Record<string, number> = {
  BTC: 1,
  ETH: 2,
  XLM: 3,
  SOL: 4,
};

export interface MarketScheduleMeta {
  cadence: MarketCadence;
  cadenceBadge: string;
  slug: string;
  anchorRule: string;
  shortDateUtc: string;
  question: string;
}

const ASSET_FULL_NAMES: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  XLM: "Stellar Lumens",
  SOL: "Solana",
};

const MONDAY_EPOCH_OFFSET = 345_600; // 1970-01-05 00:00:00 UTC

function formatShortDateUtc(ts: number): string {
  const d = new Date(ts * 1000);
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const day = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${mon} ${day} · ${hh}:${mm} UTC`;
}

export function classifyMarketSchedule(
  market: Pick<OnChainMarket, "asset" | "strikeUsd" | "betting_close_ts" | "expiry_ts">,
): MarketScheduleMeta {
  const asset = market.asset.toUpperCase();
  const fullName = ASSET_FULL_NAMES[asset] ?? asset;

  if (market.expiry_ts <= 0 || market.strikeUsd <= 0) {
    const closeStr = formatShortDateUtc(market.betting_close_ts);
    const dClose = new Date(market.betting_close_ts * 1000);
    const hhmmClose = `${String(dClose.getUTCHours()).padStart(2, "0")}:${String(dClose.getUTCMinutes()).padStart(2, "0")} UTC`;
    return {
      cadence: "1h",
      cadenceBadge: "1H ROUND",
      slug: `${asset.toLowerCase()}-updown-1h-close-${market.betting_close_ts}`,
      anchorRule: `Betting closes at ${hhmmClose}. Target price locks from 3 oracles right after.`,
      shortDateUtc: closeStr,
      question: `Will ${fullName} (${asset}) go Up or Down in 1 hour?`,
    };
  }

  const exp = market.expiry_ts;
  const closeGap = exp - market.betting_close_ts;

  const isMondayMidnight =
    exp >= MONDAY_EPOCH_OFFSET && (exp - MONDAY_EPOCH_OFFSET) % 604_800 === 0;
  const isMidnight = exp > 0 && exp % 86_400 === 0;
  const isFourHour = exp > 0 && exp % 14_400 === 0;

  let cadence: MarketCadence;
  let cadenceBadge: string;
  let anchorRule: string;

  if (isMondayMidnight && closeGap >= 3000) {
    cadence = "weekly";
    cadenceBadge = "WEEKLY UTC";
    anchorRule = "Weekly Monday 00:00 UTC Close · Strike locked from 3-oracle spot at open";
  } else if (isMidnight) {
    cadence = "daily";
    cadenceBadge = "DAILY UTC";
    anchorRule = "Daily 00:00 UTC Close · Strike locked from 3-oracle spot at open";
  } else if (isFourHour) {
    cadence = "4h";
    cadenceBadge = "4H UTC";
    anchorRule = "4-Hour UTC Boundary · Strike locked from 3-oracle spot at open";
  } else {
    cadence = "1h";
    cadenceBadge = "1H";
    anchorRule = "1-Hour Horizon · Expiry = strike_locked_ts + 3600s";
  }

  const slug = `${asset.toLowerCase()}-updown-${cadence}-${exp}`;
  const d = new Date(exp * 1000);
  const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
  const monDay = `${d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${d.getUTCDate()}`;

  const question = `Will ${fullName} (${asset}) finish above ${formatUsd(market.strikeUsd, asset)} at ${hhmm} (${monDay})?`;

  return {
    cadence,
    cadenceBadge,
    slug,
    anchorRule,
    shortDateUtc: formatShortDateUtc(exp),
    question,
  };
}

export function compareMarketsByTimeframe(
  a: Pick<OnChainMarket, "id" | "asset" | "strikeUsd" | "betting_close_ts" | "expiry_ts">,
  b: Pick<OnChainMarket, "id" | "asset" | "strikeUsd" | "betting_close_ts" | "expiry_ts">,
): number {
  const cadA = classifyMarketSchedule(a).cadence;
  const cadB = classifyMarketSchedule(b).cadence;
  const rankDiff = CADENCE_RANK[cadA] - CADENCE_RANK[cadB];
  if (rankDiff !== 0) return rankDiff;

  const expDiff = a.expiry_ts - b.expiry_ts;
  if (expDiff !== 0) return expDiff;

  const assetDiff =
    (ASSET_RANK[a.asset.toUpperCase()] ?? 99) - (ASSET_RANK[b.asset.toUpperCase()] ?? 99);
  if (assetDiff !== 0) return assetDiff;

  return a.id - b.id;
}

export function readEventSlugFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("event");
  return raw ? raw.trim().toLowerCase() : null;
}

export function syncEventSlugInLocation(slug: string): void {
  if (typeof window === "undefined" || !slug) return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("event") === slug) return;
    url.searchParams.set("event", slug);
    window.history.replaceState(null, "", url.toString());
  } catch {
    // Ignore history API restrictions
  }
}
