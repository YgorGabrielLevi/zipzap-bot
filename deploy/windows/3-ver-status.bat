@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ZipZap - Status na nuvem
set /p IP=<ip.txt
ssh -i chave.key ubuntu@%IP% "cd ~/zipzap; echo '----- STATUS -----'; cat status.txt; echo; echo '----- ERROS (ultimos) -----'; tail -n 10 erros.log 2>/dev/null; echo; echo '----- ATUALIZACOES -----'; tail -n 5 atualizacoes.log 2>/dev/null; echo; pm2 status"
pause
