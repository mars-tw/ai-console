@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "node_modules\electron\dist\electron.exe" goto missingElectron
if not exist "dist\index.html" goto missingBuild
set "AI_CONSOLE_PREVIEW=1"
set "ELECTRON_RUN_AS_NODE="
start "" "node_modules\electron\dist\electron.exe" . --connectivity
if errorlevel 1 goto launchError
popd
exit /b 0

:missingElectron
echo Electron is missing. Run npm ci and node node_modules\electron\install.js in this directory.
goto failed
:missingBuild
echo The preview build is missing. Run npm run build in this directory.
goto failed
:launchError
echo Unable to start the desktop preview.
:failed
popd
pause
exit /b 1
