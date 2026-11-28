"""StrideSense AI dashboard: the one-command local server (standard library only, Python 3.11+).

    python serve.py --demo      the simulated demo (always badged SIMULATED)

It serves the two screens on this computer only, and either plays the simulated demo or passes /api
requests through to the teammate's backend. It never switches to made-up data by itself.
"""
import argparse
import http.client
import http.server
import json
import math
import os
import re
import socket
import socketserver
import sys
import threading
import time
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
CONTRACT_VERSION = "1.1"  # 1.1 added the optional marked_freeze to /api/live
FS = 64          # samples per second, as the ESP32 streams
STEP_S = 0.5     # one score every 0.5 s
WINDOW_N = 128   # the 2 s window the score is computed on
LOOP_S = 60.0    # the demo script repeats every 60 s
HISTORY_STEPS = 80  # score steps kept (40 s): the 10 s on screen plus a margin
MAX_BODY = 64 * 1024
PROXY_TIMEOUT_S = 2.5  # how long to wait for the teammate's backend
MODES = ("demo", "backend")

# ---------------------------------------------------------------------------------------------
# Simulated demo: a deterministic, repeating 60 s script. Every sample is a pure function of its
# index, so any moment can be reproduced. Ported from the team's live-layout prototype (sim.js).
# ---------------------------------------------------------------------------------------------
SCENES = (
    ("walk", 0.0, 18.0), ("tremor", 18.0, 27.0), ("walk", 27.0, 38.0), ("stand", 38.0, 46.0),
    ("walk", 46.0, 52.0), ("shuffle", 52.0, 54.5), ("walk", 54.5, 60.0),
)
_MASK = 0xFFFFFFFF


def _hash(i):
    """Same 32-bit integer hash as the prototype: the same noise for the same sample, always."""
    x = i & _MASK
    x = ((x ^ (x >> 16)) * 0x7FEB352D) & _MASK
    x = ((x ^ (x >> 15)) * 0x846CA68B) & _MASK
    x ^= x >> 16
    return x / 4294967296.0


def _gauss(i, ch):
    u1 = _hash(i * 7 + ch * 1000003 + 1) or 1e-9
    u2 = _hash(i * 13 + ch * 7919 + 2)
    return math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * u2)


def _smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def _scene_weights(tl):
    """How much of each scene is active at loop time tl (soft 0.8 s hand-over between scenes)."""
    w = {"walk": 0.0, "stand": 0.0, "tremor": 0.0, "shuffle": 0.0}
    for kind, start, end in SCENES:
        w[kind] += _smooth(start - 0.4, start + 0.4, tl) - _smooth(end - 0.4, end + 0.4, tl)
    total = w["walk"] + w["stand"] + w["tremor"] + w["shuffle"] or 1.0
    return {k: v / total for k, v in w.items()}


def sample_at(i):
    """Sample number i of the script: (ax, ay, az) in g and (gx, gy, gz) in degrees per second."""
    ts = i / FS
    w = _scene_weights(ts % LOOP_S)
    ax = ay = az = gx = gy = gz = 0.0
    if w["walk"] > 0.001:  # walking: about 110 steps a minute, with heel-strike impacts
        f = 0.92
        om = 2 * math.pi * f
        th = 0.42 * math.sin(om * ts)
        k = math.floor((ts - 0.12) * f)
        dt = ts - 0.12 - k / f
        k2 = math.floor((ts - 0.12 - 0.5 / f) * f)
        dt2 = ts - 0.12 - 0.5 / f - k2 / f
        imp = math.exp(-dt / 0.035) * math.cos(2 * math.pi * 11 * dt)
        imp2 = math.exp(-dt2 / 0.04) * math.cos(2 * math.pi * 9 * dt2)
        ww = w["walk"]
        ax += ww * (math.sin(th) + 0.5 * math.sin(om * ts + 1.2) + 0.22 * math.sin(2 * om * ts + 0.4) + 0.6 * imp)
        ay += ww * (math.cos(th) + 0.36 * math.sin(2 * om * ts + 0.9) + 2.1 * imp + 0.7 * imp2)
        az += ww * (0.05 * math.sin(om * ts + 2.0))
        gx += ww * 25 * math.sin(om * ts + 1.0)
        gy += ww * 18 * math.sin(2 * om * ts)
        gz += ww * (260 * math.sin(om * ts - 0.3) + 60 * math.sin(2 * om * ts + 0.8))
    if w["stand"] > 0.001:  # standing still: nearly flat
        ws = w["stand"]
        ax += ws * (0.02 + 0.006 * math.sin(2 * math.pi * 0.25 * ts))
        ay += ws * 0.9997
        az += ws * 0.01
    if w["tremor"] > 0.001:  # freeze-like trembling in place, about 5 Hz
        wt = 2 * math.pi * 5.3
        amp = 0.11 * (1 + 0.35 * math.sin(2 * math.pi * 0.35 * ts))
        sway = 2 * math.pi * 0.8
        wtr = w["tremor"]
        ax += wtr * (0.03 + 0.7 * amp * math.sin(wt * ts + 1.6) + 0.03 * math.sin(sway * ts + 0.3))
        ay += wtr * (1.0 + amp * math.sin(wt * ts) + 0.02 * math.sin(2 * wt * ts + 0.7) + 0.04 * math.sin(sway * ts))
        az += wtr * (0.02 + 0.3 * amp * math.sin(wt * ts + 0.4))
        gx += wtr * 8 * math.sin(wt * ts)
        gy += wtr * 10 * math.sin(wt * ts + 0.5)
        gz += wtr * 35 * math.sin(wt * ts + 1.0)
    if w["shuffle"] > 0.001:  # hesitant start: a weak 3.6 Hz shuffle and slow rocking
        wsh = 2 * math.pi * 3.6
        wr = 2 * math.pi * 1.4
        wsf = w["shuffle"]
        ax += wsf * (0.03 + 0.05 * math.sin(wr * ts) + 0.06 * math.sin(wsh * ts + 0.5))
        ay += wsf * (1.0 + 0.05 * math.sin(wr * ts + 1.0) + 0.08 * math.sin(wsh * ts))
        az += wsf * 0.02
        gz += wsf * (60 * math.sin(wr * ts) + 25 * math.sin(wsh * ts))
    n_acc = 0.006 * w["stand"] + 0.012 * (w["tremor"] + w["shuffle"]) + 0.02 * w["walk"]
    n_gyr = 0.4 * w["stand"] + 0.9 * (w["tremor"] + w["shuffle"]) + 1.2 * w["walk"]
    ax += n_acc * _gauss(i, 1)
    ay += n_acc * _gauss(i, 2)
    az += n_acc * _gauss(i, 3)
    gx += n_gyr * _gauss(i, 4)
    gy += n_gyr * _gauss(i, 5)
    gz += n_gyr * _gauss(i, 6)
    return ax, ay, az, gx, gy, gz


_HANN = [0.5 - 0.5 * math.cos(2 * math.pi * n / (WINDOW_N - 1)) for n in range(WINDOW_N)]
_SUMW2 = sum(h * h for h in _HANN)
_COS = [[math.cos(2 * math.pi * k * n / WINDOW_N) for n in range(WINDOW_N)] for k in range(30)]
_SIN = [[math.sin(2 * math.pi * k * n / WINDOW_N) for n in range(WINDOW_N)] for k in range(30)]


def band_features(mag):
    """Band powers of a 2 s window of acceleration magnitude (0.5 Hz bins): walk 0.5-3 Hz,
    freeze 3-8 Hz, fast 8-15 Hz, and the freeze index (freeze / walk)."""
    mean = sum(mag) / WINDOW_N
    v = [(m - mean) * h for m, h in zip(mag, _HANN)]
    power = [0.0] * 30
    for k in range(1, 30):
        re_ = sum(a * c for a, c in zip(v, _COS[k]))
        im = sum(a * s for a, s in zip(v, _SIN[k]))
        power[k] = 2 * (re_ * re_ + im * im) / (WINDOW_N * _SUMW2)
    walk, freeze, fast = sum(power[1:6]), sum(power[6:16]), sum(power[16:30])
    return walk, freeze, fast, (freeze + 1e-9) / (walk + 1e-9)


def stand_in_score(walk, freeze, freeze_index):
    """The demo's STAND-IN score (not the trained model), 0 to 0.97: the freeze index through a
    logistic curve, gated to zero when the movement is as quiet as standing still."""
    gate = _smooth(2e-4, 1.5e-3, walk + freeze)
    z = 1.2 * (math.log(freeze_index) - math.log(1.5))
    return 0.97 * gate / (1 + math.exp(-z))


def _sig(x):
    return float("%.6g" % x)


def config_problem(change):
    """Why a POST /api/config body breaks the contract, or None if it is fine."""
    if not isinstance(change, dict) or not change:
        return "send threshold, cue_enabled or both"
    for key in change:
        if key not in ("threshold", "cue_enabled"):
            return "%s is not part of the contract" % key
    if "threshold" in change:
        value = change["threshold"]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
            return "threshold should be a number from 0 to 1"
    if "cue_enabled" in change and not isinstance(change["cue_enabled"], bool):
        return "cue_enabled should be true or false"
    return None


class DemoBackend:
    """Plays the backend's role with the scripted walk (SPEC.md, "Simulated demo"). Like a real
    backend it owns the cue rule and remembers what the cue did at every step."""

    def __init__(self, clock=time.monotonic, start=0.0, hold=False):
        self._clock = clock
        self._start = float(start)
        self._hold = hold
        self._t0 = None
        self._lock = threading.Lock()
        self.threshold = 0.5
        self.cue_enabled = True
        self._samples = {}   # sample index -> (ax, ay, az, gx, gy, gz, magnitude)
        self._raw = {}       # step -> (unsmoothed score, band features)
        self._steps = {}     # step -> (score, cue as applied at that step)
        self._next = None    # next step to process
        self._above = self._below = 0
        self._rule_on = False

    def _sample(self, i):
        row = self._samples.get(i)
        if row is None:
            ax, ay, az, gx, gy, gz = sample_at(i)
            row = self._samples[i] = (ax, ay, az, gx, gy, gz, math.sqrt(ax * ax + ay * ay + az * az))
        return row

    def _raw_step(self, s):
        hit = self._raw.get(s)
        if hit is None:
            last = int(round(s * STEP_S * FS))
            feats = band_features([self._sample(i)[6] for i in range(last - WINDOW_N + 1, last + 1)])
            hit = self._raw[s] = (stand_in_score(feats[0], feats[1], feats[3]), feats)
        return hit

    def _score(self, s):
        """Smoothed stand-in score of step s: the same 15-step running average the prototype used."""
        ema = self._raw_step(s - 14)[0]
        for k in range(s - 13, s + 1):
            ema = 0.6 * self._raw_step(k)[0] + 0.4 * ema
        return ema

    def _advance(self, now):
        """Score every step up to now, in order, applying the cue rule with the settings of the moment."""
        last = math.floor(now / STEP_S + 1e-9)
        if self._next is None or last - self._next > HISTORY_STEPS:
            self._next = last - HISTORY_STEPS  # first request, or after a long pause: start fresh
            self._above = self._below = 0
            self._rule_on = False
            self._steps.clear()
        while self._next <= last:
            s = self._next
            score = self._score(s)
            if score >= self.threshold:
                self._above, self._below = self._above + 1, 0
            else:
                self._above, self._below = 0, self._below + 1
            if not self._rule_on and self._above >= 2:
                self._rule_on = True
            elif self._rule_on and self._below >= 2:
                self._rule_on = False
            self._steps[s] = (score, self.cue_enabled and self._rule_on)
            self._next += 1
        oldest = last - HISTORY_STEPS
        if len(self._steps) > HISTORY_STEPS + 40:
            self._steps = {k: v for k, v in self._steps.items() if k >= oldest}
            self._raw = {k: v for k, v in self._raw.items() if k >= oldest - 15}
            first_sample = int((oldest - 15) * STEP_S * FS) - WINDOW_N
            self._samples = {k: v for k, v in self._samples.items() if k >= first_sample}
        return last

    def restart(self):
        """Start the script again at its start offset (when the screen switches back to the demo)."""
        with self._lock:
            self._t0 = None
            self._next = None
            self._steps.clear()

    def _now(self):
        """Script time in seconds. The script starts at the first request after demo mode begins."""
        c = self._clock()
        if self._t0 is None:
            self._t0 = c
        return self._start if self._hold else self._start + (c - self._t0)

    def status(self):
        with self._lock:
            now = self._now()
            return {
                "contract_version": CONTRACT_VERSION,
                "source": "simulated",
                "connected": True,
                "sample_rate_hz": 64.0,
                "model": {"name": "Freeze-index stand-in (demo)", "loaded": True, "stand_in": True},
                "threshold": self.threshold,
                "cue_enabled": self.cue_enabled,
                "server_time": round(now, 4),
            }

    def configure(self, change):
        """POST /api/config. Steps already scored keep the settings they had; the change applies from
        the next step. Returns (HTTP code, answer)."""
        problem = config_problem(change)
        if problem:
            return 422, {"detail": problem}
        with self._lock:
            self._advance(self._now())
            if "threshold" in change:
                self.threshold = float(change["threshold"])
            if "cue_enabled" in change:
                self.cue_enabled = change["cue_enabled"]
        return 200, self.status()

    def live(self, seconds=10.0):
        with self._lock:
            now = self._now()
            s_end = self._advance(now)
            i_end = math.floor(now * FS + 1e-9)
            n = int(round(seconds * FS))
            index = range(i_end - n + 1, i_end + 1)
            rows = [self._sample(i) for i in index]
            samples = {"t": [i / FS for i in index]}
            for c, key in enumerate(("ax", "ay", "az", "gx", "gy", "gz")):
                digits = 4 if c < 3 else 2
                samples[key] = [round(row[c], digits) for row in rows]
            n_steps = int(round(seconds / STEP_S))
            scores = []
            for s in range(s_end - n_steps + 1, s_end + 1):
                score, cue = self._steps[s]
                scores.append({"t": s * STEP_S, "score": round(score, 4), "cue": cue})
            walk, freeze, fast, fi = self._raw_step(s_end)[1]
            return {
                "server_time": round(now, 4),
                "samples": samples,
                "scores": scores,
                "features": {"band_power": {"walk": _sig(walk), "freeze": _sig(freeze), "fast": _sig(fast)},
                             "freeze_index": _sig(fi)},
                "marked_freeze": tremor_marks(samples["t"][0], samples["t"][-1]),
            }


def tremor_marks(first, last):
    """The script's freeze-like tremor scenes between two sample times (contract 1.1, marked_freeze)."""
    marks = []
    for loop in range(math.floor(first / LOOP_S), math.floor(last / LOOP_S) + 1):
        for kind, start, end in SCENES:
            a, b = max(loop * LOOP_S + start, first), min(loop * LOOP_S + end, last)
            if kind == "tremor" and a < b:
                marks.append({"start": a, "end": b})
    return marks


# ---------------------------------------------------------------------------------------------
# Static files: only the dashboard's own pages, code and schemas, with explicit types (Windows can
# otherwise serve .js as text/plain, which browsers refuse to run as a module).
# ---------------------------------------------------------------------------------------------
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
}
PAGES = {"/": "index.html", "/index.html": "index.html", "/evaluation.html": "evaluation.html"}
STATIC_DIRS = ("css", "js", "vendor", "contract/schemas", "contract/examples")
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")


def _inside(path, folder):
    folder = os.path.realpath(folder)
    return os.path.commonpath([os.path.realpath(path), folder]) == folder


# Results files: only plain *.json names straight inside the one folder the server was given.
SAMPLE_RESULTS = os.path.join(HERE, "contract", "sample-results")
DEFAULT_RESULTS = os.path.normpath(os.path.join(HERE, "..", "results"))
RESULT_NAME = re.compile(r"^[A-Za-z0-9_-]+\.json$")


def results_file(folder, url_path):
    name = urllib.parse.unquote(url_path[len("/results/"):])
    if not RESULT_NAME.match(name):
        return None
    full = os.path.join(folder, name)
    if not _inside(full, folder) or not os.path.isfile(full):
        return None
    return full


def static_file(url_path):
    """The dashboard file a URL path names, or None. Refuses anything outside the allowed folders."""
    path = urllib.parse.unquote(url_path)
    if path in PAGES:
        return os.path.join(HERE, PAGES[path])
    if "\\" in path or "\x00" in path or ":" in path:
        return None
    parts = path.lstrip("/").split("/")
    if any(p in ("", ".", "..") or p.startswith(".") for p in parts):
        return None
    rel = "/".join(parts)
    folder = next((d for d in STATIC_DIRS if rel.startswith(d + "/")), None)
    if folder is None or os.path.splitext(rel)[1].lower() not in TYPES:
        return None
    full = os.path.join(HERE, *parts)
    if not _inside(full, os.path.join(HERE, *folder.split("/"))) or not os.path.isfile(full):
        return None
    return full


class DashboardServer(http.server.ThreadingHTTPServer):
    # On Windows, address reuse lets a second server bind a port that is already in use.
    allow_reuse_address = False
    daemon_threads = True

    def __init__(self, address, mode, demo, backend, results_dir):
        self.mode = mode
        self.demo = demo
        self.results_dir = results_dir
        self.backend = backend  # the one address /api requests are passed to in backend mode
        target = urllib.parse.urlsplit(backend)
        if target.scheme != "http" or not target.hostname:
            raise ValueError("the backend address must look like http://127.0.0.1:8000")
        self.backend_host, self.backend_port = target.hostname, target.port or 80
        super().__init__(address, Handler)

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        socketserver.TCPServer.server_bind(self)  # skips HTTPServer's slow host-name lookup
        self.server_name, self.server_port = self.server_address[:2]


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "StrideSense"
    sys_version = ""

    def log_message(self, fmt, *args):  # keep the console quiet
        pass

    LOCAL_NAMES = ("127.0.0.1", "localhost")

    def _from_this_computer(self):
        """Refuse requests addressed to another host name: a web page that points its own name at
        this computer (DNS rebinding) must not be able to read or change anything."""
        host = self.headers.get("Host")
        if host is None:
            return True
        return urllib.parse.urlsplit("//" + host).hostname in self.LOCAL_NAMES

    def _same_origin(self):
        """A change may only come from the dashboard's own pages (no Origin header: not a browser)."""
        origin = self.headers.get("Origin")
        if origin is None:
            return True
        parsed = urllib.parse.urlsplit(origin)
        return parsed.scheme == "http" and parsed.hostname in self.LOCAL_NAMES and parsed.port == self.server.server_address[1]

    def do_GET(self):
        if not self._from_this_computer():
            return self._send_json(403, {"error": "forbidden"})
        url = urllib.parse.urlsplit(self.path)
        if url.path.startswith("/api/") and self.server.mode == "backend":
            return self._proxy(url)
        if url.path == "/api/status" and self.server.mode == "demo":
            return self._send_json(200, self.server.demo.status())
        if url.path == "/api/live" and self.server.mode == "demo":
            try:
                seconds = float(urllib.parse.parse_qs(url.query).get("seconds", ["10"])[0])
            except ValueError:
                seconds = -1.0
            if not 1 <= seconds <= 30:  # also refuses nan
                return self._send_json(400, {"detail": "seconds should be a number from 1 to 30"})
            return self._send_json(200, self.server.demo.live(seconds))
        if url.path == "/local/mode":
            return self._send_json(200, {"mode": self.server.mode})
        if url.path.startswith("/results/"):
            found = results_file(self.server.results_dir, url.path)
            if found is None:
                return self._send_json(404, {"error": "not_found"})
            with open(found, "rb") as fh:
                return self._send(200, fh.read(), TYPES[".json"])
        full = static_file(url.path)
        if full is None:
            return self._send_json(404, {"error": "not_found"})
        with open(full, "rb") as fh:
            body = fh.read()
        content_type = TYPES[os.path.splitext(full)[1].lower()]
        extra = {"Content-Security-Policy": CSP} if content_type.startswith("text/html") else {}
        return self._send(200, body, content_type, extra)

    def do_POST(self):
        if not self._from_this_computer() or not self._same_origin():
            return self._send_json(403, {"error": "forbidden"})
        url = urllib.parse.urlsplit(self.path)
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return self._send_json(400, {"detail": "bad Content-Length"})
        if length > MAX_BODY:
            return self._send_json(413, {"detail": "the body is too large"})
        raw = self.rfile.read(length) if length > 0 else b""
        # JSON only: a plain form or text post from another website is refused before anything happens.
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            return self._send_json(415, {"detail": "send the body as application/json"})
        if url.path.startswith("/api/") and self.server.mode == "backend":
            return self._proxy(url, raw)
        try:
            body = json.loads(raw)
        except ValueError:
            return self._send_json(400, {"detail": "the body is not valid JSON"})
        if url.path == "/api/config" and self.server.mode == "demo":
            return self._send_json(*self.server.demo.configure(body))
        if url.path == "/local/mode":
            mode = body.get("mode") if isinstance(body, dict) else None
            if mode not in MODES:
                return self._send_json(422, {"detail": "mode should be demo or backend"})
            if mode == "demo" and self.server.mode != "demo":
                self.server.demo.restart()
            self.server.mode = mode
            return self._send_json(200, {"mode": mode})
        return self._send_json(404, {"error": "not_found"})

    def _proxy(self, url, body=None):
        """Pass one /api request to the backend and its answer back unchanged. If the backend does not
        answer, say so explicitly (502 backend_unreachable); never answer with the demo instead."""
        target = url.path + ("?" + url.query if url.query else "")
        conn = http.client.HTTPConnection(self.server.backend_host, self.server.backend_port, timeout=PROXY_TIMEOUT_S)
        try:
            headers = {"Accept": "application/json"}
            if body is not None:
                headers["Content-Type"] = "application/json"
            conn.request(self.command, target, body=body, headers=headers)
            resp = conn.getresponse()
            data = resp.read()
            return self._send(resp.status, data, resp.getheader("Content-Type") or "application/octet-stream")
        except (OSError, http.client.HTTPException) as err:
            reason = "timed out" if isinstance(err, TimeoutError) else (err.strerror or err.__class__.__name__) if isinstance(err, OSError) else err.__class__.__name__
            return self._send_json(502, {"error": "backend_unreachable",
                                         "message": "The backend at %s did not answer (%s)." % (self.server.backend, reason)})
        finally:
            conn.close()

    def _send_json(self, code, obj):
        self._send(code, json.dumps(obj, allow_nan=False).encode("utf-8"), "application/json; charset=utf-8")

    def _send(self, code, body, content_type, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)


def build_server(port=8080, mode="backend", backend="http://127.0.0.1:8000", results_dir=DEFAULT_RESULTS,
                 demo_start=0.0, demo_hold=False, clock=time.monotonic, tries=1):
    """A server bound to this computer only, on the first free port from `port` (0 = any free port)."""
    demo = DemoBackend(clock=clock, start=demo_start, hold=demo_hold)
    target = urllib.parse.urlsplit(backend)
    backend_port = target.port if target.hostname in Handler.LOCAL_NAMES else None
    error = None
    for candidate in range(port, port + tries) if port else [0] * max(tries, 3):
        if candidate and candidate == backend_port:
            continue  # leave the backend's port free for the backend
        try:
            server = DashboardServer(("127.0.0.1", candidate), mode, demo, backend, results_dir)
        except OSError as err:
            error = err
            continue
        if server.server_address[1] != backend_port:
            return server
        server.server_close()  # the system handed out the backend's port: try another one
    raise OSError("no free port between %d and %d" % (port, port + tries - 1)) from error


def main(argv=None):
    ap = argparse.ArgumentParser(prog="serve.py", description="StrideSense AI dashboard, on this computer only.")
    ap.add_argument("--demo", action="store_true", help="start with the simulated demo (badged SIMULATED)")
    ap.add_argument("--backend", default="http://127.0.0.1:8000", metavar="URL",
                    help="the teammate's backend that /api requests are passed to (default %(default)s)")
    ap.add_argument("--results", metavar="FOLDER", default=None,
                    help="folder with evaluation.json and crossdevice.json (default: the results folder next to this one)")
    ap.add_argument("--sample-results", action="store_true",
                    help="show the bundled SAMPLE results instead (the screen marks them SAMPLE DATA)")
    ap.add_argument("--port", type=int, default=8080, help="first port to try; the next free one is used if it is busy")
    ap.add_argument("--demo-start", type=float, default=0.0, metavar="SECONDS",
                    help="start the 60 s demo script at this second, for example 15 to reach the tremor quickly")
    ap.add_argument("--demo-hold", action="store_true", help="freeze the demo clock (for screenshots)")
    args = ap.parse_args(argv)
    results_dir = SAMPLE_RESULTS if args.sample_results else (args.results or DEFAULT_RESULTS)
    try:
        server = build_server(port=args.port, mode="demo" if args.demo else "backend", backend=args.backend,
                              results_dir=results_dir, demo_start=args.demo_start, demo_hold=args.demo_hold, tries=20)
    except (OSError, ValueError) as err:
        sys.exit("Could not start: %s" % err)
    port = server.server_address[1]
    print("StrideSense AI dashboard", flush=True)
    print("  Open this address in your browser:  http://127.0.0.1:%d/" % port, flush=True)
    if args.port and port != args.port:
        print("  (port %d was busy, so %d is used)" % (args.port, port), flush=True)
    if args.demo:
        print("  Data: the SIMULATED demo (you can switch to the backend on screen)", flush=True)
    else:
        print("  Data: the backend at %s (if it is not running, the screen says so)" % args.backend, flush=True)
    if args.sample_results:
        print("  Results: the bundled SAMPLE results (marked SAMPLE DATA on screen)", flush=True)
    else:
        print("  Results: %s" % ("the folder given with --results" if args.results else "the results folder next to the dashboard folder"), flush=True)
    print("  Only this computer can open it. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
