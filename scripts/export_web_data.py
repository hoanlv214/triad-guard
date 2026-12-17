"""Export Testnet deployment manifest, attack results, and telemetry snapshot for packages/web."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEPLOYMENTS_PATH = ROOT / "docs" / "testnet-deployments.json"
ATTACKS_PATH = ROOT / "docs" / "attack-results.json"
TELEMETRY_JSONL = ROOT / "data" / "oracle_telemetry.jsonl"

WEB_TESTNET_OUT = ROOT / "packages" / "web" / "src" / "data" / "testnet.json"
WEB_TELEMETRY_OUT = ROOT / "packages" / "web" / "public" / "telemetry.json"


def main() -> int:
    deployments = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    attacks = (
        json.loads(ATTACKS_PATH.read_text(encoding="utf-8"))
        if ATTACKS_PATH.exists()
        else {"scenarios": []}
    )

    WEB_TESTNET_OUT.parent.mkdir(parents=True, exist_ok=True)
    WEB_TESTNET_OUT.write_text(
        json.dumps({"deployments": deployments, "attacks": attacks}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {WEB_TESTNET_OUT}")

    records = []
    if TELEMETRY_JSONL.exists():
        for line in TELEMETRY_JSONL.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                records.append(json.loads(line))

    WEB_TELEMETRY_OUT.parent.mkdir(parents=True, exist_ok=True)
    WEB_TELEMETRY_OUT.write_text(
        json.dumps({"count": len(records), "records": records}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {WEB_TELEMETRY_OUT} ({len(records)} telemetry samples)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
