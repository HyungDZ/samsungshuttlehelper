"""Korean speech search checks with synthetic timetables. No device or network is used."""

from pathlib import Path
import json
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "chrome_extension"
SCRIPTS = ("shuttle_engine.js", "map_motion.js", "feedback.js", "mobile_model.js", "voice_query.js", "voice_panel.js", "mobile.js")
BROWSERS = ("C:/Program Files/Google/Chrome/Application/chrome.exe",
            "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")


@pytest.mark.skipif(not shutil.which("node"), reason="Node is required")
@pytest.mark.parametrize("script", ["voice_query.js", "voice_acceptance.js", "voice_colloquial.js"])
def test_voice_query(script):
    result = subprocess.run(["node", str(ROOT / "tests" / script)], capture_output=True,
                            text=True, encoding="utf-8", timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr


def test_voice_scripts_load_before_the_mobile_panel():
    scripts = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))["content_scripts"][1]["js"]
    order = [scripts.index(name) for name in ("mobile_model.js", "voice_query.js", "voice_panel.js", "mobile.js")]
    assert order == sorted(order)


def test_voice_code_has_no_network_or_storage_access():
    for name in ("voice_query.js", "voice_panel.js"):
        source = (EXT / name).read_text(encoding="utf-8")
        assert not re.search(r"fetch\(|XMLHttpRequest|WebSocket|sendBeacon|sendMessage|localStorage|storage\.|https?://", source)


def test_microphone_and_accessibility_stay_in_separate_apps():
    uvis = (ROOT / "android_uvis" / "AndroidManifest.xml").read_text(encoding="utf-8")
    voice = (ROOT / "android_voice" / "AndroidManifest.xml").read_text(encoding="utf-8")
    assert "RECORD_AUDIO" in voice and "RECORD_AUDIO" not in uvis
    assert not re.search(r"ACCESSIBILITY|INTERNET|uvisgen", voice)


def test_voice_browser_flow(tmp_path):
    browser = shutil.which("chromium") or next((path for path in BROWSERS if Path(path).is_file()), None)
    if not browser:
        pytest.skip("Chromium is required for the offline browser flow")
    scripts = "\n".join((EXT / name).read_text(encoding="utf-8") for name in SCRIPTS)
    css = json.dumps((EXT / "mobile.css").read_text(encoding="utf-8"))
    harness = (ROOT / "tests" / "voice_browser.js").read_text(encoding="utf-8")
    page = tmp_path / "flow.html"
    page.write_text('<!doctype html><html lang="ko"><meta charset="utf-8"><body><script>'
                    '{const location = {hostname: "m.map.naver.com", href: "https://m.map.naver.com/"};\n'
                    f'{scripts}\nconst mobileCss = {css};\n{harness}\n}}</script></body></html>', encoding="utf-8")
    result = subprocess.run([
        browser, "--headless", "--disable-gpu", "--disable-background-networking", "--disable-component-update",
        "--disable-sync", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-first-run",
        "--no-default-browser-check", "--user-agent=Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile",
        "--window-size=520,820", "--virtual-time-budget=3000", f"--user-data-dir={tmp_path / 'profile'}",
        "--dump-dom", page.as_uri(),
    ], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
    status = re.search(r'<body[^>]*data-flow-result="([^"]*)"', result.stdout)
    assert status and status.group(1) == "passed", status.group(1) if status else result.stdout[-600:]
