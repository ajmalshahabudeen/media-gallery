@echo off
setlocal enabledelayedexpansion

:: Disable Compose Bake & BuildKit attestations so Docker uses the local engine cleanly
set "COMPOSE_BAKE=false"
set "BUILDX_NO_DEFAULT_ATTESTATIONS=1"

echo ==========================================
echo  Starting Media Gallery App via Docker/Kiri...
echo  Port: 38479
echo ==========================================
echo.

:: 1. Check if Docker CLI is installed
echo [1/5] Checking Docker installation...
where docker >nul 2>&1
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Docker is not installed or not added to system PATH.
    echo Please install Kiri from https://docs.runkiri.com/ or Docker Desktop.
    pause
    exit /b 1
)
docker compose version >nul 2>&1
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Docker Compose plugin is not available.
    pause
    exit /b 1
)
echo   + Docker CLI ^& Compose found.

:: 2. Check if Docker/Kiri Daemon is running
echo [2/5] Checking container daemon status...
docker info >nul 2>&1
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Container daemon is not running.
    echo Please start Kiri or Docker Desktop and ensure the engine is running, then try again.
    pause
    exit /b 1
)
echo   + Container daemon is running.

:: 3. Harden Windows USB/disk sleep & start Windows Host Drive Bridge
echo [3/5] Starting Windows Host Drive Bridge...
powercfg /setacvalueindex SCHEME_CURRENT SUB_DISK DISKIDLE 0 >nul 2>&1
powercfg /setdcvalueindex SCHEME_CURRENT SUB_DISK DISKIDLE 0 >nul 2>&1
powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 >nul 2>&1
powercfg /setdcvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 >nul 2>&1
powercfg /setactive SCHEME_CURRENT >nul 2>&1

call "%~dp0scripts\start-drive-bridge.bat"

:: 4. Check existing container status
echo [4/5] Checking container status...
docker ps --format "{{.Names}}" | findstr /C:"media_gallery_app" >nul 2>&1
if !ERRORLEVEL! EQU 0 (
    echo   + Container 'media_gallery_app' is already running. Rebuilding if code changed...
) else (
    echo   + Container is not running. Preparing build and startup...
)

:: 5. Build and start containers (prefer Kiri Forge if Kiri context is active)
echo [5/5] Building ^& launching containers...
docker compose down --remove-orphans >nul 2>&1

set "KIRI_EXE=%LOCALAPPDATA%\Kiri\bin\kiri.exe"
set "BUILD_OK=1"

for /f "delims=" %%c in ('docker context show 2^>nul') do set "DOCKER_CTX=%%c"
if /i "!DOCKER_CTX!"=="kiri" if exist "!KIRI_EXE!" (
    echo   + Using Kiri Forge builder...
    "!KIRI_EXE!" build -t media-gallery-web:latest .
    set "BUILD_OK=!ERRORLEVEL!"
) else (
    docker compose build
    set "BUILD_OK=!ERRORLEVEL!"
)

if !BUILD_OK! EQU 0 (
    docker compose up -d
    set "BUILD_OK=!ERRORLEVEL!"
)

if !BUILD_OK! NEQ 0 (
    echo.
    echo [WARNING] Normal build/startup failed. Resetting build cache ^& retrying...
    docker compose down --remove-orphans >nul 2>&1
    docker rmi -f media-gallery-web:latest >nul 2>&1
    docker rmi -f oven/bun:1.3.14-alpine >nul 2>&1
    docker builder prune -a -f
    docker image prune -f >nul 2>&1

    echo   + Rebuilding image cleanly...
    if /i "!DOCKER_CTX!"=="kiri" if exist "!KIRI_EXE!" (
        "!KIRI_EXE!" build --no-cache -t media-gallery-web:latest .
        set "BUILD_OK=!ERRORLEVEL!"
    ) else (
        docker compose build --no-cache --pull
        set "BUILD_OK=!ERRORLEVEL!"
    )
    if !BUILD_OK! NEQ 0 (
        echo [ERROR] Image build failed after cache reset.
        pause
        exit /b 1
    )

    echo   + Starting containers...
    docker compose up -d --force-recreate
    if !ERRORLEVEL! NEQ 0 (
        echo [ERROR] Failed to start containers after rebuild.
        echo.
        echo Container logs:
        docker compose logs --tail=30
        pause
        exit /b 1
    )
)

:: 6. Health verification (wait up to ~30s for container to become healthy/running)
echo Verifying container startup...
set "APP_READY=0"
for /L %%i in (1,1,15) do (
    for /f "delims=" %%r in ('docker inspect --format "{{.State.Running}}" media_gallery_app 2^>nul') do set "IS_RUNNING=%%r"
    if /i "!IS_RUNNING!"=="false" (
        echo [ERROR] Container 'media_gallery_app' exited unexpectedly.
        docker compose logs --tail=30
        pause
        exit /b 1
    )
    for /f "delims=" %%h in ('docker inspect --format "{{if .State.Health}}{{.State.Health.Status}}{{else}}healthy{{end}}" media_gallery_app 2^>nul') do set "HEALTH_STATUS=%%h"
    if /i "!HEALTH_STATUS!"=="healthy" (
        set "APP_READY=1"
        goto :verified
    )
    ping -n 3 127.0.0.1 >nul 2>&1
)

:verified
if "!APP_READY!"=="0" (
    echo [WARNING] Container is running but still warming up ^(health: !HEALTH_STATUS!^).
)

echo.
echo ==========================================
echo  Media Gallery successfully launched!
echo  Opening browser at http://localhost:38479
echo ==========================================
echo.

start http://localhost:38479
