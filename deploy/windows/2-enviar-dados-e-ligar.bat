@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"
title ZipZap - 2. Enviar dados e ligar na nuvem
echo ==================================================
echo   ZIPZAP - PASSO 2: levar a sessao e os dados para a nuvem
echo ==================================================
echo.
echo IMPORTANTE: antes de continuar, FECHE a janela preta do bot aqui no PC.
echo (O bot nao pode ficar ligado no PC e na nuvem ao mesmo tempo.)
echo.
pause
:checar
tasklist /FI "IMAGENAME eq node.exe" | find /I "node.exe" >nul
if not errorlevel 1 (
  echo.
  echo ATENCAO: o bot ainda esta ligado no PC. Feche a janela preta do bot e aperte uma tecla.
  pause
  goto checar
)
echo OK, bot do PC desligado.
if not exist ip.txt (
  echo Rode primeiro o 1-preparar-nuvem.bat
  pause
  exit /b
)
set /p IP=<ip.txt

set "LISTA=auth mercadopago-token.txt"
for %%F in (licencas.json ranking.json grupos.json grupos-salvos.json interessados.json baralhos.json perfil-texto-aplicado.json) do (
  if exist "..\%%F" set "LISTA=!LISTA! %%F"
)
echo Empacotando: !LISTA!
tar -cf "%TEMP%\zipzap-dados.tar" -C .. !LISTA!
if errorlevel 1 (
  echo Nao consegui empacotar os arquivos.
  pause
  exit /b
)
echo Enviando para a nuvem...
scp -i chave.key "%TEMP%\zipzap-dados.tar" ubuntu@%IP%:~/zipzap-dados.tar
if errorlevel 1 (
  echo Nao consegui enviar. Confira a conexao e tente de novo.
  pause
  exit /b
)
del "%TEMP%\zipzap-dados.tar"
echo Ligando o bot na nuvem...
ssh -t -i chave.key ubuntu@%IP% "cd ~/zipzap && tar -xf ~/zipzap-dados.tar && rm ~/zipzap-dados.tar && bash deploy/ligar.sh"
echo.
echo Desativando o iniciar.bat do PC para ele nao ser aberto sem querer...
if exist "..\iniciar.bat" ren "..\iniciar.bat" "iniciar-no-PC.bat.desativado"
echo.
echo Pronto! O bot agora roda na nuvem. Para conferir depois: 3-ver-status.bat
echo (Para voltar a rodar no PC: renomeie iniciar-no-PC.bat.desativado para iniciar.bat)
pause
