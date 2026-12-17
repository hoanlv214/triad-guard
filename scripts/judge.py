"""Cross-platform 1-command Judge Verification for TriadGuard.

Runs without requiring private keys, funded wallets, or local secrets:
  1. Hackathon provenance (commits >= 2026-12-14) & secret seed scan
  2. Full Rust / Soroban test suite (`cargo test --workspace`)
  3. Web frontend install, Vitest unit tests, and TypeScript/Vite build
  4. Zero-key Stellar Testnet Horizon verification (`scripts/verify_testnet.py`)
  5. Live Vercel production app & Stellar Testnet Soroban RPC health checks

Optional flags:
  --clean-install   Force fresh `npm --prefix packages/web ci`
  --dev             Launch local Web dashboard after all checks pass
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import shutil
import subprocess
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
LIVE_APP_URL = "https://triad-guard.vercel.app"
SOROBAN_RPC_URL = "https://soroban-testnet.stellar.org"
SECRET_PATTERN = re.compile(r"\bS[A-Z2-7]{55}\b")


def run_step(cmd: list[str], cwd: pathlib.Path = ROOT) -> tuple[int, str, float]:
    t0 = time.monotonic()
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return proc.returncode, proc.stdout, time.monotonic() - t0


def resolve_npm() -> str:
    npm_exe = shutil.which("npm")
    if not npm_exe:
        raise RuntimeError("npm not found in PATH (requires Node.js v20+)")
    return npm_exe


def check_provenance_and_secrets() -> tuple[bool, str]:
    rc, log_out, _ = run_step(["git", "log", "--reverse", "--format=%h|%cs|%s"])
    if rc != 0 or not log_out.strip():
        return False, "git log failed or empty repository"
    first_line = log_out.strip().splitlines()[0]
    parts = first_line.split("|", 2)
    first_date = parts[1] if len(parts) >= 2 else ""
    if not ("2026-12-14" <= first_date <= "2026-12-29"):
        return False, f"first commit date {first_date} outside Dec 14-29 window"

    rc_files, files_out, _ = run_step(
        ["git", "ls-files", "--others", "--exclude-standard", "--cached"]
    )
    if rc_files != 0:
        return False, "git ls-files failed"
    for rel in files_out.splitlines():
        p = ROOT / rel
        if not p.is_file() or p.stat().st_size > 2_000_000:
            continue
        txt = p.read_text(encoding="utf-8", errors="ignore")
        if SECRET_PATTERN.search(txt):
            return False, f"potential Stellar secret found in {rel}"

    rc_hist, hist_out, _ = run_step(["git", "log", "-p", "--all"])
    if rc_hist == 0 and SECRET_PATTERN.search(hist_out):
        return False, "potential Stellar secret found in git history"

    commit_count = len(log_out.strip().splitlines())
    return True, f"first commit {parts[0]} ({first_date}), {commit_count} commits, 0 secrets"


def check_rust_tests() -> tuple[bool, str]:
    cargo = shutil.which("cargo")
    if not cargo:
        return False, "cargo not found in PATH"
    rc, out, _ = run_step([cargo, "test", "--workspace"])
    if rc != 0:
        tail = "\n".join(out.strip().splitlines()[-15:])
        return False, f"cargo test failed:\n{tail}"
    passed = sum(int(m) for m in re.findall(r"test result: ok\. (\d+) passed;", out))
    return True, f"{passed} Rust/Soroban tests passed"


def check_web_suite(clean_install: bool) -> tuple[bool, str]:
    npm = resolve_npm()
    web_modules = ROOT / "packages" / "web" / "node_modules"
    if clean_install or not web_modules.exists():
        print("  -> Installing web dependencies (`npm --prefix packages/web ci`)...", flush=True)
        rc_ci, out_ci, _ = run_step([npm, "--prefix", "packages/web", "ci"])
        if rc_ci != 0:
            tail = "\n".join(out_ci.strip().splitlines()[-15:])
            return False, f"npm ci failed:\n{tail}"

    rc_t, out_t, _ = run_step([npm, "--prefix", "packages/web", "test"])
    if rc_t != 0:
        tail = "\n".join(out_t.strip().splitlines()[-15:])
        return False, f"web test failed:\n{tail}"
    clean_out_t = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", out_t)
    m_tests = re.search(r"Tests\s+(\d+)\s+passed", clean_out_t)
    web_passed = m_tests.group(1) if m_tests else "?"

    rc_b, out_b, _ = run_step([npm, "--prefix", "packages/web", "run", "build"])
    if rc_b != 0:
        tail = "\n".join(out_b.strip().splitlines()[-15:])
        return False, f"web build failed:\n{tail}"

    return True, f"{web_passed} Vitest tests passed + Vite production build OK"


def check_horizon_proofs() -> tuple[bool, str]:
    rc, out, _ = run_step([sys.executable, "scripts/verify_testnet.py"])
    if rc != 0:
        tail = "\n".join(out.strip().splitlines()[-15:])
        return False, f"verify_testnet failed:\n{tail}"
    m_sum = re.search(r"Summary:\s*(.+)", out)
    detail = m_sum.group(1).strip() if m_sum else "all Testnet transactions verified"
    return True, detail


def check_live_endpoints() -> tuple[bool, str]:
    req_web = urllib.request.Request(
        LIVE_APP_URL,
        headers={"User-Agent": "triadguard-judge/1.0"},
    )
    with urllib.request.urlopen(req_web, timeout=15) as resp:
        if resp.status != 200:
            return False, f"{LIVE_APP_URL} returned HTTP {resp.status}"

    rpc_payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getLatestLedger"}).encode()
    req_rpc = urllib.request.Request(
        SOROBAN_RPC_URL,
        data=rpc_payload,
        headers={"Content-Type": "application/json", "User-Agent": "triadguard-judge/1.0"},
    )
    with urllib.request.urlopen(req_rpc, timeout=15) as resp_rpc:
        rpc_data = json.loads(resp_rpc.read().decode("utf-8"))
    seq = int((rpc_data.get("result") or {}).get("sequence", 0))
    if seq <= 0:
        return False, "Soroban Testnet RPC returned invalid ledger sequence"

    return True, f"Vercel HTTP 200 + Soroban Testnet ledger #{seq}"


def main() -> int:
    parser = argparse.ArgumentParser(description="TriadGuard 1-Command Judge Verification")
    parser.add_argument("--clean-install", action="store_true", help="Force fresh npm ci for packages/web")
    parser.add_argument("--dev", action="store_true", help="Launch local Vite dev server after checks pass")
    args = parser.parse_args()

    checks = [
        ("1. Provenance & Secrets", check_provenance_and_secrets),
        ("2. Rust / Soroban Tests", check_rust_tests),
        ("3. Web Tests & Build", lambda: check_web_suite(args.clean_install)),
        ("4. Horizon Testnet Proofs", check_horizon_proofs),
        ("5. Live Vercel & RPC", check_live_endpoints),
    ]

    print("============================================================")
    print(" TriadGuard — 1-Command Judge Verification (Zero Keys)")
    print("============================================================")

    results: list[tuple[str, bool, float, str]] = []
    for name, fn in checks:
        print(f"\n[RUN] {name}...", flush=True)
        t0 = time.monotonic()
        try:
            ok, detail = fn()
        except Exception as exc:
            ok, detail = False, str(exc)
        dur = time.monotonic() - t0
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {name} ({dur:.1f}s) -> {detail}", flush=True)
        results.append((name, ok, dur, detail))

    passed_count = sum(1 for _, ok, _, _ in results if ok)
    total_dur = sum(d for _, _, d, _ in results)

    print("\n============================================================")
    print(f" Judge Scorecard: {passed_count}/{len(results)} checks passed in {total_dur:.1f}s")
    print("============================================================")
    for name, ok, dur, detail in results:
        print(f" {'[PASS]' if ok else '[FAIL]'} {name:<26} ({dur:5.1f}s)  {detail}")

    if passed_count != len(results):
        return 1

    if args.dev:
        print("\nStarting local dashboard at http://localhost:5173 ...")
        npm = resolve_npm()
        subprocess.run([npm, "run", "web:dev"], cwd=str(ROOT), check=False)

    return 0


if __name__ == "__main__":
    sys.exit(main())
