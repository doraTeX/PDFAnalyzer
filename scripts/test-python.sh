#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python_bin=${PYTHON:-python3}
venv=${TEST_VENV:-.venv-tests}
if [[ ! -x "$venv/bin/python" ]]; then "$python_bin" -m venv "$venv"; fi
# Pure Python packages use the exact wheels distributed to the browser.
"$venv/bin/python" - <<'PYTHON'
import json
import subprocess
import sys
from pathlib import Path

assets = json.loads(Path("assets.lock.json").read_text())
wheels = [f"vendor/{asset['path']}" for asset in assets if asset["path"].startswith("python-wheels/")]
subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *wheels], check=True)
PYTHON
PYTHONPATH=. "$venv/bin/python" -m unittest discover -s tests/unit -v
