import { describe, expect, it } from "vitest";
import { classifyMarketSchedule, compareMarketsByTimeframe } from "./marketSchedule";

describe("marketSchedule deterministic classification & slugs", () => {
  it("classifies 4H UTC boundary slots deterministically", () => {
    const res = classifyMarketSchedule({
      asset: "BTC",
      strikeUsd: 45_500,
      betting_close_ts: 1797523200 - 900,
      expiry_ts: 1797523200, // 2026-12-17 16:00:00 UTC
    });
    expect(res.cadence).toBe("4h");
    expect(res.cadenceBadge).toBe("4H UTC");
    expect(res.slug).toBe("btc-updown-4h-1797523200");
    expect(res.question).toContain("Bitcoin (BTC)");
    expect(res.question).toContain("$45,500.00");
    expect(res.question).toContain("16:00 UTC");
  });

  it("classifies Daily 00:00 UTC slots for ETH and XLM", () => {
    const eth = classifyMarketSchedule({
      asset: "ETH",
      strikeUsd: 1440,
      betting_close_ts: 1797552000 - 1800,
      expiry_ts: 1797552000, // 2026-12-18 00:00:00 UTC (Friday)
    });
    expect(eth.cadence).toBe("daily");
    expect(eth.cadenceBadge).toBe("DAILY UTC");
    expect(eth.slug).toBe("eth-updown-daily-1797552000");
    expect(eth.question).toContain("Ethereum (ETH)");
    expect(eth.question).toContain("$1,440.00");

    const xlm = classifyMarketSchedule({
      asset: "XLM",
      strikeUsd: 0.1195,
      betting_close_ts: 1797552000 - 1800,
      expiry_ts: 1797552000,
    });
    expect(xlm.cadence).toBe("daily");
    expect(xlm.slug).toBe("xlm-updown-daily-1797552000");
    expect(xlm.question).toContain("$0.11950");
  });

  it("classifies Weekly Monday 00:00 UTC slots", () => {
    const res = classifyMarketSchedule({
      asset: "BTC",
      strikeUsd: 45_500,
      betting_close_ts: 1797811200 - 3600,
      expiry_ts: 1797811200, // Monday 00:00 UTC
    });
    expect(res.cadence).toBe("weekly");
    expect(res.cadenceBadge).toBe("WEEKLY UTC");
    expect(res.slug).toBe("btc-updown-weekly-1797811200");
  });

  it("classifies ad-hoc 1H markets cleanly", () => {
    const res = classifyMarketSchedule({
      asset: "BTC",
      strikeUsd: 45_700,
      betting_close_ts: 1797512149,
      expiry_ts: 1797514849,
    });
    expect(res.cadence).toBe("1h");
    expect(res.cadenceBadge).toBe("1H");
    expect(res.slug).toBe("btc-updown-1h-1797514849");
  });

  it("sorts markets strictly shortest-to-longest (1h -> 4h -> daily -> weekly) and BTC -> ETH -> XLM", () => {
    const unsorted = [
      { id: 7, asset: "ETH", strikeUsd: 1440, betting_close_ts: 1797811200 - 3600, expiry_ts: 1797811200 },
      { id: 5, asset: "XLM", strikeUsd: 0.1195, betting_close_ts: 1797552000 - 1800, expiry_ts: 1797552000 },
      { id: 2, asset: "BTC", strikeUsd: 45500, betting_close_ts: 1797523200 - 900, expiry_ts: 1797523200 },
      { id: 6, asset: "BTC", strikeUsd: 45500, betting_close_ts: 1797811200 - 3600, expiry_ts: 1797811200 },
      { id: 4, asset: "ETH", strikeUsd: 1440, betting_close_ts: 1797552000 - 1800, expiry_ts: 1797552000 },
      { id: 1, asset: "BTC", strikeUsd: 45700, betting_close_ts: 1797512149, expiry_ts: 1797514849 },
      { id: 3, asset: "BTC", strikeUsd: 45500, betting_close_ts: 1797552000 - 1800, expiry_ts: 1797552000 },
    ];

    const sortedIds = [...unsorted].sort(compareMarketsByTimeframe).map((m) => m.id);
    expect(sortedIds).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("formats schedule question and rollover dates in local timezone while keeping slug canonical", () => {
    const exp1600 = Math.floor(Date.UTC(2026, 11, 17, 16, 0, 0) / 1000);
    const local1600 = classifyMarketSchedule(
      {
        asset: "BTC",
        strikeUsd: 45_500,
        betting_close_ts: exp1600 - 900,
        expiry_ts: exp1600,
      },
      "local",
      420,
    );
    expect(local1600.slug).toBe(`btc-updown-4h-${exp1600}`);
    expect(local1600.question).toContain("23:00 UTC+7 (Dec 17)");

    const exp2100 = Math.floor(Date.UTC(2026, 11, 17, 21, 0, 0) / 1000);
    const local2100 = classifyMarketSchedule(
      {
        asset: "BTC",
        strikeUsd: 45_500,
        betting_close_ts: exp2100 - 900,
        expiry_ts: exp2100,
      },
      "local",
      420,
    );
    expect(local2100.question).toContain("04:00 UTC+7 (Dec 18)");
  });
});
