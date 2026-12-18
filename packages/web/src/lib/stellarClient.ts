import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type {
  OnChainAmmMarket,
  OnChainAmmPosition,
  OnChainMarket,
  OnChainPosition,
  MarketStatus,
} from "./marketMath";
import {
  parseSep40Metadata,
  type Sep40AssetEntry,
  type Sep40Metadata,
} from "./sep40";

export type { Sep40AssetEntry, Sep40Metadata };

export interface OnChainSourceReport {
  id: string;
  price_14: bigint;
  priceUsd: number;
  timestamp: number;
  age: number;
  deviation_bps: number;
  reason: number;
}

export interface OnChainGuardReport {
  asset: string;
  ok: boolean;
  price_14: bigint;
  priceUsd: number;
  oldest_timestamp: number;
  sources_used: number;
  error_code: number;
  reports: OnChainSourceReport[];
}

export interface Sep40Quote {
  price_14: bigint;
  priceUsd: number;
  timestamp: number;
}

export interface SubmittedTxResult {
  hash: string;
  status: string;
}

const RPC_URL = "https://soroban-testnet.stellar.org";
const TRANSIENT_RPC_RE =
  /preflight queue full|-32004|429|503|timeout|timed out|failed to fetch|networkerror|econnreset/i;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRpcRetry<T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
  let lastErr: unknown;
  const backoffs = [450, 1000, 2000];
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!TRANSIENT_RPC_RE.test(msg) || attempt === maxAttempts - 1) {
        throw err;
      }
      await delay(backoffs[Math.min(attempt, backoffs.length - 1)]);
    }
  }
  throw lastErr;
}

function toBigInt(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  if (typeof v === "string") return BigInt(v);
  return 0n;
}

function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return Number(v);
  return 0;
}

function mapGuardReport(asset: string, raw: Record<string, unknown>): OnChainGuardReport {
  const rawReports = Array.isArray(raw.reports)
    ? (raw.reports as Record<string, unknown>[])
    : [];
  const price14 = toBigInt(raw.price);
  return {
    asset: String(raw.asset ?? asset),
    ok: Boolean(raw.ok),
    price_14: price14,
    priceUsd: Number(price14) / 1e14,
    oldest_timestamp: toNum(raw.oldest_timestamp),
    sources_used: toNum(raw.sources_used),
    error_code: toNum(raw.error_code),
    reports: rawReports.map((r) => {
      const p = toBigInt(r.price_14);
      return {
        id: String(r.id ?? ""),
        price_14: p,
        priceUsd: Number(p) / 1e14,
        timestamp: toNum(r.timestamp),
        age: toNum(r.age),
        deviation_bps: toNum(r.deviation_bps),
        reason: toNum(r.reason),
      };
    }),
  };
}

async function simulateContractCall(
  contractId: string,
  sourceAddress: string,
  method: string,
  args: xdr.ScVal[],
): Promise<unknown> {
  return withRpcRetry(async () => {
    const server = new rpc.Server(RPC_URL);
    const contract = new Contract(contractId);
    const dummyAccount = new Account(sourceAddress, "0");

    const tx = new TransactionBuilder(dummyAccount, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      const msg =
        "error" in sim && typeof sim.error === "string"
          ? sim.error
          : "Soroban RPC simulation failed";
      throw new Error(msg);
    }
    const retval = sim.result?.retval;
    if (!retval) return null;
    return scValToNative(retval);
  });
}

export type GuardedAsset = "BTC" | "ETH" | "XLM";

export async function fetchInspectPrice(
  contractId: string,
  sourceAddress: string,
  asset: GuardedAsset,
): Promise<OnChainGuardReport> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "inspect_price", [
    xdr.ScVal.scvSymbol(asset),
  ])) as Record<string, unknown>;
  return mapGuardReport(asset, raw);
}

export async function fetchInspectPriceSince(
  contractId: string,
  sourceAddress: string,
  asset: GuardedAsset,
  minTs: number,
): Promise<OnChainGuardReport> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "inspect_price_since", [
    xdr.ScVal.scvSymbol(asset),
    xdr.ScVal.scvU64(xdr.Uint64.fromString(String(Math.max(0, Math.floor(minTs))))),
  ])) as Record<string, unknown>;
  return mapGuardReport(asset, raw);
}

export async function fetchReflectorSpot(
  reflectorContractId: string,
  sourceAddress: string,
  symbol: string,
): Promise<Sep40Quote | null> {
  return fetchSep40LastPrice(reflectorContractId, sourceAddress, {
    kind: "Other",
    symbol,
  });
}

export async function fetchReflectorHistory(
  reflectorContractId: string,
  sourceAddress: string,
  symbol: string,
  records = 20,
): Promise<Sep40Quote[]> {
  const clamped = Math.max(1, Math.min(20, Math.floor(records)));
  const arg = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Other"),
    xdr.ScVal.scvSymbol(symbol),
  ]);
  const raw = await simulateContractCall(reflectorContractId, sourceAddress, "prices", [
    arg,
    xdr.ScVal.scvU32(clamped),
  ]);
  if (!Array.isArray(raw)) return [];
  const quotes: Sep40Quote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const price14 = toBigInt(rec.price);
    const priceUsd = Number(price14) / 1e14;
    const timestamp = toNum(rec.timestamp);
    if (priceUsd > 0 && Number.isFinite(priceUsd) && timestamp > 0) {
      quotes.push({
        price_14: price14,
        priceUsd,
        timestamp,
      });
    }
  }
  quotes.sort((a, b) => a.timestamp - b.timestamp);
  return quotes;
}

export async function fetchSep40LastPrice(
  contractId: string,
  sourceAddress: string,
  asset: { kind: "Other"; symbol: string } | { kind: "Stellar"; address: string },
): Promise<Sep40Quote | null> {
  const arg =
    asset.kind === "Other"
      ? xdr.ScVal.scvVec([
          xdr.ScVal.scvSymbol("Other"),
          xdr.ScVal.scvSymbol(asset.symbol),
        ])
      : xdr.ScVal.scvVec([
          xdr.ScVal.scvSymbol("Stellar"),
          new Address(asset.address).toScVal(),
        ]);

  const raw = (await simulateContractCall(contractId, sourceAddress, "lastprice", [
    arg,
  ])) as Record<string, unknown> | null;

  if (!raw) return null;
  const price14 = toBigInt(raw.price);
  return {
    price_14: price14,
    priceUsd: Number(price14) / 1e14,
    timestamp: toNum(raw.timestamp),
  };
}

export async function fetchSep40Metadata(
  contractId: string,
  sourceAddress: string,
): Promise<Sep40Metadata> {
  const [decimals, base, resolution, assets] = await Promise.all([
    simulateContractCall(contractId, sourceAddress, "decimals", []),
    simulateContractCall(contractId, sourceAddress, "base", []),
    simulateContractCall(contractId, sourceAddress, "resolution", []),
    simulateContractCall(contractId, sourceAddress, "assets", []),
  ]);
  return parseSep40Metadata({ decimals, base, resolution, assets });
}

export async function fetchMarketCount(contractId: string, sourceAddress: string): Promise<number> {
  const raw = await simulateContractCall(contractId, sourceAddress, "market_count", []);
  return toNum(raw);
}

export async function fetchMarket(
  contractId: string,
  sourceAddress: string,
  marketId: number,
): Promise<OnChainMarket> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "get_market", [
    xdr.ScVal.scvU32(marketId),
  ])) as Record<string, unknown>;

  const strike14 = toBigInt(raw.strike);
  const poolUp1e7 = toBigInt(raw.pool_up);
  const poolDown1e7 = toBigInt(raw.pool_down);
  const settle14 = toBigInt(raw.settle_price);

  return {
    id: toNum(raw.id || marketId),
    creator: String(raw.creator ?? ""),
    asset: String(raw.asset ?? "BTC"),
    betting_close_ts: toNum(raw.betting_close_ts),
    duration: toNum(raw.duration),
    lock_window: toNum(raw.lock_window),
    settle_window: toNum(raw.settle_window),
    lock_deadline: toNum(raw.lock_deadline),
    strike_14: strike14,
    strikeUsd: Number(strike14) / 1e14,
    strike_locked_ts: toNum(raw.strike_locked_ts),
    strike_oracle_ts: toNum(raw.strike_oracle_ts),
    expiry_ts: toNum(raw.expiry_ts),
    settle_deadline: toNum(raw.settle_deadline),
    status: toNum(raw.status) as MarketStatus,
    pool_up_1e7: poolUp1e7,
    pool_down_1e7: poolDown1e7,
    poolUpXlm: Number(poolUp1e7) / 1e7,
    poolDownXlm: Number(poolDown1e7) / 1e7,
    settle_price_14: settle14,
    settlePriceUsd: Number(settle14) / 1e14,
    settle_ts: toNum(raw.settle_ts),
    total_paid_out_1e7: toBigInt(raw.total_paid_out),
  };
}

export async function fetchMarketPosition(
  contractId: string,
  sourceAddress: string,
  marketId: number,
  userAddress: string,
): Promise<OnChainPosition> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "get_position", [
    xdr.ScVal.scvU32(marketId),
    new Address(userAddress).toScVal(),
  ])) as Record<string, unknown>;

  const up = toBigInt(raw.up_stake);
  const down = toBigInt(raw.down_stake);
  return {
    up_stake_1e7: up,
    down_stake_1e7: down,
    upXlm: Number(up) / 1e7,
    downXlm: Number(down) / 1e7,
    claimed: Boolean(raw.claimed),
  };
}

export async function fetchAmmMarketCount(contractId: string, sourceAddress: string): Promise<number> {
  return fetchMarketCount(contractId, sourceAddress);
}

export async function fetchAmmMarket(
  contractId: string,
  sourceAddress: string,
  marketId: number,
): Promise<OnChainAmmMarket> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "get_market", [
    xdr.ScVal.scvU32(marketId),
  ])) as Record<string, unknown>;

  const strike14 = toBigInt(raw.strike);
  const resUp1e7 = toBigInt(raw.reserve_up);
  const resDown1e7 = toBigInt(raw.reserve_down);
  const totalLp1e7 = toBigInt(raw.total_lp_shares);
  const collateral1e7 = toBigInt(raw.collateral_xlm);
  const accFees1e7 = toBigInt(raw.accumulated_fees_xlm);
  const vol1e7 = toBigInt(raw.volume_xlm);
  const settle14 = toBigInt(raw.settle_price);

  return {
    id: toNum(raw.id || marketId),
    creator: String(raw.creator ?? ""),
    asset: String(raw.asset ?? "BTC"),
    strike_14: strike14,
    strikeUsd: Number(strike14) / 1e14,
    betting_close_ts: toNum(raw.betting_close_ts),
    expiry_ts: toNum(raw.expiry_ts),
    settlement_window: toNum(raw.settlement_window),
    status: toNum(raw.status) as MarketStatus,
    reserve_up_1e7: resUp1e7,
    reserve_down_1e7: resDown1e7,
    reserveUpXlm: Number(resUp1e7) / 1e7,
    reserveDownXlm: Number(resDown1e7) / 1e7,
    total_lp_shares_1e7: totalLp1e7,
    totalLpSharesXlm: Number(totalLp1e7) / 1e7,
    collateral_xlm_1e7: collateral1e7,
    collateralXlm: Number(collateral1e7) / 1e7,
    acc_fee_per_lp: toBigInt(raw.acc_fee_per_lp),
    accumulated_fees_xlm_1e7: accFees1e7,
    accumulatedFeesXlm: Number(accFees1e7) / 1e7,
    volume_xlm_1e7: vol1e7,
    volumeXlm: Number(vol1e7) / 1e7,
    settle_price_14: settle14,
    settlePriceUsd: Number(settle14) / 1e14,
    settle_ts: toNum(raw.settle_ts),
  };
}

export async function fetchAmmPosition(
  contractId: string,
  sourceAddress: string,
  marketId: number,
  userAddress: string,
): Promise<OnChainAmmPosition> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "get_position", [
    xdr.ScVal.scvU32(marketId),
    new Address(userAddress).toScVal(),
  ])) as Record<string, unknown>;

  const up = toBigInt(raw.up_shares);
  const down = toBigInt(raw.down_shares);
  const lp = toBigInt(raw.lp_shares);

  return {
    up_shares_1e7: up,
    down_shares_1e7: down,
    lp_shares_1e7: lp,
    fee_debt: toBigInt(raw.fee_debt),
    upSharesXlm: Number(up) / 1e7,
    downSharesXlm: Number(down) / 1e7,
    lpSharesXlm: Number(lp) / 1e7,
  };
}

export async function fetchXlmSacBalance(
  xlmSacId: string,
  sourceAddress: string,
  userAddress: string,
): Promise<number> {
  const raw = await simulateContractCall(xlmSacId, sourceAddress, "balance", [
    new Address(userAddress).toScVal(),
  ]);
  return Number(toBigInt(raw)) / 1e7;
}

export async function buildAndSubmitContractTx(params: {
  contractId: string;
  sourceAddress: string;
  method: string;
  args: xdr.ScVal[];
  signTransaction: (txXdr: string) => Promise<string>;
}): Promise<SubmittedTxResult> {
  const server = new rpc.Server(RPC_URL);
  const contract = new Contract(params.contractId);

  const account = await withRpcRetry(() => server.getAccount(params.sourceAddress));
  const rawTx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(params.method, ...params.args))
    .setTimeout(60)
    .build();

  const prepared = await withRpcRetry(() => server.prepareTransaction(rawTx));
  const signedXdr = await params.signTransaction(prepared.toXDR());
  const signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);

  const sendResp = await withRpcRetry(() => server.sendTransaction(signedTx));
  if (sendResp.status === "ERROR") {
    throw new Error(`Soroban RPC rejected transaction: ${JSON.stringify(sendResp.errorResult ?? sendResp.status)}`);
  }

  const hash = sendResp.hash;
  for (let i = 0; i < 24; i++) {
    await delay(1500);
    const txRes = await withRpcRetry(() => server.getTransaction(hash));
    if (txRes.status === "SUCCESS") {
      return { hash, status: "SUCCESS" };
    }
    if (txRes.status === "FAILED") {
      throw new Error(`Transaction failed on ledger (hash=${hash})`);
    }
  }

  return { hash, status: sendResp.status };
}
