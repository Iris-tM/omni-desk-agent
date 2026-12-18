@echo off
chcp 65001 >nul
REM 请把下面的环境名改成你自己的 conda 环境名（需已执行 pip install -r backend\requirements.txt）
set CONDA_ENV=desktop
call conda activate %CONDA_ENV%
cd /d "%~dp0frontend"
npm start
