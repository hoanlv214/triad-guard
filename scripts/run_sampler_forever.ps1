$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\TriadGuardOracleSampler", [ref]$createdNew)
if (-not $createdNew) {
    Write-Output "Another TriadGuardOracleSampler instance is already running."
    exit 0
}

$logPath = Join-Path $repoRoot "data\sampler_runner.log"
New-Item -ItemType Directory -Force -Path (Split-Path $logPath) | Out-Null

try {
    while ($true) {
        $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        Add-Content -Path $logPath -Value "[$stamp] Starting python -u scripts/oracle_logger.py --interval 60"
        python -u "scripts\oracle_logger.py" --interval 60 *>> $logPath
        $code = $LASTEXITCODE
        $stamp2 = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        Add-Content -Path $logPath -Value "[$stamp2] Exited with code $code; restarting in 10s..."
        Start-Sleep -Seconds 10
    }
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
