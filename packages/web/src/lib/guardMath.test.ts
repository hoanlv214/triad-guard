import { describe, expect, it } from "vitest";
import {
  evaluateGuardSimulation,
  RejectReason,
  simulateVaultComparison,
  type SimSourceInput,
} from "./guardMath";

function healthyInputs(): SimSourceInput[] {
  return [
    {
      id: "refl",
      label: "Reflector",
      priceUsd: 45_000,
      decimals: 14,
      expectedDecimals: 14,
      ageSeconds: 120,
      maxAgeSeconds: 900,
      panics: false,
    },
    {
      id: "reds",
      label: "RedStone",
      priceUsd: 45_010,
      decimals: 8,
      expectedDecimals: 8,
      ageSeconds: 300,
      maxAgeSeconds: 3600,
      panics: false,
    },
    {
      id: "chnl",
      label: "Chainlink",
      priceUsd: 44_990,
      decimals: 18,
      expectedDecimals: 18,
      ageSeconds: 420,
      maxAgeSeconds: 3600,
      panics: false,
    },
  ];
}

describe("guardMath TS mirror", () => {
  it("computes median across 3 healthy oracles", () => {
    const res = evaluateGuardSimulation(healthyInputs(), 200);
    expect(res.ok).toBe(true);
    expect(res.sourcesUsed).toBe(3);
    expect(res.priceUsd).toBe(45_000);
    expect(res.oldestAgeSeconds).toBe(420);
  });

  it("blocks stale price during crash while unprotected suffers bad debt", () => {
    const inputs = healthyInputs();
    inputs[0].priceUsd = 45_000;
    inputs[0].ageSeconds = 2000; // > 900s
    inputs[1].priceUsd = 27_000;
    inputs[2].priceUsd = 27_000;
    const cmp = simulateVaultComparison("Stale crash", inputs, 27_000, 200);
    expect(cmp.unprotectedLossUsd).toBeCloseTo(13_500, 0);
    expect(cmp.guardedPriceUsd).toBe(27_000);
    expect(cmp.guardedLossUsd).toBe(0);
  });

  it("excludes +40% outlier and catches wrong decimals", () => {
    const inputs = healthyInputs();
    inputs[0].priceUsd = 63_000;
    const resPump = evaluateGuardSimulation(inputs, 200);
    expect(resPump.ok).toBe(true);
    expect(resPump.sources[0].reason).toBe(RejectReason.DeviationExceeded);
    expect(resPump.sources[0].deviationBps).toBe(3996);

    const decInputs = healthyInputs();
    decInputs[0].decimals = 18;
    const resDec = evaluateGuardSimulation(decInputs, 200);
    expect(resDec.ok).toBe(true);
    expect(resDec.sources[0].reason).toBe(RejectReason.InvalidDecimals);
  });

  it("explicitly models 2-of-3 collusion limit", () => {
    const inputs = healthyInputs();
    inputs[0].priceUsd = 63_000;
    inputs[1].priceUsd = 63_000;
    const cmp = simulateVaultComparison("2/3 collusion", inputs, 45_000, 200);
    expect(cmp.guardedPriceUsd).toBe(63_000);
    expect(cmp.guardedLossUsd).toBeCloseTo(13_500, 0);
  });

  it("supports PreMinTimestamp (#8) and fails closed on 2-source divergence (S7)", () => {
    expect(RejectReason.PreMinTimestamp).toBe(8);
    const twoSource = healthyInputs().slice(0, 2);
    twoSource[0].priceUsd = 0.168;
    twoSource[1].priceUsd = 0.12;
    const res = evaluateGuardSimulation(twoSource, 200, 2);
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe(3);
    expect(res.sources[0].reason).toBe(RejectReason.DeviationExceeded);
    expect(res.sources[1].reason).toBe(RejectReason.DeviationExceeded);
  });
});
