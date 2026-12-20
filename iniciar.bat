@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Bot de Jogos WhatsApp
set "PATH=%PATH%;%ProgramFiles%\nodejs"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instalando pelo winget, aguarde...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  set "PATH=%PATH%;%ProgramFiles%\nodejs"
)
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Nao foi possivel instalar o Node.js automaticamente.
  echo Instale manualmente em https://nodejs.org e abra este arquivo de novo.
  pause
  exit /b
)
echo Verificando dependencias do bot, aguarde...
call npm install --no-audit --no-fund
if not exist "node_modules\ffmpeg-static\ffmpeg.exe" call npm rebuild ffmpeg-static
echo.
:loop
echo Iniciando o bot...
node index.js
echo O bot parou. Reiniciando em 3 segundos... (feche esta janela para desligar)
timeout /t 3 /nobreak >nul
goto loop
