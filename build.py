"""Build the React frontend using either global or checkout-local Node tools."""

import os
import shutil
import subprocess
from pathlib import Path


def main():
    root = Path(__file__).resolve().parent
    environment = os.environ.copy()
    environment["PATH"] = str(root / ".tools" / "node" / "bin") + os.pathsep + environment.get("PATH", "")
    npm = shutil.which("npm", path=environment["PATH"])
    if not npm:
        raise SystemExit("Install Node.js 22 or newer, then run this command again.")
    for command in ([npm, "run", "typecheck"], [npm, "run", "build"]):
        subprocess.run(command, cwd=root / "frontend", env=environment, check=True)


if __name__ == "__main__":
    main()
