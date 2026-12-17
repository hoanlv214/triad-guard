$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
Push-Location $RootDir
try {
  python scripts/judge.py @args
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
