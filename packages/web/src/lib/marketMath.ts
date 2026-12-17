export enum MarketStatus {
  Open = 0,
  SettledUp = 1,
  SettledDown = 2,
  Voided = 3,
}

export type MarketSide = "Up" | "Down";

export type MarketPhase =
  | "OPEN"
  | "AWAITING_EXPIRY"
  | "SETTLING"
  | "VOIDABLE"
  | "SETTLED_UP"
  | "SETTLED_DOWN"
  | "VOIDED";

export interface OnChainMarket {
  id: number;
  creator: string;
  asset: string;
  strike_14: bigint;
  strikeUsd: number;
  betting_close_ts: number;
  expiry_ts: number;
  settlement_window: number;
  status: MarketStatus;
  pool_up_1e7: bigint;
  pool_down_1e7: bigint;
  poolUpXlm: number;
  poolDownXlm: number;
  settle_price_14: bigint;
  settlePriceUsd: number;
  settle_ts: number;
  claimed_winning_stake_1e7: bigint;
  total_paid_out_1e7: bigint;
}

export interface OnChainPosition {
  up_stake_1e7: bigint;
  down_stake_1e7: bigint;
  upXlm: number;
  downXlm: number;
  claimed: boolean;
}

export interface PariMutuelPreview {
  upPct: number;
  downPct: number;
  multiplier: number;
  estPayoutXlm: number;
  estProfitXlm: number;
  totalPoolBeforeXlm: number;
  totalPoolAfterXlm: number;
}

export function computePariMutuelPreview(
  poolUpXlm: number,
  poolDownXlm: number,
  side: MarketSide,
  stakeXlm: number,
): PariMutuelPreview {
  const safeUp = Math.max(0, Number.isFinite(poolUpXlm) ? poolUpXlm : 0);
  const safeDown = Math.max(0, Number.isFinite(poolDownXlm) ? poolDownXlm : 0);
  const safeStake = Math.max(0, Number.isFinite(stakeXlm) ? stakeXlm : 0);

  const totalBefore = safeUp + safeDown;
  const upPct = totalBefore > 0 ? (safeUp / totalBefore) * 100 : 50;
  const downPct = totalBefore > 0 ? (safeDown / totalBefore) * 100 : 50;

  const sideBefore = side === "Up" ? safeUp : safeDown;
  const sideAfter = sideBefore + safeStake;
  const totalAfter = totalBefore + safeStake;

  if (safeStake <= 0 || sideAfter <= 0) {
    const impliedMult = sideBefore > 0 && totalBefore > 0 ? totalBefore / sideBefore : 2;
    return {
      upPct,
      downPct,
      multiplier: impliedMult,
      estPayoutXlm: 0,
      estProfitXlm: 0,
      totalPoolBeforeXlm: totalBefore,
      totalPoolAfterXlm: totalBefore,
    };
  }

  const multiplier = totalAfter / sideAfter;
  const estPayoutXlm = safeStake * multiplier;
  const estProfitXlm = Math.max(0, estPayoutXlm - safeStake);

  return {
    upPct,
    downPct,
    multiplier,
    estPayoutXlm,
    estProfitXlm,
    totalPoolBeforeXlm: totalBefore,
    totalPoolAfterXlm: totalAfter,
  };
}

export function deriveMarketPhase(
  market: Pick<OnChainMarket, "status" | "betting_close_ts" | "expiry_ts" | "settlement_window">,
  nowSec: number,
): MarketPhase {
  if (market.status === MarketStatus.SettledUp) return "SETTLED_UP";
  if (market.status === MarketStatus.SettledDown) return "SETTLED_DOWN";
  if (market.status === MarketStatus.Voided) return "VOIDED";

  if (nowSec < market.betting_close_ts) return "OPEN";
  if (nowSec < market.expiry_ts) return "AWAITING_EXPIRY";
  if (nowSec <= market.expiry_ts + market.settlement_window) return "SETTLING";
  return "VOIDABLE";
}

export function formatCountdown(targetTs: number, nowSec: number): string {
  const diff = Math.max(0, Math.floor(targetTs - nowSec));
  if (diff <= 0) return "00:00";
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatUsd(val: number, asset = "BTC"): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (asset.toUpperCase().startsWith("XLM")) {
    return `$${val.toFixed(5)}`;
  }
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function shortAddr(addr: string, head = 5, tail = 5): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function stellarExpertTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function stellarExpertContractUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}
