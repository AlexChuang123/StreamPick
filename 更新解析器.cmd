@echo off
cd /d "%~dp0"
"%~dp0tools\yt-dlp.exe" --ignore-config --no-plugin-dirs --update
pause
