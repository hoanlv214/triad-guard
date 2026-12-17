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
import type { OnChainMarket, OnChainPosition, MarketStatus } from "./marketMath";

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

export async function fetchInspectPrice(
  contractId: string,
  sourceAddress: string,
  asset: "BTC" | "XLM",
): Promise<OnChainGuardReport> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "inspect_price", [
    xdr.ScVal.scvSymbol(asset),
  ])) as Record<string, unknown>;
  return mapGuardReport(asset, raw);
}

export async function fetchInspectPriceSince(
  contractId: string,
  sourceAddress: string,
  asset: "BTC" | "XLM",
  minTs: number,
): Promise<OnChainGuardReport> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "inspect_price_since", [
    xdr.ScVal.scvSymbol(asset),
    xdr.ScVal.scvU64(xdr.Uint64.fromString(String(Math.max(0, Math.floor(minTs))))),
  ])) as Record<string, unknown>;
  return mapGuardReport(asset, raw);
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
    strike_14: strike14,
    strikeUsd: Number(strike14) / 1e14,
    betting_close_ts: toNum(raw.betting_close_ts),
    expiry_ts: toNum(raw.expiry_ts),
    settlement_window: toNum(raw.settlement_window),
    status: toNum(raw.status) as MarketStatus,
    pool_up_1e7: poolUp1e7,
    pool_down_1e7: poolDown1e7,
    poolUpXlm: Number(poolUp1e7) / 1e7,
    poolDownXlm: Number(poolDown1e7) / 1e7,
    settle_price_14: settle14,
    settlePriceUsd: Number(settle14) / 1e14,
    settle_ts: toNum(raw.settle_ts),
    claimed_winning_stake_1e7: toBigInt(raw.claimed_winning_stake),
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
