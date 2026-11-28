@echo off
rem Proyavka bridge: allow the iPad (home network and Tailscale) to reach port 7861.
rem Since 27.11 the bridge runs as pythonw.exe. Removes old BLOCK rules for the bridge python (they beat any allow rule),
rem opens port 7861 for home network + Tailscale, writes the result to firewall-report.txt next to this file.
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0firewall.ps1"
echo.
echo Done. Now open "Katy na PK" on the iPad again.
echo.
pause
