"""Seam 2: the local server (serve.py) over HTTP, plus the contract validator these tests judge it with.

Run from the dashboard folder:  python -m unittest discover -s tests/server -v
Only real boundaries are replaced: time (a fake clock passed in) and the teammate's backend (a stub server).
"""
import copy
import json
import os
import re
import sys
import threading
import unittest
import urllib.error
import urllib.request

DASH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, DASH)
sys.path.insert(0, os.path.join(DASH, "contract"))

import check_contract  # noqa: E402
import serve  # noqa: E402


def load(rel):
    with open(os.path.join(DASH, rel), encoding="utf-8") as fh:
        return json.load(fh)


FIXTURES = load("tests/fixtures/broken-payloads.json")

_TOKEN = re.compile(r"([^.\[\]]+)|\[(\d+)\]")


def _keys(path):
    return [int(i) if i else k for k, i in _TOKEN.findall(path)]


def _parent(doc, path):
    keys = _keys(path)
    for k in keys[:-1]:
        doc = doc[k]
    return doc, keys[-1]


def apply_case(doc, case):
    """Turn a valid document into the broken variant a fixture case describes."""
    doc = copy.deepcopy(doc)
    for p in case.get("remove", []):
        parent, k = _parent(doc, p)
        del parent[k]
    for p, v in case.get("set", {}).items():
        parent, k = _parent(doc, p)
        parent[k] = v
    for p in case.get("drop_last", []):
        parent, k = _parent(doc, p)
        parent[k] = parent[k][:-1]
    for p in case.get("reverse", []):
        parent, k = _parent(doc, p)
        parent[k] = list(reversed(parent[k]))
    for p, n in case.get("truncate", {}).items():
        parent, k = _parent(doc, p)
        parent[k] = parent[k][:n]
    return doc


class FakeClock:
    """Time passed in as an input: tests move it by hand."""

    def __init__(self, t=5000.0):
        self.t = t

    def __call__(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds


def closed_port():
    """A port on this computer where nothing listens."""
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class StubBackend:
    """A tiny stand-in for the teammate's FastAPI backend: fixed replies, and a record of what it got."""

    def __init__(self, replies):
        import http.server
        self.replies = dict(replies)  # path -> (HTTP code, JSON-able body)
        self.received = []
        stub = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def answer(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                stub.received.append((self.command, self.path, body))
                code, payload = stub.replies.get(self.path.split("?")[0], (404, {"detail": "Not Found"}))
                data = json.dumps(payload).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = answer

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        self.url = "http://127.0.0.1:%d" % self.server.server_address[1]

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class ServerCase(unittest.TestCase):
    """Starts the real server on a free port (in this process) and talks to it over HTTP."""

    mode = "demo"
    demo_start = 0.0
    demo_hold = False
    backend = None

    def setUp(self):
        self.clock = FakeClock()
        self.server = serve.build_server(port=0, mode=self.mode, backend=self.backend or "http://127.0.0.1:%d" % closed_port(),
                                         demo_start=self.demo_start, demo_hold=self.demo_hold, clock=self.clock)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.server.server_address[1]

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def request(self, method, path, body=None, headers=None):
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        hdrs = {"Content-Type": "application/json"} if body is not None else {}
        hdrs.update(headers or {})
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=hdrs)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, resp.headers, resp.read()
        except urllib.error.HTTPError as err:
            return err.code, err.headers, err.read()

    def get_json(self, path):
        code, _, raw = self.request("GET", path)
        return code, json.loads(raw)

    def post_json(self, path, body, headers=None):
        code, _, raw = self.request("POST", path, body, headers)
        return code, json.loads(raw)


class DemoModeTest(ServerCase):
    def test_status_is_a_valid_simulated_stand_in_status(self):
        code, body = self.get_json("/api/status")
        self.assertEqual(code, 200)
        self.assertEqual(check_contract.problems("status", body), [])
        self.assertEqual(body["source"], "simulated")
        self.assertTrue(body["model"]["stand_in"])

    def test_live_gives_the_last_ten_seconds_as_valid_data(self):
        code, body = self.get_json("/api/live?seconds=10")
        self.assertEqual(code, 200)
        self.assertEqual(check_contract.problems("live", body), [])
        times = body["samples"]["t"]
        self.assertEqual(len(times), 640)  # 10 s at 64 samples per second
        self.assertTrue(body["server_time"] - 1 / 64 < times[-1] <= body["server_time"])
        self.assertGreater(times[0], body["server_time"] - 10)
        steps = [s["t"] for s in body["scores"]]
        self.assertEqual(len(steps), 20)  # one score every 0.5 s
        self.assertTrue(all(abs((b - a) - 0.5) < 1e-9 for a, b in zip(steps, steps[1:])))

    def test_live_refuses_a_window_it_cannot_give(self):
        for bad in ("abc", "0", "100", "-5", "nan"):
            with self.subTest(seconds=bad):
                code, body = self.get_json("/api/live?seconds=" + bad)
                self.assertEqual(code, 400)
                self.assertTrue(body["detail"])


class DemoConfigTest(ServerCase):
    def test_a_threshold_or_cue_change_round_trips_and_answers_with_the_new_status(self):
        code, body = self.post_json("/api/config", {"threshold": 0.4})
        self.assertEqual(code, 200)
        self.assertEqual(check_contract.problems("status", body), [])
        self.assertEqual(body["threshold"], 0.4)
        self.assertEqual(self.get_json("/api/status")[1]["threshold"], 0.4)
        code, body = self.post_json("/api/config", {"cue_enabled": False})
        self.assertEqual((code, body["cue_enabled"], body["threshold"]), (200, False, 0.4))

    def test_changes_outside_the_contract_are_refused_and_change_nothing(self):
        for bad in [{"threshold": 1.5}, {"threshold": "0.4"}, {"cue_enabled": "no"}, {"treshold": 0.4}, {}, [0.4]]:
            with self.subTest(bad=bad):
                code, body = self.post_json("/api/config", bad)
                self.assertEqual(code, 422)
                self.assertTrue(body["detail"])
        self.assertEqual(self.get_json("/api/status")[1]["threshold"], 0.5)

    def test_a_body_that_is_not_json_is_refused(self):
        code, _, _ = self.request("POST", "/api/config", b"threshold=0.4", {"Content-Type": "application/json"})
        self.assertEqual(code, 400)
        code, _, _ = self.request("POST", "/api/config", b'{"threshold": 0.4}', {"Content-Type": "text/plain"})
        self.assertEqual(code, 415)  # a plain form post from another website cannot change the threshold
        self.assertEqual(self.get_json("/api/status")[1]["threshold"], 0.5)


class OtherWebsitesTest(ServerCase):
    def test_a_change_sent_from_another_website_is_refused(self):
        code, _ = self.post_json("/api/config", {"threshold": 0.4}, {"Origin": "http://evil.example"})
        self.assertEqual(code, 403)
        self.assertEqual(self.get_json("/api/status")[1]["threshold"], 0.5)
        code, _ = self.post_json("/api/config", {"threshold": 0.4}, {"Origin": self.base})
        self.assertEqual(code, 200)

    def test_a_page_that_points_its_own_name_at_this_computer_gets_nothing(self):
        port = self.server.server_address[1]
        code, _, _ = self.request("GET", "/api/status", headers={"Host": "evil.example:%d" % port})
        self.assertEqual(code, 403)
        code, _, _ = self.request("GET", "/api/status", headers={"Host": "localhost:%d" % port})
        self.assertEqual(code, 200)


class ModeSwitchTest(ServerCase):
    def test_the_data_source_can_be_read_and_switched_without_restarting(self):
        self.assertEqual(self.get_json("/local/mode")[1]["mode"], "demo")
        self.assertEqual(self.post_json("/local/mode", {"mode": "backend"}), (200, {"mode": "backend"}))
        self.assertEqual(self.get_json("/local/mode")[1]["mode"], "backend")
        self.assertEqual(self.post_json("/local/mode", {"mode": "pretend"})[0], 422)
        self.assertEqual(self.get_json("/local/mode")[1]["mode"], "backend")

    def test_coming_back_to_the_demo_starts_its_script_again(self):
        self.get_json("/api/status")
        self.clock.advance(30)
        self.post_json("/local/mode", {"mode": "backend"})
        self.post_json("/local/mode", {"mode": "demo"})
        self.assertEqual(self.get_json("/api/status")[1]["server_time"], 0.0)


class BackendPassThroughTest(ServerCase):
    mode = "backend"

    def setUp(self):
        self.stub = StubBackend({
            "/api/status": (200, load("contract/examples/status.json")),
            "/api/live": (200, load("contract/examples/live.json")),
            "/api/config": (200, load("contract/examples/status.json")),
        })
        self.backend = self.stub.url
        super().setUp()

    def tearDown(self):
        super().tearDown()
        self.stub.close()

    def test_api_requests_reach_the_backend_unchanged(self):
        self.assertEqual(self.get_json("/api/status"), (200, load("contract/examples/status.json")))
        self.assertEqual(self.get_json("/api/live?seconds=10"), (200, load("contract/examples/live.json")))
        self.assertEqual(self.stub.received[-1][:2], ("GET", "/api/live?seconds=10"))
        self.post_json("/api/config", {"threshold": 0.45})
        method, path, body = self.stub.received[-1]
        self.assertEqual((method, path, json.loads(body)), ("POST", "/api/config", {"threshold": 0.45}))

    def test_backend_errors_are_passed_on_as_they_are(self):
        self.stub.replies["/api/status"] = (500, {"detail": "model crashed"})
        self.assertEqual(self.get_json("/api/status"), (500, {"detail": "model crashed"}))


class UnreachableBackendTest(ServerCase):
    mode = "backend"

    def test_an_unreachable_backend_gets_an_explicit_error_never_the_demo(self):
        for path in ("/api/status", "/api/live?seconds=10"):
            with self.subTest(path):
                code, body = self.get_json(path)
                self.assertEqual(code, 502)
                self.assertEqual(body["error"], "backend_unreachable")
        self.assertEqual(self.get_json("/local/mode")[1]["mode"], "backend")


class DemoScriptCase(ServerCase):
    def setUp(self):
        super().setUp()
        self.get_json("/api/status")  # the script starts at the first request: clock 5000 s = script 0 s

    def at(self, script_time):
        self.clock.t = 5000.0 + script_time
        _, body = self.get_json("/api/live?seconds=10")
        return body, {step["t"]: step for step in body["scores"]}


class DemoCueHistoryTest(DemoScriptCase):
    """What the cue did is history: later changes apply from the next step only (SPEC.md, story 15)."""

    def test_raising_the_threshold_never_rewrites_when_the_cue_was_on(self):
        self.at(22.0)  # the cue has been on since 20.5 s at threshold 0.5
        self.post_json("/api/config", {"threshold": 0.95})
        _, steps = self.at(26.0)
        self.assertTrue(all(steps[t]["cue"] for t in (20.5, 21.0, 21.5, 22.0)))  # kept as they happened
        self.assertTrue(steps[22.5]["cue"])   # first step below the new threshold: still on
        self.assertFalse(steps[23.0]["cue"])  # second below: off
        self.assertFalse(any(steps[t]["cue"] for t in (24.0, 25.0, 26.0)))

    def test_switching_the_cue_off_takes_effect_from_the_next_step(self):
        self.at(22.0)
        self.post_json("/api/config", {"cue_enabled": False})
        _, steps = self.at(24.0)
        self.assertTrue(steps[22.0]["cue"])
        self.assertFalse(any(steps[t]["cue"] for t in (22.5, 23.0, 23.5, 24.0)))


class DemoScriptTest(DemoScriptCase):
    """The scripted walk. Expected numbers were recorded from the team's prototype at threshold 50
    (walking about 1-5, tremor 57-88, standing 0, a one-step near miss during the shuffle)."""

    def test_scores_follow_the_script(self):
        checks = [(12.0, 12.0, 0.0193), (24.0, 24.0, 0.8406), (42.0, 42.0, 0.0005),
                  (55.0, 54.0, 0.4623), (55.0, 54.5, 0.5244)]
        for now, step, expected in checks:
            with self.subTest(step=step):
                _, steps = self.at(now)
                self.assertAlmostEqual(steps[step]["score"], expected, delta=0.002)

    def test_cue_needs_two_steps_in_a_row_to_switch_on_and_two_to_switch_off(self):
        _, steps = self.at(25.0)
        self.assertFalse(steps[20.0]["cue"])  # first step above the threshold
        self.assertTrue(steps[20.5]["cue"])   # second in a row: cue on
        _, steps = self.at(31.0)
        self.assertTrue(steps[28.0]["cue"])   # first step below: still on
        self.assertFalse(steps[28.5]["cue"])  # second below: off
        _, steps = self.at(56.0)
        self.assertFalse(any(steps[t]["cue"] for t in (54.0, 54.5, 55.0)))  # one step above is not enough

    def test_raw_channels_follow_the_script(self):
        body, _ = self.at(24.0)
        samples = body["samples"]
        self.assertEqual(samples["t"][-1], 24.0)
        for key, expected in {"ax": 0.105899, "ay": 1.169302, "az": 0.067554}.items():
            self.assertAlmostEqual(samples[key][-1], expected, delta=1e-4)
        for key, expected in {"gx": 7.460859, "gy": 10.322155, "gz": 26.643558}.items():
            self.assertAlmostEqual(samples[key][-1], expected, delta=0.01)


class DemoMarksTest(DemoScriptCase):
    """The script's freeze-like tremor (18 to 27 s of every 60 s loop) is marked, so the screen can stripe it."""

    def test_the_scripted_tremor_is_marked_within_the_samples_sent(self):
        cases = [
            (12.0, []),                                   # samples from 2.02 to 12 s: before the tremor
            (24.0, [{"start": 18.0, "end": 24.0}]),       # the tremor has started
            (30.0, [{"start": 20.015625, "end": 27.0}]),  # its start has scrolled out of the 10 s sent
            (85.0, [{"start": 78.0, "end": 85.0}]),       # the next loop of the script
        ]
        for now, expected in cases:
            with self.subTest(now=now):
                body, _ = self.at(now)
                self.assertEqual(body["marked_freeze"], expected)
                self.assertEqual(check_contract.problems("live", body), [])


class DemoStartOffsetTest(ServerCase):
    demo_start = 24.0

    def test_the_script_can_start_at_a_chosen_moment(self):
        _, body = self.get_json("/api/live?seconds=10")
        self.assertEqual(body["server_time"], 24.0)
        newest = body["scores"][-1]
        self.assertEqual(newest["t"], 24.0)
        self.assertAlmostEqual(newest["score"], 0.8406, delta=0.002)
        self.assertTrue(newest["cue"])


class StaticFilesTest(ServerCase):
    def test_pages_and_code_are_served_with_the_right_types(self):
        cases = {
            "/": "text/html", "/index.html": "text/html", "/css/app.css": "text/css",
            "/js/live-page.js": "text/javascript", "/js/model/live-model.js": "text/javascript",
            "/vendor/echarts/echarts.min.js": "text/javascript",
            "/vendor/fonts/atkinson-hyperlegible-next/atkinson-hyperlegible-next-latin-wght-normal.woff2": "font/woff2",
            "/contract/schemas/status.schema.json": "application/json",
        }
        for path, content_type in cases.items():
            with self.subTest(path):
                code, headers, body = self.request("GET", path)
                self.assertEqual(code, 200)
                self.assertTrue(headers["Content-Type"].startswith(content_type), headers["Content-Type"])
                self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                self.assertGreater(len(body), 0)

    def test_nothing_outside_the_dashboard_files_is_served(self):
        for path in ["/serve.py", "/SPEC.md", "/package.json", "/tests/server/test_server.py",
                     "/contract/check_contract.py", "/contract/CONTRACT.md", "/prototype-live-layouts/index.html",
                     "/js/../serve.py", "/js/%2e%2e/serve.py", "/js/..%5cserve.py", "/js/%2e%2e%2f%2e%2e%2fserve.py",
                     "/%2e%2e/%2e%2e/Windows/win.ini", "/js/C:/Windows/win.ini", "/js/", "/js", "/vendor/echarts/LICENSE"]:
            with self.subTest(path):
                code, _, body = self.request("GET", path)
                self.assertEqual(code, 404)
                self.assertNotIn(b"import ", body)


class CommandLineTest(unittest.TestCase):
    """The one command a teammate or reviewer runs: python serve.py --demo"""

    def test_it_prints_the_address_and_takes_the_next_port_when_the_first_is_busy(self):
        import socket
        import subprocess
        blocker = socket.socket()
        blocker.bind(("127.0.0.1", 0))
        blocker.listen(1)
        busy = blocker.getsockname()[1]
        proc = subprocess.Popen([sys.executable, os.path.join(DASH, "serve.py"), "--demo", "--port", str(busy)],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            printed = ""
            while "http://" not in printed:
                line = proc.stdout.readline()
                self.assertTrue(line, "serve.py exited early: " + printed)
                printed += line
            port = int(re.search(r"http://127\.0\.0\.1:(\d+)/", printed).group(1))
            self.assertGreater(port, busy)
            with urllib.request.urlopen("http://127.0.0.1:%d/api/status" % port, timeout=10) as resp:
                self.assertEqual(json.loads(resp.read())["source"], "simulated")
        finally:
            proc.terminate()
            proc.wait(10)
            proc.stdout.close()
            blocker.close()

    def test_it_never_takes_the_port_its_backend_needs(self):
        port = closed_port()
        server = serve.build_server(port=port, mode="backend", backend="http://127.0.0.1:%d" % port, tries=5)
        try:
            self.assertNotEqual(server.server_address[1], port)
        finally:
            server.server_close()

    def test_the_server_listens_on_this_computer_only(self):
        server = serve.build_server(port=0, mode="demo")
        try:
            self.assertEqual(server.server_address[0], "127.0.0.1")
        finally:
            server.server_close()


class ResultsFilesTest(unittest.TestCase):
    """Results are served only from the folder the server is given."""

    def start(self, **options):
        server = serve.build_server(port=0, mode="demo", **options)
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return "http://127.0.0.1:%d" % server.server_address[1]

    def fetch(self, base, path):
        try:
            with urllib.request.urlopen(base + path, timeout=10) as resp:
                return resp.status, resp.headers.get("Content-Type"), resp.read()
        except urllib.error.HTTPError as err:
            return err.code, err.headers.get("Content-Type"), err.read()

    def test_a_results_file_in_the_given_folder_is_served_and_a_missing_one_is_404(self):
        import tempfile
        folder = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(folder, ignore_errors=True))
        with open(os.path.join(folder, "evaluation.json"), "w", encoding="utf-8") as fh:
            json.dump({"marker": 1}, fh)
        base = self.start(results_dir=folder)
        code, content_type, body = self.fetch(base, "/results/evaluation.json")
        self.assertEqual((code, json.loads(body)), (200, {"marker": 1}))
        self.assertTrue(content_type.startswith("application/json"))
        self.assertEqual(self.fetch(base, "/results/crossdevice.json")[0], 404)

    def test_the_sample_option_serves_the_bundled_sample_files(self):
        base = self.start(results_dir=serve.SAMPLE_RESULTS)
        for name in ("evaluation", "crossdevice"):
            code, _, body = self.fetch(base, "/results/%s.json" % name)
            self.assertEqual(code, 200)
            self.assertTrue(json.loads(body)["is_sample"])

    def test_nothing_else_is_reachable_through_the_results_path(self):
        base = self.start(results_dir=serve.SAMPLE_RESULTS)
        for path in ("/results/../serve.py", "/results/%2e%2e/check_contract.py", "/results/..%5cCONTRACT.md",
                     "/results/sub/evaluation.json", "/results/evaluation.txt", "/results/"):
            with self.subTest(path):
                self.assertEqual(self.fetch(base, path)[0], 404)


class CheckerTest(unittest.TestCase):
    """The checker a teammate runs: python contract/check_contract.py backend URL | results FILE..."""

    def run_checker(self, *args):
        import io
        out = io.StringIO()
        code = check_contract.main(list(args), out=out)
        return code, out.getvalue()

    def serve(self, **options):
        server = serve.build_server(port=0, **options)
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return "http://127.0.0.1:%d" % server.server_address[1]

    def test_the_demo_server_passes_the_backend_check(self):
        code, text = self.run_checker("backend", self.serve(mode="demo"))
        self.assertEqual(code, 0, text)
        self.assertIn("OK", text)

    def test_a_backend_with_a_broken_status_is_named_field_by_field(self):
        broken = dict(load("contract/examples/status.json"), threshold=50)
        stub = StubBackend({"/api/status": (200, broken), "/api/live": (200, load("contract/examples/live.json")),
                            "/api/config": (200, broken)})
        self.addCleanup(stub.close)
        code, text = self.run_checker("backend", stub.url)
        self.assertEqual(code, 1)
        self.assertIn("threshold", text)
        self.assertIn("should be at most 1", text)

    def test_the_sample_results_pass_and_a_broken_file_is_named(self):
        import tempfile
        sample = os.path.join(DASH, "contract", "sample-results", "evaluation.json")
        self.assertEqual(self.run_checker("results", sample, os.path.join(DASH, "contract", "sample-results", "crossdevice.json"))[0], 0)
        folder = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(folder, ignore_errors=True))
        bad = os.path.join(folder, "evaluation.json")
        with open(bad, "w", encoding="utf-8") as fh:
            json.dump(apply_case(load("contract/sample-results/evaluation.json"), {"set": {"models.random_forest.recall": 67.7}}), fh)
        code, text = self.run_checker("results", bad)
        self.assertEqual(code, 1)
        self.assertIn("models.random_forest.recall", text)

    def test_metrics_that_disagree_with_the_window_counts_are_reported(self):
        import tempfile
        folder = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(folder, ignore_errors=True))
        path = os.path.join(folder, "evaluation.json")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(apply_case(load("contract/sample-results/evaluation.json"), {"set": {"models.random_forest.precision": 0.9}}), fh)
        code, text = self.run_checker("results", path)
        self.assertEqual(code, 1)
        self.assertIn("models.random_forest.precision", text)
        self.assertIn("tp / (tp + fp)", text)


class ContractValidatorTest(unittest.TestCase):
    """The oracle the server tests rely on: it must accept the examples and name each broken field."""

    def test_every_example_and_sample_file_matches_its_schema(self):
        for case in FIXTURES["valid"]:
            with self.subTest(case["file"]):
                self.assertEqual(check_contract.problems(case["schema"], load(case["file"])), [])

    def test_every_broken_case_is_reported_at_its_first_bad_field(self):
        for case in FIXTURES["broken"]:
            with self.subTest(case["name"]):
                found = check_contract.problems(case["schema"], apply_case(load(case["file"]), case))
                self.assertTrue(found, "nothing reported")
                self.assertEqual(found[0].path, case["first_bad_field"])


if __name__ == "__main__":
    unittest.main()
