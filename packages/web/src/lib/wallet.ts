import { Networks } from "@stellar/stellar-sdk";
import * as varialSdk from "@stellar/varial-sdk";
import * as freighterApi from "@stellar/freighter-api";
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { Networks as KitNetworks } from "@creit.tech/stellar-wallets-kit/types";
import { VarialModule, VARIAL_ID } from "@creit.tech/stellar-wallets-kit/modules/varial";
import { xBullModule, XBULL_ID } from "@creit.tech/stellar-wallets-kit/modules/xbull";
import { AlbedoModule, ALBEDO_ID } from "@creit.tech/stellar-wallets-kit/modules/albedo";
import { HanaModule, HANA_ID } from "@creit.tech/stellar-wallets-kit/modules/hana";
import { LobstrModule, LOBSTR_ID } from "@creit.tech/stellar-wallets-kit/modules/lobstr";
import { RabetModule, RABET_ID } from "@creit.tech/stellar-wallets-kit/modules/rabet";
import {
  WalletConnectModule,
  WalletConnectTargetChain,
  WALLET_CONNECT_ID,
} from "@creit.tech/stellar-wallets-kit/modules/wallet-connect";

export type WalletProviderId =
  | "varial"
  | "xbull"
  | "albedo"
  | "hana"
  | "lobstr"
  | "rabet"
  | "walletconnect";

export interface WalletSession {
  address: string;
  providerId: WalletProviderId;
  providerName: string;
  network: string;
  networkPassphrase: string;
}

export interface WalletProviderInfo {
  id: WalletProviderId;
  kitId: string;
  name: string;
  subtitle: string;
  url: string;
  available: boolean;
  requiresReown?: boolean;
}

const PROVIDER_NAMES: Record<WalletProviderId, string> = {
  varial: "Varial",
  xbull: "xBull",
  albedo: "Albedo",
  hana: "Hana",
  lobstr: "LOBSTR",
  rabet: "Rabet",
  walletconnect: "Reown / WalletConnect",
};

const KIT_ID_MAP: Record<WalletProviderId, string> = {
  varial: VARIAL_ID,
  xbull: XBULL_ID,
  albedo: ALBEDO_ID,
  hana: HANA_ID,
  lobstr: LOBSTR_ID,
  rabet: RABET_ID,
  walletconnect: WALLET_CONNECT_ID,
};

const WALLET_CATALOG: Omit<WalletProviderInfo, "available">[] = [
  {
    id: "varial",
    kitId: VARIAL_ID,
    name: "Varial Wallet",
    subtitle: "Official Stellar extension (formerly Freighter)",
    url: "https://www.varialwallet.com",
  },
  {
    id: "xbull",
    kitId: XBULL_ID,
    name: "xBull Wallet",
    subtitle: "Browser extension & web signer",
    url: "https://xbull.app",
  },
  {
    id: "albedo",
    kitId: ALBEDO_ID,
    name: "Albedo",
    subtitle: "Zero-install web popup signer",
    url: "https://albedo.link",
  },
  {
    id: "hana",
    kitId: HANA_ID,
    name: "Hana Wallet",
    subtitle: "Multi-chain Stellar extension",
    url: "https://hanawallet.io",
  },
  {
    id: "lobstr",
    kitId: LOBSTR_ID,
    name: "LOBSTR",
    subtitle: "Extension & mobile signer",
    url: "https://lobstr.co",
  },
  {
    id: "rabet",
    kitId: RABET_ID,
    name: "Rabet",
    subtitle: "Stellar browser extension",
    url: "https://rabet.io",
  },
  {
    id: "walletconnect",
    kitId: WALLET_CONNECT_ID,
    name: "Reown / WalletConnect",
    subtitle: "Mobile QR for Varial Mobile & LOBSTR",
    url: "https://cloud.reown.com",
    requiresReown: true,
  },
];

let kitInitialized = false;

export function getReownProjectId(): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const raw = metaEnv?.VITE_REOWN_PROJECT_ID;
  return typeof raw === "string" ? raw.trim() : "";
}

export function isReownConfigured(): boolean {
  return getReownProjectId().length > 0;
}

function ensureKitInitialized(): void {
  if (kitInitialized) return;
  const modules = [
    new VarialModule(),
    new xBullModule(),
    new AlbedoModule(),
    new HanaModule(),
    new LobstrModule(),
    new RabetModule(),
  ];

  const projectId = getReownProjectId();
  if (projectId) {
    modules.push(
      new WalletConnectModule({
        projectId,
        metadata: {
          name: "TriadGuard",
          description: "Oracle-Guarded Prediction Market & Multi-Oracle Price Guard on Stellar",
          url: typeof window !== "undefined" ? window.location.origin : "https://triadguard.stellar",
          icons: [
            typeof window !== "undefined"
              ? `${window.location.origin}/tokens/xlm.svg`
              : "https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/xlm.svg",
          ],
        },
        allowedChains: [WalletConnectTargetChain.TESTNET, WalletConnectTargetChain.PUBLIC],
      }),
    );
  }

  StellarWalletsKit.init({
    modules,
    network: KitNetworks.TESTNET,
  });
  kitInitialized = true;
}

export async function checkVarialOrFreighterAvailable(): Promise<boolean> {
  try {
    const v = await varialSdk.isConnected();
    if (v?.isConnected) return true;
  } catch {
    // Fallback below
  }
  try {
    const f = await freighterApi.isConnected();
    if (f?.isConnected) return true;
  } catch {
    // Fallback below
  }
  try {
    const mod = new VarialModule();
    return await mod.isAvailable();
  } catch {
    return false;
  }
}

export async function detectInstalledWallets(): Promise<WalletProviderInfo[]> {
  ensureKitInitialized();
  const varialOk = await checkVarialOrFreighterAvailable();
  const reownOk = isReownConfigured();

  let kitMap = new Map<string, boolean>();
  try {
    const supported = await StellarWalletsKit.refreshSupportedWallets();
    kitMap = new Map(supported.map((w) => [w.id, w.isAvailable]));
  } catch {
    // Non-fatal fallback
  }

  return WALLET_CATALOG.map((item) => {
    if (item.id === "varial") {
      return { ...item, available: varialOk || Boolean(kitMap.get(item.kitId)) };
    }
    if (item.id === "walletconnect") {
      return { ...item, available: reownOk };
    }
    if (item.id === "albedo") {
      return { ...item, available: true };
    }
    return { ...item, available: Boolean(kitMap.get(item.kitId)) };
  });
}

async function connectVarialDirect(): Promise<WalletSession> {
  // Prefer @stellar/varial-sdk, fallback to @stellar/freighter-api
  const useVarial = await varialSdk
    .isConnected()
    .then((r) => Boolean(r?.isConnected))
    .catch(() => false);
  const api = useVarial ? varialSdk : freighterApi;

  const conn = await api.isConnected();
  if (!conn?.isConnected) {
    throw new Error(
      "Varial / Freighter extension not detected. Install Varial Wallet or select another wallet (e.g. Albedo / xBull).",
    );
  }

  const access = await api.requestAccess();
  if (access?.error) {
    throw new Error(access.error.message || "Varial access request denied.");
  }

  let address = access?.address || "";
  if (!address) {
    const addrRes = await api.getAddress();
    if (addrRes?.error) {
      throw new Error(addrRes.error.message || "Unable to read Varial wallet address.");
    }
    address = addrRes?.address || "";
  }
  if (!address) {
    throw new Error("Varial returned an empty address. Unlock your wallet and retry.");
  }

  const net = await api.getNetworkDetails();
  if (net?.error) {
    throw new Error(net.error.message || "Unable to read Varial network.");
  }
  if (net.networkPassphrase && net.networkPassphrase !== Networks.TESTNET) {
    throw new Error(
      `Varial is on "${net.network || "unknown"}". Please switch your wallet to Stellar Testnet.`,
    );
  }

  return {
    address,
    providerId: "varial",
    providerName: PROVIDER_NAMES.varial,
    network: net.network || "TESTNET",
    networkPassphrase: net.networkPassphrase || Networks.TESTNET,
  };
}

export async function connectWallet(providerId: WalletProviderId): Promise<WalletSession> {
  if (providerId === "varial") {
    try {
      return await connectVarialDirect();
    } catch (directErr) {
      // Try VarialModule via StellarWalletsKit as secondary path
      try {
        ensureKitInitialized();
        StellarWalletsKit.setWallet(VARIAL_ID);
        const { address } = await StellarWalletsKit.getAddress();
        if (address) {
          return {
            address,
            providerId: "varial",
            providerName: PROVIDER_NAMES.varial,
            network: "TESTNET",
            networkPassphrase: Networks.TESTNET,
          };
        }
      } catch {
        // Rethrow original descriptive error
      }
      throw directErr;
    }
  }

  if (providerId === "walletconnect" && !isReownConfigured()) {
    throw new Error(
      "Reown Project ID (VITE_REOWN_PROJECT_ID) is not configured. Add it in packages/web/.env to enable mobile QR scanning.",
    );
  }

  ensureKitInitialized();
  StellarWalletsKit.setWallet(KIT_ID_MAP[providerId]);
  const { address } = await StellarWalletsKit.getAddress();
  if (!address) {
    throw new Error(`${PROVIDER_NAMES[providerId]} returned an empty address.`);
  }

  let netName = "TESTNET";
  let netPassphrase: string = Networks.TESTNET;
  try {
    const net = await StellarWalletsKit.getNetwork();
    if (net?.networkPassphrase && net.networkPassphrase !== Networks.TESTNET) {
      throw new Error(
        `${PROVIDER_NAMES[providerId]} is on "${net.network || "unknown"}". Please switch to Stellar Testnet.`,
      );
    }
    if (net?.network) netName = net.network;
    if (net?.networkPassphrase) netPassphrase = net.networkPassphrase;
  } catch (err) {
    if (err instanceof Error && err.message.includes("Stellar Testnet")) {
      throw err;
    }
  }

  return {
    address,
    providerId,
    providerName: PROVIDER_NAMES[providerId],
    network: netName,
    networkPassphrase: netPassphrase,
  };
}

export async function signTransactionWithWallet(
  txXdr: string,
  session: WalletSession,
): Promise<string> {
  if (session.providerId === "varial") {
    const useVarial = await varialSdk
      .isConnected()
      .then((r) => Boolean(r?.isConnected))
      .catch(() => false);
    const api = useVarial ? varialSdk : freighterApi;
    const isExtReady = await api
      .isConnected()
      .then((r) => Boolean(r?.isConnected))
      .catch(() => false);

    if (isExtReady) {
      const net = await api.getNetworkDetails();
      if (net?.networkPassphrase && net.networkPassphrase !== Networks.TESTNET) {
        throw new Error(
          `Varial is on "${net.network || "unknown"}". Switch to Stellar Testnet before signing.`,
        );
      }
      const res = await api.signTransaction(txXdr, {
        networkPassphrase: Networks.TESTNET,
        address: session.address,
      });
      if (res?.error) {
        throw new Error(res.error.message || "Varial rejected transaction signing.");
      }
      if (!res?.signedTxXdr) {
        throw new Error("Varial returned no signed transaction XDR.");
      }
      return res.signedTxXdr;
    }
  }

  ensureKitInitialized();
  StellarWalletsKit.setWallet(KIT_ID_MAP[session.providerId]);
  const res = await StellarWalletsKit.signTransaction(txXdr, {
    networkPassphrase: Networks.TESTNET,
    address: session.address,
  });
  if (!res?.signedTxXdr) {
    throw new Error(`${session.providerName} returned no signed transaction XDR.`);
  }
  return res.signedTxXdr;
}

export async function disconnectWalletSession(): Promise<void> {
  try {
    await varialSdk.disconnect();
  } catch {
    // Ignore
  }
  try {
    if (kitInitialized) {
      await StellarWalletsKit.disconnect();
    }
  } catch {
    // Ignore
  }
}

// Backwards-compatible aliases
export const checkFreighterAvailable = checkVarialOrFreighterAvailable;
export const connectFreighter = () => connectWallet("varial");
export const signWithFreighter = (txXdr: string, address?: string) =>
  signTransactionWithWallet(txXdr, {
    address: address ?? "",
    providerId: "varial",
    providerName: PROVIDER_NAMES.varial,
    network: "TESTNET",
    networkPassphrase: Networks.TESTNET,
  });
