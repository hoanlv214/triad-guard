"""Deploy a NEW versioned price_guard v2 instance on Stellar Testnet (preserving v1!).

Configures 3-source BTC and 3-source XLM (Reflector 900s, RedStone 3600s, Chainlink 4200s),
registers XLM SAC alias, preserves v1 in docs/testnet-deployments.json, and updates docs/evidence.md.
"""
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
EVIDENCE_PATH = ROOT / "docs" / "evidence.md"

REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
REDSTONE_BTC = "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L"
REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
CHAINLINK_PROXY = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"
CHAINLINK_BTC_DATA_ID = "01a0b4d920000332000000000000000000000000000000000000000000000000"
CHAINLINK_XLM_DATA_ID = "017be2f55a000332000000000000000000000000000000000000000000000000"


def run_cli(args: list[str]) -> tuple[str, str]:
    proc = subprocess.run(["stellar", *args], capture_output=True, text=True, timeout=90)
    if proc.returncode != 0:
        raise RuntimeError(f"stellar {' '.join(args)} failed:\n{proc.stderr}\n{proc.stdout}")
    return proc.stdout.strip(), proc.stderr.strip()


def extract_tx(stderr: str) -> str | None:
    m = re.findall(r"/tx/([0-9a-f]{64})", stderr)
    return m[-1] if m else None


def main() -> int:
    manifest = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    source = manifest.get("deployer_alias", "spike")
    owner, _ = run_cli(["keys", "address", source])
    xlm_sac, _ = run_cli(["contract", "id", "asset", "--asset", "native", "--network", "testnet"])

    # Preserve v1 entry before deploying v2
    contracts = manifest["contracts"]
    if "price_guard_live_v1" not in contracts and "price_guard_live" in contracts:
        v1 = dict(contracts["price_guard_live"])
        v1.setdefault("version", "v1")
        contracts["price_guard_live_v1"] = v1

    up_out, up_err = run_cli([
        "contract", "upload",
        "--wasm", str(ROOT / "target/wasm32v1-none/release/price_guard.wasm"),
        "--source-account", source,
        "--network", "testnet",
    ])
    wasm_hash = up_out.splitlines()[-1].strip()
    up_tx = extract_tx(up_err)
    print(f"Uploaded price_guard v2 WASM: {wasm_hash} (tx={up_tx})")

    dep_out, dep_err = run_cli([
        "contract", "deploy",
        "--wasm-hash", wasm_hash,
        "--source-account", source,
        "--network", "testnet",
        "--", "--owner", owner,
    ])
    v2_id = dep_out.splitlines()[-1].strip()
    dep_tx = extract_tx(dep_err)
    print(f"Deployed price_guard v2 NEW instance: {v2_id} (tx={dep_tx})")

    btc_cfg = {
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
                "max_age": 4200,
            },
        ],
    }

    xlm_cfg = {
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
            {
                "id": "chnl",
                "address": CHAINLINK_PROXY,
                "kind": {"Chainlink": CHAINLINK_XLM_DATA_ID},
                "expected_decimals": 18,
                "max_age": 4200,
            },
        ],
    }

    _, btc_err = run_cli([
        "contract", "invoke", "--id", v2_id, "--source-account", source, "--network", "testnet",
        "--", "set_asset_config", "--asset", "BTC", "--config", json.dumps(btc_cfg),
    ])
    btc_tx = extract_tx(btc_err)

    _, xlm_err = run_cli([
        "contract", "invoke", "--id", v2_id, "--source-account", source, "--network", "testnet",
        "--", "set_asset_config", "--asset", "XLM", "--config", json.dumps(xlm_cfg),
    ])
    xlm_tx = extract_tx(xlm_err)

    _, alias_err = run_cli([
        "contract", "invoke", "--id", v2_id, "--source-account", source, "--network", "testnet",
        "--", "set_asset_alias", "--token", xlm_sac, "--asset", "XLM",
    ])
    alias_tx = extract_tx(alias_err)

    v2_entry = {
        "version": "v2",
        "contract_id": v2_id,
        "wasm_hash": wasm_hash,
        "upload_tx": up_tx,
        "deploy_tx": dep_tx,
        "config_txs": {
            "BTC": btc_tx,
            "XLM": xlm_tx,
            "XLM_ALIAS": alias_tx,
        },
        "params": {
            "max_deviation_bps": 200,
            "min_sources": 2,
            "max_age": {"Reflector": 900, "RedStone": 3600, "Chainlink": 4200},
            "assets_configured": ["BTC", "XLM"],
        },
    }
    contracts["price_guard_live_v2"] = v2_entry
    contracts["price_guard_live"] = v2_entry
    manifest["upstream_oracles"]["chainlink_xlm_data_id"] = CHAINLINK_XLM_DATA_ID

    DEPLOYMENTS_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {DEPLOYMENTS_PATH} (preserved v1={contracts['price_guard_live_v1']['contract_id']}, added v2={v2_id})")

    # Verify live reads immediately on v2
    btc_read, _ = run_cli([
        "contract", "invoke", "--id", v2_id, "--source-account", source, "--network", "testnet", "--send=no",
        "--", "get_price", "--asset", "BTC",
    ])
    xlm_read, _ = run_cli([
        "contract", "invoke", "--id", v2_id, "--source-account", source, "--network", "testnet", "--send=no",
        "--", "get_price", "--asset", "XLM",
    ])
    sep_xlm_read, _ = run_cli([
        "contract", "invoke", "--id", v2_id, "--source-account", source, "--network", "testnet", "--send=no",
        "--", "lastprice", "--asset", json.dumps({"Stellar": xlm_sac}),
    ])

    v1_id = contracts["price_guard_live_v1"]["contract_id"]
    v1_dep = contracts["price_guard_live_v1"]["deploy_tx"]
    old_evidence = EVIDENCE_PATH.read_text(encoding="utf-8")
    marker = "## 2. Live Production Oracle Reads"
    tail = old_evidence[old_evidence.index(marker):] if marker in old_evidence else ""

    v2_section = [
        "# TriadGuard — Live Stellar Testnet Evidence",
        "",
        "**Network:** Stellar Testnet (`soroban-testnet.stellar.org`)",
        f"**Deployer / Test Account:** `{owner}`",
        "",
        "## 1. Versioned Deployed Contracts",
        "",
        "| Version / Role | Contract ID | WASM Hash | Deploy / Config Tx |",
        "| :--- | :--- | :--- | :--- |",
        f"| `price_guard` **v2** (Live SEP-40 + `guarded_price_since`, BTC 3-src & XLM 3-src) | `{v2_id}` | `{wasm_hash[:16]}...` | deploy `{dep_tx}` / BTC `{btc_tx}` / XLM `{xlm_tx}` / alias `{alias_tx}` |",
        f"| `price_guard` **v1** (Preserved — initial 3-src BTC & 2-src XLM) | `{v1_id}` | `{contracts['price_guard_live_v1']['wasm_hash'][:16]}...` | deploy `{v1_dep}` |",
        f"| `price_guard_arena` **v1** (Attack Arena, 3 mock feeds) | `{contracts['price_guard_arena']['contract_id']}` | `{contracts['price_guard_arena']['wasm_hash'][:16]}...` | deploy `{contracts['price_guard_arena']['deploy_tx']}` |",
        f"| `vault_unprotected` **v1** (Single Oracle, internal ledger baseline) | `{contracts['vault_unprotected']['contract_id']}` | `{contracts['vault_unprotected']['wasm_hash'][:16]}...` | deploy `{contracts['vault_unprotected']['deploy_tx']}` |",
        f"| `vault_guarded` **v1** (`price_guard` SEP-40, internal ledger baseline) | `{contracts['vault_guarded']['contract_id']}` | `{contracts['vault_guarded']['wasm_hash'][:16]}...` | deploy `{contracts['vault_guarded']['deploy_tx']}` |",
        "",
        "### Live Reads on `price_guard` v2 (`" + v2_id + "`)",
        "",
        f"- `get_price(\"BTC\")`: `{btc_read}`",
        f"- `get_price(\"XLM\")`: `{xlm_read}`",
        f"- `lastprice(Stellar({xlm_sac}))`: `{sep_xlm_read}`",
        "",
        "### Previous v1 Reads & Attack Arena Baseline (`price_guard` v1 + `price_guard_arena` v1)",
        "",
        tail,
    ]
    EVIDENCE_PATH.write_text("\n".join(v2_section), encoding="utf-8")
    print(f"Updated {EVIDENCE_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
