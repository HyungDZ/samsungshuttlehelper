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
    assert request("GET", "/assets/mobile.css")[0] == 200
    assert request("HEAD", "/timetable.js")[2] == b""
    assert b"startShuttleMobile" in request("GET", "/timetable.js")[2]
    for path in ("/data/shuttle_master.json", "/output/shuttle_master.json", "/.git/config",
                 "/assets/../data/shuttle_master.json", "/assets/%2e%2e/data/shuttle_master.json"):
        assert request("GET", path)[0] == 404
    assert request("POST", "/")[0] == 501


def test_sheet_swipe_tracks_pointer_and_resets_after_cancel():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is needed for the pointer regression test")
    subprocess.run([node, str(ROOT / "tests" / "sheet_swipe.js")], check=True, timeout=10)
