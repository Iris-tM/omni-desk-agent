@echo off
chcp 65001 >nul
call conda activate desktop
cd /d "c:\Users\zdn01\Documents\Myproject\product\frontend"
npm start
