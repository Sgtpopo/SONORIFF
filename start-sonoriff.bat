@echo off
setlocal
title SONORIFF Launcher

set "ROOT_DIR=%~dp0"
set "BACKEND_DIR=%ROOT_DIR%backend"
set "FRONTEND_DIR=%ROOT_DIR%frontend"

echo ============================================
echo   Starting SONORIFF Studio
echo ============================================
echo.

if not exist "%BACKEND_DIR%\.venv\Scripts\python.exe" (
    echo [ERROR] Python virtual environment not found at:
    echo   %BACKEND_DIR%\.venv\Scripts\python.exe
    pause
    exit /b 1
)

if not exist "%FRONTEND_DIR%\node_modules" (
    echo [INFO] Installing frontend dependencies...
    pushd "%FRONTEND_DIR%"
    call npm install
    popd
)

echo [1/2] Launching SONORIFF Backend (http://127.0.0.1:8000)...
start "SONORIFF Backend" cmd /k "cd /d "%BACKEND_DIR%" && ".venv\Scripts\python.exe" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"

echo [2/2] Launching SONORIFF Frontend (http://localhost:3000)...
start "SONORIFF Frontend" cmd /k "cd /d "%FRONTEND_DIR%" && npm run dev"

echo Waiting for servers to initialize...
timeout /t 4 /nobreak >nul
start "" "http://localhost:3000"

echo.
echo SONORIFF is running! Close the Backend/Frontend windows to stop.
endlocal
