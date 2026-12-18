export const TESTNET_XLM_SAC =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export interface Sep40AssetEntry {
  kind: "Other" | "Stellar";
  value: string;
  label: string;
}

export interface Sep40Metadata {
  decimals: number;
  base: string;
  resolution: number;
  assets: Sep40AssetEntry[];
}

function shortContractLabel(address: string): string {
  if (address === TESTNET_XLM_SAC) return "XLM SAC";
  if (address.length <= 12) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function parseSep40Asset(raw: unknown): Sep40AssetEntry | null {
  if (!raw) return null;

  if (Array.isArray(raw) && raw.length >= 2) {
    const kind = String(raw[0] ?? "");
    const value = String(raw[1] ?? "").trim();
    if (!value) return null;
    if (kind === "Other") {
      return { kind: "Other", value, label: value };
    }
    if (kind === "Stellar") {
      return { kind: "Stellar", value, label: shortContractLabel(value) };
    }
    return null;
  }

  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.Other === "string" && obj.Other.trim()) {
      const value = obj.Other.trim();
      return { kind: "Other", value, label: value };
    }
    if (typeof obj.Stellar === "string" && obj.Stellar.trim()) {
      const value = obj.Stellar.trim();
      return { kind: "Stellar", value, label: shortContractLabel(value) };
    }
  }

  return null;
}

function toSafeInt(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return fallback;
}

export function parseSep40Metadata(raw: {
  decimals: unknown;
  base: unknown;
  resolution: unknown;
  assets: unknown;
}): Sep40Metadata {
  const baseAsset = parseSep40Asset(raw.base);
  const rawAssets = Array.isArray(raw.assets) ? raw.assets : [];
  const assets: Sep40AssetEntry[] = [];
  for (const item of rawAssets) {
    const parsed = parseSep40Asset(item);
    if (parsed) assets.push(parsed);
  }

  return {
    decimals: toSafeInt(raw.decimals, 14),
    base: baseAsset ? baseAsset.label : "USD",
    resolution: toSafeInt(raw.resolution, 300),
    assets,
  };
}
