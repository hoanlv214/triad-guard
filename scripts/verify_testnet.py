"""Zero-key Stellar Testnet transaction & deployment verifier.

Verifies every active contract deploy tx, BinaryMarket L1-L3 proof tx,
Vault Live v2 tx, and Attack Lab S1-S7 tx directly against Stellar Testnet Horizon.
No private keys, no Stellar CLI, and no funded account required.
"""

from __future__ import annotations

import json
import pathlib
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
HORIZON = "https://horizon-testnet.stellar.org/transactions"

DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
MARKETS_V3_PATH = ROOT / "docs" / "market-results-v3.json"
ATTACKS_V2_PATH = ROOT / "docs" / "attack-results-v2.json"


def check_horizon_tx(tx_hash: str) -> tuple[bool, int | None, str | None, str]:
    url = f"{HORIZON}/{tx_hash}"
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "triadguard-verifier/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            if resp.status != 200:
                return False, None, None, f"HTTP {resp.status}"
            data = json.loads(resp.read().decode("utf-8"))
            ok = bool(data.get("successful"))
            ledger = data.get("ledger")
            created_at = data.get("created_at")
            return ok, ledger, created_at, "ok" if ok else "successful=false"
    except urllib.error.HTTPError as exc:
        return False, None, None, f"HTTP {exc.code}"
    except Exception as exc:
        return False, None, None, str(exc)


def collect_checks() -> list[tuple[str, str]]:
    deployments = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    contracts = deployments.get("contracts", {})
    checks: list[tuple[str, str]] = []

    for key in (
        "price_guard_live_v2",
        "lab_guard_v2",
        "binary_market_live_v3",
        "binary_market_lab_v3",
        "vault_live_v2",
        "mock_usd_v2",
    ):
        entry = contracts.get(key) or {}
        if entry.get("deploy_tx"):
            checks.append((f"deploy:{key}", entry["deploy_tx"]))

    if MARKETS_V3_PATH.exists():
        mv3 = json.loads(MARKETS_V3_PATH.read_text(encoding="utf-8"))
        for row in mv3.get("lab_results", []):
            rid = row.get("id", "L?")
            for field in ("create_tx", "lock_strike_tx", "settle_tx", "void_tx", "claim_tx"):
                if row.get(field):
                    checks.append((f"{rid}:{field}", row[field]))
            for idx, ch in enumerate(row.get("claim_txs") or [], start=1):
                checks.append((f"{rid}:claim_tx[{idx}]", ch))
        for idx, ev in enumerate(mv3.get("live_keeper_events") or [], start=1):
            if ev.get("tx_hash"):
                checks.append((f"live_keeper[{idx}]:{ev.get('action')}", ev["tx_hash"]))

    if ATTACKS_V2_PATH.exists():
        av2 = json.loads(ATTACKS_V2_PATH.read_text(encoding="utf-8"))
        vl = av2.get("vault_live_v2") or {}
        for field in ("deposit_tx", "borrow_tx", "repay_tx", "withdraw_tx"):
            if vl.get(field):
                checks.append((f"vault_live_v2:{field}", vl[field]))
        for sc in av2.get("scenarios", []):
            sid = sc.get("id", "S?")
            for mode in ("unprotected", "guarded"):
                tx = (sc.get(mode) or {}).get("tx")
                if tx:
                    checks.append((f"{sid}:{mode}", tx))
            for k, tx in (sc.get("extra_txs") or {}).items():
                if tx:
                    checks.append((f"{sid}:{k}", tx))

    return checks


def main() -> int:
    checks = collect_checks()
    if not checks:
        print("No transactions found to verify.", file=sys.stderr)
        return 1

    print(f"Verifying {len(checks)} Stellar Testnet transactions via Horizon...")
    failures = 0
    for label, tx_hash in checks:
        ok, ledger, created_at, msg = check_horizon_tx(tx_hash)
        status = "PASS" if ok else "FAIL"
        if not ok:
            failures += 1
        meta = f"ledger={ledger} {created_at}" if ledger else msg
        print(f"[{status}] {label:<32} {tx_hash[:12]}... ({meta})")

    passed = len(checks) - failures
    print(f"\nSummary: {passed}/{len(checks)} transactions verified on Stellar Testnet.")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
