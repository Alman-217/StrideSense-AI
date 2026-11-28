"""The dashboard's side of this backend: the endpoints in dashboard/contract/CONTRACT.md.

    GET  /api/status            what the backend is doing right now
    GET  /api/live?seconds=10   the last seconds of samples and scores, oldest first
    POST /api/config            change the cue threshold, or switch the cue off
    POST /api/replay/batch      same batches as /api/imu/batch, from replay_daphnet.py (shown as REPLAY);
                                each sample may carry the recording's freeze label, drawn striped on screen

Samples still arrive the usual way: the serial bridge posts to /api/imu/batch and app.py hands each
batch to LiveSession.add_samples. From those samples this module keeps a short history on the
backend's own clock, scores a 2 s window every 0.5 s with the trained model, and applies the cue rule.
The endpoints already in app.py are unchanged.
"""

from __future__ import annotations

import bisect
import copy
import json
import math
import threading
import time
from collections import deque

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from features import extract_features


CONTRACT_VERSION = "1.1"   # 1.1 added the optional marked_freeze to /api/live
MODEL_NAME = "Random Forest (Daphnet)"

SAMPLE_RATE = 64
WINDOW = 128                      # samples in one scored window (2 s)
STEP = 32                         # samples between score steps (0.5 s)
KEEP_SAMPLES = 30 * SAMPLE_RATE   # 30 s of samples for /api/live
KEEP_STEPS = 120                  # 60 s of score steps
MAX_SECONDS = 30

CONNECTED_S = 2.0      # "connected" while the newest batch arrived less than this long ago
GAP_S = 0.25           # a longer gap between two samples starts a fresh window
RESTART_S = 1.0        # device time going back by more than this means the ESP32 restarted
RATE_SPAN_S = 3.0      # the sample rate is measured over the newest 3 s of samples

CHANNELS = ("ax", "ay", "az", "gx", "gy", "gz")
DEVICE_KEYS = ("ax_g", "ay_g", "az_g", "gx_dps", "gy_dps", "gz_dps")
DIGITS = (4, 4, 4, 2, 2, 2)


def config_problem(change):
    """Why a POST /api/config body breaks the contract, or None if it is fine.
    The same rules and wording as the dashboard's simulated demo."""
    if not isinstance(change, dict) or not change:
        return "send threshold, cue_enabled or both"
    for key in change:
        if key not in ("threshold", "cue_enabled"):
            return f"{key} is not part of the contract"
    if "threshold" in change:
        value = change["threshold"]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
            return "threshold should be a number from 0 to 1"
    if "cue_enabled" in change and not isinstance(change["cue_enabled"], bool):
        return "cue_enabled should be true or false"
    return None


def _sig(x):
    return float("%.6g" % x)


class LiveSession:
    """Samples, score steps and cue state for the dashboard.

    FastAPI runs the batch POST and the dashboard's GETs at the same time, so everything the GETs
    read is guarded by one lock, and the model runs outside it: a GET never waits for a prediction.
    Times are stored on the device's clock (timestamp_us) and moved onto the backend's clock with a
    single offset when read, so they always come out oldest first.
    """

    def __init__(self, bundle, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()      # guards everything below
        self._ingest = threading.Lock()    # one batch at a time, so score steps stay in order
        self._model = None
        self.load_model(bundle)
        self.threshold = 0.5
        self.cue_enabled = True
        self.source = "serial"
        self._restart()

    def load_model(self, bundle):
        """Use a trained model bundle (app.py loads it at startup), or none."""
        if bundle is None:
            self._model = None
            return
        # A shallow copy that predicts on one thread: about 20 ms per window instead of several
        # hundred with n_jobs=-1. The model object app.py uses is left as it is.
        model = copy.copy(bundle["model"])
        model.n_jobs = 1
        self._names = list(bundle["feature_names"])
        self._positive = list(model.classes_).index(1)
        self._model = model

    def _restart(self):
        """Forget the stream (a new source, or the ESP32 restarted). Settings are kept."""
        self._dev = deque(maxlen=KEEP_SAMPLES)          # device time of each sample, in seconds
        self._values = {c: deque(maxlen=KEEP_SAMPLES) for c in CHANNELS}
        self._marks = deque(maxlen=KEEP_SAMPLES)        # each sample's freeze label: True, False or None (no label)
        self._steps = deque(maxlen=KEEP_STEPS)          # (device time, score, cue)
        self._features = None                           # the newest window's band shares
        self._window = deque(maxlen=WINDOW)             # magnitudes in mg, newest last
        self._run = 0                                   # samples since the stream (re)started or a gap
        self._offset = None                             # backend clock minus device clock
        self._last_arrival = None
        self._above = self._below = 0
        self._rule_on = False

    # ---------- incoming samples ----------

    def add_samples(self, rows, source="serial"):
        """Take one batch (dicts with timestamp_us, ax_g ... gz_dps, as the serial bridge sends them).
        Returns the score of the newest step this batch completed, or None."""
        arrival = self._clock()
        with self._ingest:
            pending = []   # (device time, window) to score
            with self._lock:
                if source != self.source:
                    self.source = source
                    self._restart()
                for row in rows:
                    stamp = row.get("timestamp_us")
                    values = [row.get(k) for k in DEVICE_KEYS]
                    if isinstance(stamp, bool) or not isinstance(stamp, int):
                        continue
                    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in values):
                        continue   # never let NaN or Infinity into a reply
                    dev = stamp / 1e6
                    if self._dev:
                        last = self._dev[-1]
                        if dev <= last:
                            if last - dev <= RESTART_S:
                                continue   # a repeated or out-of-order sample
                            self._restart()
                            pending.clear()
                        elif dev - last > GAP_S:
                            self._window.clear()
                            self._run = 0
                    self._dev.append(dev)
                    for c, v in zip(CHANNELS, values):
                        self._values[c].append(float(v))
                    mark = row.get("marked_freeze")   # only replays send it; the serial bridge never does
                    self._marks.append(mark if isinstance(mark, bool) else None)
                    ax, ay, az = values[:3]
                    self._window.append(math.sqrt(ax * ax + ay * ay + az * az) * 1000.0)
                    self._run += 1
                    if self._model is not None and self._run >= WINDOW and (self._run - WINDOW) % STEP == 0:
                        pending.append((dev, np.fromiter(self._window, dtype=float, count=WINDOW)))
                if self._dev:
                    # The newest sample was measured at the latest when its batch arrived. The smallest
                    # such delay seen keeps every sample time at or before the backend's "now".
                    delay = arrival - self._dev[-1]
                    self._offset = delay if self._offset is None else min(self._offset, delay)
                    self._last_arrival = arrival

            scored = []
            for dev, window in pending:
                try:
                    feats = extract_features(window, sample_rate=SAMPLE_RATE)
                except ValueError:
                    continue
                # A plain array, as in train_model.py's fit (a DataFrame would warn about feature names)
                X = np.array([[feats[n] for n in self._names]], dtype=float)
                scored.append((dev, float(self._model.predict_proba(X)[0][self._positive]), feats))

            with self._lock:
                for dev, score, feats in scored:
                    self._apply_cue_rule(dev, score, feats)
            return round(scored[-1][1], 4) if scored else None

    def _apply_cue_rule(self, dev, score, feats):
        """On after two steps in a row at or above the threshold, off after two below it. The rule
        keeps counting while the cue is switched off, so switching it back on acts at once."""
        if score >= self.threshold:
            self._above, self._below = self._above + 1, 0
        else:
            self._above, self._below = 0, self._below + 1
        if not self._rule_on and self._above >= 2:
            self._rule_on = True
        elif self._rule_on and self._below >= 2:
            self._rule_on = False
        self._steps.append((dev, score, self.cue_enabled and self._rule_on))
        # The same extract_features call that fed the model: its band shares and its freeze index.
        self._features = {
            "band_power": {
                "walk": _sig(feats["low_frequency_ratio"]),
                "freeze": _sig(feats["mid_frequency_ratio"]),
                "fast": _sig(feats["high_frequency_ratio"]),
            },
            "freeze_index": _sig(feats["mid_to_low_ratio"]),
        }

    # ---------- what the dashboard reads ----------

    def status(self):
        with self._lock:
            return self._status(self._clock())

    def configure(self, change):
        """Apply a checked POST /api/config body; it acts from the next score step."""
        with self._lock:
            if "threshold" in change:
                self.threshold = float(change["threshold"])
            if "cue_enabled" in change:
                self.cue_enabled = change["cue_enabled"]
            return self._status(self._clock())

    def live(self, seconds=10.0):
        with self._lock:
            now = self._clock()
            samples = {"t": []}
            samples.update({c: [] for c in CHANNELS})
            scores = []
            marked = None
            if self._offset is not None:
                offset = self._offset
                cut = now - seconds - offset   # the oldest device time to send
                devs = list(self._dev)
                first = bisect.bisect_left(devs, cut)
                samples["t"] = [round(d + offset, 6) for d in devs[first:]]
                for c, digits in zip(CHANNELS, DIGITS):
                    samples[c] = [round(v, digits) for v in list(self._values[c])[first:]]
                scores = [{"t": round(d + offset, 6), "score": round(s, 4), "cue": cue}
                          for d, s, cue in self._steps if d >= cut]
                marked = _marked_stretches(samples["t"], list(self._marks)[first:])
            return {
                "server_time": round(now, 4),
                "samples": samples,
                "scores": scores,
                "features": self._features if scores else None,
                "marked_freeze": marked,
            }

    def _status(self, now):
        return {
            "contract_version": CONTRACT_VERSION,
            "source": self.source,
            "connected": self._last_arrival is not None and now - self._last_arrival < CONNECTED_S,
            "sample_rate_hz": self._sample_rate(),
            "model": {"name": MODEL_NAME, "loaded": self._model is not None, "stand_in": False},
            "threshold": self.threshold,
            "cue_enabled": self.cue_enabled,
            "server_time": round(now, 4),
        }

    def _sample_rate(self):
        """Samples per second over the newest few seconds of device time, or None if too few."""
        if len(self._dev) < 2:
            return None
        newest = oldest = self._dev[-1]
        n = 0
        for d in reversed(self._dev):
            if newest - d > RATE_SPAN_S:
                break
            oldest = d
            n += 1
        span = newest - oldest
        return round((n - 1) / span, 1) if span >= 0.5 else None


def _marked_stretches(times, marks):
    """The stretches of samples labelled as a freeze (contract 1.1, marked_freeze), oldest first.
    None when no sample sent carries a label: the source has no marks, so the screen draws none."""
    if all(m is None for m in marks):
        return None
    stretches = []
    start = prev = None
    for t, m in zip(times, marks):
        if m and start is not None and t - prev > GAP_S:   # a gap in the data ends a stretch
            stretches.append({"start": start, "end": prev})
            start = None
        if m:
            start = t if start is None else start
            prev = t
        elif start is not None:
            stretches.append({"start": start, "end": prev})
            start = None
    if start is not None:
        stretches.append({"start": start, "end": prev})
    return stretches


class ReplaySample(BaseModel):
    timestamp_us: int
    ax_g: float
    ay_g: float
    az_g: float
    gx_dps: float
    gy_dps: float
    gz_dps: float
    marked_freeze: bool | None = None   # the recording's own label for this sample; None = not labelled


class ReplayBatch(BaseModel):
    samples: list[ReplaySample] = Field(min_length=1, max_length=256)


def contract_router(session):
    router = APIRouter()

    @router.get("/api/status")
    def get_status():
        return session.status()

    @router.get("/api/live")
    def get_live(seconds: float = Query(10.0, gt=0, le=MAX_SECONDS)):
        return session.live(seconds)

    @router.post("/api/config")
    async def post_config(request: Request):
        try:
            change = json.loads(await request.body())
        except ValueError:
            raise HTTPException(status_code=400, detail="the body is not valid JSON")
        problem = config_problem(change)
        if problem:
            raise HTTPException(status_code=422, detail=problem)
        return session.configure(change)

    @router.post("/api/replay/batch")
    def post_replay_batch(batch: ReplayBatch):
        score = session.add_samples([s.model_dump() for s in batch.samples], source="replay")
        return {"received": len(batch.samples), "score": score}

    return router
