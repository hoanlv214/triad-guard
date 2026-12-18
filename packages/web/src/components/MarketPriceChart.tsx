import React, { useMemo, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { REJECT_LABELS, RejectReason } from "../lib/guardMath";
import type { LiveCandlePoint, LiveFeedSource } from "../lib/livePriceFeed";
import {
  computeEvenTimeTicks,
  computeNicePriceTicks,
  formatAxisUsd,
  formatSignedDeltaUsd,
  formatUsd,
} from "../lib/marketMath";
import {
  formatHhMmWithZone,
  formatShortDateWithZone,
  getTimeZoneLabel,
  type TimeZoneMode,
} from "../lib/timeFormat";
import type { OnChainGuardReport, Sep40Quote } from "../lib/stellarClient";

export type ChartTimeframe = "15M" | "30M" | "1H" | "3H";
type ChartMode = "price" | "band";

interface Props {
  asset: string;
  series: LiveCandlePoint[];
  feedSource: LiveFeedSource;
  onChainHistory?: Sep40Quote[];
  strikeUsd: number;
  strikeLockedTs?: number;
  guardReport: OnChainGuardReport | null;
  poolUpXlm: number;
  poolDownXlm: number;
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  bettingCloseTs?: number;
  expiryTs?: number;
  isFinalized?: boolean;
  settlePriceUsd?: number;
  settleTs?: number;
  timeZoneMode?: TimeZoneMode;
}

const FEED_META: Record<
  string,
  { name: string; short: string; maxAge: number; cadence: string }
> = {
  refl: { name: "Reflector", short: "RF", maxAge: 900, cadence: "~300s heartbeat" },
  reds: { name: "RedStone", short: "RS", maxAge: 3600, cadence: "Deviation push" },
  chnl: { name: "Chainlink", short: "CL", maxAge: 4200, cadence: "0.5% / 24h proxy" },
};

const SOURCE_LABELS: Record<LiveFeedSource, string> = {
  coinbase: "Live 1m spot (Coinbase), settles on 3-oracle median",
  binance: "Live 1m spot (Binance), settles on 3-oracle median",
  reflector: "On-chain Reflector 5m, settles on 3-oracle median",
  telemetry: "Recent guard samples, settles on 3-oracle median",
};

const SVG_W = 760;
const SVG_H = 290;
const PAD_L = 14;
const PAD_R = 88;
const PAD_T = 18;
const PAD_B = 28;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;

function minYSpanForAsset(asset: string): number {
  if (asset.startsWith("XLM")) return 0.0008;
  if (asset.startsWith("ETH")) return 3;
  return 60;
}

export const MarketPriceChart: React.FC<Props> = ({
  asset,
  series,
  feedSource,
  onChainHistory = [],
  strikeUsd,
  strikeLockedTs,
  guardReport,
  poolUpXlm,
  poolDownXlm,
  timeframe,
  onTimeframeChange,
  bettingCloseTs,
  expiryTs,
  isFinalized = false,
  settlePriceUsd = 0,
  settleTs = 0,
  timeZoneMode = "utc",
}) => {
  const [chartMode, setChartMode] = useState<ChartMode>("price");
  const [showCorridor, setShowCorridor] = useState<boolean>(false);
  const [showOnChain, setShowOnChain] = useState<boolean>(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const upperAsset = asset.toUpperCase();
  const hasStrike = strikeUsd > 0;
  const hasSettledPrice = Boolean(isFinalized && settlePriceUsd > 0);
  const guardMedian =
    guardReport?.ok && guardReport.priceUsd > 0 ? guardReport.priceUsd : null;
  const latestPoint = series.length > 0 ? series[series.length - 1] : null;
  const currentSpot = hasSettledPrice
    ? settlePriceUsd
    : (latestPoint?.priceUsd ?? guardMedian ?? (hasStrike ? strikeUsd : 45_000));
  const deltaUsd = hasStrike ? currentSpot - strikeUsd : 0;
  const deltaPct = hasStrike && strikeUsd > 0 ? (deltaUsd / strikeUsd) * 100 : 0;
  const isUpTerritory = !hasStrike || currentSpot >= strikeUsd;
  const spotColor = isUpTerritory ? "#ACF47D" : "#00BEF0";

  const priceGeo = useMemo(() => {
    const n = series.length;
    const minTs = n > 0 ? series[0].ts : Math.floor(Date.now() / 1000) - 3600;
    const maxTs =
      n > 1 ? series[n - 1].ts : Math.max(minTs + 60, Math.floor(Date.now() / 1000));
    const tsSpan = Math.max(1, maxTs - minTs);

    const toX = (ts: number, idx?: number) => {
      if (n <= 1) return PAD_L + PLOT_W;
      if (maxTs === minTs && idx !== undefined) return PAD_L + (idx / (n - 1)) * PLOT_W;
      return PAD_L + ((ts - minTs) / tsSpan) * PLOT_W;
    };

    // Include strike in Y-range only if within ±15% of current spot (keeps demo rounds well-framed)
    const strikeInRange =
      hasStrike &&
      Math.abs(strikeUsd - currentSpot) / Math.max(1e-9, currentSpot) <= 0.15;

    const visibleOnChain = showOnChain
      ? onChainHistory.filter((q) => q.priceUsd > 0 && q.timestamp >= minTs - 300 && q.timestamp <= maxTs)
      : [];

    const vals: number[] = [];
    for (const p of series) {
      vals.push(p.priceUsd);
      if (showCorridor) {
        vals.push(p.priceUsd * 1.02, p.priceUsd * 0.98);
      }
    }
    if (strikeInRange) vals.push(strikeUsd);
    if (hasSettledPrice) vals.push(settlePriceUsd);
    if (showOnChain) {
      for (const q of visibleOnChain) vals.push(q.priceUsd);
      if (guardMedian) vals.push(guardMedian);
    }
    if (vals.length === 0) vals.push(currentSpot);

    let rawMin = Math.min(...vals);
    let rawMax = Math.max(...vals);
    const minSpan = minYSpanForAsset(upperAsset);
    if (rawMax - rawMin < minSpan) {
      const mid = (rawMax + rawMin) / 2;
      rawMin = mid - minSpan / 2;
      rawMax = mid + minSpan / 2;
    }
    const pad = (rawMax - rawMin) * 0.14;
    const yMin = rawMin - pad;
    const yMax = rawMax + pad;
    const ySpan = Math.max(1e-9, yMax - yMin);

    const toY = (price: number) =>
      PAD_T + PLOT_H - ((price - yMin) / ySpan) * PLOT_H;

    const coords = series.map((p, i) => ({
      ...p,
      x: toX(p.ts, i),
      y: toY(p.priceUsd),
      yBandHi: toY(p.priceUsd * 1.02),
      yBandLo: toY(p.priceUsd * 0.98),
    }));

    const linePath =
      coords.length >= 2
        ? coords
            .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
            .join(" ")
        : "";

    const rawStrikeY = hasStrike ? toY(strikeUsd) : PAD_T + PLOT_H;
    const strikeY = Math.max(PAD_T + 2, Math.min(PAD_T + PLOT_H - 2, rawStrikeY));
    const baseLineY = hasStrike ? strikeY : PAD_T + PLOT_H;

    const baselineAreaPath =
      coords.length >= 2
        ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${baseLineY.toFixed(1)} L${coords[0].x.toFixed(1)},${baseLineY.toFixed(1)} Z`
        : "";

    const corridorPath =
      showCorridor && coords.length >= 2
        ? `${coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.yBandHi.toFixed(1)}`).join(" ")} ${[
            ...coords,
          ]
            .reverse()
            .map((c) => `L${c.x.toFixed(1)},${c.yBandLo.toFixed(1)}`)
            .join(" ")} Z`
        : "";

    const corridorHiPath =
      showCorridor && coords.length >= 2
        ? coords
            .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.yBandHi.toFixed(1)}`)
            .join(" ")
        : "";

    const corridorLoPath =
      showCorridor && coords.length >= 2
        ? coords
            .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.yBandLo.toFixed(1)}`)
            .join(" ")
        : "";

    // Stepped Reflector 5-minute overlay path clipped to visible X domain
    let onChainStepPath = "";
    if (showOnChain && visibleOnChain.length >= 2) {
      const clampedPts = visibleOnChain.map((q) => ({
        x: Math.max(PAD_L, Math.min(PAD_L + PLOT_W, toX(q.timestamp))),
        y: toY(q.priceUsd),
      }));
      const segs: string[] = [];
      for (let i = 0; i < clampedPts.length; i++) {
        const pt = clampedPts[i];
        if (i === 0) {
          segs.push(`M${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
        } else {
          const prevY = clampedPts[i - 1].y;
          segs.push(`L${pt.x.toFixed(1)},${prevY.toFixed(1)}`);
          segs.push(`L${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
        }
      }
      const last = clampedPts[clampedPts.length - 1];
      if (last.x < PAD_L + PLOT_W) {
        segs.push(`L${(PAD_L + PLOT_W).toFixed(1)},${last.y.toFixed(1)}`);
      }
      onChainStepPath = segs.join(" ");
    }

    const nicePrices = computeNicePriceTicks(yMin, yMax, 5);
    const yTicks = nicePrices
      .map((val) => ({ val, y: toY(val) }))
      .filter((t) => t.y >= PAD_T + 8 && t.y <= PAD_T + PLOT_H - 8);

    const xTicks = computeEvenTimeTicks(minTs, maxTs, PAD_L, PLOT_W, 72, timeZoneMode);

    const spotY = Math.max(
      PAD_T + 12,
      Math.min(PAD_T + PLOT_H - 12, toY(currentSpot)),
    );

    // Ensure Target pill & Spot pill stay >= 26px apart vertically
    let strikePillY = Math.max(PAD_T + 11, Math.min(PAD_T + PLOT_H - 11, strikeY));
    if (hasStrike && Math.abs(strikePillY - spotY) < 26) {
      const tryBelow = spotY + 26;
      const tryAbove = spotY - 26;
      if (strikeY >= spotY) {
        strikePillY = tryBelow <= PAD_T + PLOT_H - 11 ? tryBelow : tryAbove;
      } else {
        strikePillY = tryAbove >= PAD_T + 11 ? tryAbove : tryBelow;
      }
    }

    // Milestone vertical lines inside visible time window
    const milestones: Array<{ x: number; label: string; color: string }> = [];
    if (strikeLockedTs && strikeLockedTs >= minTs && strikeLockedTs <= maxTs) {
      milestones.push({
        x: toX(strikeLockedTs),
        label: "Target locked",
        color: "#F59E0B",
      });
    } else if (bettingCloseTs && bettingCloseTs >= minTs && bettingCloseTs <= maxTs) {
      milestones.push({
        x: toX(bettingCloseTs),
        label: "Closes",
        color: "#8EA2AA",
      });
    }
    if (hasSettledPrice && settleTs > 0 && settleTs >= minTs && settleTs <= maxTs) {
      milestones.push({
        x: toX(settleTs),
        label: "Settled",
        color: isUpTerritory ? "#ACF47D" : "#00BEF0",
      });
    }

    const guardY =
      guardMedian !== null
        ? Math.max(PAD_T + 4, Math.min(PAD_T + PLOT_H - 4, toY(guardMedian)))
        : null;

    return {
      coords,
      linePath,
      baselineAreaPath,
      corridorPath,
      corridorHiPath,
      corridorLoPath,
      onChainStepPath,
      yTicks,
      xTicks,
      strikeY,
      spotY,
      strikePillY,
      milestones,
      guardY,
    };
  }, [
    series,
    strikeUsd,
    hasStrike,
    hasSettledPrice,
    settlePriceUsd,
    settleTs,
    isUpTerritory,
    timeZoneMode,
    currentSpot,
    upperAsset,
    showCorridor,
    showOnChain,
    onChainHistory,
    guardMedian,
    strikeLockedTs,
    bettingCloseTs,
  ]);

  // 3-Oracle Consensus & Outlier Guard Inspector data
  const bandInspector = useMemo(() => {
    const reports = guardReport?.reports ?? [];
    const medianUsd =
      guardReport?.ok && guardReport.priceUsd > 0
        ? guardReport.priceUsd
        : currentSpot > 0
          ? currentSpot
          : strikeUsd;

    const toPct = (signedBps: number) => {
      const clamped = Math.max(-245, Math.min(245, signedBps));
      return ((clamped + 250) / 500) * 100;
    };

    const strikeBps = medianUsd > 0 ? ((strikeUsd - medianUsd) / medianUsd) * 10_000 : 0;
    const strikeLeftPct = toPct(strikeBps);

    const feeds = reports.map((r, idx) => {
      const meta = FEED_META[r.id] ?? {
        name: r.id,
        short: r.id.slice(0, 2).toUpperCase(),
        maxAge: 3600,
        cadence: "Oracle feed",
      };
      const signedBps =
        r.priceUsd > 0 && medianUsd > 0
          ? ((r.priceUsd - medianUsd) / medianUsd) * 10_000
          : 0;
      const accepted = r.reason === RejectReason.Accepted;
      const reasonText = accepted
        ? "Included"
        : REJECT_LABELS[r.reason as RejectReason] ?? `Rejected #${r.reason}`;
      const agePct = Math.min(100, Math.round((Math.max(0, r.age) / meta.maxAge) * 100));
      return {
        ...r,
        meta,
        signedBps,
        leftPct: toPct(signedBps),
        accepted,
        reasonText,
        agePct,
        staggerPx: (idx - 1) * 9,
      };
    });

    const validPrices = feeds.filter((f) => f.accepted && f.priceUsd > 0).map((f) => f.priceUsd);
    const maxSpreadBps =
      validPrices.length >= 2
        ? ((Math.max(...validPrices) - Math.min(...validPrices)) / Math.min(...validPrices)) *
          10_000
        : 0;

    return {
      medianUsd,
      strikeBps,
      strikeLeftPct,
      maxSpreadBps,
      feeds,
    };
  }, [guardReport, currentSpot, strikeUsd]);

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (priceGeo.coords.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * SVG_W;
    if (svgX < PAD_L - 8 || svgX > PAD_L + PLOT_W + 8) {
      setHoverIdx(null);
      return;
    }
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < priceGeo.coords.length; i++) {
      const dist = Math.abs(priceGeo.coords[i].x - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const hovered = hoverIdx !== null ? priceGeo.coords[hoverIdx] ?? null : null;
  const lastCoord =
    priceGeo.coords.length > 0 ? priceGeo.coords[priceGeo.coords.length - 1] : null;
  const tooltipLeftPct = hovered
    ? Math.max(8, Math.min(62, (hovered.x / SVG_W) * 100))
    : 50;

  return (
    <div className="terminal-panel rounded-2xl p-4 sm:p-5">
      {/* Single-Row Header */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 pb-2.5">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#EEF6F7] tabular-nums">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: spotColor }}
            />
            <span>{upperAsset}/USD</span>
            {isFinalized && (
              <span className="rounded bg-[#17242A] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#CBD5E1]">
                {hasSettledPrice ? "Final" : "Replay"}
              </span>
            )}
            <span className="font-mono text-sm font-bold" style={{ color: spotColor }}>
              {formatUsd(currentSpot, upperAsset)}
            </span>
            {hasStrike && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                  isUpTerritory
                    ? "bg-[#ACF47D]/12 text-[#ACF47D]"
                    : "bg-[#00BEF0]/12 text-[#00BEF0]"
                }`}
              >
                {formatSignedDeltaUsd(deltaUsd, upperAsset)} ({deltaPct >= 0 ? "+" : ""}
                {deltaPct.toFixed(2)}%)
              </span>
            )}
          </span>

          <span className="inline-flex items-center gap-1.5 font-medium text-[#8EA2AA] tabular-nums">
            <span className="inline-block w-3 border-t-2 border-dashed border-[#F59E0B]" />
            <span>Target</span>
            <span className="font-mono font-semibold text-[#F59E0B]">
              {hasStrike ? formatUsd(strikeUsd, upperAsset) : "Locks at close"}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {chartMode === "price" && (
            <>
              <button
                type="button"
                onClick={() => setShowOnChain((v) => !v)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  showOnChain
                    ? "border-[#00BEF0]/45 bg-[#00BEF0]/12 text-[#00BEF0]"
                    : "border-[#22323A] bg-[#0C1418] text-[#8EA2AA] hover:text-[#EEF6F7]"
                }`}
              >
                On-chain
              </button>
              <button
                type="button"
                onClick={() => setShowCorridor((v) => !v)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  showCorridor
                    ? "border-[#ACF47D]/45 bg-[#ACF47D]/12 text-[#ACF47D]"
                    : "border-[#22323A] bg-[#0C1418] text-[#8EA2AA] hover:text-[#EEF6F7]"
                }`}
              >
                ±2% band
              </button>
            </>
          )}

          <div className="flex items-center gap-0.5 rounded-lg border border-[#22323A] bg-[#0C1418] p-0.5">
            <button
              type="button"
              onClick={() => setChartMode("price")}
              className={`min-h-[28px] rounded-md px-2.5 text-[11px] font-semibold transition ${
                chartMode === "price"
                  ? "bg-[#17242A] text-[#EEF6F7]"
                  : "text-[#8EA2AA] hover:text-[#EEF6F7]"
              }`}
            >
              Price
            </button>
            <button
              type="button"
              onClick={() => setChartMode("band")}
              className={`min-h-[28px] rounded-md px-2.5 text-[11px] font-semibold transition ${
                chartMode === "band"
                  ? "bg-[#17242A] text-[#EEF6F7]"
                  : "text-[#8EA2AA] hover:text-[#EEF6F7]"
              }`}
            >
              Oracle Band
            </button>
          </div>
        </div>
      </div>

      {/* Fixed-Height Chart Canvas */}
      {chartMode === "price" ? (
        <div ref={containerRef} className="relative aspect-[760/290] w-full sm:aspect-auto sm:h-[290px] select-none">
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="xMidYMid meet"
            className="h-full w-full overflow-hidden"
            onMouseMove={handleSvgMouseMove}
            onMouseLeave={() => setHoverIdx(null)}
            role="img"
            aria-label={`${upperAsset} Live Price vs Target Price Chart`}
          >
            <defs>
              <linearGradient id="tgAreaUp" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ACF47D" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#ACF47D" stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id="tgAreaDown" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00BEF0" stopOpacity="0.02" />
                <stop offset="100%" stopColor="#00BEF0" stopOpacity="0.24" />
              </linearGradient>
              <clipPath id="tgPlotClip">
                <rect x={PAD_L} y={PAD_T} width={PLOT_W} height={PLOT_H} />
              </clipPath>
              <clipPath id="tgClipAbove">
                <rect
                  x={PAD_L}
                  y={PAD_T}
                  width={PLOT_W}
                  height={Math.max(0, priceGeo.strikeY - PAD_T)}
                />
              </clipPath>
              <clipPath id="tgClipBelow">
                <rect
                  x={PAD_L}
                  y={priceGeo.strikeY}
                  width={PLOT_W}
                  height={Math.max(0, PAD_T + PLOT_H - priceGeo.strikeY)}
                />
              </clipPath>
            </defs>

            {/* Horizontal Gridlines & Right-Aligned Y-Axis Labels (hide tick label if covered by active pill) */}
            {priceGeo.yTicks.map((t, idx) => {
              const hiddenBehindPill =
                Math.abs(t.y - priceGeo.spotY) < 16 ||
                (hasStrike && Math.abs(t.y - priceGeo.strikePillY) < 16);
              return (
                <g key={idx}>
                  <line
                    x1={PAD_L}
                    y1={t.y}
                    x2={PAD_L + PLOT_W}
                    y2={t.y}
                    stroke="#8EA2AA"
                    strokeOpacity="0.14"
                    strokeDasharray="3 3"
                  />
                  {!hiddenBehindPill && (
                    <text
                      x={SVG_W - PAD_R + 8}
                      y={t.y + 3.5}
                      textAnchor="start"
                      fill="#6E828B"
                      fontSize="10.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatAxisUsd(t.val, upperAsset)}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Evenly Spaced X-Axis Timestamps */}
            {priceGeo.xTicks.map((t, idx) => (
              <g key={idx}>
                <line
                  x1={t.x}
                  y1={PAD_T + PLOT_H}
                  x2={t.x}
                  y2={PAD_T + PLOT_H + 4}
                  stroke="#22323A"
                />
                <text
                  x={t.x}
                  y={SVG_H - 7}
                  textAnchor="middle"
                  fill="#6E828B"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {t.label}
                </text>
              </g>
            ))}
            <text
              x={SVG_W - PAD_R + 8}
              y={SVG_H - 7}
              textAnchor="start"
              fill="#6E828B"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {getTimeZoneLabel(timeZoneMode)}
            </text>

            {/* Plot Area */}
            <g clipPath="url(#tgPlotClip)">
              {/* Optional ±2% Guard Corridor */}
              {showCorridor && priceGeo.corridorPath && (
                <>
                  <path d={priceGeo.corridorPath} fill="#ACF47D" fillOpacity="0.06" />
                  <path
                    d={priceGeo.corridorHiPath}
                    fill="none"
                    stroke="#ACF47D"
                    strokeOpacity="0.22"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <path
                    d={priceGeo.corridorLoPath}
                    fill="none"
                    stroke="#ACF47D"
                    strokeOpacity="0.22"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                </>
              )}

              {/* Round Milestone Vertical Markers */}
              {priceGeo.milestones.map((m, idx) => {
                const alignEnd = m.x > PAD_L + PLOT_W - 95;
                const labelX = alignEnd
                  ? Math.max(PAD_L + 6, m.x - 5)
                  : Math.min(PAD_L + PLOT_W - 6, Math.max(PAD_L + 6, m.x + 5));
                const prev = idx > 0 ? priceGeo.milestones[idx - 1] : null;
                const labelY =
                  prev && Math.abs(m.x - prev.x) < 70 ? PAD_T + 23 : PAD_T + 11;
                return (
                  <g key={`${m.label}-${idx}`}>
                    <line
                      x1={m.x}
                      y1={PAD_T}
                      x2={m.x}
                      y2={PAD_T + PLOT_H}
                      stroke={m.color}
                      strokeOpacity="0.45"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={labelX}
                      y={labelY}
                      textAnchor={alignEnd ? "end" : "start"}
                      fill={m.color}
                      fontSize="9.5"
                      fontWeight="600"
                      fontFamily="Sora, sans-serif"
                    >
                      {m.label}
                    </text>
                  </g>
                );
              })}

              {/* Optional On-Chain Reflector 5-min Step Trace + 3-Oracle Guard Point */}
              {showOnChain && priceGeo.onChainStepPath && (
                <path
                  d={priceGeo.onChainStepPath}
                  fill="none"
                  stroke="#00BEF0"
                  strokeOpacity="0.72"
                  strokeWidth="1.4"
                  strokeDasharray="3 2"
                />
              )}

              {showOnChain && priceGeo.guardY !== null && (
                <g>
                  <circle
                    cx={PAD_L + PLOT_W - 4}
                    cy={priceGeo.guardY}
                    r="4"
                    fill="#00BEF0"
                    stroke="#0C1418"
                    strokeWidth="1.5"
                  />
                </g>
              )}

              {/* Target Price Horizontal Reference Line */}
              {hasStrike && (
                <line
                  x1={PAD_L}
                  y1={priceGeo.strikeY}
                  x2={PAD_L + PLOT_W}
                  y2={priceGeo.strikeY}
                  stroke="#F59E0B"
                  strokeOpacity="0.85"
                  strokeWidth="1.4"
                  strokeDasharray="5 4"
                />
              )}

              {/* Polymarket-Style Baseline Split Shading & Crisp Price Curve */}
              {priceGeo.coords.length >= 2 ? (
                hasStrike ? (
                  <>
                    <g clipPath="url(#tgClipAbove)">
                      <path d={priceGeo.baselineAreaPath} fill="url(#tgAreaUp)" />
                      <path
                        d={priceGeo.linePath}
                        fill="none"
                        stroke="#ACF47D"
                        strokeWidth="2.1"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </g>
                    <g clipPath="url(#tgClipBelow)">
                      <path d={priceGeo.baselineAreaPath} fill="url(#tgAreaDown)" />
                      <path
                        d={priceGeo.linePath}
                        fill="none"
                        stroke="#00BEF0"
                        strokeWidth="2.1"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </g>
                  </>
                ) : (
                  <>
                    <path d={priceGeo.baselineAreaPath} fill="url(#tgAreaUp)" />
                    <path
                      d={priceGeo.linePath}
                      fill="none"
                      stroke="#ACF47D"
                      strokeWidth="2.1"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </>
                )
              ) : (
                <line
                  x1={PAD_L}
                  y1={priceGeo.spotY}
                  x2={PAD_L + PLOT_W}
                  y2={priceGeo.spotY}
                  stroke={spotColor}
                  strokeWidth="2"
                />
              )}
            </g>

            {/* Endpoint Dot */}
            <g>
              {!isFinalized && (
                <circle
                  cx={lastCoord ? lastCoord.x : PAD_L + PLOT_W}
                  cy={lastCoord ? lastCoord.y : priceGeo.spotY}
                  r="7"
                  fill={spotColor}
                  fillOpacity="0.32"
                  className="animate-pulse-ring"
                />
              )}
              <circle
                cx={lastCoord ? lastCoord.x : PAD_L + PLOT_W}
                cy={lastCoord ? lastCoord.y : priceGeo.spotY}
                r="3.8"
                fill={spotColor}
                stroke="#0C1418"
                strokeWidth="1.5"
              />
            </g>

            {/* TradingView-Style Crosshair on Hover */}
            {hovered && (
              <g>
                <line
                  x1={hovered.x}
                  y1={PAD_T}
                  x2={hovered.x}
                  y2={PAD_T + PLOT_H}
                  stroke="#EEF6F7"
                  strokeOpacity="0.24"
                  strokeDasharray="3 3"
                />
                <line
                  x1={PAD_L}
                  y1={hovered.y}
                  x2={PAD_L + PLOT_W}
                  y2={hovered.y}
                  stroke="#EEF6F7"
                  strokeOpacity="0.2"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={hovered.x}
                  cy={hovered.y}
                  r="5"
                  fill={
                    !hasStrike || hovered.priceUsd >= strikeUsd ? "#ACF47D" : "#00BEF0"
                  }
                  stroke="#0C1418"
                  strokeWidth="2"
                />
              </g>
            )}

            {/* Right-Margin Axis Pills (Spot + Target, Collision-Free) */}
            <g>
              {hasStrike && (
                <>
                  <rect
                    x={SVG_W - PAD_R + 4}
                    y={priceGeo.strikePillY - 10}
                    width="80"
                    height="20"
                    rx="5"
                    fill="#121D22"
                    stroke="rgba(245, 158, 11, 0.55)"
                  />
                  <text
                    x={SVG_W - PAD_R + 44}
                    y={priceGeo.strikePillY + 3.5}
                    textAnchor="middle"
                    fill="#F59E0B"
                    fontSize="10.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatAxisUsd(strikeUsd, upperAsset)}
                  </text>
                </>
              )}

              <rect
                x={SVG_W - PAD_R + 4}
                y={priceGeo.spotY - 11}
                width="80"
                height="22"
                rx="5"
                fill={spotColor}
              />
              <text
                x={SVG_W - PAD_R + 44}
                y={priceGeo.spotY + 3.5}
                textAnchor="middle"
                fill="#0C1418"
                fontSize="10.5"
                fontWeight="800"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatAxisUsd(currentSpot, upperAsset)}
              </text>
            </g>
          </svg>

          {/* Clamped Interactive Tooltip */}
          {hovered && (
            <div
              className="pointer-events-none absolute top-2 z-20 w-56 rounded-xl border border-[#22323A] bg-[#0C1418]/95 p-2.5 text-[11px] shadow-xl backdrop-blur-md"
              style={{ left: `${tooltipLeftPct}%` }}
            >
              <div className="flex items-center justify-between border-b border-[#22323A] pb-1 font-mono text-[10px] text-[#8EA2AA]">
                <span>
                  {isFinalized
                    ? formatShortDateWithZone(hovered.ts, timeZoneMode)
                    : formatHhMmWithZone(hovered.ts, timeZoneMode)}
                </span>
                <span className="text-[#EEF6F7]">{upperAsset}/USD</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between font-mono tabular-nums">
                <span className="text-[#8EA2AA]">Spot</span>
                <span className="font-bold text-[#EEF6F7]">
                  {formatUsd(hovered.priceUsd, upperAsset)}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="text-[#8EA2AA]">vs Target</span>
                <span
                  className={
                    !hasStrike
                      ? "text-[#F59E0B]"
                      : hovered.priceUsd >= strikeUsd
                        ? "text-[#ACF47D]"
                        : "text-[#00BEF0]"
                  }
                >
                  {hasStrike
                    ? formatSignedDeltaUsd(hovered.priceUsd - strikeUsd, upperAsset)
                    : "Locks at close"}
                </span>
              </div>
              {guardMedian !== null && (
                <div className="mt-1 flex items-center justify-between border-t border-[#22323A] pt-1 font-mono text-[10px] tabular-nums">
                  <span className="text-[#8EA2AA]">3-Oracle median</span>
                  <span className="text-[#00BEF0]">{formatUsd(guardMedian, upperAsset)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="min-h-[290px] w-full flex flex-col justify-between gap-3.5">
          {/* Plain-English Consensus Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="text-[#8EA2AA]">
              Prices more than ±2% away from the median are automatically ignored.
            </p>
            {guardReport && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  guardReport.ok
                    ? "border-[#ACF47D]/30 bg-[#ACF47D]/10 text-[#ACF47D]"
                    : "border-[#FF4D6A]/30 bg-[#FF4D6A]/10 text-[#FF4D6A]"
                }`}
              >
                {guardReport.ok ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" /> {guardReport.sources_used}/3 Valid · Spread {(bandInspector.maxSpreadBps / 100).toFixed(2)}%
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-3.5 w-3.5" /> Paused
                  </>
                )}
              </span>
            )}
          </div>

          {/* Horizontal ±2% Guard Corridor Ruler */}
          <div className="rounded-xl border border-[#22323A] bg-[#0C1418] px-3.5 py-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <span className="text-[#ACF47D] font-semibold">
                Median: {formatUsd(bandInspector.medianUsd, upperAsset)}
              </span>
              <span className="text-[#F59E0B]">
                Target: {hasStrike ? `${formatUsd(strikeUsd, upperAsset)} (${bandInspector.strikeBps >= 0 ? "+" : ""}${(bandInspector.strikeBps / 100).toFixed(2)}%)` : "Locks at close"}
              </span>
            </div>

            <div className="relative h-12 w-full rounded-lg overflow-hidden border border-[#22323A] bg-[#121D22]">
              <div className="absolute inset-y-0 left-0 w-[10%] bg-[#FF4D6A]/15" />
              <div className="absolute inset-y-0 right-0 w-[10%] bg-[#FF4D6A]/15" />
              <div className="absolute inset-y-0 left-[10%] w-[80%] border-x border-dashed border-[#ACF47D]/45 bg-[#ACF47D]/[0.07]" />
              <div className="absolute inset-y-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-[#ACF47D]/70" />

              {hasStrike && (
                <div
                  className="absolute inset-y-1 w-[2px] -translate-x-1/2 bg-[#F59E0B]"
                  style={{ left: `${bandInspector.strikeLeftPct}%` }}
                  title={`Target ${formatUsd(strikeUsd, upperAsset)}`}
                >
                  <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 rounded bg-[#F59E0B] px-1 text-[8px] font-bold text-[#0C1418]">
                    T
                  </span>
                </div>
              )}

              {bandInspector.feeds.map((f) => (
                <div
                  key={f.id}
                  style={{
                    left: `${f.leftPct}%`,
                    transform: `translate(-50%, calc(-50% + ${f.staggerPx}px))`,
                  }}
                  title={`${f.meta.name}: ${formatUsd(f.priceUsd, upperAsset)} (${f.signedBps >= 0 ? "+" : ""}${f.signedBps.toFixed(1)} bps · ${f.reasonText})`}
                  className={`absolute top-1/2 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#0C1418] font-mono text-[9px] font-extrabold shadow-md ${
                    f.accepted
                      ? "bg-[#ACF47D] text-[#0C1418]"
                      : "bg-[#FF4D6A] text-white"
                  }`}
                >
                  {f.meta.short}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between font-mono text-[10px] text-[#6E828B]">
              <span className="text-[#FF6B84]">-2% Limit</span>
              <span className="text-[#ACF47D]">Median</span>
              <span className="text-[#FF6B84]">+2% Limit</span>
            </div>
          </div>

          {/* 3 Structured Oracle Feed Cards */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {bandInspector.feeds.map((f) => (
              <div
                key={f.id}
                className={`rounded-xl border p-3 ${
                  f.accepted
                    ? "border-[#22323A] bg-[#0E171C]"
                    : "border-[#FF4D6A]/40 bg-[#FF4D6A]/[0.06]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex h-4 w-4 items-center justify-center rounded-full font-mono text-[8px] font-bold ${
                          f.accepted
                            ? "bg-[#ACF47D]/20 text-[#ACF47D]"
                            : "bg-[#FF4D6A]/20 text-[#FF6B84]"
                        }`}
                      >
                        {f.meta.short}
                      </span>
                      <span className="text-xs font-semibold text-[#EEF6F7]">{f.meta.name}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#6E828B]">{f.meta.cadence}</div>
                  </div>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      f.accepted
                        ? "bg-[#ACF47D]/15 text-[#ACF47D]"
                        : "bg-[#FF4D6A]/15 text-[#FF6B84]"
                    }`}
                  >
                    {f.reasonText}
                  </span>
                </div>

                <div className="mt-2 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                  <span className="text-sm font-bold text-[#EEF6F7]">
                    {f.priceUsd > 0 ? formatUsd(f.priceUsd, upperAsset) : "—"}
                  </span>
                  <span
                    className={`text-[10px] ${
                      f.accepted ? "text-[#8EA2AA]" : "text-[#FF6B84]"
                    }`}
                  >
                    {f.signedBps >= 0 ? "+" : ""}
                    {(f.signedBps / 100).toFixed(2)}% ({Math.round(f.signedBps)} bps)
                  </span>
                </div>

                <div className="mt-2 space-y-1 font-mono text-[10px] text-[#8EA2AA] tabular-nums">
                  <div className="flex justify-between">
                    <span>Freshness</span>
                    <span className={f.age > f.meta.maxAge ? "text-[#FF6B84]" : "text-[#CBD5E1]"}>
                      {f.age}s / {f.meta.maxAge}s
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0C1418]">
                    <div
                      className={`h-full rounded-full ${
                        f.age > f.meta.maxAge || !f.accepted ? "bg-[#FF4D6A]" : "bg-[#ACF47D]"
                      }`}
                      style={{ width: `${f.agePct}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footer: Schedule + Source Caption + Timeframe */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#22323A] pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8EA2AA] tabular-nums">
          <span className="font-mono">{(poolUpXlm + poolDownXlm).toFixed(2)} XLM pool</span>
          {bettingCloseTs ? (
            <span className="text-[#CBD5E1]">
              Closes {formatHhMmWithZone(bettingCloseTs, timeZoneMode)}
              {hasSettledPrice && settleTs > 0
                ? `, settled ${formatHhMmWithZone(settleTs, timeZoneMode)}`
                : expiryTs && expiryTs > 0
                  ? `, settles after ${formatHhMmWithZone(expiryTs, timeZoneMode)}`
                  : " (1h round)"}
            </span>
          ) : null}
          {chartMode === "price" && (
            <span className="text-[11px] text-[#6E828B]">
              {isFinalized
                ? feedSource === "coinbase"
                  ? "Historical 1m candles (Coinbase) · Final settled on 3-oracle median"
                  : feedSource === "binance"
                    ? "Historical 1m candles (Binance) · Final settled on 3-oracle median"
                    : "On-chain settlement trace (3-oracle median)"
                : SOURCE_LABELS[feedSource]}
            </span>
          )}
        </div>

        {chartMode === "price" ? (
          isFinalized ? (
            <span className="rounded-md border border-[#22323A] bg-[#121D22] px-2.5 py-1 font-mono text-[11px] text-[#8EA2AA]">
              {hasSettledPrice ? "Round replay · Settled" : "Round replay · Refunded"}
            </span>
          ) : (
            <div className="flex items-center gap-1">
              {(["15M", "30M", "1H", "3H"] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onTimeframeChange(tf)}
                  className={`rounded-md px-2.5 py-1 font-mono text-[11px] transition ${
                    timeframe === tf
                      ? "bg-[#17242A] font-semibold text-[#EEF6F7]"
                      : "text-[#6E828B] hover:text-[#EEF6F7]"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          )
        ) : (
          <span className="font-mono text-[11px] text-[#6E828B]">
            Live on-chain snapshot · price_guard_live_v2
          </span>
        )}
      </div>
    </div>
  );
};
