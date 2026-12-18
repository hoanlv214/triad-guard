import { RejectReason } from "./guardMath";
import type { OnChainGuardReport } from "./stellarClient";

export const FEED_DISPLAY_NAMES: Record<string, string> = {
  refl: "Reflector",
  reds: "RedStone",
  chnl: "Chainlink",
  a: "Feed A",
  b: "Feed B",
  c: "Feed C",
};

export interface GuardSourceStatus {
  id: string;
  name: string;
  ok: boolean;
  isWaiting: boolean;
  statusText: string;
  reason: number;
  age: number;
}

export interface GuardBlockerSummary {
  state: "loading" | "ready" | "paused_sources" | "paused_deviation";
  ready: boolean;
  readyCount: number;
  totalCount: number;
  shortBadge: string;
  headline: string;
  detail: string;
  perSource: GuardSourceStatus[];
}

export interface DecodedContractError {
  title: string;
  detail: string;
  code?: number;
  raw?: string;
}

export function formatAgeShort(ageSec: number): string {
  if (!Number.isFinite(ageSec) || ageSec <= 0) return "0s";
  const rounded = Math.round(ageSec);
  if (rounded < 60) return `${rounded}s`;
  if (rounded < 3600) {
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    if (rounded < 600 && secs > 0) {
      return `${mins}m ${secs}s`;
    }
    return `${mins}m`;
  }
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  return `${hours}h ${mins}m`;
}

export function countAcceptedSources(report: OnChainGuardReport | null): number {
  if (!report) return 0;
  return report.reports.filter((r) => r.reason === RejectReason.Accepted).length;
}

export function describeRejectReasonShort(reason: number, ageSec?: number): string {
  const hasAge = ageSec !== undefined && Number.isFinite(ageSec) && ageSec > 0;
  switch (reason) {
    case RejectReason.Accepted:
      return hasAge ? `Fresh · ${formatAgeShort(ageSec)}` : "Fresh";
    case RejectReason.StalePrice:
      return hasAge ? `Stale · ${formatAgeShort(ageSec)}` : "Stale price";
    case RejectReason.PreMinTimestamp:
      return hasAge ? `Pre-close · ${formatAgeShort(ageSec)}` : "Waiting for new update";
    case RejectReason.DeviationExceeded:
      return "Spread > ±2%";
    case RejectReason.CallFailed:
      return "Feed offline";
    case RejectReason.InvalidDecimals:
      return "Wrong decimals";
    case RejectReason.NonPositivePrice:
      return "Invalid price";
    case RejectReason.Overflow:
      return "Overflow";
    case RejectReason.FutureTimestamp:
      return "Clock ahead";
    default:
      return `Code #${reason}`;
  }
}

export function summarizeGuardBlocker(
  report: OnChainGuardReport | null,
  context: "live" | "lock" | "settle",
  deadlineLabel?: string,
): GuardBlockerSummary {
  if (report === null) {
    return {
      state: "loading",
      ready: false,
      readyCount: 0,
      totalCount: 3,
      shortBadge: "Syncing",
      headline: "Checking 3-oracle quorum...",
      detail: "Reading Reflector, RedStone, and Chainlink on Stellar Testnet.",
      perSource: [],
    };
  }

  const totalCount = report.reports.length || 3;
  const perSource: GuardSourceStatus[] = report.reports.map((r) => {
    const name = FEED_DISPLAY_NAMES[r.id] ?? r.id;
    const ok = r.reason === RejectReason.Accepted;
    const isWaiting = r.reason === RejectReason.PreMinTimestamp;
    return {
      id: r.id,
      name,
      ok,
      isWaiting,
      statusText: describeRejectReasonShort(r.reason, r.age),
      reason: r.reason,
      age: r.age,
    };
  });

  if (report.ok) {
    return {
      state: "ready",
      ready: true,
      readyCount: report.sources_used,
      totalCount,
      shortBadge: `${report.sources_used}/${totalCount}`,
      headline: `Oracle quorum ready (${report.sources_used}/${totalCount})`,
      detail: "",
      perSource,
    };
  }

  const readyCount = countAcceptedSources(report);
  const failedFeeds = perSource.filter((s) => !s.ok);
  const failedSummary =
    failedFeeds.length > 0
      ? failedFeeds.map((s) => `${s.name} (${s.statusText})`).join(", ")
      : "oracle feeds";

  if (report.error_code === 3) {
    const refundClause =
      context !== "live" && deadlineLabel
        ? `; if spread remains > ±2% by ${deadlineLabel}, 100% refund unlocks automatically`
        : "";
    return {
      state: "paused_deviation",
      ready: false,
      readyCount,
      totalCount,
      shortBadge: "Paused · Spread",
      headline: "Blocked by PriceGuard: Oracle spread > ±2%",
      detail:
        context === "live"
          ? `PriceGuard paused live median because ${failedSummary} exceed ±2% deviation.`
          : `PriceGuard failed closed because ${failedSummary} exceed the ±2% deviation guard${refundClause}.`,
      perSource,
    };
  }

  const hasStale = failedFeeds.some((s) => s.reason === RejectReason.StalePrice);
  const hasWaiting = failedFeeds.some((s) => s.reason === RejectReason.PreMinTimestamp);
  const shortBadge = hasStale
    ? `${readyCount}/${totalCount} · Stale`
    : hasWaiting
      ? `${readyCount}/${totalCount} · Waiting`
      : `${readyCount}/${totalCount} · Paused`;

  const headline =
    context === "live"
      ? `Live median paused (${readyCount}/${totalCount} fresh · need ≥2)`
      : `Waiting for ≥2 fresh oracles (${readyCount}/${totalCount} ready)`;

  let detail = "";
  if (context === "lock") {
    const refundClause = deadlineLabel
      ? `; if quorum isn't reached by ${deadlineLabel}, 100% refund unlocks automatically`
      : "";
    detail = `${failedSummary} haven't published a fresh price after close. TriadGuard fails closed rather than locking on 1 oracle${refundClause}.`;
  } else if (context === "settle") {
    const refundClause = deadlineLabel
      ? `; if quorum isn't reached by ${deadlineLabel}, 100% refund unlocks automatically`
      : "";
    detail = `${failedSummary} haven't published a fresh price after expiry. TriadGuard fails closed rather than settling on 1 oracle${refundClause}.`;
  } else {
    detail = `Need ≥2 fresh feeds within max age (${failedSummary}).`;
  }

  return {
    state: "paused_sources",
    ready: false,
    readyCount,
    totalCount,
    shortBadge,
    headline,
    detail,
    perSource,
  };
}

export function extractContractErrorCode(message: string): number | null {
  const match = /Error\(\s*Contract\s*,\s*#(\d+)\s*\)/i.exec(message);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

const MARKET_ERROR_MAP: Record<number, { title: string; detail: string }> = {
  1: {
    title: "Invalid round parameters (Contract #1)",
    detail: "Market configuration parameters were rejected by the contract.",
  },
  2: {
    title: "Round not found (Contract #2)",
    detail: "The selected market ID does not exist on this contract.",
  },
  3: {
    title: "Betting is closed (Contract #3)",
    detail: "The betting close timestamp has passed for this round.",
  },
  4: {
    title: "Bet too small (Contract #4)",
    detail: "Minimum bet is 1.00 XLM.",
  },
  5: {
    title: "Round already finalized (Contract #5)",
    detail: "This round is already settled or refunded.",
  },
  6: {
    title: "Too early for this action (Contract #6)",
    detail: "Wait until the round window opens before submitting this transaction.",
  },
  7: {
    title: "Action window closed (Contract #7)",
    detail: "The lock or settle deadline has passed — trigger a 100% refund instead.",
  },
  8: {
    title: "Window still open (Contract #8)",
    detail: "Cannot trigger a timeout refund before the lock or settle deadline passes.",
  },
  10: {
    title: "Nothing to claim (Contract #10)",
    detail: "This wallet has no winning stake or refundable balance in this round.",
  },
  11: {
    title: "Already claimed (Contract #11)",
    detail: "Payout or refund for this wallet has already been claimed.",
  },
  12: {
    title: "Arithmetic overflow (Contract #12)",
    detail: "Calculation exceeded safe integer bounds on-chain.",
  },
  13: {
    title: "Round not finalized yet (Contract #13)",
    detail: "Wait for settlement or timeout refund before claiming.",
  },
  14: {
    title: "Target price already locked (Contract #14)",
    detail: "This round's target price has already been locked on-chain.",
  },
  15: {
    title: "Target price not locked yet (Contract #15)",
    detail: "Lock Target Price must succeed before the round can settle.",
  },
};

export function formatContractError(
  err: unknown,
  ctx?: {
    method?: string;
    quorumReport?: OnChainGuardReport | null;
    deadlineLabel?: string;
  },
): DecodedContractError {
  const raw = err instanceof Error ? err.message : String(err);

  if (/reject|declin|cancel|denied/i.test(raw) && !/Error\(\s*Contract/i.test(raw)) {
    return {
      title: "Transaction cancelled",
      detail: "Signature request was cancelled in your wallet.",
      raw,
    };
  }

  const code = extractContractErrorCode(raw);
  if (code === 9) {
    const contextKind = ctx?.method === "settle" ? "settle" : "lock";
    if (ctx?.quorumReport && !ctx.quorumReport.ok) {
      const summary = summarizeGuardBlocker(
        ctx.quorumReport,
        contextKind,
        ctx.deadlineLabel,
      );
      return {
        code: 9,
        title: "Blocked by 3-Oracle Guard (Contract #9)",
        detail: `${summary.headline}. ${summary.detail}`,
        raw,
      };
    }
    return {
      code: 9,
      title: "Blocked by 3-Oracle Guard (Contract #9)",
      detail:
        "Fewer than 2 fresh post-cutoff oracles agreed within ±2%. TriadGuard fails closed until ≥2 fresh feeds confirm a price (or 100% refund unlocks after the deadline).",
      raw,
    };
  }

  if (code !== null && MARKET_ERROR_MAP[code]) {
    return {
      code,
      title: MARKET_ERROR_MAP[code].title,
      detail: MARKET_ERROR_MAP[code].detail,
      raw,
    };
  }

  if (code !== null) {
    return {
      code,
      title: `Contract rejected transaction (#${code})`,
      detail: "The smart contract rejected this call for the current market state.",
      raw,
    };
  }

  return {
    title: "Transaction failed",
    detail: raw || "Unexpected error while simulating or submitting transaction.",
    raw,
  };
}
