@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ZipZap - 1. Preparar a nuvem
echo ==================================================
echo   ZIPZAP - PASSO 1: instalar o bot na nuvem
echo ==================================================
echo.
if not exist "chave.key" (
  echo Nao achei o arquivo chave.key nesta pasta.
  echo Salve aqui a chave privada que a Oracle baixou e renomeie para chave.key
  pause
  exit /b
)
icacls "chave.key" /inheritance:r /grant:r "%USERNAME%:R" >nul

if exist ip.txt goto temip
set /p IP=Cole o IP PUBLICO da maquina da Oracle e aperte ENTER:
echo %IP%>ip.txt
:temip
set /p IP=<ip.txt
echo Maquina: %IP%
echo.
echo Enviando o instalador...
scp -i chave.key -o StrictHostKeyChecking=accept-new instalar.sh ubuntu@%IP%:~/instalar.sh
if errorlevel 1 (
  echo.
  echo Nao consegui conectar na maquina. Confira o IP no arquivo ip.txt e se a maquina esta ligada.
  pause
  exit /b
)
echo.
echo Instalando (demora uns 5 minutos). Quando pedir, siga as instrucoes na tela.
echo.
ssh -t -i chave.key ubuntu@%IP% "bash ~/instalar.sh"
echo.
echo Terminou o passo 1. Agora feche a janela preta do bot no PC e rode o 2-enviar-dados-e-ligar.bat
pause
