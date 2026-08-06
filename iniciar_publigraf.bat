@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (
  start "Publigraf servidor" /B py -3 server.py
) else (
  where python >nul 2>nul
  if errorlevel 1 (
    echo Python nao foi encontrado neste computador.
    echo Instale o Python 3 e marque a opcao "Add Python to PATH".
    pause
    exit /b 1
  )
  start "Publigraf servidor" /B python server.py
)

timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8000/orcamento-publigraf.html"
echo Publigraf iniciado. Mantenha esta janela aberta enquanto utilizar o sistema.
pause
