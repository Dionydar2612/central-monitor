@echo off
REM ======================================================================
REM  build-images.bat - Central Monitor: build Docker images on a PC that
REM  has internet, then save them to one .tar file for the central host
REM  (the central host cannot download packages during docker build).
REM  Needs: Docker Desktop running. Double-click. Asks for admin by itself.
REM  Output: dist\cm-images-<date>.tar  -> copy it to the central host and
REM          run:  bash scripts/load-images.sh /path/to/cm-images-<date>.tar
REM ======================================================================
setlocal
net session >nul 2>&1
if errorlevel 1 (
    echo Asking for administrator rights...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
cd /d "%~dp0.."
set "RC=1"
where docker >nul 2>&1
if errorlevel 1 (
    echo [FAIL] docker not found. Install Docker Desktop first.
    goto :end
)
docker info >nul 2>&1
if errorlevel 1 (
    echo [FAIL] Docker is not running. Start Docker Desktop and try again.
    goto :end
)
if not exist "docker\dockerfiles\web.Dockerfile" (
    echo [FAIL] Run this file from the scripts folder of the central-monitor project.
    goto :end
)
echo Containers on the central host run as the owner of the project folder.
echo Check on the central host with:  id -u ; id -g
set "HUID=1000"
set "HGID=1000"
set /p "HUID=Owner UID on central [1000]: "
set /p "HGID=Owner GID on central [1000]: "
set "WITH_DM=n"
set /p "WITH_DM=Also build Deploy Manager image? (y/N): "
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmm"') do set "TS=%%t"
if not exist dist mkdir dist
set "OUT=dist\cm-images-%TS%.tar"
set "IMAGES=central-monitor-central-api:latest central-monitor-puller:local"

echo.
echo [1/4] Building central-api (web + API) ...
docker build --platform linux/amd64 -f docker\dockerfiles\web.Dockerfile --build-arg HOST_UID=%HUID% --build-arg HOST_GID=%HGID% -t central-monitor-central-api:latest .
if errorlevel 1 goto :buildfail
echo [2/4] Building central-puller ...
docker build --platform linux/amd64 -f docker\dockerfiles\puller.Dockerfile --build-arg HOST_UID=%HUID% --build-arg HOST_GID=%HGID% -t central-monitor-puller:local .
if errorlevel 1 goto :buildfail
if /i "%WITH_DM%"=="y" (
    echo [3/4] Building Deploy Manager ...
    docker build --platform linux/amd64 -t central-deploy-manager:local deploy-manager
    if errorlevel 1 goto :buildfail
    set "IMAGES=%IMAGES% central-deploy-manager:local"
) else (
    echo [3/4] Deploy Manager skipped.
)
echo [4/4] Saving images to %OUT% ...
docker save -o "%OUT%" %IMAGES%
if errorlevel 1 (
    echo [FAIL] docker save failed. Check free disk space.
    goto :end
)
echo.
echo [OK] Done: %CD%\%OUT%
echo Images: %IMAGES%
echo Next: copy the file to the central host, then run
echo    bash scripts/load-images.sh ^<path to the .tar file^>
set "RC=0"
goto :end

:buildfail
echo [FAIL] docker build failed. See the messages above.

:end
echo.
pause
exit /b %RC%
