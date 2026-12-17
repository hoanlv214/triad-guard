"""Deploy TriadGuard v2 Vault & Attack Lab stack (SEP-41 mock_usd + 5 real-token lending_vaults) on Testnet.

Preserves all v1 contracts in docs/testnet-deployments.json.
"""
import json
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"

ONE_MUSD_LIQUIDITY = "10000000000000"  # 1,000,000 mUSD (7 decimals)
USER_MUSD_FLOAT = "1000000000000"      # 100,000 mUSD (7 decimals)


def run_cli(args: list[str]) -> tuple[str, str]:
    proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=90)
    if proc.returncode != 0:
        raise RuntimeError(f"stellar {' '.join(args)} failed:\n{proc.stderr}\n{proc.stdout}")
    return proc.stdout.strip(), proc.stderr.strip()


def extract_tx(stderr: str) -> str | None:
    m = re.findall(r"/tx/([0-9a-f]{64})", stderr)
    return m[-1] if m else None


def upload_wasm(wasm_rel: str, source: str) -> tuple[str, str | None]:
    out, err = run_cli([
        "contract", "upload",
        "--wasm", str(ROOT / wasm_rel),
        "--source-account", source,
        "--network", "testnet",
    ])
    return out.splitlines()[-1].strip(), extract_tx(err)


def deploy_hash(wasm_hash: str, source: str, ctor_args: list[str]) -> tuple[str, str | None]:
    out, err = run_cli([
        "contract", "deploy",
        "--wasm-hash", wasm_hash,
        "--source-account", source,
        "--network", "testnet",
        "--", *ctor_args,
    ])
    return out.splitlines()[-1].strip(), extract_tx(err)


def invoke(cid: str, source: str, fn_args: list[str]) -> tuple[str, str | None]:
    out, err = run_cli([
        "contract", "invoke",
        "--id", cid,
        "--source-account", source,
        "--network", "testnet",
        "--", *fn_args,
    ])
    return out, extract_tx(err)


def main() -> int:
    manifest = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    source = manifest.get("deployer_alias", "spike")
    owner, _ = run_cli(["keys", "address", source])
    xlm_sac = manifest["xlm_sac"]
    pg_live_v2_id = manifest["contracts"]["price_guard_live_v2"]["contract_id"]

    # Ensure secondary liquidator alias exists and is Friendbot-funded for liquidation tests
    liq_alias = "lab_liq"
    rc_key = subprocess.run(["stellar", "keys", "address", liq_alias], capture_output=True, text=True)
    if rc_key.returncode != 0:
        run_cli(["keys", "generate", liq_alias, "--network", "testnet", "--fund"])
    liq_addr, _ = run_cli(["keys", "address", liq_alias])
    print(f"Deployer/Borrower ({source}): {owner} | Liquidator ({liq_alias}): {liq_addr}")

    # Upload WASMs
    musd_hash, musd_up_tx = upload_wasm("target/wasm32v1-none/release/mock_usd.wasm", source)
    lv_hash, lv_up_tx = upload_wasm("target/wasm32v1-none/release/lending_vault.wasm", source)
    mo_hash = manifest["contracts"]["mock_oracles"][0]["wasm_hash"]
    pg_v2_hash = manifest["contracts"]["price_guard_live_v2"]["wasm_hash"]
    print(f"WASMs: mock_usd={musd_hash[:12]} lending_vault_v2={lv_hash[:12]}")

    # 1. Deploy mock_usd v2
    musd_id, musd_dep_tx = deploy_hash(musd_hash, source, [
        "--admin", owner,
        "--decimal", "7",
        "--name", "TriadGuard Mock USD",
        "--symbol", "mUSD",
    ])
    print(f"Deployed mock_usd_v2: {musd_id} (tx={musd_dep_tx})")

    # 2. Deploy 3 new mock_oracles + lab_guard_v2
    fa_id, fa_tx = deploy_hash(mo_hash, source, ["--owner", owner])
    fb_id, fb_tx = deploy_hash(mo_hash, source, ["--owner", owner])
    fc_id, fc_tx = deploy_hash(mo_hash, source, ["--owner", owner])
    lg_id, lg_tx = deploy_hash(pg_v2_hash, source, ["--owner", owner])

    now = int(time.time())
    for cid in (fa_id, fb_id, fc_id):
        invoke(cid, source, ["set_feed", "--asset", "XLM3", "--price", "12000000000000", "--timestamp", str(now - 30), "--decimals", "14"])
        invoke(cid, source, ["set_feed", "--asset", "XLM2", "--price", "12000000000000", "--timestamp", str(now - 30), "--decimals", "14"])

    xlm3_cfg = {
        "max_deviation_bps": 200,
        "min_sources": 2,
        "sources": [
            {"id": "a", "address": fa_id, "kind": {"Reflector": "XLM3"}, "expected_decimals": 14, "max_age": 900},
            {"id": "b", "address": fb_id, "kind": {"Reflector": "XLM3"}, "expected_decimals": 14, "max_age": 3600},
            {"id": "c", "address": fc_id, "kind": {"Reflector": "XLM3"}, "expected_decimals": 14, "max_age": 4200},
        ],
    }
    xlm2_cfg = {
        "max_deviation_bps": 200,
        "min_sources": 2,
        "sources": [
            {"id": "a", "address": fa_id, "kind": {"Reflector": "XLM2"}, "expected_decimals": 14, "max_age": 900},
            {"id": "b", "address": fb_id, "kind": {"Reflector": "XLM2"}, "expected_decimals": 14, "max_age": 3600},
        ],
    }
    _, xlm3_tx = invoke(lg_id, source, ["set_asset_config", "--asset", "XLM3", "--config", json.dumps(xlm3_cfg)])
    _, xlm2_tx = invoke(lg_id, source, ["set_asset_config", "--asset", "XLM2", "--config", json.dumps(xlm2_cfg)])
    print(f"Configured lab_guard_v2: {lg_id} (XLM3 + XLM2)")

    # 3. Deploy 5 lending_vault v2 instances
    def deploy_vault(oracle_id: str, asset_sym: str, use_stellar: bool, is_guarded: bool) -> tuple[str, str | None]:
        return deploy_hash(lv_hash, source, [
            "--owner", owner,
            "--oracle", oracle_id,
            "--collateral_token", xlm_sac,
            "--debt_token", musd_id,
            "--asset", asset_sym,
            "--use_stellar_asset", "true" if use_stellar else "false",
            "--is_guarded", "true" if is_guarded else "false",
            "--ltv_bps", "6000",
            "--liq_threshold_bps", "7500",
            "--liq_bonus_bps", "500",
        ])

    vlive_id, vlive_tx = deploy_vault(pg_live_v2_id, "XLM", True, True)
    vu3_id, vu3_tx = deploy_vault(fa_id, "XLM3", False, False)
    vg3_id, vg3_tx = deploy_vault(lg_id, "XLM3", False, True)
    vu2_id, vu2_tx = deploy_vault(fa_id, "XLM2", False, False)
    vg2_id, vg2_tx = deploy_vault(lg_id, "XLM2", False, True)
    print(f"Deployed v2 vaults: live={vlive_id} vu3={vu3_id} vg3={vg3_id} vu2={vu2_id} vg2={vg2_id}")

    # 4. Mint mUSD liquidity to all 5 vaults and test accounts
    mint_txs = {}
    for label, target_addr, amt in [
        ("vault_live_v2", vlive_id, ONE_MUSD_LIQUIDITY),
        ("vault_lab_unprotected_v2", vu3_id, ONE_MUSD_LIQUIDITY),
        ("vault_lab_guarded_v2", vg3_id, ONE_MUSD_LIQUIDITY),
        ("vault_lab_unprotected_2src_v2", vu2_id, ONE_MUSD_LIQUIDITY),
        ("vault_lab_guarded_2src_v2", vg2_id, ONE_MUSD_LIQUIDITY),
        ("deployer_user", owner, USER_MUSD_FLOAT),
        ("liquidator_user", liq_addr, USER_MUSD_FLOAT),
    ]:
        _, mtx = invoke(musd_id, source, ["mint", "--to", target_addr, "--amount", amt])
        mint_txs[label] = mtx

    # Save into manifest preserving all v1 keys
    contracts = manifest["contracts"]
    contracts["mock_usd_v2"] = {
        "version": "v2",
        "contract_id": musd_id,
        "wasm_hash": musd_hash,
        "upload_tx": musd_up_tx,
        "deploy_tx": musd_dep_tx,
        "decimals": 7,
        "symbol": "mUSD",
        "mint_txs": mint_txs,
    }
    contracts["mock_oracles_v2"] = [
        {"name": "feed_a", "contract_id": fa_id, "wasm_hash": mo_hash, "deploy_tx": fa_tx},
        {"name": "feed_b", "contract_id": fb_id, "wasm_hash": mo_hash, "deploy_tx": fb_tx},
        {"name": "feed_c", "contract_id": fc_id, "wasm_hash": mo_hash, "deploy_tx": fc_tx},
    ]
    contracts["lab_guard_v2"] = {
        "version": "v2",
        "contract_id": lg_id,
        "wasm_hash": pg_v2_hash,
        "deploy_tx": lg_tx,
        "config_txs": {"XLM3": xlm3_tx, "XLM2": xlm2_tx},
    }
    contracts["vault_live_v2"] = {
        "version": "v2",
        "contract_id": vlive_id,
        "wasm_hash": lv_hash,
        "upload_tx": lv_up_tx,
        "deploy_tx": vlive_tx,
        "oracle": pg_live_v2_id,
        "collateral_token": xlm_sac,
        "debt_token": musd_id,
        "params": {"ltv_bps": 6000, "liq_threshold_bps": 7500, "liq_bonus_bps": 500},
    }
    contracts["vault_lab_unprotected_v2"] = {
        "version": "v2",
        "contract_id": vu3_id,
        "wasm_hash": lv_hash,
        "deploy_tx": vu3_tx,
        "oracle": fa_id,
        "asset": "XLM3",
    }
    contracts["vault_lab_guarded_v2"] = {
        "version": "v2",
        "contract_id": vg3_id,
        "wasm_hash": lv_hash,
        "deploy_tx": vg3_tx,
        "oracle": lg_id,
        "asset": "XLM3",
    }
    contracts["vault_lab_unprotected_2src_v2"] = {
        "version": "v2",
        "contract_id": vu2_id,
        "wasm_hash": lv_hash,
        "deploy_tx": vu2_tx,
        "oracle": fa_id,
        "asset": "XLM2",
    }
    contracts["vault_lab_guarded_2src_v2"] = {
        "version": "v2",
        "contract_id": vg2_id,
        "wasm_hash": lv_hash,
        "deploy_tx": vg2_tx,
        "oracle": lg_id,
        "asset": "XLM2",
    }
    manifest["liquidator_alias"] = liq_alias
    manifest["liquidator_address"] = liq_addr

    DEPLOYMENTS_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Saved v2 deployment manifest to {DEPLOYMENTS_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
