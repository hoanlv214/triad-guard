import { describe, expect, it } from "vitest";
import {
  buildFinalizedChartSeries,
  computeFinalizedRoundWindow,
  type LiveCandlePoint,
} from "./livePriceFeed";

describe("livePriceFeed finalized round replay helpers", () => {
  it("computes historical candle windows for settled and voided live rounds, skipping active/short rounds", () => {
    expect(
      computeFinalizedRoundWindow({
        status: 0,
        betting_close_ts: 1797555600,
        lock_deadline: 1797558000,
        strike_locked_ts: 0,
        expiry_ts: 0,
        settle_ts: 0,
      }),
    ).toBeNull();

    // 30s lab round is < 120s -> null
    expect(
      computeFinalizedRoundWindow({
        status: 2,
        betting_close_ts: 1797520369,
        lock_deadline: 1797520459,
        strike_locked_ts: 1797520414,
        expiry_ts: 1797520444,
        settle_ts: 1797520449,
      }),
    ).toBeNull();

    // Live BTC Round #1
    const r1 = computeFinalizedRoundWindow({
      status: 2,
      betting_close_ts: 1797520929,
      lock_deadline: 1797523329,
      strike_locked_ts: 1797522589,
      expiry_ts: 1797526189,
      settle_ts: 1797526200,
    });
    expect(r1).toEqual({
      startTs: 1797522589 - 900,
      endTs: 1797526200,
    });

    // Voided unlocked round
    const voidUnlocked = computeFinalizedRoundWindow({
      status: 4,
      betting_close_ts: 1797541200,
      lock_deadline: 1797543600,
      strike_locked_ts: 0,
      expiry_ts: 0,
      settle_ts: 0,
    });
    expect(voidUnlocked).toEqual({
      startTs: 1797541200 - 1800,
      endTs: 1797543600,
    });

    // Clamps windows > 16_800s
    const huge = computeFinalizedRoundWindow({
      status: 2,
      betting_close_ts: 1_000_000,
      lock_deadline: 1_002_400,
      strike_locked_ts: 1_001_000,
      expiry_ts: 1_030_000,
      settle_ts: 1_030_000,
    });
    expect(huge).toEqual({
      startTs: 1_030_000 - 16_800,
      endTs: 1_030_000,
    });
  });

  it("snaps settled chart endpoint to on-chain settlePriceUsd and builds synthetic fallback for lab/offline", () => {
    const candles: LiveCandlePoint[] = [
      { ts: 1797522540, priceUsd: 45410 },
      { ts: 1797524000, priceUsd: 45520 },
      { ts: 1797526140, priceUsd: 45690 },
      { ts: 1797526260, priceUsd: 45300 }, // after settle_ts -> must be trimmed
    ];
    const settledMkt = {
      status: 2,
      betting_close_ts: 1797520929,
      strike_locked_ts: 1797522589,
      strikeUsd: 45434.25,
      expiry_ts: 1797526189,
      settle_ts: 1797526200,
      settlePriceUsd: 45738.34,
    };

    const liveBuilt = buildFinalizedChartSeries(candles, settledMkt, false);
    expect(liveBuilt.usedSynthetic).toBe(false);
    expect(liveBuilt.points).toHaveLength(4);
    expect(liveBuilt.points[3]).toEqual({
      ts: 1797526200,
      priceUsd: 45738.34,
      isLive: false,
    });

    const labBuilt = buildFinalizedChartSeries(candles, settledMkt, true);
    expect(labBuilt.usedSynthetic).toBe(true);
    expect(labBuilt.points.map((p) => p.priceUsd)).toEqual([45434.25, 45434.25, 45738.34]);

    const offlineBuilt = buildFinalizedChartSeries([], settledMkt, false);
    expect(offlineBuilt.usedSynthetic).toBe(true);
    expect(offlineBuilt.points[offlineBuilt.points.length - 1].priceUsd).toBe(45738.34);

    const voidBuilt = buildFinalizedChartSeries(
      candles,
      { ...settledMkt, status: 4, settlePriceUsd: 0, settle_ts: 0 },
      false,
    );
    expect(voidBuilt.usedSynthetic).toBe(false);
    expect(voidBuilt.points).toEqual(candles);
  });
});
