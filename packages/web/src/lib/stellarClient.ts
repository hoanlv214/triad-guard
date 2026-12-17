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

const RPC_URL = "https://soroban-testnet.stellar.org";

function toBigInt(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(v);
  if (typeof v === "string") return BigInt(v);
  return 0n;
}

function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return Number(v);
  return 0;
}

async function simulateContractCall(
  contractId: string,
  sourceAddress: string,
  method: string,
  args: xdr.ScVal[],
): Promise<unknown> {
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
    throw new Error(
      "error" in sim && typeof sim.error === "string"
        ? sim.error
        : "Soroban RPC simulation failed",
    );
  }
  const retval = sim.result?.retval;
  if (!retval) return null;
  return scValToNative(retval);
}

export async function fetchInspectPrice(
  contractId: string,
  sourceAddress: string,
  asset: "BTC" | "XLM",
): Promise<OnChainGuardReport> {
  const raw = (await simulateContractCall(contractId, sourceAddress, "inspect_price", [
    xdr.ScVal.scvSymbol(asset),
  ])) as Record<string, unknown>;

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
