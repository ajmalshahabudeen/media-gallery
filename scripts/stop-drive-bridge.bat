@echo off
setlocal enabledelayedexpansion

set "DATA_DIR=%LOCALAPPDATA%\MediaGallery"
set "PID_FILE=%DATA_DIR%\drive-bridge.pid"
set "SUP_PID_FILE=%DATA_DIR%\drive-bridge-supervisor.pid"

:: Disable/remove auto-heal Scheduled Task while explicitly stopped
powershell -NoProfile -Command "try { Unregister-ScheduledTask -TaskName 'MediaGalleryDriveBridge' -Confirm:$false -ErrorAction SilentlyContinue } catch {}" >nul 2>&1

:: Stop supervisor first so it does not respawn drive-bridge.ts
if exist "%SUP_PID_FILE%" (
    for /f "usebackq delims=" %%p in ("%SUP_PID_FILE%") do (
        taskkill /PID %%p /F >nul 2>&1
    )
    del /q "%SUP_PID_FILE%" >nul 2>&1
)

if exist "%PID_FILE%" (
    for /f "usebackq delims=" %%p in ("%PID_FILE%") do (
        taskkill /PID %%p /F >nul 2>&1
    )
    del /q "%PID_FILE%" >nul 2>&1
)

powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='bun.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'drive-bridge-supervisor\.ts' -or $_.CommandLine -match 'drive-bridge\.ts' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1

echo Windows Host Drive Bridge stopped.
endlocal
exit /b 0
