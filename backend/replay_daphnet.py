"""Play a Daphnet recording into the backend as if it came from the sensor.

For testing and demos without the ESP32: the trained model scores real recorded movement, and the
dashboard marks it REPLAY. Run it from the backend folder while the backend is running:

    python replay_daphnet.py --file S03R01 --start 300

Daphnet's shank accelerometer is in mg and is sent in g, 32 samples every 0.5 s like the serial
bridge. Daphnet has no gyroscope, so the three rotation channels are sent as 0. Each sample also
carries the recording's own label (freeze or not; nothing outside the trial), which the dashboard
draws striped so viewers can see whether the score rises during the real freezes.
"""

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

SAMPLE_RATE = 64
BATCH = 32
LABELS = {0: "outside the trial", 1: "no freeze", 2: "freeze"}


def find_recording(data_dir, name):
    matches = sorted(Path(data_dir).rglob(f"{name}.txt"))
    if not matches:
        sys.exit(f"No {name}.txt under {Path(data_dir).resolve()} (use --data to point at the Daphnet folder).")
    return matches[0]


def freeze_starts(labels):
    """Seconds at which each labelled freeze episode starts."""
    starts = np.flatnonzero((labels[1:] == 2) & (labels[:-1] != 2)) + 1
    if len(labels) and labels[0] == 2:
        starts = np.concatenate([[0], starts])
    return starts / SAMPLE_RATE


def post(url, rows):
    body = json.dumps({"samples": rows}).encode("utf-8")
    request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.loads(response.read())


def main():
    parser = argparse.ArgumentParser(description="Play a Daphnet recording into the StrideSense backend.")
    parser.add_argument("--file", default="S03R01", help="recording name, for example S03R01")
    parser.add_argument("--start", type=float, default=0.0, help="second of the recording to start at")
    parser.add_argument("--data", default="data/daphnet", help="folder holding the Daphnet .txt files")
    parser.add_argument("--backend", default="http://127.0.0.1:8000", help="backend address")
    parser.add_argument("--speed", type=float, default=1.0, help="1 = real time")
    parser.add_argument("--loop", action="store_true", help="start again at --start when the recording ends")
    args = parser.parse_args()

    path = find_recording(args.data, args.file)
    data = np.loadtxt(path)
    shank_g = data[:, 1:4] / 1000.0
    labels = data[:, 10].astype(int)
    starts = freeze_starts(labels)
    print(f"{path.name}: {len(data) / SAMPLE_RATE:.0f} s, {len(starts)} freeze episodes, starting at "
          + (", ".join(f"{s:.0f}" for s in starts[:12]) + (" ..." if len(starts) > 12 else "") + " s"
             if len(starts) else "none"))

    url = args.backend.rstrip("/") + "/api/replay/batch"
    first = int(args.start * SAMPLE_RATE)
    i = first
    due = time.monotonic()
    score = None
    print("Playing. Ctrl+C stops.")
    try:
        while True:
            if i + BATCH > len(data):
                if not args.loop:
                    print("End of the recording.")
                    return
                i = first
            rows = [{
                "timestamp_us": k * 1_000_000 // SAMPLE_RATE,
                "ax_g": float(shank_g[k, 0]), "ay_g": float(shank_g[k, 1]), "az_g": float(shank_g[k, 2]),
                "gx_dps": 0.0, "gy_dps": 0.0, "gz_dps": 0.0,
                "marked_freeze": None if labels[k] == 0 else bool(labels[k] == 2),
            } for k in range(i, i + BATCH)]
            try:
                reply = post(url, rows)
                score = reply.get("score", score)
            except (urllib.error.URLError, OSError, ValueError) as error:
                print("Backend not reachable:", error)
            end = i + BATCH
            if end % SAMPLE_RATE == 0:
                shown = "-" if score is None else f"{score * 100:.0f}"
                print(f"{end / SAMPLE_RATE:7.1f} s   {LABELS.get(labels[end - 1], '?'):17s} score {shown}")
            i = end
            due += BATCH / SAMPLE_RATE / args.speed
            time.sleep(max(0.0, due - time.monotonic()))
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
