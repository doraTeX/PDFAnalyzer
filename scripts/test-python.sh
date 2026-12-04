#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python_bin=${PYTHON:-python3}
venv=${TEST_VENV:-.venv-tests}
if [[ ! -x "$venv/bin/python" ]]; then "$python_bin" -m venv "$venv"; fi
# Pure Python packages use the exact wheels distributed to the browser.
"$venv/bin/python" -m pip install --disable-pip-version-check vendor/python-wheels/*.whl
PYTHONPATH=. "$venv/bin/python" -m unittest discover -s tests/unit -v
