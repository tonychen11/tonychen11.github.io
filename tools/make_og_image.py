"""Rebuild assets/og-image.jpg, the 1200 x 630 picture shown when the site's link is shared.

Run it after anything on the landing page changes (the name, the keys, the list of songs):

    python tools/make_og_image.py

It serves the repo on a spare local port, photographs the landing page in headless
Chrome or Edge with the top-bar buttons hidden, and saves a JPEG. Needs Pillow.
"""
import functools
import http.server
import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "og-image.jpg"
PAGE = "_og_capture.html"
HIDE = (
    "<style>.console-controls,.console-hint,.freeplay-toggle{visibility:hidden}"
    ".concert-stage{padding-bottom:3.4rem}</style></head>"
)
BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]


def find_browser():
    for path in BROWSERS:
        if os.path.exists(path):
            return path
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    raise SystemExit("No Chrome or Edge found; add its path to BROWSERS in this script.")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    browser = find_browser()
    capture = ROOT / PAGE
    capture.write_text(
        (ROOT / "index.html").read_text(encoding="utf-8").replace("</head>", HIDE, 1),
        encoding="utf-8",
    )
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    work = Path(tempfile.mkdtemp(prefix="og-image-"))
    shot = work / "shot.png"
    proc = None
    try:
        proc = subprocess.Popen(
            [
                browser, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                "--force-device-scale-factor=1", "--window-size=1200,630",
                "--virtual-time-budget=6000", f"--user-data-dir={work / 'profile'}",
                f"--screenshot={shot}", f"http://127.0.0.1:{server.server_address[1]}/{PAGE}",
            ],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        # Headless Chrome on Windows can linger after saving the screenshot, so wait for the file, not the exit
        deadline = time.time() + 60
        while time.time() < deadline and not (shot.exists() and shot.stat().st_size > 0):
            time.sleep(0.5)
        time.sleep(1.5)
        if not shot.exists() or shot.stat().st_size == 0:
            raise SystemExit("The browser did not produce a screenshot.")
        Image.open(shot).convert("RGB").save(OUT, quality=88, optimize=True)
        print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")
    finally:
        if proc and proc.poll() is None:
            proc.kill()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                pass  # carry on with the clean-up regardless
        server.shutdown()
        capture.unlink(missing_ok=True)
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
