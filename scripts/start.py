"""Start interface and API together and open the local app (no Node.js needed)."""
import importlib.util
import json
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if not importlib.util.find_spec('uvicorn'):
    raise SystemExit('Install dependencies first: python -m pip install -r requirements.txt')


def open_when_ready():
    for _ in range(60):
        try:
            with urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=1) as response:
                if json.load(response).get('version') == '1.3.0':
                    webbrowser.open('http://localhost:8000')
                    return
        except OSError:
            time.sleep(.25)


if __name__ == '__main__':
    process = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', '8000'], cwd=ROOT)
    threading.Thread(target=open_when_ready, daemon=True).start()
    try:
        raise SystemExit(process.wait())
    except KeyboardInterrupt:
        process.terminate()
        process.wait()
