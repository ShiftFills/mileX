@echo off
rem Builds the production app for /milex/ and serves it at http://localhost:8081/milex/ with a plain static server,
rem as the real server does (no rewrite rules). The app uses hash routing (/milex/#/admin/dashboard), so a refresh
rem or a direct link only ever asks the server for /milex/ and opens the same screen.
rem
rem CHANGED: the server also passes /api/** on to the backend, as ng serve does. On localhost the app signs in and
rem renews its token through http://localhost:8081/api (src\environments\auth-api-url.ts), so the backend's refresh
rem cookie (HttpOnly, SameSite=Lax, Path=/api/user) belongs to this page's site and is kept. Straight to
rem http://13.204.86.56:81 it was another site's cookie: the browser dropped it, and every POST user/refresh answered
rem 401 "Refresh token is missing". MILEX_API_TARGET overrides the backend.
rem CHANGED: scripts\serve-milex.mjs (was "npx http-server ... --proxy"): it passes on only /api/** and /uploads/**,
rem never to itself. "http-server --proxy http://localhost:8081/milex/index.html?" sent the login back to itself
rem until the URL was 16 KB long (HTTP 431). To serve the last build again without rebuilding: npm run serve:milex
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
node scripts\serve-milex.mjs test-server %PORT%
