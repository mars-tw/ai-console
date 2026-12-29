@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "ELECTRON_RUN_AS_NODE="
set "AI_CONSOLE_PREVIEW=1"
set "APP=release\v2\AI控制台-win32-x64\AI控制台.exe"
if not exist "%APP%" goto source
start "" "%APP%" --adventure
goto end

:source
if not exist "node_modules\electron\dist\electron.exe" goto missing
if not exist "dist\index.html" goto missing
start "" "node_modules\electron\dist\electron.exe" . --connectivity --adventure
goto end

:missing
echo Missing preview. Run npm ci and npm run build, then try again.
pause
popd
exit /b 1

:end
popd
exit /b 0
