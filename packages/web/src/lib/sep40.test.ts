import { describe, expect, it } from "vitest";
import { parseSep40Asset, parseSep40Metadata, TESTNET_XLM_SAC } from "./sep40";

describe("sep40 metadata parsing", () => {
  it("parses Soroban tuple-form ReflectorAsset variants", () => {
    expect(parseSep40Asset(["Other", "BTC"])).toEqual({
      kind: "Other",
      value: "BTC",
      label: "BTC",
    });
    expect(parseSep40Asset(["Stellar", TESTNET_XLM_SAC])).toEqual({
      kind: "Stellar",
      value: TESTNET_XLM_SAC,
      label: "XLM SAC",
    });
  });

  it("parses object-form ReflectorAsset variants and shortens unknown addresses", () => {
    expect(parseSep40Asset({ Other: "ETH" })).toEqual({
      kind: "Other",
      value: "ETH",
      label: "ETH",
    });
    expect(
      parseSep40Asset({
        Stellar: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      }),
    ).toEqual({
      kind: "Stellar",
      value: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      label: "CBIE…DAMA",
    });
  });

  it("rejects invalid or empty asset inputs", () => {
    expect(parseSep40Asset(null)).toBeNull();
    expect(parseSep40Asset([])).toBeNull();
    expect(parseSep40Asset(["Other", ""])).toBeNull();
    expect(parseSep40Asset(["Unknown", "BTC"])).toBeNull();
    expect(parseSep40Asset({})).toBeNull();
  });

  it("parses full SEP-40 metadata from RPC native values", () => {
    const meta = parseSep40Metadata({
      decimals: 14,
      base: ["Other", "USD"],
      resolution: 300n,
      assets: [
        ["Other", "BTC"],
        ["Other", "XLM"],
        ["Other", "ETH"],
        ["Stellar", TESTNET_XLM_SAC],
        null,
      ],
    });
    expect(meta).toEqual({
      decimals: 14,
      base: "USD",
      resolution: 300,
      assets: [
        { kind: "Other", value: "BTC", label: "BTC" },
        { kind: "Other", value: "XLM", label: "XLM" },
        { kind: "Other", value: "ETH", label: "ETH" },
        { kind: "Stellar", value: TESTNET_XLM_SAC, label: "XLM SAC" },
      ],
    });
  });
});
