@echo off
cd /d "%~dp0"
title Pizarron Soporte - Servidor

echo Iniciando navegador en http://localhost:8080/tablero ...
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --start-fullscreen --app=http://localhost:8080/tablero
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --start-fullscreen --app=http://localhost:8080/tablero
) else (
    start "" "http://localhost:8080/tablero"
)

:loop
echo [%date% %time%] Iniciando servidor Node.js...
node server.js
echo [%date% %time%] El servidor se detuvo. Reiniciando en 3 segundos...
timeout /t 3 /nobreak >nul
goto loop
