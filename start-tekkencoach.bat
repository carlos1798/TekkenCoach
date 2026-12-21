@echo off
title TekkenCoach — Live Fair-Play AI Coach for Tekken 8
cd /d "%~dp0"
echo Starting TekkenCoach at http://127.0.0.1:4780 ...
start "" "http://127.0.0.1:4780"
node --import tsx server/index.ts
pause
