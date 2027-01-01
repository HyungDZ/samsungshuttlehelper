"""Serve the iPhone timetable UI. Only application files are served."""

from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "mobile_web"
EXTENSION = ROOT / "chrome_extension"
ASSETS = {
    "/": ("text/html", (WEB / "index.html",)),
    "/web.css": ("text/css", (WEB / "web.css",)),
    "/assets/mobile.css": ("text/css", (EXTENSION / "mobile.css",)),
    "/timetable.js": (
        "text/javascript",
        (EXTENSION / "shuttle_engine.js", EXTENSION / "feedback.js", EXTENSION / "mobile_model.js",
         EXTENSION / "favorites.js",
         EXTENSION / "voice_query.js", EXTENSION / "voice_panel.js", EXTENSION / "mobile.js", WEB / "web.js"),
    ),
}


class MobileHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        self.serve_asset(include_body=True)

    def do_HEAD(self) -> None:
        self.serve_asset(include_body=False)

    def serve_asset(self, *, include_body: bool) -> None:
        asset = ASSETS.get(self.path.partition("?")[0])
        if asset is None:
            self.send_error(404)
            return

        media_type, paths = asset
        try:
            payload = b"\n".join(path.read_bytes() for path in paths)
        except OSError:
            self.send_error(404)
            return

        self.send_response(200)
        self.send_header("Content-Type", f"{media_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; "
                         "style-src 'self' 'unsafe-inline'; connect-src 'self' https://formspree.io; "
                         "form-action 'none'; base-uri 'none'")
        self.end_headers()
        if include_body:
            self.wfile.write(payload)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--port", default=8765, type=int)
    args = parser.parse_args()

    with ThreadingHTTPServer((args.bind, args.port), MobileHandler) as server:
        host, port = server.server_address
        print(f"Samsung Shuttle Helper: http://{host}:{port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
