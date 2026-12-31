"""Serve one precompiled module on loopback, with an optional root redirect."""
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/index.wasm")
            self.end_headers()
        elif path == "/index.wasm":
            self.send_response(200)
            self.send_header("Content-Type", "application/wasm")
            self.send_header("Content-Length", str(len(self.server.module)))
            self.end_headers()
            self.wfile.write(self.server.module)
        else:
            self.send_response(404)
            self.end_headers()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8000), Site) as server:
        server.module = Path(sys.argv[1]).read_bytes()
        print("http://127.0.0.1:8000/index.wasm", flush=True)
        server.serve_forever()
