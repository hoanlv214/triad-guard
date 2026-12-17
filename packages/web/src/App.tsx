import { useCallback, useEffect, useState } from "react";
import { Activity, Shield, Swords, TrendingUp, Wallet, LogOut } from "lucide-react";
import testnetBundle from "./data/testnet.json";
import {
  fetchInspectPrice,
  fetchInspectPriceSince,
  fetchMarket,
  fetchMarketCount,
  fetchMarketPosition,
  fetchSep40LastPrice,
  type OnChainGuardReport,
  type Sep40Quote,
} from "./lib/stellarClient";
import {
  formatUsd,
  MarketStatus,
  shortAddr,
  type OnChainMarket,
  type OnChainPosition,
} from "./lib/marketMath";
import { connectFreighter, signWithFreighter } from "./lib/wallet";
import { PredictionMarketTab, type LabMarketResult } from "./components/PredictionMarketTab";
import { LiveMonitorTab } from "./components/LiveMonitorTab";
import { AttackArenaTab, type VerifiedAttackScenarioV2 } from "./components/AttackArenaTab";
import {
  TelemetryTab,
  type CalibrationBundle,
  type TelemetryRecord,
} from "./components/TelemetryTab";

type Tab = "market" | "guard" | "attacks" | "calibration";

export function App() {
  const [tab, setTab] = useState<Tab>("market");
  const [btcReport, setBtcReport] = useState<OnChainGuardReport | null>(null);
  const [xlmReport, setXlmReport] = useState<OnChainGuardReport | null>(null);
  const [sep40XlmSac, setSep40XlmSac] = useState<Sep40Quote | null>(null);

  const dep = testnetBundle.deployments;
  const pgLiveId = dep.contracts.price_guard_live_v2.contract_id;
  const bmLiveId = dep.contracts.binary_market_live_v2.contract_id;
  const bmLabId = dep.contracts.binary_market_lab_v2.contract_id;
  const sourceAddr = dep.deployer_address;
  const xlmSac = dep.xlm_sac;

  const fallbackLive = testnetBundle.markets_v2.live_market;
  const [marketCount, setMarketCount] = useState<number>(fallbackLive.market_id ?? 1);
  const [selectedMarketId, setSelectedMarketId] = useState<number>(fallbackLive.market_id ?? 1);
  const [liveMarket, setLiveMarket] = useState<OnChainMarket | null>(() => {
    const ms = fallbackLive.market_state;
    return {
      id: ms.id,
      creator: ms.creator,
      asset: ms.asset,
      strike_14: BigInt(ms.strike),
      strikeUsd: Number(BigInt(ms.strike)) / 1e14,
      betting_close_ts: ms.betting_close_ts,
      expiry_ts: ms.expiry_ts,
      settlement_window: ms.settlement_window,
      status: ms.status as MarketStatus,
      pool_up_1e7: BigInt(ms.pool_up),
      pool_down_1e7: BigInt(ms.pool_down),
      poolUpXlm: Number(BigInt(ms.pool_up)) / 1e7,
      poolDownXlm: Number(BigInt(ms.pool_down)) / 1e7,
      settle_price_14: BigInt(ms.settle_price),
      settlePriceUsd: Number(BigInt(ms.settle_price)) / 1e14,
      settle_ts: ms.settle_ts,
      claimed_winning_stake_1e7: BigInt(ms.claimed_winning_stake),
      total_paid_out_1e7: BigInt(ms.total_paid_out),
    };
  });
  const [expiryReadiness, setExpiryReadiness] = useState<OnChainGuardReport | null>(null);
  const [position, setPosition] = useState<OnChainPosition | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryRecord[]>([]);

  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);

  const refreshLive = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [btc, xlm, sacQuote, mCount, mkt] = await Promise.all([
        fetchInspectPrice(pgLiveId, sourceAddr, "BTC"),
        fetchInspectPrice(pgLiveId, sourceAddr, "XLM"),
        fetchSep40LastPrice(pgLiveId, sourceAddr, { kind: "Stellar", address: xlmSac }),
        fetchMarketCount(bmLiveId, sourceAddr),
        fetchMarket(bmLiveId, sourceAddr, selectedMarketId),
      ]);
      setBtcReport(btc);
      setXlmReport(xlm);
      setSep40XlmSac(sacQuote);
      if (mCount > 0) setMarketCount(mCount);
      setLiveMarket(mkt);

      const readiness = await fetchInspectPriceSince(
        pgLiveId,
        sourceAddr,
        "BTC",
        mkt.expiry_ts,
      );
      setExpiryReadiness(readiness);

      if (walletAddress) {
        const pos = await fetchMarketPosition(bmLiveId, sourceAddr, selectedMarketId, walletAddress);
        setPosition(pos);
      }

      setLastUpdated(new Date().toLocaleTimeString());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [pgLiveId, bmLiveId, sourceAddr, xlmSac, selectedMarketId, walletAddress]);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive]);

  useEffect(() => {
    fetch("/telemetry.json")
      .then((r) => (r.ok ? r.json() : { records: [] }))
      .then((d) => setTelemetry(Array.isArray(d.records) ? d.records : []))
      .catch(() => setTelemetry([]));
  }, []);

  async function handleConnectWallet() {
    setWalletError(null);
    try {
      const session = await connectFreighter();
      setWalletAddress(session.address);
      const pos = await fetchMarketPosition(bmLiveId, sourceAddr, selectedMarketId, session.address);
      setPosition(pos);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : String(err));
    }
  }

  const verifiedScenarios = (testnetBundle.attacks_v2?.scenarios ?? []) as VerifiedAttackScenarioV2[];
  const labMarkets = (testnetBundle.markets_v2?.lab_results ?? []) as LabMarketResult[];
  const calibrationBundle = testnetBundle.calibration as CalibrationBundle;

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      {/* Sticky Polymarket x Jupiter Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0E14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          {/* Brand + Live Spot Pill */}
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#00E599]/35 bg-[#00E599]/12 text-[#00E599]">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight text-white">TriadGuard</h1>
                <span className="rounded-md border border-sky-400/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                  TESTNET v2
                </span>
                {btcReport?.ok && (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#121722] px-2 py-0.5 font-mono text-[11px] text-slate-200 tabular-nums">
                    BTC <span className="text-[#00E599] font-semibold">{formatUsd(btcReport.priceUsd)}</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Oracle-Guarded Prediction Market &amp; Multi-Oracle Lending Security
              </p>
            </div>
          </div>

          {/* Center Nav */}
          <nav className="flex flex-wrap gap-1 rounded-xl border border-white/[0.08] bg-[#121722] p-1">
            {(
              [
                ["market", "Prediction Market", TrendingUp],
                ["guard", "Oracle Guard", Shield],
                ["attacks", "Attack Lab (S1–S7)", Swords],
                ["calibration", "Calibration", Activity],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === key
                    ? "bg-[#181F2E] text-white border border-white/15 shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${tab === key ? "text-[#00E599]" : ""}`} />
                {label}
              </button>
            ))}
          </nav>

          {/* Freighter Wallet Button */}
          <div className="flex items-center gap-2">
            {walletAddress ? (
              <div className="inline-flex items-center gap-2 rounded-xl border border-[#00E599]/35 bg-[#00E599]/10 px-3 py-1.5 text-xs font-mono text-[#00E599]">
                <span className="h-2 w-2 rounded-full bg-[#00E599]" />
                {shortAddr(walletAddress)}
                <button
                  type="button"
                  title="Disconnect"
                  onClick={() => {
                    setWalletAddress(null);
                    setPosition(null);
                  }}
                  className="text-slate-400 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnectWallet()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-400 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-300 transition"
              >
                <Wallet className="h-3.5 w-3.5" />
                Connect Freighter
              </button>
            )}
          </div>
        </div>

        {walletError && (
          <div className="border-t border-[#FF4D6A]/25 bg-[#FF4D6A]/10 px-4 py-1.5 text-center text-xs text-[#FF6B84]">
            {walletError}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {tab === "market" && (
          <PredictionMarketTab
            liveMarketContractId={bmLiveId}
            labMarketContractId={bmLabId}
            priceGuardId={pgLiveId}
            xlmSacId={xlmSac}
            marketCount={marketCount}
            selectedMarketId={selectedMarketId}
            onSelectMarketId={setSelectedMarketId}
            market={liveMarket}
            position={position}
            btcReport={btcReport}
            expiryReadiness={expiryReadiness}
            labResults={labMarkets}
            walletAddress={walletAddress}
            onConnectWallet={handleConnectWallet}
            onSignTx={(xdrStr) => signWithFreighter(xdrStr, walletAddress ?? undefined)}
            onRefreshMarket={refreshLive}
            loading={loading}
          />
        )}

        {tab === "guard" && (
          <LiveMonitorTab
            contractId={pgLiveId}
            sourceAddress={sourceAddr}
            xlmSac={xlmSac}
            btcReport={btcReport}
            xlmReport={xlmReport}
            sep40XlmSac={sep40XlmSac}
            loading={loading}
            error={error}
            lastUpdated={lastUpdated}
            onRefresh={() => void refreshLive()}
          />
        )}

        {tab === "attacks" && (
          <AttackArenaTab
            verifiedScenarios={verifiedScenarios}
            vaultLiveId={dep.contracts.vault_live_v2.contract_id}
            vaultUnprotectedId={dep.contracts.vault_lab_unprotected_v2.contract_id}
            vaultGuardedId={dep.contracts.vault_lab_guarded_v2.contract_id}
            vaultUnprotected2SrcId={dep.contracts.vault_lab_unprotected_2src_v2.contract_id}
            vaultGuarded2SrcId={dep.contracts.vault_lab_guarded_2src_v2.contract_id}
          />
        )}

        {tab === "calibration" && (
          <TelemetryTab records={telemetry} calibration={calibrationBundle} />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/[0.06] bg-[#0B0E14] py-4 text-center text-[11px] text-slate-500">
        TriadGuard · Stellar Testnet (Protocol 30) · Collateral &amp; Binary Stakes use real Testnet XLM SAC; Vault Attack Lab borrows admin-minted mock mUSD.
      </footer>
    </div>
  );
}

export default App;
