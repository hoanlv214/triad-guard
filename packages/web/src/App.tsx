import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ExternalLink,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Shield,
  Swords,
  TrendingUp,
  Wallet,
} from "lucide-react";
import testnetBundle from "./data/testnet.json";
import {
  fetchInspectPrice,
  fetchInspectPriceSince,
  fetchMarket,
  fetchMarketCount,
  fetchMarketPosition,
  fetchReflectorHistory,
  fetchReflectorSpot,
  fetchSep40LastPrice,
  fetchSep40Metadata,
  fetchXlmSacBalance,
  type GuardedAsset,
  type OnChainGuardReport,
  type Sep40Metadata,
  type Sep40Quote,
} from "./lib/stellarClient";
import {
  formatUsd,
  MarketStatus,
  shortAddr,
  stellarExpertContractUrl,
  type OnChainMarket,
  type OnChainPosition,
} from "./lib/marketMath";
import {
  classifyMarketSchedule,
  syncEventSlugInLocation,
} from "./lib/marketSchedule";
import { countAcceptedSources } from "./lib/marketErrors";
import { isValidTimeZoneMode, type TimeZoneMode } from "./lib/timeFormat";
import {
  connectWallet,
  disconnectWalletSession,
  signTransactionWithWallet,
  type WalletProviderId,
  type WalletSession,
} from "./lib/wallet";
import { TriadLogoMark } from "./components/BrandIcons";
import { WalletModal } from "./components/WalletModal";
import {
  PredictionMarketTab,
  type LabResultV3,
  type MarketMetaV3,
} from "./components/PredictionMarketTab";
import { LiveMonitorTab } from "./components/LiveMonitorTab";
import { AttackArenaTab, type VerifiedAttackScenarioV2 } from "./components/AttackArenaTab";
import {
  TelemetryTab,
  type CalibrationBundle,
  type TelemetryRecord,
} from "./components/TelemetryTab";

type Tab = "market" | "guard" | "attacks" | "calibration";

interface QuickSearchItem {
  id: string;
  label: string;
  hint: string;
  tab: Tab;
  marketId?: number;
}

interface RawMarketV3Entry {
  id?: string;
  market_id: number;
  label?: string;
  title?: string;
  slug?: string;
  create_tx?: string | null;
  bet_up_tx?: string | null;
  bet_down_tx?: string | null;
  market_state?: {
    id: number;
    creator: string;
    asset: string;
    betting_close_ts: number;
    duration: number;
    lock_window: number;
    settle_window: number;
    lock_deadline: number;
    strike: string;
    strike_locked_ts: number;
    strike_oracle_ts: number;
    expiry_ts: number;
    settle_deadline: number;
    status: number;
    pool_up: string;
    pool_down: string;
    settle_price: string;
    settle_ts: number;
    total_paid_out: string;
  };
}

function hydrateMarketV3(ms: NonNullable<RawMarketV3Entry["market_state"]>): OnChainMarket {
  const strike14 = BigInt(ms.strike);
  const up = BigInt(ms.pool_up);
  const down = BigInt(ms.pool_down);
  const settle14 = BigInt(ms.settle_price);
  return {
    id: ms.id,
    creator: ms.creator,
    asset: ms.asset,
    betting_close_ts: ms.betting_close_ts,
    duration: ms.duration,
    lock_window: ms.lock_window,
    settle_window: ms.settle_window,
    lock_deadline: ms.lock_deadline,
    strike_14: strike14,
    strikeUsd: Number(strike14) / 1e14,
    strike_locked_ts: ms.strike_locked_ts,
    strike_oracle_ts: ms.strike_oracle_ts,
    expiry_ts: ms.expiry_ts,
    settle_deadline: ms.settle_deadline,
    status: ms.status as MarketStatus,
    pool_up_1e7: up,
    pool_down_1e7: down,
    poolUpXlm: Number(up) / 1e7,
    poolDownXlm: Number(down) / 1e7,
    settle_price_14: settle14,
    settlePriceUsd: Number(settle14) / 1e14,
    settle_ts: ms.settle_ts,
    total_paid_out_1e7: BigInt(ms.total_paid_out),
  };
}

function toGuardedAsset(asset: string): GuardedAsset {
  const up = asset.toUpperCase();
  if (up === "ETH") return "ETH";
  if (up === "XLM") return "XLM";
  return "BTC";
}

export function App() {
  const [tab, setTab] = useState<Tab>("market");
  const [btcReport, setBtcReport] = useState<OnChainGuardReport | null>(null);
  const [ethReport, setEthReport] = useState<OnChainGuardReport | null>(null);
  const [xlmReport, setXlmReport] = useState<OnChainGuardReport | null>(null);
  const [sep40XlmSac, setSep40XlmSac] = useState<Sep40Quote | null>(null);
  const [sep40Meta, setSep40Meta] = useState<Sep40Metadata | null>(null);
  const [solReflectorQuote, setSolReflectorQuote] = useState<Sep40Quote | null>(null);

  const dep = testnetBundle.deployments;
  const contractsMap = dep.contracts as unknown as Record<string, { contract_id?: string }>;
  const registryInfo = useMemo(() => {
    const raw = (dep as unknown as {
      stellar_registry?: {
        explorer_url?: string;
        cli_version?: string;
        registry_contract_id?: string;
        packages?: Record<
          string,
          {
            wasm_name?: string;
            version?: string;
            wasm_hash?: string;
            publish_tx?: string;
            canonical_contract_id?: string;
          }
        >;
      };
    }).stellar_registry;
    if (!raw?.packages) return undefined;
    const packages = Object.entries(raw.packages)
      .filter(([, pkg]) => Boolean(pkg?.wasm_name && pkg?.publish_tx))
      .map(([key, pkg]) => ({
        key,
        wasmName: String(pkg.wasm_name),
        version: String(pkg.version ?? "0.1.0"),
        wasmHash: String(pkg.wasm_hash ?? ""),
        publishTx: String(pkg.publish_tx ?? ""),
        contractId: String(pkg.canonical_contract_id ?? ""),
      }));
    if (packages.length === 0) return undefined;
    return {
      explorerUrl: raw.explorer_url ?? "https://rgstry.xyz",
      cliVersion: raw.cli_version ?? "0.3.3",
      registryContractId: raw.registry_contract_id ?? "",
      packages,
    };
  }, [dep]);
  const pgLiveId = dep.contracts.price_guard_live_v2.contract_id;
  const labGuardId = dep.contracts.lab_guard_v2.contract_id;
  const bmLiveId = contractsMap.binary_market_live_v3?.contract_id ?? dep.contracts.binary_market_live_v2.contract_id;
  const bmLabId = contractsMap.binary_market_lab_v3?.contract_id ?? dep.contracts.binary_market_lab_v2.contract_id;
  const reflectorId = dep.upstream_oracles.reflector_cex;
  const sourceAddr = dep.deployer_address;
  const xlmSac = dep.xlm_sac;

  const [marketMode, setMarketMode] = useState<"live" | "lab">("live");
  const activeContractId = marketMode === "lab" ? bmLabId : bmLiveId;
  const activeGuardId = marketMode === "lab" ? labGuardId : pgLiveId;

  const v3Bundle = (testnetBundle as unknown as {
    markets_v3?: {
      live_markets?: RawMarketV3Entry[];
      lab_results?: (LabResultV3 & RawMarketV3Entry)[];
    };
  }).markets_v3;

  const initialLiveMarkets = useMemo<OnChainMarket[]>(() => {
    const entries = v3Bundle?.live_markets ?? [];
    return entries.filter((e) => e.market_state).map((e) => hydrateMarketV3(e.market_state!));
  }, [v3Bundle]);

  const initialLabMarkets = useMemo<OnChainMarket[]>(() => {
    const entries = v3Bundle?.lab_results ?? [];
    return entries.filter((e) => e.market_state).map((e) => hydrateMarketV3(e.market_state!));
  }, [v3Bundle]);

  const marketMetaById = useMemo<Record<number, MarketMetaV3>>(() => {
    const map: Record<number, MarketMetaV3> = {};
    const list = marketMode === "lab" ? (v3Bundle?.lab_results ?? []) : (v3Bundle?.live_markets ?? []);
    for (const entry of list) {
      map[entry.market_id] = {
        label: entry.id ? `${entry.id} · ${entry.market_state?.asset ?? "BTC"}` : entry.label,
        slug: entry.slug,
        create_tx: entry.create_tx ?? undefined,
        bet_up_tx: entry.bet_up_tx ?? undefined,
        bet_down_tx: entry.bet_down_tx ?? undefined,
      };
    }
    return map;
  }, [marketMode, v3Bundle]);

  const [markets, setMarkets] = useState<OnChainMarket[]>(initialLiveMarkets);
  const [selectedMarketId, setSelectedMarketId] = useState<number>(initialLiveMarkets[0]?.id ?? 1);

  const handleChangeMarketMode = (nextMode: "live" | "lab") => {
    setMarketMode(nextMode);
    setExpiryReadiness(null);
    const seed = nextMode === "lab" ? initialLabMarkets : initialLiveMarkets;
    setMarkets(seed);
    setSelectedMarketId(seed[0]?.id ?? 1);
  };

  const liveMarket = useMemo(
    () => markets.find((m) => m.id === selectedMarketId) ?? markets[0] ?? null,
    [markets, selectedMarketId],
  );

  const [expiryReadiness, setExpiryReadiness] = useState<{
    marketId: number;
    mode: "live" | "lab";
    report: OnChainGuardReport;
  } | null>(null);
  const [position, setPosition] = useState<OnChainPosition | null>(null);
  const [onChainHistoryByAsset, setOnChainHistoryByAsset] = useState<
    Record<"BTC" | "XLM", Sep40Quote[]>
  >({ BTC: [], XLM: [] });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryRecord[]>([]);

  const [walletSession, setWalletSession] = useState<WalletSession | null>(null);
  const [walletXlmBalance, setWalletXlmBalance] = useState<number | null>(null);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletBusyProvider, setWalletBusyProvider] = useState<WalletProviderId | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const walletAddress = walletSession?.address ?? null;

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage?.getItem("triadguard_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem("triadguard_sidebar_collapsed", next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const [timeZoneMode, setTimeZoneMode] = useState<TimeZoneMode>(() => {
    try {
      const saved = window.localStorage?.getItem("triadguard_tz_mode");
      return isValidTimeZoneMode(saved) ? saved : "utc";
    } catch {
      return "utc";
    }
  });

  const handleChangeTimeZoneMode = (next: TimeZoneMode) => {
    setTimeZoneMode(next);
    try {
      window.localStorage?.setItem("triadguard_tz_mode", next);
    } catch {
      // Ignore storage errors
    }
  };

  // Sync ?event=<slug> in URL whenever selected market changes
  useEffect(() => {
    if (!liveMarket) return;
    const slug = marketMetaById[liveMarket.id]?.slug ?? classifyMarketSchedule(liveMarket).slug;
    syncEventSlugInLocation(slug);
  }, [liveMarket, marketMetaById]);

  const refreshLive = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [btc, eth, xlm, sacQuote, meta, solQuote, mCount, btcHist, xlmHist] = await Promise.all([
        fetchInspectPrice(pgLiveId, sourceAddr, "BTC"),
        fetchInspectPrice(pgLiveId, sourceAddr, "ETH"),
        fetchInspectPrice(pgLiveId, sourceAddr, "XLM"),
        fetchSep40LastPrice(pgLiveId, sourceAddr, { kind: "Stellar", address: xlmSac }),
        fetchSep40Metadata(pgLiveId, sourceAddr).catch(() => null),
        fetchReflectorSpot(reflectorId, sourceAddr, "SOL").catch(() => null),
        fetchMarketCount(activeContractId, sourceAddr),
        fetchReflectorHistory(reflectorId, sourceAddr, "BTC", 20).catch(() => []),
        fetchReflectorHistory(reflectorId, sourceAddr, "XLM", 20).catch(() => []),
      ]);
      setBtcReport(btc);
      setEthReport(eth);
      setXlmReport(xlm);
      setSep40XlmSac(sacQuote);
      setSep40Meta(meta);
      setSolReflectorQuote(solQuote);
      setOnChainHistoryByAsset({ BTC: btcHist, XLM: xlmHist });

      const count = Math.max(1, mCount || 1);
      const startId = Math.max(1, count - 11);
      const ids = Array.from({ length: count - startId + 1 }, (_, i) => startId + i);
      const fetchedMarkets = await Promise.all(
        ids.map((id) => fetchMarket(activeContractId, sourceAddr, id)),
      );
      setMarkets(fetchedMarkets);

      const activeMkt =
        fetchedMarkets.find((m) => m.id === selectedMarketId) ?? fetchedMarkets[0];

      if (activeMkt) {
        const strictMinTs =
          activeMkt.status === MarketStatus.Open || activeMkt.expiry_ts === 0
            ? activeMkt.betting_close_ts + 1
            : activeMkt.expiry_ts + 1;
        const guardAsset =
          marketMode === "lab"
            ? (activeMkt.asset as GuardedAsset)
            : toGuardedAsset(activeMkt.asset);
        const readiness = await fetchInspectPriceSince(
          activeGuardId,
          sourceAddr,
          guardAsset,
          strictMinTs,
        );
        setExpiryReadiness({
          marketId: activeMkt.id,
          mode: marketMode,
          report: readiness,
        });
      }

      if (walletAddress && activeMkt) {
        const [pos, bal] = await Promise.all([
          fetchMarketPosition(activeContractId, sourceAddr, activeMkt.id, walletAddress),
          fetchXlmSacBalance(xlmSac, sourceAddr, walletAddress).catch(() => null),
        ]);
        setPosition(pos);
        setWalletXlmBalance(bal);
      }

      setLastUpdated(new Date().toLocaleTimeString());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [pgLiveId, activeContractId, activeGuardId, marketMode, reflectorId, sourceAddr, xlmSac, selectedMarketId, walletAddress]);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive]);

  // Silent 30s background sync for active asset's 3-Oracle Guard, Reflector history, and active market quorum readiness
  useEffect(() => {
    if (tab !== "market") return;
    const rawAsset = (liveMarket?.asset ?? "BTC").toUpperCase();
    const histKey: "BTC" | "XLM" = rawAsset.startsWith("XLM") ? "XLM" : "BTC";
    const reportKey = toGuardedAsset(rawAsset);
    const trackedMarketId = liveMarket?.id;
    const isActiveMarket =
      liveMarket?.status === MarketStatus.Open || liveMarket?.status === MarketStatus.Locked;
    let cancelled = false;

    const pollTick = async () => {
      try {
        const [guardRep, reflHist, refreshedMkt] = await Promise.all([
          fetchInspectPrice(pgLiveId, sourceAddr, reportKey),
          fetchReflectorHistory(reflectorId, sourceAddr, histKey, 20).catch(() => []),
          trackedMarketId && isActiveMarket
            ? fetchMarket(activeContractId, sourceAddr, trackedMarketId).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (reportKey === "BTC") {
          setBtcReport(guardRep);
        } else if (reportKey === "ETH") {
          setEthReport(guardRep);
        } else {
          setXlmReport(guardRep);
        }
        if (reflHist.length > 0) {
          setOnChainHistoryByAsset((prev) => ({ ...prev, [histKey]: reflHist }));
        }

        const mktForQuorum = refreshedMkt ?? liveMarket;
        if (refreshedMkt) {
          setMarkets((prev) =>
            prev.map((m) => (m.id === refreshedMkt.id ? refreshedMkt : m)),
          );
        }
        if (
          mktForQuorum &&
          (mktForQuorum.status === MarketStatus.Open || mktForQuorum.status === MarketStatus.Locked)
        ) {
          const strictMinTs =
            mktForQuorum.status === MarketStatus.Open || mktForQuorum.expiry_ts === 0
              ? mktForQuorum.betting_close_ts + 1
              : mktForQuorum.expiry_ts + 1;
          const guardAsset =
            marketMode === "lab"
              ? (mktForQuorum.asset as GuardedAsset)
              : toGuardedAsset(mktForQuorum.asset);
          const readiness = await fetchInspectPriceSince(
            activeGuardId,
            sourceAddr,
            guardAsset,
            strictMinTs,
          );
          if (!cancelled) {
            setExpiryReadiness({
              marketId: mktForQuorum.id,
              mode: marketMode,
              report: readiness,
            });
          }
        }

        setLastUpdated(new Date().toLocaleTimeString());
      } catch {
        // Keep previous readings on transient RPC hiccups
      }
    };

    const timer = setInterval(() => {
      void pollTick();
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    tab,
    liveMarket,
    activeContractId,
    activeGuardId,
    marketMode,
    pgLiveId,
    reflectorId,
    sourceAddr,
  ]);

  useEffect(() => {
    fetch("/telemetry.json")
      .then((r) => (r.ok ? r.json() : { records: [] }))
      .then((d) => setTelemetry(Array.isArray(d.records) ? d.records : []))
      .catch(() => setTelemetry([]));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function openWalletModal() {
    setWalletError(null);
    setWalletModalOpen(true);
  }

  async function handleSelectWalletProvider(providerId: WalletProviderId) {
    setWalletBusyProvider(providerId);
    setWalletError(null);
    try {
      const session = await connectWallet(providerId);
      setWalletSession(session);
      setWalletModalOpen(false);
      const [pos, bal] = await Promise.all([
        fetchMarketPosition(activeContractId, sourceAddr, selectedMarketId, session.address),
        fetchXlmSacBalance(xlmSac, sourceAddr, session.address).catch(() => null),
      ]);
      setPosition(pos);
      setWalletXlmBalance(bal);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : String(err));
    } finally {
      setWalletBusyProvider(null);
    }
  }

  async function handleDisconnectWallet() {
    await disconnectWalletSession();
    setWalletSession(null);
    setPosition(null);
    setWalletXlmBalance(null);
  }

  const assetReports = useMemo<Record<GuardedAsset, OnChainGuardReport | null>>(
    () => ({
      BTC: btcReport,
      ETH: ethReport,
      XLM: xlmReport,
    }),
    [btcReport, ethReport, xlmReport],
  );

  const activeGuardReport = liveMarket
    ? assetReports[toGuardedAsset(liveMarket.asset)]
    : btcReport;

  const activeQuorumReadiness = useMemo(() => {
    if (!expiryReadiness || !liveMarket) return null;
    if (expiryReadiness.marketId !== liveMarket.id || expiryReadiness.mode !== marketMode) {
      return null;
    }
    return expiryReadiness.report;
  }, [expiryReadiness, liveMarket, marketMode]);

  const btcReadyCount = countAcceptedSources(btcReport);
  const btcPaused = btcReport !== null && !btcReport.ok;

  const verifiedScenarios = (testnetBundle.attacks_v2?.scenarios ?? []) as VerifiedAttackScenarioV2[];
  const labMarkets = (v3Bundle?.lab_results ?? []) as LabResultV3[];
  const calibrationBundle = testnetBundle.calibration as CalibrationBundle;

  const searchItems = useMemo<QuickSearchItem[]>(() => {
    const items: QuickSearchItem[] = markets.map((m) => {
      const sched = classifyMarketSchedule(m);
      const slug = marketMetaById[m.id]?.slug ?? sched.slug;
      return {
        id: `mkt-${m.id}`,
        label: `${m.asset}/USD ${sched.cadenceBadge} (${slug})`,
        hint: "Predict",
        tab: "market",
        marketId: m.id,
      };
    });

    items.push(
      {
        id: "guard-all",
        label: "3-Oracle Price Guard (BTC · ETH · XLM + SOL Audit)",
        hint: "Oracle Guard",
        tab: "guard",
      },
      {
        id: "attacks-lab",
        label: "Lending Vault Attack Simulator",
        hint: "Attack Lab",
        tab: "attacks",
      },
      {
        id: "calib-18",
        label: "18-Feed Empirical Calibration (Testnet + Mainnet)",
        hint: "Calibration",
        tab: "calibration",
      },
    );

    for (const sc of verifiedScenarios) {
      items.push({
        id: `sc-${sc.id}`,
        label: `${sc.id}: ${sc.title}`,
        hint: "Attack Proof",
        tab: "attacks",
      });
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return items.slice(0, 7);
    return items
      .filter((item) => item.label.toLowerCase().includes(q) || item.hint.toLowerCase().includes(q))
      .slice(0, 8);
  }, [markets, marketMetaById, searchQuery, verifiedScenarios]);

  const handleSelectSearchItem = (item: QuickSearchItem) => {
    setTab(item.tab);
    if (item.marketId) setSelectedMarketId(item.marketId);
    setSearchOpen(false);
    setSearchQuery("");
  };

  const marketNavItems = [
    { key: "market" as const, label: "Markets", Icon: TrendingUp, pill: String(markets.length) },
    { key: "guard" as const, label: "Oracle Guard", Icon: Shield, pill: "3-Src" },
  ];

  const securityNavItems = [
    { key: "attacks" as const, label: "Attack Lab", Icon: Swords, pill: "S1–S7" },
    { key: "calibration" as const, label: "Latency Data", Icon: Activity, pill: "18-Feed" },
  ];

  return (
    <div className="min-h-screen bg-[#0C1418] text-[#EEF6F7] flex">
      {/* Collapsible Left Navigation Rail (Desktop lg+) */}
      <aside
        className={`hidden lg:flex lg:shrink-0 lg:flex-col border-r border-[#22323A] bg-[#0E171C] sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? "lg:w-[68px]" : "lg:w-[216px]"
        }`}
      >
        <div
          className={`flex h-14 items-center border-b border-[#22323A] ${
            sidebarCollapsed ? "justify-center px-2" : "justify-between px-3.5"
          }`}
        >
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="group relative flex h-10 w-10 items-center justify-center rounded-xl border border-transparent hover:border-[#22323A] hover:bg-[#17242A] focus-visible:outline-none focus-visible:border-[#00BEF0] transition"
            >
              <TriadLogoMark variant={loading ? "loader" : "intro"} className="h-7 w-7 transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0" />
              <PanelLeftOpen className="pointer-events-none absolute h-4 w-4 text-[#EEF6F7] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
            </button>
          ) : (
            <>
              <div className="flex items-center gap-2.5 min-w-0">
                <TriadLogoMark variant={loading ? "loader" : "intro"} className="h-7 w-7 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold tracking-tight text-[#EEF6F7]">TriadGuard</span>
                  </div>
                  <div className="text-[11px] text-[#8EA2AA]">Stellar Testnet</div>
                </div>
              </div>

              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#22323A] bg-[#121D22] text-[#8EA2AA] hover:border-[#2E434E] hover:text-[#EEF6F7] transition"
              >
                <PanelLeftClose className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
          <div>
            {!sidebarCollapsed && (
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold text-[#8EA2AA]">
                Markets
              </div>
            )}
            <div className="space-y-1">
              {marketNavItems.map(({ key, label, Icon, pill }) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    title={label}
                    aria-label={label}
                    className={`relative flex min-h-[40px] w-full items-center rounded-lg text-xs transition ${
                      sidebarCollapsed ? "justify-center px-0" : "justify-between px-3"
                    } ${
                      active
                        ? "bg-[#141B24] font-semibold text-[#ACF47D] before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[2px] before:rounded-full before:bg-[#ACF47D]"
                        : "text-[#909AA4] hover:bg-white/[0.03] hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className={`h-4 w-4 ${active ? "text-[#ACF47D]" : "text-[#64707D]"}`} />
                      {!sidebarCollapsed && <span>{label}</span>}
                    </span>
                    {!sidebarCollapsed && pill && (
                      <span className="rounded bg-[#151C26] px-1.5 py-0.5 font-mono text-[9px] text-[#909AA4]">
                        {pill}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            {!sidebarCollapsed && (
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold text-[#8EA2AA]">
                Security
              </div>
            )}
            <div className="space-y-1">
              {securityNavItems.map(({ key, label, Icon, pill }) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    title={label}
                    aria-label={label}
                    className={`relative flex min-h-[40px] w-full items-center rounded-lg text-xs transition ${
                      sidebarCollapsed ? "justify-center px-0" : "justify-between px-3"
                    } ${
                      active
                        ? "bg-[#141B24] font-semibold text-[#ACF47D] before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[2px] before:rounded-full before:bg-[#ACF47D]"
                        : "text-[#909AA4] hover:bg-white/[0.03] hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className={`h-4 w-4 ${active ? "text-[#ACF47D]" : "text-[#64707D]"}`} />
                      {!sidebarCollapsed && <span>{label}</span>}
                    </span>
                    {!sidebarCollapsed && pill && (
                      <span className="rounded bg-[#151C26] px-1.5 py-0.5 font-mono text-[9px] text-[#909AA4]">
                        {pill}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Pinned Bottom Live 3-Asset Guard Widget */}
        <div className="border-t border-[#22323A] p-2.5 space-y-2">
          {sidebarCollapsed ? (
            <div
              title={`BTC ${btcReport?.ok ? formatUsd(btcReport.priceUsd) : btcPaused ? "Paused" : "—"} | ETH ${ethReport?.ok ? formatUsd(ethReport.priceUsd, "ETH") : ethReport ? "Paused" : "—"} | XLM ${xlmReport?.ok ? formatUsd(xlmReport.priceUsd, "XLM") : xlmReport ? "Paused" : "—"}`}
              className="flex flex-col items-center gap-1 rounded-xl border border-[#22323A] bg-[#121D22] py-2 font-mono text-[10px]"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  btcReport?.ok ? "bg-[#ACF47D]" : btcPaused ? "bg-[#FF6B84]" : "bg-amber-300"
                }`}
              />
              <span
                className={`font-bold ${
                  btcReport?.ok ? "text-[#ACF47D]" : btcPaused ? "text-[#FF6B84]" : "text-[#8EA2AA]"
                }`}
              >
                {btcReport?.ok ? `${btcReport.sources_used}/3` : btcPaused ? `${btcReadyCount}/3` : "…"}
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-[#22323A] bg-[#121D22] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#8EA2AA]">
                <span>Live guard</span>
                <span
                  className={`inline-flex items-center gap-1 ${
                    btcReport?.ok ? "text-[#ACF47D]" : btcPaused ? "text-[#FF6B84]" : "text-[#8EA2AA]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      btcReport?.ok ? "bg-[#ACF47D]" : btcPaused ? "bg-[#FF6B84]" : "bg-amber-300"
                    }`}
                  />
                  {btcReport?.ok
                    ? `${btcReport.sources_used}/3 active`
                    : btcPaused
                      ? `Paused (${btcReadyCount}/3)`
                      : "Syncing"}
                </span>
              </div>
              <div className="space-y-1 font-mono text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-[#909AA4]">BTC</span>
                  <span
                    className={`font-bold ${
                      btcReport?.ok ? "text-[#ACF47D]" : btcPaused ? "text-[#FF6B84]" : "text-[#8EA2AA]"
                    }`}
                  >
                    {btcReport?.ok ? formatUsd(btcReport.priceUsd) : btcPaused ? "Paused" : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#909AA4]">ETH</span>
                  <span
                    className={`font-bold ${
                      ethReport?.ok ? "text-[#F4F7FA]" : ethReport ? "text-[#FF6B84]" : "text-[#8EA2AA]"
                    }`}
                  >
                    {ethReport?.ok
                      ? formatUsd(ethReport.priceUsd, "ETH")
                      : ethReport
                        ? "Paused"
                        : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#909AA4]">XLM</span>
                  <span
                    className={`font-bold ${
                      xlmReport?.ok ? "text-[#00BEF0]" : xlmReport ? "text-[#FF6B84]" : "text-[#8EA2AA]"
                    }`}
                  >
                    {xlmReport?.ok
                      ? formatUsd(xlmReport.priceUsd, "XLM")
                      : xlmReport
                        ? "Paused"
                        : "—"}
                  </span>
                </div>
              </div>
            </div>
          )}

          <a
            href={stellarExpertContractUrl(activeContractId)}
            target="_blank"
            rel="noreferrer"
            aria-label="Stellar Lab"
            title="Stellar Lab"
            className={`flex items-center rounded-lg py-1.5 text-[11px] font-medium text-[#909AA4] hover:bg-white/[0.03] hover:text-white transition ${
              sidebarCollapsed ? "justify-center px-0" : "justify-between px-2"
            }`}
          >
            {!sidebarCollapsed && <span>Stellar Lab</span>}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </aside>

      {/* Right Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 border-b border-[#22323A] bg-[#0E171C]/95 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-3 px-4 lg:px-6">
            <div className="flex items-center gap-2 lg:hidden">
              <TriadLogoMark variant={loading ? "loader" : "intro"} className="h-7 w-7 shrink-0" />
              <span className="text-sm font-bold tracking-tight text-[#EEF6F7]">TriadGuard</span>
            </div>

            <div className="relative hidden lg:block w-full max-w-sm">
              <div className="flex h-9 items-center gap-2 rounded-full border border-white/[0.08] bg-[#151C26] px-3 focus-within:border-[#ACF47D]/50 transition">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#64707D]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  aria-label="Quick search markets, oracles, or scenarios"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onBlur={() => setTimeout(() => setSearchOpen(false), 160)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && searchItems.length > 0) {
                      handleSelectSearchItem(searchItems[0]);
                    }
                  }}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder="Search markets, oracles, or tests..."
                  className="w-full bg-transparent text-xs text-white outline-none placeholder:text-[#64707D]"
                />
                <kbd className="rounded border border-white/[0.1] bg-[#0B0E14] px-1.5 py-0.5 font-mono text-[10px] text-[#64707D]">
                  /
                </kbd>
              </div>

              {searchOpen && searchItems.length > 0 && (
                <div className="absolute left-0 right-0 top-11 z-40 rounded-xl border border-white/[0.1] bg-[#0F141C] p-1.5 shadow-2xl">
                  {searchItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSearchItem(item);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#151C26] transition"
                    >
                      <span className="truncate text-[#F4F7FA]">{item.label}</span>
                      <span className="ml-2 shrink-0 rounded bg-[#1B2432] px-1.5 py-0.5 font-mono text-[10px] text-[#909AA4]">
                        {item.hint}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {activeGuardReport?.ok && (
                <div className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#151C26] px-3 py-1.5 font-mono text-xs tabular-nums">
                  <span className="text-[#909AA4]">{activeGuardReport.asset}</span>
                  <span className="font-bold text-[#ACF47D]">
                    {formatUsd(activeGuardReport.priceUsd, activeGuardReport.asset)}
                  </span>
                </div>
              )}

              <button
                type="button"
                aria-label="Sync Stellar Testnet RPC"
                title="Sync Stellar Testnet RPC"
                onClick={() => void refreshLive()}
                disabled={loading}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.08] bg-[#151C26] text-[#909AA4] hover:border-white/20 hover:text-white disabled:opacity-50 transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-[#ACF47D]" : ""}`} />
              </button>

              {walletSession ? (
                <div className="inline-flex h-9 items-center gap-2 rounded-full border border-[#ACF47D]/35 bg-[#ACF47D]/12 px-3.5 font-mono text-xs font-semibold text-[#ACF47D]">
                  <span className="h-2 w-2 rounded-full bg-[#ACF47D]" />
                  <span className="hidden sm:inline text-[10px] text-[#00BEF0]">
                    {walletSession.providerName}
                  </span>
                  <span>{shortAddr(walletSession.address)}</span>
                  <button
                    type="button"
                    aria-label="Disconnect wallet"
                    title="Disconnect"
                    onClick={() => void handleDisconnectWallet()}
                    className="text-[#909AA4] hover:text-white transition"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openWalletModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#ACF47D]/30 bg-[#ACF47D]/15 px-4 text-xs font-semibold text-[#ACF47D] hover:bg-[#ACF47D]/25 transition"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  <span>Connect</span>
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

        {/* Mobile Nav Strip (< lg) */}
        <nav
          aria-label="Primary Mobile Navigation"
          className="lg:hidden border-b border-white/[0.07] bg-[#0B0E14] px-3 py-2"
        >
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {[...marketNavItems, ...securityNavItems].map(({ key, label, Icon }) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "border border-[#ACF47D]/35 bg-[#ACF47D]/12 text-[#ACF47D]"
                      : "border border-white/[0.06] bg-[#151C26] text-[#909AA4] hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 lg:px-6 lg:py-6">
          {tab === "market" && (
            <PredictionMarketTab
              marketMode={marketMode}
              onChangeMarketMode={handleChangeMarketMode}
              activeContractId={activeContractId}
              liveMarketContractId={bmLiveId}
              labMarketContractId={bmLabId}
              priceGuardId={pgLiveId}
              labGuardId={labGuardId}
              xlmSacId={xlmSac}
              markets={markets}
              selectedMarketId={selectedMarketId}
              onSelectMarketId={setSelectedMarketId}
              market={liveMarket}
              position={position}
              guardReport={activeGuardReport}
              quorumReadiness={activeQuorumReadiness}
              labResults={labMarkets}
              marketMetaById={marketMetaById}
              walletAddress={walletAddress}
              walletProviderName={walletSession?.providerName ?? null}
              walletXlmBalance={walletXlmBalance}
              onConnectWallet={openWalletModal}
              onSignTx={(xdrStr) => {
                if (!walletSession) {
                  throw new Error("Connect wallet before signing transactions.");
                }
                return signTransactionWithWallet(xdrStr, walletSession);
              }}
              onRefreshMarket={refreshLive}
              loading={loading}
              telemetry={telemetry}
              onChainHistory={
                liveMarket?.asset.toUpperCase().startsWith("XLM")
                  ? onChainHistoryByAsset.XLM
                  : onChainHistoryByAsset.BTC
              }
              xlmUsd={xlmReport?.ok ? xlmReport.priceUsd : undefined}
              onNavigateTab={setTab}
              timeZoneMode={timeZoneMode}
              onChangeTimeZoneMode={handleChangeTimeZoneMode}
            />
          )}

          {tab === "guard" && (
            <LiveMonitorTab
              contractId={pgLiveId}
              sourceAddress={sourceAddr}
              xlmSac={xlmSac}
              btcReport={btcReport}
              ethReport={ethReport}
              xlmReport={xlmReport}
              sep40XlmSac={sep40XlmSac}
              sep40Meta={sep40Meta}
              registryInfo={registryInfo}
              solReflectorQuote={solReflectorQuote}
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

        <footer className="border-t border-[#22323A] bg-[#0E171C] px-4 py-3.5 text-center text-xs text-[#8EA2AA]">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
            <span>
              TriadGuard on Stellar Testnet. Prices guarded by Reflector, RedStone, and Chainlink. Mock oracle demos are labeled.
            </span>
            <span className="inline-flex items-center gap-3 text-[#CBD5E1]">
              <a
                href="https://github.com/hoanlv214/triad-guard/blob/main/docs/TERMS.md"
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#ACF47D] transition"
              >
                Terms
              </a>
              <a
                href="https://github.com/hoanlv214/triad-guard/blob/main/docs/PRIVACY.md"
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#ACF47D] transition"
              >
                Privacy
              </a>
              <a
                href="https://github.com/hoanlv214/triad-guard/blob/main/LICENSE"
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#ACF47D] transition"
              >
                MIT License
              </a>
            </span>
          </div>
        </footer>
      </div>

      <WalletModal
        open={walletModalOpen}
        busyProvider={walletBusyProvider}
        error={walletError}
        onClose={() => setWalletModalOpen(false)}
        onSelectProvider={(providerId) => handleSelectWalletProvider(providerId)}
      />
    </div>
  );
}

export default App;
