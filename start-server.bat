@echo off
rem Serves the browser port at http://localhost:8765/ (bound to 127.0.0.1 only)
cd /d "%~dp0"
if not exist "web\data\game.json" (
  echo web\data\game.json not found. Run the extractor first, see README.md:
  echo   python tools\extract_mfa.py "path\to\your\decompiled\game"
  pause
  goto :eof
)
start "" http://localhost:8765/
python "tools\serve.py" 8765
