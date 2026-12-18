@echo off
setlocal

rem Starts the OptiShade launcher from its source.
rem Keep it in this folder; make a shortcut to it.
rem   Start OptiShade.cmd           start the launcher
rem   Start OptiShade.cmd --check   check the setup without starting

set "OPTISHADE_ROOT=%~dp0"
title OptiShade

if not exist "%OPTISHADE_ROOT%\package.json" (
  echo [OptiShade] Project folder not found: %OPTISHADE_ROOT%
  echo [OptiShade] Edit OPTISHADE_ROOT at the top of this file.
  goto :fail
)

where node >nul 2>nul || (
  echo [OptiShade] Node.js was not found. Install Node.js 22 or 24 and try again.
  goto :fail
)
where npm >nul 2>nul || (
  echo [OptiShade] npm was not found. Reinstall Node.js and try again.
  goto :fail
)

cd /d "%OPTISHADE_ROOT%" || goto :fail

if not exist "node_modules\electron\dist\electron.exe" (
  echo [OptiShade] Installing local dependencies...
  call npm install --no-audit --no-fund || goto :fail
)

for /f "delims=" %%v in ('node -v') do set "NODE_VERSION=%%v"
echo [OptiShade] Project: %OPTISHADE_ROOT%
echo [OptiShade] Node %NODE_VERSION%

if /i "%~1"=="--check" (
  echo [OptiShade] Setup OK. Run without --check to start the launcher.
  exit /b 0
)

echo [OptiShade] Starting the launcher. Close its window to finish.
call npm run dev
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo [OptiShade] Could not start. See the message above.
pause
exit /b 1
