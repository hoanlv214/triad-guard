import { describe, expect, it } from "vitest";
import {
  computePariMutuelPreview,
  deriveMarketPhase,
  formatCountdown,
  MarketStatus,
} from "./marketMath";

describe("marketMath pari-mutuel & lifecycle helpers", () => {
  it("computes balanced and skewed pari-mutuel multipliers accurately", () => {
    // Balanced 5 / 5 pool: staking 5 XLM on UP -> pool becomes 10 UP / 5 DOWN = 15 total -> 1.50x
    const even = computePariMutuelPreview(5, 5, "Up", 5);
    expect(even.upPct).toBeCloseTo(50, 2);
    expect(even.multiplier).toBeCloseTo(1.5, 4);
    expect(even.estPayoutXlm).toBeCloseTo(7.5, 4);
    expect(even.estProfitXlm).toBeCloseTo(2.5, 4);

    // Skewed 2 / 8 pool: staking 2 XLM on UP -> pool becomes 4 UP / 8 DOWN = 12 total -> 3.00x
    const skewed = computePariMutuelPreview(2, 8, "Up", 2);
    expect(skewed.upPct).toBeCloseTo(20, 2);
    expect(skewed.downPct).toBeCloseTo(80, 2);
    expect(skewed.multiplier).toBeCloseTo(3.0, 4);
    expect(skewed.estPayoutXlm).toBeCloseTo(6.0, 4);
  });

  it("handles empty pool and zero stake edge cases safely", () => {
    const empty = computePariMutuelPreview(0, 0, "Down", 10);
    expect(empty.upPct).toBe(50);
    expect(empty.multiplier).toBe(1);
    expect(empty.estPayoutXlm).toBe(10);
    expect(empty.estProfitXlm).toBe(0);

    const zeroStake = computePariMutuelPreview(5, 15, "Up", 0);
    expect(zeroStake.estPayoutXlm).toBe(0);
    expect(zeroStake.multiplier).toBeCloseTo(4, 4);
  });

  it("derives all 7 market lifecycle phases across boundary timestamps", () => {
    const base = {
      status: MarketStatus.Open,
      betting_close_ts: 1000,
      expiry_ts: 2000,
      settlement_window: 5400,
    };
    expect(deriveMarketPhase(base, 999)).toBe("OPEN");
    expect(deriveMarketPhase(base, 1000)).toBe("AWAITING_EXPIRY");
    expect(deriveMarketPhase(base, 1999)).toBe("AWAITING_EXPIRY");
    expect(deriveMarketPhase(base, 2000)).toBe("SETTLING");
    expect(deriveMarketPhase(base, 7400)).toBe("SETTLING");
    expect(deriveMarketPhase(base, 7401)).toBe("VOIDABLE");

    expect(deriveMarketPhase({ ...base, status: MarketStatus.SettledUp }, 500)).toBe("SETTLED_UP");
    expect(deriveMarketPhase({ ...base, status: MarketStatus.SettledDown }, 500)).toBe("SETTLED_DOWN");
    expect(deriveMarketPhase({ ...base, status: MarketStatus.Voided }, 500)).toBe("VOIDED");
  });

  it("formats countdown durations cleanly", () => {
    expect(formatCountdown(1000, 1005)).toBe("00:00");
    expect(formatCountdown(1065, 1000)).toBe("01:05");
    expect(formatCountdown(5000, 1000)).toBe("1:06:40");
  });
});
