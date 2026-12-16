@echo off
cd /d "%~dp0"

if not exist "node_modules\@radix-ui\react-popover" (
  echo Installing dependencies...
  call npm install
)

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:5173"
call npm start
