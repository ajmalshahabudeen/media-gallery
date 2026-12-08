@echo off
setlocal enabledelayedexpansion

set "QUIET=0"
set "FORCE_RESTART=0"
for %%A in (%*) do (
    if /i "%%~A"=="--quiet" set "QUIET=1"
    if /i "%%~A"=="--restart" set "FORCE_RESTART=1"
    if /i "%%~A"=="--force" set "FORCE_RESTART=1"
)

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
for %%I in ("%SCRIPT_DIR%\..") do set "REPO_ROOT=%%~fI"

if "%HOST_BRIDGE_PORT%"=="" if exist "%REPO_ROOT%\.env" (
    for /f "usebackq tokens=1,* delims==" %%K in ("%REPO_ROOT%\.env") do (
        if /i "%%K"=="HOST_BRIDGE_PORT" set "HOST_BRIDGE_PORT=%%~L"
    )
)
if "%HOST_BRIDGE_PORT%"=="" set "HOST_BRIDGE_PORT=38481"

set "HTTP_PROXY="
set "HTTPS_PROXY="
set "http_proxy="
set "https_proxy="
set "NO_PROXY=127.0.0.1,localhost"
set "BRIDGE_HEALTH_URL=http://127.0.0.1:%HOST_BRIDGE_PORT%/health"
set "DATA_DIR=%LOCALAPPDATA%\MediaGallery"
set "SUP_LOG_FILE=%DATA_DIR%\drive-bridge-supervisor.log"
set "PID_FILE=%DATA_DIR%\drive-bridge.pid"
set "SUP_PID_FILE=%DATA_DIR%\drive-bridge-supervisor.pid"
set "VBS_FILE=%DATA_DIR%\ensure-drive-bridge.vbs"

set "BUN_EXE="
for /f "delims=" %%B in ('where bun 2^>nul') do (
    if not defined BUN_EXE set "BUN_EXE=%%~fB"
)
if not defined BUN_EXE if exist "%USERPROFILE%\.bun\bin\bun.exe" set "BUN_EXE=%USERPROFILE%\.bun\bin\bun.exe"
if not defined BUN_EXE if defined BUN_INSTALL if exist "%BUN_INSTALL%\bin\bun.exe" set "BUN_EXE=%BUN_INSTALL%\bin\bun.exe"

if not defined BUN_EXE (
    echo [ERROR] Bun runtime is required for the Windows Host Drive Bridge.
    exit /b 1
)

if not exist "%DATA_DIR%" mkdir "%DATA_DIR%" >nul 2>&1

if "%FORCE_RESTART%"=="1" goto :stop_existing

:: Check if bridge is already healthy AND running under an active supervisor
powershell -NoProfile -Command "[System.Net.WebRequest]::DefaultWebProxy = $null; try { $r = Invoke-RestMethod -Uri '%BRIDGE_HEALTH_URL%' -TimeoutSec 2; $supPid = 0; if (Test-Path '%SUP_PID_FILE%') { [int]::TryParse((Get-Content '%SUP_PID_FILE%' -Raw).Trim(), [ref]$supPid) | Out-Null }; $supAlive = ($supPid -gt 0) -and ($null -ne (Get-Process -Id $supPid -ErrorAction SilentlyContinue)); if ($r.ok -and $r.supervised -and $supAlive) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if !ERRORLEVEL! EQU 0 (
    if "%QUIET%"=="0" echo   + Windows Host Drive Bridge supervisor already running on port %HOST_BRIDGE_PORT%.
    goto :register_persistence
)

:stop_existing
:: Clean up any previous unsupervised, orphaned, or wedged bridge/supervisor processes
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='bun.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'drive-bridge-supervisor\.ts' -or $_.CommandLine -match 'drive-bridge\.ts' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
if exist "%SUP_PID_FILE%" del /q "%SUP_PID_FILE%" >nul 2>&1
if exist "%PID_FILE%" del /q "%PID_FILE%" >nul 2>&1

:: Launch detached supervisor via WMI Win32_Process.Create (breaks out of terminal/IDE Job Objects with zero window flash)
if "%QUIET%"=="0" echo   + Starting supervised Windows Host Drive Bridge on 127.0.0.1:%HOST_BRIDGE_PORT%...
powershell -NoProfile -Command "$cmd = '\"%BUN_EXE%\" run \"%REPO_ROOT%\scripts\drive-bridge-supervisor.ts\"'; $launched = $false; try { $sc = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly; $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = '%REPO_ROOT%'; ProcessStartupInformation = $sc }; if ($res.ReturnValue -eq 0) { $launched = $true } } catch {}; if (-not $launched) { Start-Process -FilePath '%BUN_EXE%' -ArgumentList 'run','%REPO_ROOT%\scripts\drive-bridge-supervisor.ts' -WorkingDirectory '%REPO_ROOT%' -WindowStyle Hidden | Out-Null }"

set "BRIDGE_READY=0"
for /L %%i in (1,1,15) do (
    powershell -NoProfile -Command "[System.Net.WebRequest]::DefaultWebProxy = $null; try { $r = Invoke-RestMethod -Uri '%BRIDGE_HEALTH_URL%' -TimeoutSec 1; if ($r.ok) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
    if !ERRORLEVEL! EQU 0 (
        set "BRIDGE_READY=1"
        goto :bridge_ok
    )
    ping -n 2 127.0.0.1 >nul 2>&1
)

:bridge_ok
if "%QUIET%"=="0" (
    if "!BRIDGE_READY!"=="1" (
        echo   + Windows Host Drive Bridge is ready on 127.0.0.1:%HOST_BRIDGE_PORT%.
    ) else (
        echo [WARNING] Windows Host Drive Bridge did not answer within timeout. Check %SUP_LOG_FILE%
    )
)

:register_persistence
:: Write silent VBScript wrapper (direct loopback check, zero window flash on logon/wake/periodic check)
> "%VBS_FILE%" (
    echo On Error Resume Next
    echo Dim http, shell, statusCode, body
    echo Set http = CreateObject("WinHttp.WinHttpRequest.5.1"^)
    echo http.SetProxy 1
    echo http.SetTimeouts 1000, 1000, 1000, 1000
    echo http.Open "GET", "%BRIDGE_HEALTH_URL%", False
    echo http.Send
    echo If Err.Number = 0 Then
    echo   statusCode = http.Status
    echo   body = http.ResponseText
    echo   If Err.Number = 0 Then
    echo     If statusCode = 200 Then
    echo       If InStr(body, """supervised"":true"^) ^> 0 Then
    echo         WScript.Quit 0
    echo       End If
    echo     End If
    echo   End If
    echo End If
    echo Err.Clear
    echo Set shell = CreateObject("WScript.Shell"^)
    echo shell.Run "cmd.exe /c """"%~f0"" --quiet""", 0, True
)

:: 1. Ensure auto-start shortcut in Windows Startup folder
set "STARTUP_LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\MediaGalleryDriveBridge.lnk"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%STARTUP_LNK%'); $s.TargetPath = 'wscript.exe'; $s.Arguments = '//B //Nologo \"%VBS_FILE%\"'; $s.WorkingDirectory = '%REPO_ROOT%'; $s.WindowStyle = 7; $s.Description = 'Media Gallery Windows Host Drive Bridge for Kiri'; $s.Save()" >nul 2>&1

:: 2. Ensure user-level Scheduled Task for logon + 5-minute silent health recovery (survives sleep/resume & manual kills)
powershell -NoProfile -Command "try { $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '//B //Nologo \"%VBS_FILE%\"' -WorkingDirectory '%REPO_ROOT%'; $t1 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME; $t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 5); $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -Hidden; Register-ScheduledTask -TaskName 'MediaGalleryDriveBridge' -Action $action -Trigger @($t1, $t2) -Settings $settings -Force | Out-Null } catch {}" >nul 2>&1

endlocal
exit /b 0
