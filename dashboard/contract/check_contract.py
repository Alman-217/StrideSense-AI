"""StrideSense AI contract checker (standard library only, Python 3.11+).

    python contract/check_contract.py backend http://127.0.0.1:8000
    python contract/check_contract.py results ../results/evaluation.json ../results/crossdevice.json

Checks a running backend or results files against the JSON Schemas in contract/schemas and lists every
place that does not match CONTRACT.md. Against a backend it only reads, and its config test sends the
current threshold and cue setting back unchanged, so it never changes a session in progress.
"""
import argparse
import json
import math
import os
import re
import sys
import urllib.error
import urllib.request
from collections import namedtuple

HERE = os.path.dirname(os.path.abspath(__file__))
KINDS = ("status", "live", "config-request", "evaluation", "crossdevice")
# The screens never say these words; text that contains them is refused (see CONTRACT.md, ground rules).
FORBIDDEN = re.compile(r"detected|diagnos", re.IGNORECASE)
CHANNELS = ("ax", "ay", "az", "gx", "gy", "gz")
TYPE_WORDS = {
    "number": "a number", "integer": "a whole number", "string": "text", "boolean": "true or false",
    "object": "an object", "array": "a list", "null": "null",
}

Problem = namedtuple("Problem", "path message")

_schemas = {}


def schema(kind):
    """The JSON Schema for one kind of payload or results file."""
    if kind not in KINDS:
        raise ValueError("unknown kind %r; expected one of %s" % (kind, ", ".join(KINDS)))
    if kind not in _schemas:
        with open(os.path.join(HERE, "schemas", kind + ".schema.json"), encoding="utf-8") as fh:
            _schemas[kind] = json.load(fh)
    return _schemas[kind]


def problems(kind, value):
    """Every mismatch between value and the contract for kind, first one first (empty list = OK)."""
    root = schema(kind)
    out = []
    _walk(root, value, "", out, root)
    if not out and kind == "live":
        _live_extras(value, out)
    return out


def _is_type(value, t):
    if t == "null":
        return value is None
    if t == "boolean":
        return isinstance(value, bool)
    if t == "string":
        return isinstance(value, str)
    if t == "array":
        return isinstance(value, list)
    if t == "object":
        return isinstance(value, dict)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if isinstance(value, float) and not math.isfinite(value):
        return False
    if t == "number":
        return True
    if t == "integer":
        return isinstance(value, int) or value.is_integer()
    raise ValueError("unsupported schema type %r" % t)


def _fmt(x):
    return str(int(x)) if float(x).is_integer() else str(x)


def _join(path, key):
    return key if not path else path + "." + key


def _walk(sch, value, path, out, root):
    if "$ref" in sch:
        sch = root["$defs"][sch["$ref"].rsplit("/", 1)[-1]]
    if "type" in sch:
        types = sch["type"] if isinstance(sch["type"], list) else [sch["type"]]
        if not any(_is_type(value, t) for t in types):
            out.append(Problem(path, "should be " + " or ".join(TYPE_WORDS[t] for t in types)))
            return
    if "enum" in sch and not any(value == v and type(value) is type(v) for v in sch["enum"]):
        out.append(Problem(path, "should be one of " + ", ".join(str(v) for v in sch["enum"])))
        return
    if isinstance(value, str):
        if len(value) < sch.get("minLength", 0):
            out.append(Problem(path, "should not be empty"))
            return
        if "pattern" in sch and not re.search(sch["pattern"], value):
            out.append(Problem(path, "has an unexpected format: " + json.dumps(value)[:40]))
            return
        if FORBIDDEN.search(value):
            out.append(Problem(path, 'uses a word the screens never show ("detected" or "diagnos...")'))
            return
    if _is_type(value, "number"):
        if "minimum" in sch and value < sch["minimum"]:
            out.append(Problem(path, "should be at least " + _fmt(sch["minimum"])))
            return
        if "exclusiveMinimum" in sch and value <= sch["exclusiveMinimum"]:
            out.append(Problem(path, "should be more than " + _fmt(sch["exclusiveMinimum"])))
            return
        if "maximum" in sch and value > sch["maximum"]:
            out.append(Problem(path, "should be at most " + _fmt(sch["maximum"])))
            return
    if isinstance(value, list):
        if len(value) < sch.get("minItems", 0):
            out.append(Problem(path, "should have at least %d items" % sch["minItems"]))
            return
        if "maxItems" in sch and len(value) > sch["maxItems"]:
            out.append(Problem(path, "should have at most %d items" % sch["maxItems"]))
            return
        if "items" in sch:
            for i, item in enumerate(value):
                _walk(sch["items"], item, "%s[%d]" % (path, i), out, root)
    if isinstance(value, dict):
        props = sch.get("properties", {})
        required = sch.get("required", [])
        for key, sub in props.items():
            if key in value:
                _walk(sub, value[key], _join(path, key), out, root)
            elif key in required:
                out.append(Problem(_join(path, key), "is missing"))
        for key in required:
            if key not in props and key not in value:
                out.append(Problem(_join(path, key), "is missing"))
        if sch.get("additionalProperties") is False:
            for key in value:
                if key not in props:
                    out.append(Problem(_join(path, key), "is not part of the contract"))
        if len(value) < sch.get("minProperties", 0):
            out.append(Problem(path, "should contain at least one field"))


def _live_extras(value, out):
    """Rules JSON Schema cannot express: equal-length sample arrays, oldest first, marks that end after they start."""
    samples = value["samples"]
    n = len(samples["t"])
    for key in CHANNELS:
        if len(samples[key]) != n:
            out.append(Problem("samples." + key, "has %d values but samples.t has %d" % (len(samples[key]), n)))
    times = samples["t"]
    if any(b < a for a, b in zip(times, times[1:])):
        out.append(Problem("samples.t", "should be oldest first"))
    steps = [step["t"] for step in value["scores"]]
    if any(b < a for a, b in zip(steps, steps[1:])):
        out.append(Problem("scores", "should be oldest first"))
    marks = value.get("marked_freeze") or []
    for i, mark in enumerate(marks):
        if mark["end"] < mark["start"]:
            out.append(Problem("marked_freeze[%d]" % i, "should not end before it starts"))
    if any(b["start"] < a["start"] for a, b in zip(marks, marks[1:])):
        out.append(Problem("marked_freeze", "should be oldest first"))


# ---------------------------------------------------------------------------------------------
# The command-line checker
# ---------------------------------------------------------------------------------------------
def _parse(raw):
    def refuse(name):
        raise ValueError("%s is not allowed in JSON; send null instead" % name)
    return json.loads(raw, parse_constant=refuse)


def _http(method, url, body=None, timeout=5):
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"} if body is not None else {}
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()


def _live_times(live):
    """Clock and timing rules for /api/live: (problems, notes)."""
    found, notes = [], []
    times, now = live["samples"]["t"], live["server_time"]
    steps = [s["t"] for s in live["scores"]]
    if times:
        if times[-1] > now + 0.5 or now - times[-1] > 30:
            found.append("samples.t: the newest sample (%.3f) is not on the server_time clock (%.3f)" % (times[-1], now))
        elif now - times[-1] > 1:
            notes.append("the newest sample is %.1f s old, so the screen would say 'No sensor data'" % (now - times[-1]))
        if len(times) < 600:
            notes.append("only %d samples in 10 s (about 640 expected at 64 per second)" % len(times))
    else:
        notes.append("no samples in the last 10 s (is the sensor sending?)")
    gaps = [b - a for a, b in zip(steps, steps[1:])]
    if any(abs(g - 0.5) > 0.05 for g in gaps):
        found.append("scores: steps should be 0.5 s apart (found gaps of %s s)" % ", ".join(sorted({"%.2f" % g for g in gaps})))
    if steps and times and (steps[-1] > times[-1] + 0.05 or steps[-1] < times[-1] - 2):
        found.append("scores[].t: the newest step (%.3f) should be the time of a recent sample (newest %.3f)" % (steps[-1], times[-1]))
    return found, notes


def check_backend(base):
    found, notes = [], []

    def fetch(label, method, path, body=None):
        try:
            code, raw = _http(method, base.rstrip("/") + path, body)
        except OSError as err:
            found.append("%s: no answer (%s)" % (label, getattr(err, "reason", err)))
            return None
        if code != 200:
            found.append("%s: answered with HTTP %d" % (label, code))
            return None
        try:
            return _parse(raw)
        except ValueError as err:
            found.append("%s: the answer is not valid JSON (%s)" % (label, err))
            return None

    def named(label, kind, value):
        listed = problems(kind, value)
        found.extend("%s: %s %s" % (label, p.path or "the answer", p.message) for p in listed)
        return not listed

    status = fetch("GET /api/status", "GET", "/api/status")
    status_ok = status is not None and named("GET /api/status", "status", status)
    live = fetch("GET /api/live?seconds=10", "GET", "/api/live?seconds=10")
    if live is not None and named("GET /api/live", "live", live):
        timing, timing_notes = _live_times(live)
        found.extend("GET /api/live: " + t for t in timing)
        notes.extend(timing_notes)
    if status_ok:
        echo = {"threshold": status["threshold"], "cue_enabled": status["cue_enabled"]}  # the current settings, unchanged
        label = "POST /api/config (current settings sent back unchanged)"
        answer = fetch(label, "POST", "/api/config", echo)
        if answer is not None and named(label, "status", answer):
            if answer["threshold"] != echo["threshold"] or answer["cue_enabled"] != echo["cue_enabled"]:
                found.append("%s: the answer should be the status with the settings that were sent" % label)
    else:
        notes.append("POST /api/config was not tried because the status does not match the contract")
    return found, notes


def _metric_checks(path, m):
    out = []
    tp, fp, tn, fn = m["tp"], m["fp"], m["tn"], m["fn"]

    def expect(field, num, den, formula):
        value = m[field]
        if den == 0:
            if value is not None:
                out.append("%s.%s should be null: %s divides by zero" % (path, field, formula))
        elif value is None:
            out.append("%s.%s is null, but %s = %.4f" % (path, field, formula, num / den))
        elif abs(value - num / den) > 0.005:
            out.append("%s.%s is %s, but %s = %.4f" % (path, field, value, formula, num / den))

    expect("precision", tp, tp + fp, "tp / (tp + fp)")
    expect("recall", tp, tp + fn, "tp / (tp + fn)")
    expect("accuracy", tp + tn, tp + fp + tn + fn, "(tp + tn) / all windows")
    p, r = m["precision"], m["recall"]
    if p is not None and r is not None and m["f1"] is not None and p + r > 0 and abs(m["f1"] - 2 * p * r / (p + r)) > 0.005:
        out.append("%s.f1 is %s, but 2PR / (P + R) = %.4f" % (path, m["f1"], 2 * p * r / (p + r)))
    return out


def _evaluation_checks(data):
    found, notes = [], []
    for key, metrics in data["models"].items():
        found.extend(_metric_checks("models." + key, metrics))
    for i, row in enumerate(data["participants"]):
        for key in ("random_forest", "freeze_index_threshold"):
            found.extend(_metric_checks("participants[%d].%s" % (i, key), row[key]))
        if not row["has_freeze"] and row["random_forest"]["recall"] is not None:
            found.append("participants[%d].random_forest.recall should be null: %s has no freezes" % (i, row["participant"]))
    kinds = {e["kind"] for e in data["failure_examples"]}
    for kind in ("missed_freeze", "false_alarm"):
        if kind not in kinds:
            notes.append("failure_examples: add at least one %s example" % kind.replace("_", " "))
    return found, notes


def check_results(paths, kind=None):
    found, notes = [], []
    for path in paths:
        name = os.path.basename(path)
        this_kind = kind or ("crossdevice" if name.startswith("crossdevice") else "evaluation")
        try:
            with open(path, "rb") as fh:
                data = _parse(fh.read())
        except OSError as err:
            found.append("%s: cannot be read (%s)" % (name, err.strerror or err))
            continue
        except ValueError as err:
            found.append("%s: not valid JSON (%s)" % (name, err))
            continue
        listed = problems(this_kind, data)
        found.extend("%s: %s %s" % (name, p.path or "the file", p.message) for p in listed)
        if not listed and this_kind == "evaluation":
            more, more_notes = _evaluation_checks(data)
            found.extend("%s: %s" % (name, m) for m in more)
            notes.extend("%s: %s" % (name, m) for m in more_notes)
        if not listed and data.get("is_sample"):
            notes.append("%s: is_sample is true, so the screen marks it SAMPLE DATA" % name)
    return found, notes


def main(argv=None, out=None):
    out = out or sys.stdout
    ap = argparse.ArgumentParser(prog="check_contract.py", description="Check a backend or results files against the StrideSense contract.")
    sub = ap.add_subparsers(dest="what", required=True)
    b = sub.add_parser("backend", help="check a running backend, for example http://127.0.0.1:8000")
    b.add_argument("url")
    r = sub.add_parser("results", help="check results files (evaluation.json, crossdevice.json)")
    r.add_argument("files", nargs="+")
    r.add_argument("--kind", choices=("evaluation", "crossdevice"), help="the file kind, if its name does not say")
    args = ap.parse_args(argv)
    if args.what == "backend":
        print("Checking the backend at %s against contract 1.x" % args.url, file=out)
        found, notes = check_backend(args.url)
    else:
        print("Checking %d results file(s) against contract 1.x" % len(args.files), file=out)
        found, notes = check_results(args.files, args.kind)
    for line in found:
        print("  problem: " + line, file=out)
    for line in notes:
        print("  note: " + line, file=out)
    if found:
        print("%d problem%s found." % (len(found), "" if len(found) == 1 else "s"), file=out)
        return 1
    print("OK: everything matches the contract.", file=out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
