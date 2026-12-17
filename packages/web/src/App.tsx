import { useCallback, useEffect, useState } from "react";
import { Shield, Swords, Activity } from "lucide-react";
import testnetBundle from "./data/testnet.json";
import {
  fetchInspectPrice,
  fetchSep40LastPrice,
  type OnChainGuardReport,
  type Sep40Quote,
} from "./lib/stellarClient";
import { LiveMonitorTab } from "./components/LiveMonitorTab";
import { AttackArenaTab, type VerifiedAttackScenario } from "./components/AttackArenaTab";
import { TelemetryTab, type TelemetryRecord } from "./components/TelemetryTab";

type Tab = "live" | "attacks" | "telemetry";

export function App() {
  const [tab, setTab] = useState<Tab>("live");
  const [btcReport, setBtcReport] = useState<OnChainGuardReport | null>(null);
  const [xlmReport, setXlmReport] = useState<OnChainGuardReport | null>(null);
  const [sep40XlmSac, setSep40XlmSac] = useState<Sep40Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryRecord[]>([]);

  const dep = testnetBundle.deployments;
  const pgLiveId = dep.contracts.price_guard_live.contract_id;
  const sourceAddr = dep.deployer_address;
  const xlmSac = dep.xlm_sac;

  const refreshLive = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [btc, xlm, sacQuote] = await Promise.all([
        fetchInspectPrice(pgLiveId, sourceAddr, "BTC"),
        fetchInspectPrice(pgLiveId, sourceAddr, "XLM"),
        fetchSep40LastPrice(pgLiveId, sourceAddr, { kind: "Stellar", address: xlmSac }),
      ]);
      setBtcReport(btc);
      setXlmReport(xlm);
      setSep40XlmSac(sacQuote);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [pgLiveId, sourceAddr, xlmSac]);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive]);

  useEffect(() => {
    fetch("/telemetry.json")
      .then((r) => (r.ok ? r.json() : { records: [] }))
      .then((d) => setTelemetry(Array.isArray(d.records) ? d.records : []))
      .catch(() => setTelemetry([]));
  }, []);

  const verifiedScenarios = (testnetBundle.attacks?.scenarios ?? []) as VerifiedAttackScenario[];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">
                TriadGuard <span className="text-xs font-mono text-sky-400">Stellar Testnet</span>
              </h1>
              <p className="text-xs text-slate-400">
                SEP-40 Drop-In Multi-Oracle Price Guard (Reflector · RedStone · Chainlink) &amp; Lending Attack Lab
              </p>
            </div>
          </div>

          <nav className="flex gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1">
            <button
              onClick={() => setTab("live")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === "live" ? "bg-sky-500 text-slate-950 font-semibold" : "text-slate-300 hover:text-white"
              }`}
            >
              <Shield className="h-3.5 w-3.5" /> Live 3-Oracle Monitor
            </button>
            <button
              onClick={() => setTab("attacks")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === "attacks" ? "bg-sky-500 text-slate-950 font-semibold" : "text-slate-300 hover:text-white"
              }`}
            >
              <Swords className="h-3.5 w-3.5" /> Attack Arena (6 Vectors)
            </button>
            <button
              onClick={() => setTab("telemetry")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === "telemetry" ? "bg-sky-500 text-slate-950 font-semibold" : "text-slate-300 hover:text-white"
              }`}
            >
              <Activity className="h-3.5 w-3.5" /> Empirical Telemetry ({telemetry.length})
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {tab === "live" && (
          <LiveMonitorTab
            contractId={pgLiveId}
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
            vaultUnprotectedId={dep.contracts.vault_unprotected.contract_id}
            vaultGuardedId={dep.contracts.vault_guarded.contract_id}
          />
        )}
        {tab === "telemetry" && <TelemetryTab records={telemetry} />}
      </main>
    </div>
  );
}

export default App;
