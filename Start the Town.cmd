@echo off
rem Starts Rowjow City without a window and keeps it running. Also ends a pause.
rem Stop it in the Town under Settings, or with "Stop the Town.cmd". Its log is .rowjow\town.log
cd /d "%~dp0"
powershell -NoProfile -NonInteractive -Command "Start-Process -FilePath $env:ComSpec -ArgumentList '/d /c pnpm.cmd town' -WindowStyle Hidden"
