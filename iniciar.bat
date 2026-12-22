@echo off
cd /d "%~dp0"
title Pizarron Soporte - Servidor
if not exist node_modules call npm ci --ignore-scripts
start "" http://localhost:8080/tablero
:loop
echo [%date% %time%] Iniciando servidor...
node server.js
echo El servidor se detuvo. Reiniciando en 3 segundos...
timeout /t 3 /nobreak >nul
goto loop
