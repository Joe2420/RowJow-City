@echo off
rem Stops Rowjow City until you open "Start the Town.cmd" or sign in to Windows again.
cd /d "%~dp0"
call pnpm.cmd town:stop
timeout /t 5
