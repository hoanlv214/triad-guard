"""Deploy TriadGuard contracts (live SEP-40 price_guard + mock_oracle x3 + arena guard + vaults x2) to Stellar Testnet."""
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"

REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
REDSTONE_BTC = "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L"
REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
CHAINLINK_PROXY = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"
CHAINLINK_BTC_DATA_ID = "01a0b4d920000332000000000000000000000000000000000000000000000000"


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
    source = "spike"
    owner, _ = run_cli(["keys", "address", source])
    print(f"Deployer ({source}): {owner}")

    pg_hash, pg_up_tx = upload_wasm("target/wasm32v1-none/release/price_guard.wasm", source)
    mo_hash, mo_up_tx = upload_wasm("target/wasm32v1-none/release/mock_oracle.wasm", source)
    lv_hash, lv_up_tx = upload_wasm("target/wasm32v1-none/release/lending_vault.wasm", source)
    print(f"Uploaded WASMs: pg={pg_hash[:12]} mo={mo_hash[:12]} lv={lv_hash[:12]}")

    # 1. Production SEP-40 price_guard pointing to live Testnet oracles
    pg_live_id, pg_live_tx = deploy_hash(pg_hash, source, ["--owner", owner])
    print(f"Deployed live price_guard: {pg_live_id}")

    btc_live_cfg = {
        "max_deviation_bps": 200,
        "min_sources": 2,
        "sources": [
            {
                "id": "refl",
                "address": REFLECTOR_CEX,
                "kind": {"Reflector": "BTC"},
                "expected_decimals": 14,
                "max_age": 900,
            },
            {
                "id": "reds",
                "address": REDSTONE_BTC,
                "kind": "RedStoneFeed",
                "expected_decimals": 8,
                "max_age": 3600,
            },
            {
                "id": "chnl",
                "address": CHAINLINK_PROXY,
                "kind": {"Chainlink": CHAINLINK_BTC_DATA_ID},
                "expected_decimals": 18,
                "max_age": 3600,
            },
        ],
    }
    xlm_live_cfg = {
        "max_deviation_bps": 200,
        "min_sources": 2,
        "sources": [
            {
                "id": "refl",
                "address": REFLECTOR_CEX,
                "kind": {"Reflector": "XLM"},
                "expected_decimals": 14,
                "max_age": 900,
            },
            {
                "id": "reds",
                "address": REDSTONE_ADAPTER,
                "kind": {"RedStoneAdapter": "XLM"},
                "expected_decimals": 8,
                "max_age": 3600,
            },
        ],
    }
    _, btc_cfg_tx = invoke(pg_live_id, source, ["set_asset_config", "--asset", "BTC", "--config", json.dumps(btc_live_cfg)])
    _, xlm_cfg_tx = invoke(pg_live_id, source, ["set_asset_config", "--asset", "XLM", "--config", json.dumps(xlm_live_cfg)])

    # Alias native XLM SAC on Testnet so SEP-40 Stellar(XLM_SAC) resolves automatically
    xlm_sac, _ = run_cli(["contract", "id", "asset", "--asset", "native", "--network", "testnet"])
    _, alias_tx = invoke(pg_live_id, source, ["set_asset_alias", "--token", xlm_sac, "--asset", "XLM"])
    print(f"Configured live BTC/XLM + XLM SAC alias ({xlm_sac})")

    # 2. Attack Arena: 3 mock_oracles + arena price_guard + 2 lending vaults
    mo1_id, mo1_tx = deploy_hash(mo_hash, source, ["--owner", owner])
    mo2_id, mo2_tx = deploy_hash(mo_hash, source, ["--owner", owner])
    mo3_id, mo3_tx = deploy_hash(mo_hash, source, ["--owner", owner])
    pg_arena_id, pg_arena_tx = deploy_hash(pg_hash, source, ["--owner", owner])

    arena_cfg = {
        "max_deviation_bps": 200,
        "min_sources": 2,
        "sources": [
            {"id": "o1", "address": mo1_id, "kind": {"Reflector": "BTC"}, "expected_decimals": 14, "max_age": 900},
            {"id": "o2", "address": mo2_id, "kind": {"Reflector": "BTC"}, "expected_decimals": 14, "max_age": 3600},
            {"id": "o3", "address": mo3_id, "kind": {"Reflector": "BTC"}, "expected_decimals": 14, "max_age": 3600},
        ],
    }
    _, arena_cfg_tx = invoke(pg_arena_id, source, ["set_asset_config", "--asset", "BTC", "--config", json.dumps(arena_cfg)])

    vu_id, vu_tx = deploy_hash(lv_hash, source, [
        "--owner", owner,
        "--oracle", mo1_id,
        "--asset", "BTC",
        "--is_guarded", "false",
        "--ltv_bps", "7500",
        "--liq_threshold_bps", "8500",
        "--liq_bonus_bps", "1000",
    ])
    vg_id, vg_tx = deploy_hash(lv_hash, source, [
        "--owner", owner,
        "--oracle", pg_arena_id,
        "--asset", "BTC",
        "--is_guarded", "true",
        "--ltv_bps", "7500",
        "--liq_threshold_bps", "8500",
        "--liq_bonus_bps", "1000",
    ])
    print(f"Deployed Attack Arena: mock=({mo1_id}, {mo2_id}, {mo3_id}) guard={pg_arena_id} vu={vu_id} vg={vg_id}")

    manifest = {
        "network": "testnet",
        "rpc_url": "https://soroban-testnet.stellar.org",
        "deployer_alias": source,
        "deployer_address": owner,
        "xlm_sac": xlm_sac,
        "contracts": {
            "price_guard_live": {
                "contract_id": pg_live_id,
                "wasm_hash": pg_hash,
                "upload_tx": pg_up_tx,
                "deploy_tx": pg_live_tx,
                "config_txs": {"BTC": btc_cfg_tx, "XLM": xlm_cfg_tx, "XLM_ALIAS": alias_tx},
            },
            "mock_oracles": [
                {"name": "o1", "contract_id": mo1_id, "wasm_hash": mo_hash, "deploy_tx": mo1_tx},
                {"name": "o2", "contract_id": mo2_id, "wasm_hash": mo_hash, "deploy_tx": mo2_tx},
                {"name": "o3", "contract_id": mo3_id, "wasm_hash": mo_hash, "deploy_tx": mo3_tx},
            ],
            "price_guard_arena": {
                "contract_id": pg_arena_id,
                "wasm_hash": pg_hash,
                "deploy_tx": pg_arena_tx,
                "config_tx": arena_cfg_tx,
            },
            "vault_unprotected": {
                "contract_id": vu_id,
                "wasm_hash": lv_hash,
                "upload_tx": lv_up_tx,
                "deploy_tx": vu_tx,
                "oracle": mo1_id,
            },
            "vault_guarded": {
                "contract_id": vg_id,
                "wasm_hash": lv_hash,
                "deploy_tx": vg_tx,
                "oracle": pg_arena_id,
            },
        },
        "upstream_oracles": {
            "reflector_cex": REFLECTOR_CEX,
            "redstone_btc_feed": REDSTONE_BTC,
            "redstone_adapter": REDSTONE_ADAPTER,
            "chainlink_proxy": CHAINLINK_PROXY,
            "chainlink_btc_data_id": CHAINLINK_BTC_DATA_ID,
        },
    }
    DEPLOYMENTS_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {DEPLOYMENTS_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
