"""Launch the FastAPI API and built React frontend on a single local origin."""

import argparse
import os
import sys
from pathlib import Path


def main():
    root = Path(__file__).resolve().parent
    local_python = root / ".venv" / "bin" / "python"
    if local_python.exists() and Path(sys.executable).parent != local_python.parent:
        os.execv(str(local_python), [str(local_python), str(Path(__file__).resolve()), *sys.argv[1:]])
    parser = argparse.ArgumentParser(description="Run Resonance locally")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535")
    try:
        import uvicorn
    except ImportError:
        raise SystemExit("Install the backend dependencies first. See README.md.")
    if not (root / "frontend" / "dist" / "index.html").exists():
        raise SystemExit("Build the frontend first: python3 build.py")
    os.chdir(root)
    print("Open http://127.0.0.1:{}/".format(args.port), flush=True)
    # Access logs can include the short-lived OAuth code in the callback query.
    uvicorn.run("backend.main:app", host="127.0.0.1", port=args.port, access_log=False)


if __name__ == "__main__":
    main()
