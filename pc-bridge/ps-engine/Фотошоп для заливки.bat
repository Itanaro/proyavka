@echo off
rem Photoshop for Proyavka fills: starts on the second Windows desktop (no window here)
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0proyavka-bridge\ps-engine\ps-engine.ps1" %*
