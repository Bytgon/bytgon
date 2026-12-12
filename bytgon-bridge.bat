@echo off
REM ============================================================
REM  Puente Local de Bytgon  ·  Windows  ·  doble clic
REM  Da a Bytgon el control de ESTE ordenador (no el VPS).
REM ============================================================
title Puente Local de Bytgon
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   [!] No encuentro Node.js en este equipo.
  echo       Instalalo una vez desde  https://nodejs.org  y vuelve a abrir esto.
  echo.
  pause
  exit /b 1
)

echo.
echo   Arrancando el Puente Local de Bytgon...
echo   Deja esta ventana ABIERTA mientras uses el control del PC.
echo   Para cerrarlo:  pulsa una tecla en esta ventana o cierrala.
echo.
node "%~dp0bytgon-bridge.cjs"

echo.
echo   El Puente se ha cerrado. Bytgon ya no puede tocar este PC.
pause
