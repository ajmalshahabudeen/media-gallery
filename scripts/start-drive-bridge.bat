@echo off
setlocal enabledelayedexpansion

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
for %%I in ("%SCRIPT_DIR%\..") do set "REPO_ROOT=%%~fI"

if "%HOST_BRIDGE_PORT%"=="" set "HOST_BRIDGE_PORT=38481"
set "HTTP_PROXY="
set "HTTPS_PROXY="
set "NO_PROXY=127.0.0.1,localhost"
set "BRIDGE_HEALTH_URL=http://127.0.0.1:%HOST_BRIDGE_PORT%/health"
set "DATA_DIR=%LOCALAPPDATA%\MediaGallery"
set "LOG_FILE=%DATA_DIR%\drive-bridge.log"
set "PID_FILE=%DATA_DIR%\drive-bridge.pid"

where bun >nul 2>&1
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Bun runtime is required for the Windows Host Drive Bridge.
    exit /b 1
)

if not exist "%DATA_DIR%" mkdir "%DATA_DIR%" >nul 2>&1

:: Check if already responding
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri '%BRIDGE_HEALTH_URL%' -TimeoutSec 2; if ($r.ok) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if !ERRORLEVEL! EQU 0 (
    echo   + Windows Host Drive Bridge already running on port %HOST_BRIDGE_PORT%.
    goto :startup_shortcut
)

:: Start hidden detached Bun HTTP drive bridge process
echo   + Starting Windows Host Drive Bridge on 127.0.0.1:%HOST_BRIDGE_PORT%...
powershell -NoProfile -Command "$p = Start-Process -FilePath 'bun' -ArgumentList 'run','%REPO_ROOT%\scripts\drive-bridge.ts' -WorkingDirectory '%REPO_ROOT%' -WindowStyle Hidden -RedirectStandardOutput '%LOG_FILE%' -RedirectStandardError '%LOG_FILE%.err' -PassThru; Set-Content -LiteralPath '%PID_FILE%' -Value $p.Id -Encoding Ascii"

set "BRIDGE_READY=0"
for /L %%i in (1,1,12) do (
    powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri '%BRIDGE_HEALTH_URL%' -TimeoutSec 1; if ($r.ok) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
    if !ERRORLEVEL! EQU 0 (
        set "BRIDGE_READY=1"
        goto :bridge_ok
    )
    ping -n 2 127.0.0.1 >nul 2>&1
)

:bridge_ok
if "!BRIDGE_READY!"=="1" (
    echo   + Windows Host Drive Bridge is ready on 127.0.0.1:%HOST_BRIDGE_PORT%.
) else (
    echo [WARNING] Windows Host Drive Bridge did not answer within timeout. Check %LOG_FILE%.err
)

:startup_shortcut
:: Ensure auto-start shortcut in Windows Startup folder so Kiri GUI restarts also have drive access
set "STARTUP_LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\MediaGalleryDriveBridge.lnk"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%STARTUP_LNK%'); $s.TargetPath = '%~f0'; $s.WorkingDirectory = '%REPO_ROOT%'; $s.WindowStyle = 7; $s.Description = 'Media Gallery Windows Host Drive Bridge for Kiri'; $s.Save()" >nul 2>&1

endlocal
exit /b 0
