@echo off
cd /d "%~dp0"
title FERRARI - Local Firestore Rules Tests

echo ==========================================
echo   FERRARI - Local Firestore Rules Tests
echo ==========================================
echo.
echo This runs against a LOCAL demo emulator only.
echo It does NOT publish rules or access live user data.
echo.

echo [1/2] Installing test dependencies...
call npm install
if errorlevel 1 goto failed

echo.
echo [2/2] Starting local Firestore emulator and tests...
call firebase emulators:exec --only firestore --project demo-ferrari-wallet-tests "npm test"
if errorlevel 1 goto failed

echo.
echo ==========================================
echo   TEST COMMAND FINISHED SUCCESSFULLY
echo ==========================================
echo Read the test results above.
pause
exit /b 0

:failed
echo.
echo ==========================================
echo   TESTS DID NOT COMPLETE
echo ==========================================
echo Copy the error text above and send it in ChatGPT.
pause
exit /b 1
