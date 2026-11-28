"""PROTOTYPE (throwaway): serve the layout C prototype of the live screen on this computer only.

Standard library only, nothing to install.
    python serve_prototype.py            # picks the first free port from 8080
    python serve_prototype.py --port 8090
Then open the printed address (add ?seek=24 to land in the tremor, &hold=1 to freeze the clock).
"""
import argparse
import functools
import http.server
import os
import socket
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

# Explicit types: on Windows the registry can map .js to text/plain, and browsers then refuse ES modules.
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".md": "text/plain; charset=utf-8",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the console quiet
        pass


def first_free_port(start):
    for port in range(start, start + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    sys.exit("No free port found between %d and %d" % (start, start + 19))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=8080)
    args = ap.parse_args()
    port = first_free_port(args.port)
    handler = functools.partial(Handler, directory=HERE)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    print("PROTOTYPE (layout C) running at http://127.0.0.1:%d/   (Ctrl+C stops it)" % port, flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
