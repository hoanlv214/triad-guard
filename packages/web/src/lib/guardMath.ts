export const TARGET_DECIMALS = 14;
export const SCALE_1E14 = 100_000_000_000_000n;
export const BPS_DENOM = 10_000n;

export enum RejectReason {
  Accepted = 0,
  CallFailed = 1,
  InvalidDecimals = 2,
  NonPositivePrice = 3,
  Overflow = 4,
  FutureTimestamp = 5,
  StalePrice = 6,
  DeviationExceeded = 7,
  PreMinTimestamp = 8,
}

export const REJECT_LABELS: Record<RejectReason, string> = {
  [RejectReason.Accepted]: "Accepted",
  [RejectReason.CallFailed]: "CallFailed",
  [RejectReason.InvalidDecimals]: "InvalidDecimals",
  [RejectReason.NonPositivePrice]: "NonPositivePrice",
  [RejectReason.Overflow]: "Overflow",
  [RejectReason.FutureTimestamp]: "FutureTimestamp",
  [RejectReason.StalePrice]: "StalePrice",
  [RejectReason.DeviationExceeded]: "DeviationExceeded",
  [RejectReason.PreMinTimestamp]: "PreMinTimestamp (< min_ts)",
};

export interface SimSourceInput {
  id: string;
  label: string;
  priceUsd: number;
  decimals: number;
  expectedDecimals: number;
  ageSeconds: number; // negative => future timestamp
  maxAgeSeconds: number;
  panics: boolean;
}

export interface EvaluatedSource {
  id: string;
  label: string;
  price14: bigint;
  priceUsd: number;
  ageSeconds: number;
  maxAgeSeconds: number;
  deviationBps: number;
  reason: RejectReason;
}

export interface GuardSimResult {
  ok: boolean;
  errorCode: number; // 0 ok, 2 InsufficientSources, 3 ExcessiveDeviation
  errorMessage: string;
  price14: bigint;
  priceUsd: number;
  sourcesUsed: number;
  oldestAgeSeconds: number;
  sources: EvaluatedSource[];
}

export interface VaultComparison {
  scenarioName: string;
  unprotectedPriceUsd: number;
  unprotectedError: string | null;
  unprotectedMaxBorrowUsd: number;
  unprotectedLiquidatable: boolean;
  unprotectedLossUsd: number;
  guardedPriceUsd: number | null;
  guardedError: string | null;
  guardedMaxBorrowUsd: number | null;
  guardedLiquidatable: boolean | null;
  guardedLossUsd: number;
}

export function computeDeviationBps(price: bigint, reference: bigint): number {
  if (price <= 0n || reference <= 0n) return 0xffffffff;
  const diff = price >= reference ? price - reference : reference - price;
  return Number((diff * BPS_DENOM) / reference);
}

export function exceedsPairwiseBps(lo: bigint, hi: bigint, maxBps: number): boolean {
  if (lo <= 0n || hi < lo) return true;
  return (hi - lo) * BPS_DENOM > lo * BigInt(maxBps);
}

export function deviatesFromRefBps(price: bigint, ref: bigint, maxBps: number): boolean {
  if (ref <= 0n || price <= 0n) return true;
  const diff = price >= ref ? price - ref : ref - price;
  return diff * BPS_DENOM > ref * BigInt(maxBps);
}

function toPrice14(priceUsd: number, decimals: number): bigint {
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return 0n;
  // Convert float USD into raw integer at `decimals`, then scale to 14 decimals
  // exactly mirroring on-chain behavior.
  const scaled = BigInt(Math.round(priceUsd * 1e8)) * (SCALE_1E14 / 100_000_000n);
  if (decimals === 14) return scaled;
  if (decimals > 14) {
    // Raw value at `decimals` is scaled * 10^(decimals-14); dividing back yields scaled
    // unless `expectedDecimals` check rejects first.
    return scaled;
  }
  return scaled;
}

export function evaluateGuardSimulation(
  inputs: SimSourceInput[],
  maxDeviationBps: number,
  minSources = 2,
): GuardSimResult {
  const reports: EvaluatedSource[] = [];
  const cands: { idx: number; price14: bigint; age: number }[] = [];

  for (let i = 0; i < inputs.length; i++) {
    const s = inputs[i];
    if (s.panics) {
      reports.push({
        id: s.id,
        label: s.label,
        price14: 0n,
        priceUsd: 0,
        ageSeconds: s.ageSeconds,
        maxAgeSeconds: s.maxAgeSeconds,
        deviationBps: 0,
        reason: RejectReason.CallFailed,
      });
      continue;
    }

    if (s.decimals !== s.expectedDecimals) {
      reports.push({
        id: s.id,
        label: s.label,
        price14: 0n,
        priceUsd: s.priceUsd,
        ageSeconds: s.ageSeconds,
        maxAgeSeconds: s.maxAgeSeconds,
        deviationBps: 0,
        reason: RejectReason.InvalidDecimals,
      });
      continue;
    }

    const p14 = toPrice14(s.priceUsd, s.decimals);
    if (p14 <= 0n) {
      reports.push({
        id: s.id,
        label: s.label,
        price14: 0n,
        priceUsd: 0,
        ageSeconds: s.ageSeconds,
        maxAgeSeconds: s.maxAgeSeconds,
        deviationBps: 0,
        reason: RejectReason.NonPositivePrice,
      });
      continue;
    }

    if (s.ageSeconds < 0) {
      reports.push({
        id: s.id,
        label: s.label,
        price14: p14,
        priceUsd: Number(p14) / 1e14,
        ageSeconds: s.ageSeconds,
        maxAgeSeconds: s.maxAgeSeconds,
        deviationBps: 0,
        reason: RejectReason.FutureTimestamp,
      });
      continue;
    }

    if (s.ageSeconds > s.maxAgeSeconds) {
      reports.push({
        id: s.id,
        label: s.label,
        price14: p14,
        priceUsd: Number(p14) / 1e14,
        ageSeconds: s.ageSeconds,
        maxAgeSeconds: s.maxAgeSeconds,
        deviationBps: 0,
        reason: RejectReason.StalePrice,
      });
      continue;
    }

    reports.push({
      id: s.id,
      label: s.label,
      price14: p14,
      priceUsd: Number(p14) / 1e14,
      ageSeconds: s.ageSeconds,
      maxAgeSeconds: s.maxAgeSeconds,
      deviationBps: 0,
      reason: RejectReason.Accepted,
    });
    cands.push({ idx: i, price14: p14, age: s.ageSeconds });
  }

  if (cands.length < minSources) {
    return {
      ok: false,
      errorCode: 2,
      errorMessage: "InsufficientSources (#2): fewer than 2 fresh valid oracles",
      price14: 0n,
      priceUsd: 0,
      sourcesUsed: 0,
      oldestAgeSeconds: 0,
      sources: reports,
    };
  }

  const sorted = [...cands].sort((a, b) => (a.price14 < b.price14 ? -1 : a.price14 > b.price14 ? 1 : 0));
  const mid =
    sorted.length % 2 === 1
      ? sorted[Math.floor(sorted.length / 2)].price14
      : sorted[sorted.length / 2 - 1].price14 +
        (sorted[sorted.length / 2].price14 - sorted[sorted.length / 2 - 1].price14) / 2n;

  let survivors: typeof cands = [];

  if (cands.length === 2) {
    const lo = sorted[0].price14;
    const hi = sorted[1].price14;
    const spread = computeDeviationBps(hi, lo);
    reports[cands[0].idx].deviationBps = spread;
    reports[cands[1].idx].deviationBps = spread;
    if (exceedsPairwiseBps(lo, hi, maxDeviationBps)) {
      reports[cands[0].idx].reason = RejectReason.DeviationExceeded;
      reports[cands[1].idx].reason = RejectReason.DeviationExceeded;
      return {
        ok: false,
        errorCode: 3,
        errorMessage: `ExcessiveDeviation (#3): 2-source spread ${spread} bps > ${maxDeviationBps} bps`,
        price14: 0n,
        priceUsd: 0,
        sourcesUsed: 0,
        oldestAgeSeconds: 0,
        sources: reports,
      };
    }
    survivors = cands;
  } else {
    for (const c of cands) {
      reports[c.idx].deviationBps = computeDeviationBps(c.price14, mid);
      if (deviatesFromRefBps(c.price14, mid, maxDeviationBps)) {
        reports[c.idx].reason = RejectReason.DeviationExceeded;
      } else {
        survivors.push(c);
      }
    }

    if (survivors.length < minSources) {
      return {
        ok: false,
        errorCode: 3,
        errorMessage: "ExcessiveDeviation (#3): fewer than 2 sources within deviation bound",
        price14: 0n,
        priceUsd: 0,
        sourcesUsed: 0,
        oldestAgeSeconds: 0,
        sources: reports,
      };
    }

    if (survivors.length === 2) {
      const sSorted = [...survivors].sort((a, b) => (a.price14 < b.price14 ? -1 : a.price14 > b.price14 ? 1 : 0));
      if (exceedsPairwiseBps(sSorted[0].price14, sSorted[1].price14, maxDeviationBps)) {
        const spread = computeDeviationBps(sSorted[1].price14, sSorted[0].price14);
        reports[survivors[0].idx].deviationBps = spread;
        reports[survivors[1].idx].deviationBps = spread;
        reports[survivors[0].idx].reason = RejectReason.DeviationExceeded;
        reports[survivors[1].idx].reason = RejectReason.DeviationExceeded;
        return {
          ok: false,
          errorCode: 3,
          errorMessage: `ExcessiveDeviation (#3): surviving pair diverges by ${spread} bps`,
          price14: 0n,
          priceUsd: 0,
          sourcesUsed: 0,
          oldestAgeSeconds: 0,
          sources: reports,
        };
      }
    }
  }

  const finalSorted = [...survivors].sort((a, b) => (a.price14 < b.price14 ? -1 : a.price14 > b.price14 ? 1 : 0));
  const finalPrice14 =
    finalSorted.length % 2 === 1
      ? finalSorted[Math.floor(finalSorted.length / 2)].price14
      : finalSorted[finalSorted.length / 2 - 1].price14 +
        (finalSorted[finalSorted.length / 2].price14 - finalSorted[finalSorted.length / 2 - 1].price14) / 2n;

  for (const s of survivors) {
    reports[s.idx].deviationBps = computeDeviationBps(s.price14, finalPrice14);
  }

  const oldestAge = Math.max(...survivors.map((s) => s.age));

  return {
    ok: true,
    errorCode: 0,
    errorMessage: "",
    price14: finalPrice14,
    priceUsd: Number(finalPrice14) / 1e14,
    sourcesUsed: survivors.length,
    oldestAgeSeconds: oldestAge,
    sources: reports,
  };
}

export function simulateVaultComparison(
  scenarioName: string,
  inputs: SimSourceInput[],
  trueMarketUsd: number,
  maxDeviationBps: number,
  collateralBtc = 1.0,
  existingSafeDebtUsd = 30_000,
): VaultComparison {
  const o1 = inputs[0];
  let unprotectedPriceUsd = 0;
  let unprotectedError: string | null = null;
  let unprotectedMaxBorrowUsd = 0;
  let unprotectedLiquidatable = false;
  let unprotectedLossUsd = 0;

  if (o1.panics || o1.priceUsd <= 0) {
    unprotectedError = "OracleUnavailable (#2)";
  } else {
    // Naive single-oracle consumer assumes 14 decimals without checking decimals()
    const decimalScaleFactor = Math.pow(10, o1.decimals - o1.expectedDecimals);
    unprotectedPriceUsd = o1.priceUsd * decimalScaleFactor;
    unprotectedMaxBorrowUsd = collateralBtc * unprotectedPriceUsd * 0.75;
    const liqThresholdUsd = collateralBtc * unprotectedPriceUsd * 0.85;
    unprotectedLiquidatable = existingSafeDebtUsd > liqThresholdUsd;
    const trueMaxBorrow = collateralBtc * trueMarketUsd * 0.75;
    if (unprotectedMaxBorrowUsd > trueMaxBorrow) {
      unprotectedLossUsd = unprotectedMaxBorrowUsd - trueMaxBorrow;
    } else if (unprotectedLiquidatable && existingSafeDebtUsd <= collateralBtc * trueMarketUsd * 0.85) {
      // Unfair liquidation seizes collateral worth existingSafeDebtUsd * 1.10 at inflated loss
      unprotectedLossUsd = collateralBtc * trueMarketUsd - existingSafeDebtUsd;
    }
  }

  const guard = evaluateGuardSimulation(inputs, maxDeviationBps, 2);
  let guardedPriceUsd: number | null = null;
  let guardedError: string | null = null;
  let guardedMaxBorrowUsd: number | null = null;
  let guardedLiquidatable: boolean | null = null;
  let guardedLossUsd = 0;

  if (!guard.ok) {
    guardedError = guard.errorMessage;
  } else {
    guardedPriceUsd = guard.priceUsd;
    guardedMaxBorrowUsd = collateralBtc * guard.priceUsd * 0.75;
    guardedLiquidatable = existingSafeDebtUsd > collateralBtc * guard.priceUsd * 0.85;
    const trueMaxBorrow = collateralBtc * trueMarketUsd * 0.75;
    if (guardedMaxBorrowUsd > trueMaxBorrow + 1) {
      guardedLossUsd = guardedMaxBorrowUsd - trueMaxBorrow;
    }
  }

  return {
    scenarioName,
    unprotectedPriceUsd,
    unprotectedError,
    unprotectedMaxBorrowUsd,
    unprotectedLiquidatable,
    unprotectedLossUsd,
    guardedPriceUsd,
    guardedError,
    guardedMaxBorrowUsd,
    guardedLiquidatable,
    guardedLossUsd,
  };
}
