@echo off
rem Close the Photoshop that works for Proyavka fills
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0proyavka-bridge\ps-engine\ps-engine.ps1" -Stop
