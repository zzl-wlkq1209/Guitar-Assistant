@echo off
cd /d "%~dp0"
echo Starting Guitar Metronome...
echo.
echo If the browser does not open automatically, visit:
echo http://127.0.0.1:5173
echo.
start "" "http://127.0.0.1:5173"
npm.cmd run dev -- --port 5173
