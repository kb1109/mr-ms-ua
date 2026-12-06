# Mr. and Mrs. UA 2026 - Desktop Application Controller
$baseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $baseDir) { $baseDir = (Get-Location).Path }
Set-Location $baseDir

# 1. Resolve Node executable (or fall back to Electron runtime)
$nodePath = $null
$useElectronAsNode = $false
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $nodePath = $nodeCmd.Source
} elseif (Test-Path "C:\Program Files\nodejs\node.exe") {
    $nodePath = "C:\Program Files\nodejs\node.exe"
} elseif (Test-Path "C:\Program Files (x86)\nodejs\node.exe") {
    $nodePath = "C:\Program Files (x86)\nodejs\node.exe"
} else {
    $parentDir = Split-Path -Parent $baseDir
    $electronCandidates = @(
        (Join-Path $baseDir "app.exe"),
        (Join-Path $baseDir "Mr-and-Mrs-UA-2026.exe"),
        (Join-Path $parentDir "app.exe"),
        (Join-Path $parentDir "Mr-and-Mrs-UA-2026.exe")
    )
    foreach ($cand in $electronCandidates) {
        if (Test-Path $cand) {
            $nodePath = $cand
            $useElectronAsNode = $true
            break
        }
    }
}

# 2. Check if server is already running on port 3000
$alreadyRunning = $false
try {
    $testTcp = New-Object System.Net.Sockets.TcpClient
    $testTcp.Connect("127.0.0.1", 3000)
    if ($testTcp.Connected) {
        $testTcp.Close()
        $alreadyRunning = $true
    }
} catch {}

if (-not $alreadyRunning -and $nodePath) {
    $serverScript = Join-Path $baseDir "mr-mrs-ua\backend\server.js"
    if (-not (Test-Path $serverScript)) {
        $serverScript = Join-Path $baseDir "backend\server.js"
    }

    # Start Node backend server silently in the background
    if ($useElectronAsNode) {
        $env:ELECTRON_RUN_AS_NODE = "1"
    }
    $serverProc = Start-Process -FilePath $nodePath -ArgumentList "`"$serverScript`"" -WorkingDirectory $baseDir -WindowStyle Hidden -PassThru
    if ($useElectronAsNode) {
        Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    }

    # Wait up to 15 seconds for server to listen on port 3000
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 250
        try {
            $tcp = New-Object System.Net.Sockets.TcpClient
            $tcp.Connect("127.0.0.1", 3000)
            if ($tcp.Connected) {
                $tcp.Close()
                break
            }
        } catch {}
    }
}

# 3. Launch native desktop application window
$edgeCandidates = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
)

$edgePath = $null
foreach ($path in $edgeCandidates) {
    if (Test-Path $path) {
        $edgePath = $path
        break
    }
}

$appUrl = "http://localhost:3000/"
$profileDir = Join-Path $baseDir ".desktop-app-profile"

if ($edgePath) {
    # App mode: dedicated standalone window without URL address bar, search bar, or browser tabs
    $edgeArgs = "--app=`"$appUrl`" --window-size=1366,868 --user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check"
    Start-Process -FilePath $edgePath -ArgumentList $edgeArgs
} else {
    Start-Process $appUrl
}
