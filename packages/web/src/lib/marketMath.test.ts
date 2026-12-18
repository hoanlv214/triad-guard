import { describe, expect, it } from "vitest";
import {
  buildAssetPriceSeries,
  buildBtcPriceSeries,
  computeAmmPrices,
  computeEvenTimeTicks,
  computeNicePriceTicks,
  computePariMutuelPreview,
  deriveMarketPhase,
  formatAxisUsd,
  formatCents,
  formatCountdown,
  formatSignedDeltaUsd,
  MarketStatus,
  previewAmmBuy,
  previewAmmSell,
  slicePointsByWindow,
  sortLiveMarkets,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  stellarLabContractUrl,
  stellarLabTxUrl,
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

  it("derives all 9 two-step market lifecycle phases across boundary timestamps", () => {
    const openMkt = {
      status: MarketStatus.Open,
      betting_close_ts: 1000,
      lock_deadline: 3400,
      expiry_ts: 0,
      settle_deadline: 0,
    };
    expect(deriveMarketPhase(openMkt, 999)).toBe("OPEN");
    expect(deriveMarketPhase(openMkt, 1000)).toBe("AWAITING_STRIKE");
    expect(deriveMarketPhase(openMkt, 3400)).toBe("AWAITING_STRIKE");
    expect(deriveMarketPhase(openMkt, 3401)).toBe("VOIDABLE_UNLOCKED");

    const lockedMkt = {
      status: MarketStatus.Locked,
      betting_close_ts: 1000,
      lock_deadline: 3400,
      expiry_ts: 5000,
      settle_deadline: 7400,
    };
    expect(deriveMarketPhase(lockedMkt, 4999)).toBe("LOCKED");
    expect(deriveMarketPhase(lockedMkt, 5000)).toBe("AWAITING_SETTLE");
    expect(deriveMarketPhase(lockedMkt, 7400)).toBe("AWAITING_SETTLE");
    expect(deriveMarketPhase(lockedMkt, 7401)).toBe("VOIDABLE_UNSETTLED");

    expect(deriveMarketPhase({ ...lockedMkt, status: MarketStatus.SettledUp }, 500)).toBe("SETTLED_UP");
    expect(deriveMarketPhase({ ...lockedMkt, status: MarketStatus.SettledDown }, 500)).toBe("SETTLED_DOWN");
    expect(deriveMarketPhase({ ...openMkt, status: MarketStatus.Voided }, 500)).toBe("VOIDED");
  });

  it("formats countdown durations cleanly", () => {
    expect(formatCountdown(1000, 1005)).toBe("00:00");
    expect(formatCountdown(1065, 1000)).toBe("01:05");
    expect(formatCountdown(5000, 1000)).toBe("1:06:40");
  });

  it("formats implied probability percentages into cents cleanly", () => {
    expect(formatCents(50)).toBe("50.0¢");
    expect(formatCents(31.5)).toBe("31.5¢");
    expect(formatCents(98.9)).toBe("98.9¢");
    expect(formatCents(-4)).toBe("0.0¢");
    expect(formatCents(125)).toBe("100.0¢");
    expect(formatCents(Number.NaN)).toBe("50.0¢");
  });

  it("builds BTC median price series, appends live RPC spot, and respects window slicing", () => {
    const samples = [
      {
        polled_ts: 1000,
        btc: {
          sources: {
            reflector: { ok: true, price: 45100 },
            redstone: { ok: true, price: 44900 },
            chainlink: { ok: true, price: 45000 },
          },
          max_spread_bps: 44.5,
        },
      },
      {
        polled_ts: 2000,
        btc: {
          sources: {
            reflector: { ok: true, price: 45200 },
            redstone: { ok: false, price: 0 },
            chainlink: { ok: true, price: 45400 },
          },
          max_spread_bps: 44.2,
        },
      },
      {
        polled_ts: 5000,
        btc: {
          sources: {
            reflector: { ok: true, price: 45500 },
            redstone: { ok: true, price: 45600 },
            chainlink: { ok: true, price: 45700 },
          },
          max_spread_bps: 43.9,
        },
      },
    ];

    const full = buildBtcPriceSeries(
      samples,
      {
        ok: true,
        priceUsd: 45800,
        reports: [
          { id: "refl", priceUsd: 45810, reason: 0 },
          { id: "reds", priceUsd: 45800, reason: 0 },
          { id: "chnl", priceUsd: 45790, reason: 0 },
        ],
      },
      null,
      5500,
    );

    expect(full).toHaveLength(4);
    expect(full[0].medianUsd).toBe(45000);
    expect(full[1].medianUsd).toBe(45300);
    expect(full[2].medianUsd).toBe(45600);
    expect(full[3].isLive).toBe(true);
    expect(full[3].medianUsd).toBe(45800);
    expect(full[3].ts).toBe(5500);

    const windowed = buildBtcPriceSeries(samples, null, 2000);
    expect(windowed.map((p) => p.ts)).toEqual([2000, 5000]);

    const empty = buildBtcPriceSeries([], null, 1800);
    expect(empty).toEqual([]);
  });

  it("builds ETH and XLM series and formats axis & signed deltas accurately", () => {
    const samples = [
      {
        polled_ts: 1000,
        eth: {
          sources: {
            reflector: { ok: true, price: 1440 },
            chainlink: { ok: true, price: 1442 },
          },
          max_spread_bps: 13.8,
        },
        xlm: {
          sources: {
            reflector: { ok: true, price: 0.1194 },
            redstone: { ok: true, price: 0.1198 },
          },
          max_spread_bps: 33.5,
        },
      },
    ];

    const ethSeries = buildAssetPriceSeries(samples, "ETH", null, null);
    expect(ethSeries).toHaveLength(1);
    expect(ethSeries[0].medianUsd).toBe(1441);

    const xlmSeries = buildAssetPriceSeries(samples, "XLM", null, null);
    expect(xlmSeries).toHaveLength(1);
    expect(xlmSeries[0].medianUsd).toBeCloseTo(0.1196, 6);

    expect(formatAxisUsd(45621.4, "BTC")).toBe("$45,621");
    expect(formatAxisUsd(1439.28, "ETH")).toBe("$1,439");
    expect(formatAxisUsd(0.11963, "XLM")).toBe("$0.1196");
    expect(formatSignedDeltaUsd(44.15, "BTC")).toBe("+$44.15");
    expect(formatSignedDeltaUsd(-0.00084, "XLM")).toBe("-$0.0008");
  });

  it("computes FPMM AMM spot prices, low-slippage deep-pool buys, and exact sell exits", () => {
    const balanced = computeAmmPrices(800, 800);
    expect(balanced.upPct).toBeCloseTo(50, 4);
    expect(balanced.downPct).toBeCloseTo(50, 4);

    // Small 5 XLM buy into 800 XLM pool moves price gently (< 1% shift)
    const buy5 = previewAmmBuy(800, 800, "Up", 5, 30);
    expect(buy5.sharesOut).toBeGreaterThan(9.8);
    expect(buy5.sharesOut).toBeLessThan(10.0);
    expect(buy5.newUpPct).toBeGreaterThan(50);
    expect(buy5.newUpPct).toBeLessThan(50.7);
    expect(buy5.feeXlm).toBeCloseTo(0.015, 6);

    // Buying 85 XLM UP shifts pool, then selling those shares back recovers net < 85 (due to 2x 0.30% fees)
    const buy85 = previewAmmBuy(800, 800, "Up", 85, 30);
    const netIn = 85 * 0.997;
    const postUp = 800 - (buy85.sharesOut - netIn);
    const postDown = 800 + netIn;
    const sellBack = previewAmmSell(postUp, postDown, "Up", buy85.sharesOut, 30);
    expect(sellBack.grossXlmOut).toBeCloseTo(netIn, 5);
    expect(sellBack.netXlmOut).toBeLessThan(85);
    expect(sellBack.netXlmOut).toBeGreaterThan(84);
    expect(sellBack.newUpPct).toBeCloseTo(50, 3);
  });

  it("computes clean monotonic price ticks for BTC and XLM ranges", () => {
    const btcTicks = computeNicePriceTicks(45_390, 45_610, 5);
    expect(btcTicks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < btcTicks.length; i++) {
      expect(btcTicks[i]).toBeGreaterThan(btcTicks[i - 1]);
    }
    expect(btcTicks.every((v) => v % 25 === 0 || v % 50 === 0 || v % 100 === 0)).toBe(true);

    const xlmTicks = computeNicePriceTicks(0.1181, 0.1199, 5);
    expect(xlmTicks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < xlmTicks.length; i++) {
      expect(xlmTicks[i]).toBeGreaterThan(xlmTicks[i - 1]);
    }
  });

  it("computes evenly spaced non-overlapping X-axis time ticks in UTC and local timezones", () => {
    const ticks = computeEvenTimeTicks(1_797_520_200, 1_797_523_800, 14, 658, 72);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < ticks.length; i++) {
      expect(ticks[i].x - ticks[i - 1].x).toBeGreaterThanOrEqual(72);
      expect(ticks[i].label).toMatch(/^\d{2}:\d{2}$/);
    }

    const localTicks = computeEvenTimeTicks(
      1_797_520_200,
      1_797_523_800,
      14,
      658,
      72,
      "local",
      420,
    );
    expect(localTicks).toHaveLength(ticks.length);
    for (let i = 0; i < ticks.length; i++) {
      const utcHour = Number(ticks[i].label.slice(0, 2));
      const localHour = Number(localTicks[i].label.slice(0, 2));
      expect(localHour).toBe((utcHour + 7) % 24);
      expect(localTicks[i].label.slice(3)).toBe(ticks[i].label.slice(3));
    }

    const hcmTicks = computeEvenTimeTicks(
      1_797_520_200,
      1_797_523_800,
      14,
      658,
      72,
      "Asia/Ho_Chi_Minh",
    );
    expect(hcmTicks.map((t) => t.label)).toEqual(localTicks.map((t) => t.label));

    const nyTicks = computeEvenTimeTicks(
      1_797_520_200,
      1_797_523_800,
      14,
      658,
      72,
      "America/New_York",
    );
    expect(nyTicks).toHaveLength(ticks.length);
    for (let i = 0; i < ticks.length; i++) {
      const utcHour = Number(ticks[i].label.slice(0, 2));
      const nyHour = Number(nyTicks[i].label.slice(0, 2));
      expect(nyHour).toBe((utcHour - 5 + 24) % 24);
    }
  });

  it("slices points cleanly across 15M, 30M, 1H, and 3H windows", () => {
    const pts = Array.from({ length: 181 }, (_, i) => ({
      ts: 1_000_000 + i * 60,
      priceUsd: 45_000 + i,
    }));
    expect(slicePointsByWindow(pts, 900)).toHaveLength(16);
    expect(slicePointsByWindow(pts, 1800)).toHaveLength(31);
    expect(slicePointsByWindow(pts, 3600)).toHaveLength(61);
    expect(slicePointsByWindow(pts, 10800)).toHaveLength(181);
  });

  it("sorts live/open rounds chronologically ahead of settled rounds", () => {
    const input = [
      { id: 1, status: MarketStatus.SettledUp, betting_close_ts: 1000 },
      { id: 2, status: MarketStatus.Open, betting_close_ts: 7200 },
      { id: 3, status: MarketStatus.Open, betting_close_ts: 3600 },
      { id: 4, status: MarketStatus.Locked, betting_close_ts: 2500 },
      { id: 5, status: MarketStatus.Voided, betting_close_ts: 2000 },
    ];
    expect(sortLiveMarkets(input).map((m) => m.id)).toEqual([4, 3, 2, 5, 1]);
  });

  it("builds auto-loading Stellar Lab Testnet transaction deep-links", () => {
    const hash = "5982eb817dcaff2c3a14155a053e7530da379d9f8f5d03d1c325f5251e4f585e";
    const expected =
      "https://lab.stellar.org/transaction/dashboard?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&txDashboard$transactionHash=5982eb817dcaff2c3a14155a053e7530da379d9f8f5d03d1c325f5251e4f585e;;";
    expect(stellarLabTxUrl(hash)).toBe(expected);
    expect(stellarExpertTxUrl(hash)).toBe(expected);
  });

  it("builds auto-loading Stellar Lab Testnet contract explorer deep-links", () => {
    const cid = "CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW";
    const expected =
      "https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CBFSGRWRJVW2WD2RXTUEO3G3WCKIWZ3O7Z4CJTSVRYGXT4RPCM3BGCQW;;";
    expect(stellarLabContractUrl(cid)).toBe(expected);
    expect(stellarExpertContractUrl(cid)).toBe(expected);
  });
});
