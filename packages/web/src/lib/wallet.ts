import {
  getAddress,
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import { Networks } from "@stellar/stellar-sdk";

export interface WalletSession {
  address: string;
  network: string;
  networkPassphrase: string;
}

export async function checkFreighterAvailable(): Promise<boolean> {
  try {
    const res = await isConnected();
    return Boolean(res?.isConnected);
  } catch {
    return false;
  }
}

export async function connectFreighter(): Promise<WalletSession> {
  const conn = await isConnected();
  if (!conn?.isConnected) {
    throw new Error(
      "Freighter extension not detected. Install Freighter or use the CLI fallback command in the ticket.",
    );
  }

  const access = await requestAccess();
  if (access?.error) {
    throw new Error(access.error.message || "Freighter access request denied.");
  }

  let address = access?.address || "";
  if (!address) {
    const addrRes = await getAddress();
    if (addrRes?.error) {
      throw new Error(addrRes.error.message || "Unable to read Freighter address.");
    }
    address = addrRes?.address || "";
  }
  if (!address) {
    throw new Error("Freighter returned an empty address. Unlock your wallet and retry.");
  }

  const net = await getNetworkDetails();
  if (net?.error) {
    throw new Error(net.error.message || "Unable to read Freighter network.");
  }
  if (net.networkPassphrase && net.networkPassphrase !== Networks.TESTNET) {
    throw new Error(
      `Freighter is on "${net.network || "unknown"}". Please switch Freighter to Stellar Testnet.`,
    );
  }

  return {
    address,
    network: net.network || "TESTNET",
    networkPassphrase: net.networkPassphrase || Networks.TESTNET,
  };
}

export async function signWithFreighter(txXdr: string, address?: string): Promise<string> {
  const net = await getNetworkDetails();
  if (net?.networkPassphrase && net.networkPassphrase !== Networks.TESTNET) {
    throw new Error(
      `Freighter is on "${net.network || "unknown"}". Switch Freighter to Stellar Testnet before signing.`,
    );
  }

  const res = await signTransaction(txXdr, {
    networkPassphrase: Networks.TESTNET,
    address,
  });
  if (res?.error) {
    throw new Error(res.error.message || "Freighter rejected transaction signing.");
  }
  if (!res?.signedTxXdr) {
    throw new Error("Freighter returned no signed transaction XDR.");
  }
  return res.signedTxXdr;
}
