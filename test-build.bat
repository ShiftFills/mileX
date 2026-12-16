@echo off
rem Builds the production app for /milex/ and serves it at http://localhost:8081/milex/ with a plain static server,
rem as the real server does (no rewrite rules). The app uses hash routing (/milex/#/admin/dashboard), so a refresh
rem or a direct link only ever asks the server for /milex/ and opens the same screen.
setlocal
cd /d "%~dp0"
set PORT=8081

rem Stop only the server already listening on this port ("taskkill /IM node.exe" would also stop ng serve).
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do taskkill /F /PID %%p >nul 2>&1

call npm run build:milex || exit /b 1

if exist test-server rmdir /s /q test-server
xcopy dist\MileX\browser test-server\milex\ /E /I /Y >nul || exit /b 1

echo.
echo Open http://localhost:%PORT%/milex/
npx http-server test-server -p %PORT% -c-1
