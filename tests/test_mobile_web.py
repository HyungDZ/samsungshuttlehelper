"""Tests of the standalone assets and regression cases for the shared sheet."""

from http.client import HTTPResponse
from io import BytesIO
from pathlib import Path
import shutil
import subprocess

import pytest

from src.serve_mobile import MobileHandler


ROOT = Path(__file__).resolve().parents[1]


def test_mobile_server_only_serves_the_web_ui():
    class Socket:
        def __init__(self, data):
            self.data = data
            self.written = bytearray()

        def makefile(self, *_args):
            return BytesIO(self.data)

        def sendall(self, data):
            self.written.extend(data)

    def request(method, path):
        incoming = Socket(f"{method} {path} HTTP/1.0\r\n\r\n".encode("ascii"))
        MobileHandler(incoming, ("127.0.0.1", 0), server=None)
        with HTTPResponse(Socket(incoming.written), method=method) as response:
            response.begin()
            return response.status, dict(response.getheaders()), response.read()

    status, headers, body = request("GET", "/")
    assert status == 200
    assert b'viewport-fit=cover' in body
    assert b'type="file"' in body
    assert "default-src 'none'" in headers["Content-Security-Policy"]
    assert "connect-src 'self' https://formspree.io" in headers["Content-Security-Policy"]
    assert request("GET", "/assets/mobile.css")[0] == 200
    assert request("HEAD", "/timetable.js")[2] == b""
    browser_scripts = request("GET", "/timetable.js")[2]
    assert b"startShuttleMobile" in browser_scripts and b"ShuttleFeedback" in browser_scripts
    for path in ("/data/shuttle_master.json", "/output/shuttle_master.json", "/.git/config",
                 "/assets/../data/shuttle_master.json", "/assets/%2e%2e/data/shuttle_master.json"):
        assert request("GET", path)[0] == 404
    assert request("POST", "/")[0] == 501


def test_sheet_swipe_tracks_pointer_and_resets_after_cancel():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is needed for the pointer regression test")
    subprocess.run([node, str(ROOT / "tests" / "sheet_swipe.js")], check=True, timeout=10)


def test_feedback_sends_only_category_and_comment_as_report_data():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is needed for the feedback delivery test")
    script = """
const assert = require("node:assert/strict");
require(process.argv[1]);
let requests = 0;
global.fetch = async (url, options) => {
    requests++;
    assert.equal(url, "https://formspree.io/f/xkjbjvol");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload, {
        subject: "[삼성셔틀헬퍼] 지도·노선 표시",
        category: "지도·노선 표시",
        message: "노선 이동이 늦어요.",
    });
    return { ok: true, json: async () => ({ ok: true, next: "/thanks" }) };
};
(async () => {
    const feedback = global.ShuttleFeedback;
    assert.equal(await feedback.deliver("잘못된 유형", "내용"), "invalid");
    assert.equal(await feedback.deliver("지도·노선 표시", "  "), "invalid");
    assert.equal(await feedback.deliver("지도·노선 표시", "A".repeat(1501)), "invalid");
    assert.equal(requests, 0);
    assert.equal(await feedback.deliver("지도·노선 표시", " 노선 이동이 늦어요. "), "sent");
    assert.equal(requests, 1);
    global.fetch = async () => ({ ok: false });
    assert.equal(await feedback.deliver("기타", "내용"), "failed");
    global.fetch = async () => ({ ok: true, json: async () => ({ ok: false }) });
    assert.equal(await feedback.deliver("기타", "내용"), "failed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    subprocess.run([node, "-e", script, str(ROOT / "chrome_extension" / "feedback.js")],
                   check=True, timeout=10)
