"""Ellashop local server entry point.

Keeps `python app/server.py`, `import server`, desktop.py, update.py and windows/build.ps1 working.
Owns nothing: every responsibility lives in app/serverlib/; this file only forwards the public surface.
"""

from serverlib import *  # noqa: F401,F403
from serverlib.app import main  # noqa: F401

if __name__ == "__main__":
    main()
