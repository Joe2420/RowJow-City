@echo off
rem Nightly studio practice (Windows Task Scheduler "Rowjow studio practice", daily 03:00).
rem Makes sure every local model server is up, then runs `pnpm studio:practice` once and appends
rem everything to videos\studio-practice\practice.log.
rem Remove the task with:  schtasks /Delete /TN "Rowjow studio practice" /F
setlocal
set ROOT=%~dp0..
set AI=C:\Users\joep0\AI
set LOGDIR=%ROOT%\videos\studio-practice
if not exist "%LOGDIR%" mkdir "%LOGDIR%"
set LOG=%LOGDIR%\practice.log
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0studio-practice-up.ps1" -Ai "%AI%" >> "%LOG%" 2>&1
if errorlevel 1 (
  echo %date% %time% servers did not come up, practice skipped >> "%LOG%"
  exit /b 1
)
echo ===== %date% %time% practice starts ===== >> "%LOG%"
cd /d "%ROOT%\apps\api"
call pnpm.cmd studio:practice >> "%LOG%" 2>&1
set RC=%errorlevel%
echo ===== %date% %time% practice ended (exit %RC%) ===== >> "%LOG%"
exit /b %RC%
