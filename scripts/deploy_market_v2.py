"""Deploy binary_market lab & live instances to Stellar Testnet and configure BTC3 on lab_guard_v2."""
import json
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
BTC_45K = "4500000000000000000"


def run_cli(args: list[str]) -> tuple[str, str]:
    transient = ("preflight queue full", "servererror(-32004)", "timed out", "connection reset", "429")
    for attempt in range(5):
        proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=90)
        low = (proc.stderr + "\n" + proc.stdout).lower()
        if proc.returncode != 0 and any(m in low for m in transient) and attempt < 4:
            time.sleep(5 * (attempt + 1))
            continue
        if proc.returncode != 0:
            raise RuntimeError(f"stellar {' '.join(args)} failed:\n{proc.stderr}\n{proc.stdout}")
        return proc.stdout.strip(), proc.stderr.strip()
    raise RuntimeError("unreachable")


def extract_tx(stderr: str) -> str | None:
    m = re.findall(r"/tx/([0-9a-f]{64})", stderr)
    return m[-1] if m else None


def main() -> int:
    manifest = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    source = manifest.get("deployer_alias", "spike")
    owner, _ = run_cli(["keys", "address", source])
    xlm_sac = manifest["xlm_sac"]
    c = manifest["contracts"]

    fa = c["mock_oracles_v2"][0]["contract_id"]
    fb = c["mock_oracles_v2"][1]["contract_id"]
    fc = c["mock_oracles_v2"][2]["contract_id"]
    lg = c["lab_guard_v2"]["contract_id"]
    pg_live_v2 = c["price_guard_live_v2"]["contract_id"]

    # 1. Configure BTC3 on lab_guard_v2
    now = int(time.time())
    for cid in (fa, fb, fc):
        run_cli(["contract", "invoke", "--id", cid, "--source-account", source, "--network", "testnet",
                 "--", "set_feed", "--asset", "BTC3", "--price", BTC_45K, "--timestamp", str(now - 30), "--decimals", "14"])

    btc3_cfg = {
        "max_deviation_bps": 200,
        "min_sources": 2,
        "sources": [
            {"id": "a", "address": fa, "kind": {"Reflector": "BTC3"}, "expected_decimals": 14, "max_age": 900},
            {"id": "b", "address": fb, "kind": {"Reflector": "BTC3"}, "expected_decimals": 14, "max_age": 3600},
            {"id": "c", "address": fc, "kind": {"Reflector": "BTC3"}, "expected_decimals": 14, "max_age": 4200},
        ],
    }
    _, btc3_err = run_cli(["contract", "invoke", "--id", lg, "--source-account", source, "--network", "testnet",
                          "--", "set_asset_config", "--asset", "BTC3", "--config", json.dumps(btc3_cfg)])
    btc3_tx = extract_tx(btc3_err)
    print(f"Configured BTC3 on lab_guard_v2: tx={btc3_tx}")

    # 2. Upload binary_market.wasm
    up_out, up_err = run_cli([
        "contract", "upload",
        "--wasm", str(ROOT / "target/wasm32v1-none/release/binary_market.wasm"),
        "--source-account", source,
        "--network", "testnet",
    ])
    bm_hash = up_out.splitlines()[-1].strip()
    up_tx = extract_tx(up_err)
    print(f"Uploaded binary_market.wasm: {bm_hash} (tx={up_tx})")

    # 3. Deploy lab instance (min_horizon=25s, settlement_window=45s) & live instance (3600s, 5400s)
    lab_out, lab_err = run_cli([
        "contract", "deploy", "--wasm-hash", bm_hash, "--source-account", source, "--network", "testnet", "--",
        "--owner", owner, "--guard", lg, "--asset_token", xlm_sac,
        "--min_horizon", "25", "--settlement_window", "45", "--fee_bps", "0",
    ])
    bm_lab_id = lab_out.splitlines()[-1].strip()
    bm_lab_tx = extract_tx(lab_err)

    live_out, live_err = run_cli([
        "contract", "deploy", "--wasm-hash", bm_hash, "--source-account", source, "--network", "testnet", "--",
        "--owner", owner, "--guard", pg_live_v2, "--asset_token", xlm_sac,
        "--min_horizon", "3600", "--settlement_window", "5400", "--fee_bps", "0",
    ])
    bm_live_id = live_out.splitlines()[-1].strip()
    bm_live_tx = extract_tx(live_err)

    print(f"Deployed binary_market_lab_v2:  {bm_lab_id} (tx={bm_lab_tx})")
    print(f"Deployed binary_market_live_v2: {bm_live_id} (tx={bm_live_tx})")

    c["lab_guard_v2"].setdefault("config_txs", {})["BTC3"] = btc3_tx
    c["binary_market_lab_v2"] = {
        "version": "v2",
        "contract_id": bm_lab_id,
        "wasm_hash": bm_hash,
        "upload_tx": up_tx,
        "deploy_tx": bm_lab_tx,
        "guard": lg,
        "asset_token": xlm_sac,
        "min_horizon": 25,
        "settlement_window": 45,
        "fee_bps": 0,
    }
    c["binary_market_live_v2"] = {
        "version": "v2",
        "contract_id": bm_live_id,
        "wasm_hash": bm_hash,
        "deploy_tx": bm_live_tx,
        "guard": pg_live_v2,
        "asset_token": xlm_sac,
        "min_horizon": 3600,
        "settlement_window": 5400,
        "fee_bps": 0,
    }

    DEPLOYMENTS_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {DEPLOYMENTS_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
