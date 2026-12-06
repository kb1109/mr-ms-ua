# Mr. and Mrs. UA 2026 - Stop Application
Write-Host "Stopping Mr. and Mrs. UA 2026 server..." -ForegroundColor Cyan

# Find node process running server.js on port 3000
try {
    $conns = Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess) {
            Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
            Write-Host "Stopped process $($c.OwningProcess) on port 3000." -ForegroundColor Green
        }
    }
} catch {
    # Fallback to process name matching
    Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object {
        $_.CommandLine -like "*server.js*"
    } | Stop-Process -Force -ErrorAction SilentlyContinue
}

Write-Host "Mr. and Mrs. UA 2026 server stopped successfully." -ForegroundColor Green
