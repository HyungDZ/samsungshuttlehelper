"""Favorite stops, routes and places with synthetic timetables. No device or network is used."""

from pathlib import Path
import json
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "chrome_extension"
BROWSERS = ("C:/Program Files/Google/Chrome/Application/chrome.exe",
            "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")


def content_scripts():
    return json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))["content_scripts"][1]["js"]


@pytest.mark.skipif(not shutil.which("node"), reason="Node is required")
def test_favorites_storage_and_matching():
    result = subprocess.run(["node", str(ROOT / "tests" / "favorites.js")], capture_output=True,
                            text=True, encoding="utf-8", timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr


def test_favorites_stay_in_this_browser():
    source = (EXT / "favorites.js").read_text(encoding="utf-8")
    assert not re.search(r"fetch\(|XMLHttpRequest|WebSocket|sendBeacon|sendMessage|innerHTML|https?://", source)
    scripts = content_scripts()
    assert scripts.index("mobile_model.js") < scripts.index("favorites.js") < scripts.index("mobile.js")


@pytest.mark.parametrize("desktop", [False, True], ids=["mobile", "desktop"])
def test_favorites_browser_flow(tmp_path, desktop):
    browser = shutil.which("chromium") or next((path for path in BROWSERS if Path(path).is_file()), None)
    if not browser:
        pytest.skip("Chromium is required for the offline browser flow")
    names = [name for name in content_scripts() if name != "updates.js" and (desktop or name != "content.js")]
    sources = [(EXT / name).read_text(encoding="utf-8") for name in names]
    harness = (ROOT / "tests" / "favorites_browser.js").read_text(encoding="utf-8")
    sources.insert(-1 if desktop else len(sources), harness)  # The PC panel starts by itself, after the fake API exists.
    css = "".join(f"const {name} = {json.dumps((EXT / path).read_text(encoding='utf-8'))};\n"
                  for name, path in (("mobileCss", "mobile.css"), ("desktopCss", "styles.css")))
    page = tmp_path / "flow.html"
    page.write_text('<!doctype html><html lang="ko"><meta charset="utf-8"><body><script>'
                    '{const location = {hostname: "map.naver.com", href: "https://map.naver.com/"};\n'
                    f'const desktop = {json.dumps(desktop)};\n{css}' + "\n".join(sources)
                    + '\n}</script></body></html>', encoding="utf-8")
    agent = [] if desktop else ["--user-agent=Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile"]
    result = subprocess.run([
        browser, "--headless", "--disable-gpu", "--disable-background-networking", "--disable-component-update",
        "--disable-sync", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-first-run",
        "--no-default-browser-check", *agent, f"--window-size={'1280,900' if desktop else '520,820'}",
        "--virtual-time-budget=8000", f"--user-data-dir={tmp_path / 'profile'}", "--dump-dom", page.as_uri(),
    ], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
    status = re.search(r'<body[^>]*data-flow-result="([^"]*)"', result.stdout)
    assert status and status.group(1) == "passed", status.group(1) if status else result.stdout[-600:]
