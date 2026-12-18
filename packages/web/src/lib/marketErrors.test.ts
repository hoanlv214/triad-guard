import { describe, expect, it } from "vitest";
import { RejectReason } from "./guardMath";
import {
  countAcceptedSources,
  extractContractErrorCode,
  formatAgeShort,
  formatContractError,
  summarizeGuardBlocker,
} from "./marketErrors";
import type { OnChainGuardReport } from "./stellarClient";

function makeInsufficientStaleReport(): OnChainGuardReport {
  return {
    asset: "BTC",
    ok: false,
    price_14: 0n,
    priceUsd: 0,
    oldest_timestamp: 0,
    sources_used: 0,
    error_code: 2,
    reports: [
      {
        id: "refl",
        price_14: 4524426220195163606n,
        priceUsd: 45244.26,
        timestamp: 1797557100,
        age: 205,
        deviation_bps: 0,
        reason: RejectReason.Accepted,
      },
      {
        id: "reds",
        price_14: 4515962230747000000n,
        priceUsd: 45159.62,
        timestamp: 1797552660,
        age: 4645,
        deviation_bps: 0,
        reason: RejectReason.StalePrice,
      },
      {
        id: "chnl",
        price_14: 4515890799655267600n,
        priceUsd: 45158.91,
        timestamp: 1797552659,
        age: 4646,
        deviation_bps: 0,
        reason: RejectReason.StalePrice,
      },
    ],
  };
}

function makeDeviationReport(): OnChainGuardReport {
  return {
    asset: "BTC",
    ok: false,
    price_14: 0n,
    priceUsd: 0,
    oldest_timestamp: 0,
    sources_used: 0,
    error_code: 3,
    reports: [
      {
        id: "refl",
        price_14: 4500000000000000000n,
        priceUsd: 45000,
        timestamp: 1797557100,
        age: 30,
        deviation_bps: 400,
        reason: RejectReason.DeviationExceeded,
      },
      {
        id: "reds",
        price_14: 4680000000000000000n,
        priceUsd: 46800,
        timestamp: 1797557105,
        age: 25,
        deviation_bps: 400,
        reason: RejectReason.DeviationExceeded,
      },
      {
        id: "chnl",
        price_14: 4500000000000000000n,
        priceUsd: 45000,
        timestamp: 1797552000,
        age: 5130,
        deviation_bps: 0,
        reason: RejectReason.StalePrice,
      },
    ],
  };
}

describe("marketErrors & guard blocker helpers", () => {
  it("formats short ages across seconds, minutes, and hours", () => {
    expect(formatAgeShort(0)).toBe("0s");
    expect(formatAgeShort(45)).toBe("45s");
    expect(formatAgeShort(205)).toBe("3m 25s");
    expect(formatAgeShort(1005)).toBe("16m");
    expect(formatAgeShort(4645)).toBe("1h 17m");
  });

  it("extracts Soroban contract error codes reliably", () => {
    expect(extractContractErrorCode("HostError: Error(Contract, #9)")).toBe(9);
    expect(
      extractContractErrorCode("Error(Contract, #6): escalating Ok(ScErrorType::Contract)"),
    ).toBe(6);
    expect(extractContractErrorCode("Network timeout while calling RPC")).toBeNull();
  });

  it("counts accepted sources even when guard_math returns sources_used = 0", () => {
    const stale = makeInsufficientStaleReport();
    expect(stale.sources_used).toBe(0);
    expect(countAcceptedSources(stale)).toBe(1);
    expect(countAcceptedSources(null)).toBe(0);
  });

  it("summarizes loading, ready, stale, pre-close, and excessive-deviation states", () => {
    const loading = summarizeGuardBlocker(null, "lock");
    expect(loading.state).toBe("loading");
    expect(loading.ready).toBe(false);
    expect(loading.shortBadge).toBe("Syncing");

    const readyReport: OnChainGuardReport = {
      asset: "XLM",
      ok: true,
      price_14: 12037862000000n,
      priceUsd: 0.12037862,
      oldest_timestamp: 1797556244,
      sources_used: 3,
      error_code: 0,
      reports: [
        {
          id: "refl",
          price_14: 12007586213933n,
          priceUsd: 0.12008,
          timestamp: 1797557100,
          age: 205,
          deviation_bps: 25,
          reason: RejectReason.Accepted,
        },
        {
          id: "reds",
          price_14: 12037862000000n,
          priceUsd: 0.12038,
          timestamp: 1797556300,
          age: 1005,
          deviation_bps: 0,
          reason: RejectReason.Accepted,
        },
        {
          id: "chnl",
          price_14: 12040095562588n,
          priceUsd: 0.1204,
          timestamp: 1797556244,
          age: 1061,
          deviation_bps: 1,
          reason: RejectReason.Accepted,
        },
      ],
    };
    const ready = summarizeGuardBlocker(readyReport, "live");
    expect(ready.state).toBe("ready");
    expect(ready.ready).toBe(true);
    expect(ready.shortBadge).toBe("3/3");

    const stale = summarizeGuardBlocker(makeInsufficientStaleReport(), "lock", "01:40 UTC (12-18)");
    expect(stale.state).toBe("paused_sources");
    expect(stale.readyCount).toBe(1);
    expect(stale.totalCount).toBe(3);
    expect(stale.shortBadge).toBe("1/3 · Stale");
    expect(stale.detail).toContain("RedStone");
    expect(stale.detail).toContain("Chainlink");
    expect(stale.detail).toContain("01:40 UTC (12-18)");

    const preCloseReport = makeInsufficientStaleReport();
    preCloseReport.reports[1].reason = RejectReason.PreMinTimestamp;
    preCloseReport.reports[1].age = 1200;
    preCloseReport.reports[2].reason = RejectReason.PreMinTimestamp;
    preCloseReport.reports[2].age = 1320;
    const waiting = summarizeGuardBlocker(preCloseReport, "settle", "02:40 UTC (12-18)");
    expect(waiting.shortBadge).toBe("1/3 · Waiting");
    expect(waiting.perSource[1].isWaiting).toBe(true);
    expect(waiting.perSource[1].statusText).toBe("Pre-close · 20m");

    const dev = summarizeGuardBlocker(makeDeviationReport(), "lock", "01:40 UTC (12-18)");
    expect(dev.state).toBe("paused_deviation");
    expect(dev.shortBadge).toBe("Paused · Spread");
    expect(dev.headline).toContain("±2%");
  });

  it("decodes Error(Contract, #9) with oracle report details and maps all common contract errors", () => {
    const err9 = formatContractError(new Error("HostError: Error(Contract, #9)"), {
      method: "lock_strike",
      quorumReport: makeInsufficientStaleReport(),
      deadlineLabel: "01:40 UTC (12-18)",
    });
    expect(err9.code).toBe(9);
    expect(err9.title).toContain("#9");
    expect(err9.detail).toContain("1/3");
    expect(err9.detail).toContain("RedStone");
    expect(err9.detail).toContain("Chainlink");
    expect(err9.detail).toContain("Stale");
    expect(err9.detail).toContain("01:40 UTC (12-18)");

    const err9Dev = formatContractError(new Error("HostError: Error(Contract, #9)"), {
      method: "settle",
      quorumReport: makeDeviationReport(),
      deadlineLabel: "02:40 UTC (12-18)",
    });
    expect(err9Dev.code).toBe(9);
    expect(err9Dev.detail).toContain("±2%");

    for (const code of [3, 4, 6, 7, 8, 10, 11, 14, 15]) {
      const dec = formatContractError(new Error(`Error(Contract, #${code})`));
      expect(dec.code).toBe(code);
      expect(dec.title).toContain(`#${code}`);
      expect(dec.detail.length).toBeGreaterThan(10);
    }

    const cancelled = formatContractError(new Error("User rejected the request"));
    expect(cancelled.code).toBeUndefined();
    expect(cancelled.title).toBe("Transaction cancelled");
  });
});
