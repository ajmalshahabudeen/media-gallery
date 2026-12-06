@echo off
setlocal enabledelayedexpansion

set "DATA_DIR=%LOCALAPPDATA%\MediaGallery"
set "PID_FILE=%DATA_DIR%\drive-bridge.pid"

if exist "%PID_FILE%" (
    for /f "usebackq delims=" %%p in ("%PID_FILE%") do (
        taskkill /PID %%p /F >nul 2>&1
    )
    del /q "%PID_FILE%" >nul 2>&1
)

powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='bun.exe'\" | Where-Object { $_.CommandLine -match 'drive-bridge\.ts' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1

echo Windows Host Drive Bridge stopped.
endlocal
exit /b 0
