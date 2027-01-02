"""Offline tests validating Chrome Extension (Manifest V3) & local map export compliance."""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "chrome_extension"


def test_manifest_v3_and_local_first():
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["manifest_version"] == 3
    assert "https://new.land.naver.com/*" in manifest["host_permissions"]
    assert "https://map.naver.com/*" in manifest["host_permissions"]
    assert "web_accessible_resources" not in manifest
    assert manifest["background"]["service_worker"] == "background.js"

    # Ensure zero external network API transmissions (fetch/XHR/sendBeacon to external hosts)
    for js_file in ["shuttle_engine.js", "content.js", "popup.js"]:
        src = (EXT / js_file).read_text(encoding="utf-8")
        assert not re.search(r"fetch\s*\(\s*['\"]https?://", src)
        assert "XMLHttpRequest" not in src
        assert "sendBeacon" not in src


def test_popup_mentions_naver_map_and_land():
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    matches = manifest["content_scripts"][0]["matches"]
    assert "https://map.naver.com/*" in matches
    assert "https://m.map.naver.com/*" in matches
    assert "https://new.land.naver.com/*" in matches
    assert "https://fin.land.naver.com/*" in matches
    assert "https://m.land.naver.com/*" in matches

    popup_html = (EXT / "popup.html").read_text(encoding="utf-8")
    assert "https://new.land.naver.com/complexes" in popup_html
    assert "https://map.naver.com/p" in popup_html

    content_js = (EXT / "content.js").read_text(encoding="utf-8")
    styles_css = (EXT / "styles.css").read_text(encoding="utf-8")
    assert "ssh-mobile-pill" in content_js
    assert "ssh-mobile-pill" in styles_css
    assert "ssh-mobile-open" in styles_css


def test_shuttle_engine_naver_url_parsing_and_builders():
    import shutil
    import subprocess

    node = shutil.which("node")
    if not node:
        return
    engine_path = (EXT / "shuttle_engine.js").as_posix()
    script = f"""
const fs = require('fs');
const vm = require('vm');
const ctx = {{ window: {{}}, globalThis: {{}}, URL, URLSearchParams, Math, Number }};
ctx.window = ctx;
vm.runInNewContext(fs.readFileSync({json.dumps(engine_path)}, 'utf8'), ctx);
const E = ctx.ShuttleEngine;

// 1. Naver Real Estate ms=
const c1 = E.parseCoordsFromNaverUrl('https://new.land.naver.com/complexes/12345?ms=36.815129,127.113894,16&a=APT');
if (!c1 || Math.abs(c1.lat - 36.815129) > 1e-5 || Math.abs(c1.lng - 127.113894) > 1e-5) throw new Error('ms parse failed');

// 2. Naver Map Mercator roundtrip
const mapUrl = E.buildNaverMapPinUrl(36.815129, 127.113894, 17);
const c2 = E.parseCoordsFromNaverUrl(mapUrl);
if (!c2 || Math.abs(c2.lat - 36.815129) > 1e-4 || Math.abs(c2.lng - 127.113894) > 1e-4) throw new Error('map roundtrip failed');

// 3. Naver Land URL builder roundtrip & zero company names
const landUrl = E.buildNaverLandUrl(36.815129, 127.113894, 16);
if (!landUrl.startsWith('https://new.land.naver.com/complexes?ms=36.815129,127.113894,16')) throw new Error('land builder failed');
const c3 = E.parseCoordsFromNaverUrl(landUrl);
if (!c3 || Math.abs(c3.lat - 36.815129) > 1e-5) throw new Error('land roundtrip failed');

// 4. Mobile Naver Land path & Mobile Naver Map query
const c4 = E.parseCoordsFromNaverUrl('https://m.land.naver.com/map/36.815129:127.113894:16/APT');
if (!c4 || Math.abs(c4.lat - 36.815129) > 1e-5) throw new Error('m.land parse failed');
const c5 = E.parseCoordsFromNaverUrl('https://m.map.naver.com/?lat=36.815129&lng=127.113894');
if (!c5 || Math.abs(c5.lat - 36.815129) > 1e-5) throw new Error('m.map parse failed');

// 5. Android Naver Map app intent & fin.land.naver.com Base62 center roundtrip
const appPin = E.buildNaverAppPinUrl(36.815129, 127.113894, 'Mozilla/5.0 (Linux; Android 14)');
if (!appPin.startsWith('intent://place?') || !appPin.includes('package=com.nhn.android.nmap')) throw new Error('android pin intent failed');
const appWalk = E.buildNaverAppWalkUrl(36.815, 127.113, 36.817, 127.115, 'Mozilla/5.0 (Linux; Android 14)');
if (!appWalk.startsWith('intent://route/walk?') || !appWalk.includes('scheme=nmap')) throw new Error('android walk intent failed');
const finLive = E.parseCoordsFromNaverUrl('https://fin.land.naver.com/map?tradeTypes=A1-B1&center=3zhF48-2AM354&zoom=14');
if (!finLive || Math.abs(finLive.lat - 37.566535) > 1e-4 || Math.abs(finLive.lng - 126.977969) > 1e-4) throw new Error('fin.land Base62 decode failed');
const mLand = E.buildMobileNaverLandUrl(36.815129, 127.113894, 15);
if (!mLand.startsWith('https://fin.land.naver.com/map?')) throw new Error('mobile land builder failed');
const mLandRt = E.parseCoordsFromNaverUrl(mLand);
if (!mLandRt || Math.abs(mLandRt.lat - 36.815129) > 1e-5 || Math.abs(mLandRt.lng - 127.113894) > 1e-5) throw new Error('fin.land roundtrip failed');

// 6. Local text landmark resolver (for m.map.naver.com/search?query=...)
const sdi = E.resolveCoordsFromText({{ stations: [] }}, '삼성sdi 천안');
if (!sdi || Math.abs(sdi.lat - 36.8342) > 0.01) throw new Error('text landmark resolve failed');

// 7. Web Mercator pixel projection for live map bus stop pins (512px GL zoom 15)
const pCenter = E.projectLatLngToPixel(36.8342, 127.1275, 36.8342, 127.1275, 15, 512, 360, 600);
if (Math.abs(pCenter.x - 180) > 0.01 || Math.abs(pCenter.y - 300) > 0.01) throw new Error('center projection failed');
// ~100m East at lat 36.8342 => ~52.3 CSS px at 512px zoom 15
const pEast = E.projectLatLngToPixel(36.8342, 127.1275 + 0.001122, 36.8342, 127.1275, 15, 512, 360, 600);
if (Math.abs((pEast.x - 180) - 52.3) > 1.5) throw new Error('scale projection failed: ' + (pEast.x - 180));

console.log('ENGINE_OK');
"""
    res = subprocess.run([node, "-e", script], capture_output=True, text=True, check=True)
    assert "ENGINE_OK" in res.stdout


def test_stop_detail_never_shows_raw_coordinates():
    for name in ("mobile.js", "content.js"):
        assert "위도" not in (EXT / name).read_text(encoding="utf-8"), name


def test_naver_camera_reads_raster_and_vector_renderers():
    import shutil
    import subprocess

    node = shutil.which("node")
    if not node:
        return
    subprocess.run([node, str(ROOT / "tests" / "naver_camera.js"), str(EXT / "naver_camera.js")], check=True)


def test_export_local_map_heuristics_and_local_first(tmp_path):
    from src.export_map import export_local_map

    master_path = tmp_path / "shuttle_master.json"
    master_path.write_text(json.dumps({"meta": {}, "stations": [], "routes": []}), encoding="utf-8")
    out_html = tmp_path / "shuttle_map_test.html"
    export_local_map(master_path, out_html)
    html = out_html.read_text(encoding="utf-8")

    # Local-first: no external API data upload
    assert not re.search(r"fetch\s*\(\s*['\"]https?://", html)
    assert "XMLHttpRequest" not in html
    assert "sendBeacon" not in html
    # Consistent in-app error feedback (no blocking alert())
    assert "alert(" not in html
    # Key heuristic & Naver 2-way integration elements present
    for marker_id in [
        'id="visibleCountText"',
        'id="resetFiltersBtn"',
        'id="clearSearchBtn"',
        'id="fitAllBtn"',
        'id="helpModal"',
        'id="toast"',
        'id="sheetHandle"',
        "naverLandUrl(",
        "parseNaverUrlOrCoords(",
        "https://new.land.naver.com/complexes",
    ]:
        assert marker_id in html
    # Master JSON injected properly
    assert "__MASTER_JSON__" not in html
    assert "com.nhn.android.nmap" in html
    assert "https://fin.land.naver.com/map?" in html

    # Extension ZIP packaging works cleanly
    import zipfile
    from src.export_map import package_extension_zip

    ext_dir = tmp_path / "chrome_extension"
    shutil.copytree(EXT, ext_dir, ignore=shutil.ignore_patterns("data"))
    packaged_data = ext_dir / "data"
    packaged_data.mkdir()
    mobile = {"routes": [{"name": "정류장 </script> \"A\""}]}
    data = {"mobile_commute": mobile, "routes": [{"name": "desktop-only"}],
            "service_day_notices": {"test": "운행일 안내"}}
    (packaged_data / master_path.name).write_text(json.dumps(data), encoding="utf-8")
    out_zip = tmp_path / "ext.zip"
    package_extension_zip(ext_dir=ext_dir, out_zip=out_zip)
    with zipfile.ZipFile(out_zip) as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "content.js" in names
        assert "shuttle_engine.js" in names
        assert "data/shuttle_master.json" in names
        script = zf.read("mobile.js").decode("utf-8")
        assert "/* MOBILE_BUNDLE */" not in script
        assert json.dumps((EXT / "mobile.css").read_text(encoding="utf-8"), ensure_ascii=False) in script
        embedded, _ = json.JSONDecoder().raw_decode(script.split("read: () => JSON.parse(", 1)[1])
        assert json.loads(embedded) == {"mobile_commute": mobile, "service_day_notices": data["service_day_notices"]}
        assert "</script>" not in script and "desktop-only" not in script
        assert json.loads(zf.read("data/shuttle_master.json")) == data
        assert "운행일 안내" not in zf.read("naver_camera.js").decode("utf-8")
        assert ".gitkeep" not in names
