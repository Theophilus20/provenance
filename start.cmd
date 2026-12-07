@echo off
rem Double-click to start Provenance. Keep this window open while you use the app; close it to stop.
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies, first run only...
  call npm install
)
echo.
echo Starting Provenance. Your browser opens at http://localhost:5173 in a few seconds.
echo Keep this window open while you use the app. Close it to stop.
echo.
start "" cmd /c "timeout /t 8 /nobreak >nul & start http://localhost:5173"
call npm run dev
