#!/bin/sh
set -eu
project_root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$project_root"
if [ ! -x .venv/bin/python ]; then
  printf '%s\n' 'Create the Python environment first; see README.md.' >&2
  exit 1
fi
exec .venv/bin/python serve.py "$@"
