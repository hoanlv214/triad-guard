import React, { useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, QrCode, ShieldCheck, Wallet, X } from "lucide-react";
import {
  detectInstalledWallets,
  isReownConfigured,
  type WalletProviderId,
  type WalletProviderInfo,
} from "../lib/wallet";

interface Props {
  open: boolean;
  busyProvider: WalletProviderId | null;
  error: string | null;
  onClose: () => void;
  onSelectProvider: (providerId: WalletProviderId) => Promise<void>;
}

export const WalletModal: React.FC<Props> = ({
  open,
  busyProvider,
  error,
  onClose,
  onSelectProvider,
}) => {
  const [providers, setProviders] = useState<WalletProviderInfo[]>([]);
  const [detecting, setDetecting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDetecting(true);
    void detectInstalledWallets()
      .then((list) => {
        if (!cancelled) setProviders(list);
      })
      .finally(() => {
        if (!cancelled) setDetecting(false);
      });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const reownReady = isReownConfigured();
  const varialProvider = providers.find((p) => p.id === "varial");
  const otherProviders = providers.filter((p) => p.id !== "varial" && p.id !== "walletconnect");
  const wcProvider = providers.find((p) => p.id === "walletconnect");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#0F141C] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#ACF47D]/30 bg-[#ACF47D]/12 text-[#ACF47D]">
              <Wallet className="h-4 w-4" />
            </div>
            <div>
              <h2 id="wallet-modal-title" className="text-base font-bold text-white">
                Connect Stellar Wallet
              </h2>
              <p className="text-xs text-[#909AA4]">
                Stellar Testnet · Choose a wallet to connect
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close wallet modal"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#151C26] text-[#909AA4] hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {/* Featured Primary: Varial Wallet (formerly Freighter) */}
          <button
            type="button"
            disabled={busyProvider !== null}
            onClick={() => void onSelectProvider("varial")}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#ACF47D]/35 bg-[#ACF47D]/[0.08] px-3.5 py-3 text-left hover:bg-[#ACF47D]/[0.14] disabled:opacity-50 transition"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">Varial Wallet</span>
                <span className="rounded bg-[#ACF47D]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#ACF47D]">
                  Recommended
                </span>
              </div>
              <div className="mt-0.5 text-xs text-[#909AA4]">
                Official Stellar browser extension (formerly Freighter)
              </div>
            </div>
            <span className="shrink-0 font-mono text-[11px] font-semibold">
              {busyProvider === "varial" ? (
                <span className="text-[#ACF47D]">Connecting...</span>
              ) : detecting ? (
                <span className="text-[#909AA4]">Checking...</span>
              ) : varialProvider?.available ? (
                <span className="inline-flex items-center gap-1 text-[#ACF47D]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Detected
                </span>
              ) : (
                <span className="text-[#00BEF0]">Connect / Install</span>
              )}
            </span>
          </button>

          {/* Other Stellar Extension & Web Wallets */}
          <div className="grid grid-cols-2 gap-2">
            {otherProviders.map((w) => (
              <button
                key={w.id}
                type="button"
                disabled={busyProvider !== null}
                onClick={() => void onSelectProvider(w.id)}
                className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#151C26] p-3 text-left hover:border-white/25 hover:bg-[#1B2432] disabled:opacity-50 transition"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-white">{w.name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                      w.available
                        ? "bg-[#ACF47D]/15 text-[#ACF47D]"
                        : "bg-white/[0.05] text-[#64707D]"
                    }`}
                  >
                    {busyProvider === w.id
                      ? "..."
                      : w.available
                        ? w.id === "albedo"
                          ? "Web"
                          : "Ready"
                        : "Install"}
                  </span>
                </div>
                <span className="mt-1 text-[10px] text-[#909AA4] line-clamp-1">{w.subtitle}</span>
              </button>
            ))}
          </div>

          {/* Reown / WalletConnect QR Card */}
          <div className="rounded-xl border border-white/[0.08] bg-[#151C26]/80 p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <QrCode className="mt-0.5 h-4 w-4 shrink-0 text-[#00BEF0]" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white">
                      {wcProvider?.name ?? "Reown / WalletConnect"}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                        reownReady
                          ? "bg-[#00BEF0]/15 text-[#00BEF0]"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {reownReady ? "QR Ready" : "Needs Project ID"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#909AA4]">
                    {reownReady
                      ? "Scan QR from Varial Mobile, LOBSTR, or any WalletConnect Stellar wallet."
                      : "Set VITE_REOWN_PROJECT_ID in packages/web/.env (free at cloud.reown.com) to enable mobile QR scanning."}
                  </p>
                </div>
              </div>

              {reownReady ? (
                <button
                  type="button"
                  disabled={busyProvider !== null}
                  onClick={() => void onSelectProvider("walletconnect")}
                  className="shrink-0 rounded-lg bg-[#00BEF0] px-3 py-1.5 text-xs font-bold text-[#090B0F] hover:brightness-110 disabled:opacity-50 transition"
                >
                  {busyProvider === "walletconnect" ? "..." : "Scan QR"}
                </button>
              ) : (
                <a
                  href="https://cloud.reown.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-[#0F141C] px-2.5 py-1.5 text-[11px] font-semibold text-[#00BEF0] hover:border-[#00BEF0]/40 transition"
                >
                  Reown <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-[#FF4D6A]/35 bg-[#FF4D6A]/10 p-3 text-xs text-[#FF6B84]">
              {error}
            </div>
          )}

          <div className="flex items-center gap-1.5 pt-1 text-[11px] text-[#64707D]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#ACF47D]" />
            <span>Transactions simulate against Soroban Testnet before your wallet prompts for signature.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
