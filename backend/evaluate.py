"""Evaluate the StrideSense model for the dashboard's Evaluation screen.

Rebuilds exactly the windows, labels and features of train_model.py, uses the saved model's settings,
repeats its participant-level cross-validation (GroupKFold, 5 folds) and checks that it gets the same
four numbers as the saved model. Then it adds what the screen and the hackathon brief ask for:

- a baseline next to the model: the freeze index with a power gate (the Daphnet authors' method), its
  two thresholds chosen on the training participants of each fold, never on the person being tested;
- "always no freeze", which shows why accuracy alone means little when freezing is rare;
- false alarms per minute and missed freeze episodes, from running the cue rule (on after two 0.5 s
  steps in a row at or above the threshold, off after two below) over every step of every recording;
- results for every participant, and failure examples.

It writes ../results/evaluation.json in the format of dashboard/contract/CONTRACT.md. Run it from this
folder; it takes a few minutes:

    python evaluate.py --data data/daphnet
"""

import argparse
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import balanced_accuracy_score, f1_score, precision_score, recall_score
from sklearn.model_selection import GroupKFold

from features import extract_features

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "stridesense_rf.joblib"
DEFAULT_DATA = BASE_DIR / "data" / "daphnet"
DEFAULT_OUT = BASE_DIR.parent / "results" / "evaluation.json"

# The same windows and labels as train_model.py
SAMPLE_RATE = 64
WINDOW = 128          # 2 s
STRIDE = 32           # 0.5 s
MIN_LABELLED = 0.95   # windows with more unlabelled samples are skipped
FREEZE_AT = 0.80      # at least this share of freeze samples: a freeze window
NO_FREEZE_AT = 0.20   # at most this share: a no-freeze window; in between: left out of the counts
FOLDS = 5
THRESHOLD = 0.5       # the dashboard's default cue threshold


# ---------- data ----------

def band_powers(window):
    """Power of the mean-removed window in the walking (0.5-3 Hz), freeze (3-8 Hz) and fast (8-15 Hz)
    bands, computed exactly as in features.py."""
    x = window - np.mean(window)
    spectrum = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), d=1.0 / SAMPLE_RATE)
    return tuple(float(np.sum(spectrum[(f >= lo) & (f < hi)])) for lo, hi in ((0.5, 3), (3, 8), (8, 15)))


def load(data_dir, feature_names):
    """Every window with enough labelled samples, in train_model.py's order (sorted files, then time)."""
    files = sorted(Path(data_dir).rglob("*.txt"))
    if not files:
        raise SystemExit(f"No .txt recordings in {Path(data_dir).resolve()} (use --data).")
    recordings, cols = [], {k: [] for k in ("rec", "start", "target", "any_freeze", "fi", "power",
                                            "low", "mid", "high", "X")}
    for file in files:
        try:
            data = np.loadtxt(file)
        except Exception:
            continue
        if data.ndim != 2 or data.shape[1] != 11:
            continue
        match = re.search(r"(S\d+)", file.stem, re.IGNORECASE)
        if not match:
            continue
        magnitude = np.linalg.norm(data[:, 1:4], axis=1)
        labels = data[:, 10].astype(int)
        rec = len(recordings)
        recordings.append({"name": file.stem, "participant": match.group(1).upper(),
                           "magnitude": magnitude, "labels": labels})
        print(f"  {file.name}: {len(labels) / SAMPLE_RATE / 60:.1f} min")
        for start in range(0, len(magnitude) - WINDOW + 1, STRIDE):
            lw = labels[start:start + WINDOW]
            valid = np.isin(lw, [1, 2])
            if np.mean(valid) < MIN_LABELLED:
                continue
            share = np.mean(lw[valid] == 2)
            target = 1 if share >= FREEZE_AT else 0 if share <= NO_FREEZE_AT else -1
            window = magnitude[start:start + WINDOW]
            feats = extract_features(window, SAMPLE_RATE)
            low, mid, high = band_powers(window)
            for key, value in (("rec", rec), ("start", start), ("target", target),
                               ("any_freeze", bool(np.any(lw == 2))), ("fi", feats["mid_to_low_ratio"]),
                               ("power", low + mid), ("low", low), ("mid", mid), ("high", high),
                               ("X", [feats[n] for n in feature_names])):
                cols[key].append(value)
    steps = {k: np.asarray(v, dtype=float if k in ("fi", "power", "low", "mid", "high", "X") else None)
             for k, v in cols.items()}
    steps["participant"] = np.array([recordings[r]["participant"] for r in cols["rec"]])
    return recordings, steps


def episodes_of(labels):
    """(start, end) sample ranges of each labelled freeze episode."""
    is_freeze = np.concatenate([[False], labels == 2, [False]])
    edges = np.flatnonzero(np.diff(is_freeze.astype(int)))
    return list(zip(edges[::2], edges[1::2]))


# ---------- baseline ----------

def fit_baseline(fi, power, y):
    """The freeze-index threshold and power gate with the best balanced accuracy on these windows."""
    pos, neg = y == 1, y == 0
    best = (-1.0, 0.0, 0.0)
    for gate in np.unique(np.quantile(power, np.linspace(0.0, 0.6, 13))):
        moving = power >= gate
        for cut in np.unique(np.quantile(fi, np.linspace(0.5, 0.995, 100))):
            flagged = moving & (fi >= cut)
            score = (flagged[pos].mean() + (~flagged[neg]).mean()) / 2
            if score > best[0]:
                best = (score, float(cut), float(gate))
    return best[1], best[2]


# ---------- the cue rule over time ----------

def run_cue(steps, score):
    """Cue flag and switch-on moments per step, with the dashboard's cue rule. The rule restarts
    wherever a recording has unlabelled parts between steps."""
    cue = np.zeros(len(score), dtype=bool)
    switched_on = np.zeros(len(score), dtype=bool)
    above = below = 0
    on = False
    prev = (None, None)
    for k in range(len(score)):   # steps are in recording order, then time order
        here = (steps["rec"][k], steps["start"][k])
        if here[0] != prev[0] or here[1] - prev[1] != STRIDE:
            above = below = 0
            on = False
        if score[k] >= THRESHOLD:
            above, below = above + 1, 0
        else:
            above, below = 0, below + 1
        if not on and above >= 2:
            on = switched_on[k] = True
        elif on and below >= 2:
            on = False
        cue[k] = on
        prev = here
    return cue, switched_on


def episode_outcomes(recordings, steps, cue):
    """Per recording: number of freeze episodes and how many the cue missed (off for the whole episode)."""
    out = []
    newest = steps["start"] + WINDOW - 1
    for r, rec in enumerate(recordings):
        mine = steps["rec"] == r
        missed = []
        for s, e in episodes_of(rec["labels"]):
            during = mine & (newest >= s) & (newest < e)
            if not np.any(cue[during]):
                missed.append((s, e))
        out.append((len(episodes_of(rec["labels"])), missed))
    return out


# ---------- metrics ----------

def _ratio(num, den):
    return None if den == 0 else round(num / den, 4)


def metrics(y, flagged, false_alarms, non_freeze_min, n_episodes, n_missed):
    tp = int(np.sum(flagged & (y == 1)))
    fp = int(np.sum(flagged & (y == 0)))
    tn = int(np.sum(~flagged & (y == 0)))
    fn = int(np.sum(~flagged & (y == 1)))
    precision, recall = _ratio(tp, tp + fp), _ratio(tp, tp + fn)
    if precision is None or recall is None:
        f1 = None
    else:
        f1 = 0.0 if tp == 0 else round(2 * tp / (2 * tp + fp + fn), 4)
    balanced = None if tp + fn == 0 or tn + fp == 0 else round((tp / (tp + fn) + tn / (tn + fp)) / 2, 4)
    return {
        "tp": tp, "fp": fp, "tn": tn, "fn": fn,
        "precision": precision, "recall": recall, "f1": f1,
        "balanced_accuracy": balanced, "accuracy": _ratio(tp + tn, tp + fp + tn + fn),
        "false_alarms_per_min": None if non_freeze_min == 0 else round(false_alarms / non_freeze_min, 4),
        "missed_freeze_episodes": None if n_episodes == 0 else int(n_missed),
    }


# ---------- failure examples ----------

def describe_missed(row, freeze_power, score):
    """What the band powers show about a missed freeze window. Measured facts only; the team may
    replace this with its own explanation."""
    total = row["low"] + row["mid"] + row["high"]
    low, mid = (100 * row[b] / total if total else 0 for b in ("low", "mid"))
    stronger = 100 * np.mean(freeze_power < total)   # % of freeze windows with less movement
    if stronger <= 20:
        why = (f"The leg hardly moved: less movement than in {100 - stronger:.0f}% of the freeze windows, "
               "so it looked more like standing still")
    elif stronger >= 80:
        why = f"The leg moved more than in {stronger:.0f}% of the freeze windows, which looks more like walking"
    elif low > mid:
        why = (f"Most of the movement was in the slow 0.5-3 Hz walking band ({low:.0f}%), only {mid:.0f}% "
               "in the 3-8 Hz freeze band, so it looked like slow walking")
    elif score >= 35:
        why = (f"{mid:.0f}% of the movement was in the 3-8 Hz freeze band, as in many freezes, and the score "
               "came close: a lower threshold would catch it, but would also bring more false alarms")
    else:
        why = (f"{mid:.0f}% of the movement was in the 3-8 Hz freeze band, as in many freezes; the band "
               "powers alone do not show why the model scored it low")
    return f"{why}. Score {score:.0f}, below the cue threshold of 50."


def describe_false_alarm(row, freeze_mid_share, score, gap_s):
    total = row["low"] + row["mid"] + row["high"]
    mid = 100 * row["mid"] / total if total else 0
    more_than = 100 * np.mean(freeze_mid_share < mid / 100)
    return (f"The labels say no freeze (the nearest freeze is {gap_s:.0f} s away), but {mid:.0f}% of the "
            f"movement was in the 3-8 Hz freeze band, a larger share than in {more_than:.0f}% of the freeze "
            f"windows, so the model scored it {score:.0f} and the cue switched on.")


def failure_examples(recordings, steps, score, switched_on, outcomes):
    rows = lambda k: {b: steps[b][k] for b in ("low", "mid", "high")}  # noqa: E731
    total_power = steps["low"] + steps["mid"] + steps["high"]
    is_freeze = steps["target"] == 1
    freeze_power = total_power[is_freeze]
    freeze_mid_share = (steps["mid"] / np.where(total_power > 0, total_power, 1))[is_freeze]
    newest = steps["start"] + WINDOW - 1

    def example(kind, k, note):
        rec = recordings[int(steps["rec"][k])]
        start = int(steps["start"][k])
        return {
            "kind": kind, "participant": rec["participant"], "sampling_hz": SAMPLE_RATE,
            "magnitude_g": [round(float(v) / 1000.0, 4) for v in rec["magnitude"][start:start + WINDOW]],
            "score": round(float(score[k]), 4), "threshold": THRESHOLD,
            "label": "freeze" if steps["target"][k] == 1 else "no_freeze", "note": note,
        }

    # Missed freezes: the middle window of the longest missed episode, then the same for another person
    missed = []
    for r, (_, episodes) in enumerate(outcomes):
        for s, e in episodes:
            middle = np.flatnonzero((steps["rec"] == r) & (steps["target"] == 1) & (newest >= s) & (newest < e))
            if len(middle):
                missed.append((e - s, middle[len(middle) // 2], recordings[r]["participant"]))
    missed.sort(key=lambda m: -m[0])
    picked, people = [], set()
    for _, k, person in missed:
        if person not in people:
            picked.append(example("missed_freeze", k, describe_missed(rows(k), freeze_power, 100 * score[k])))
            people.add(person)
        if len(picked) == 2:
            break

    # A false alarm: the most confident switch-on at least 5 s away from any labelled freeze
    best = None
    for k in np.flatnonzero(switched_on & (steps["target"] == 0) & ~steps["any_freeze"].astype(bool)):
        rec = recordings[int(steps["rec"][k])]
        freeze_at = np.flatnonzero(rec["labels"] == 2)
        gap = np.min(np.abs(freeze_at - newest[k])) / SAMPLE_RATE if len(freeze_at) else np.inf
        if gap >= 5 and (best is None or score[k] > score[best[0]]):
            best = (k, gap)
    if best is not None:
        k, gap = best
        picked.insert(1, example("false_alarm", k, describe_false_alarm(rows(k), freeze_mid_share, 100 * score[k],
                                                                        min(gap, 999))))
    return picked[:3]


# ---------- main ----------

def main():
    parser = argparse.ArgumentParser(description="Write results/evaluation.json for the dashboard.")
    parser.add_argument("--data", default=str(DEFAULT_DATA), help="folder holding the Daphnet .txt files")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="where to write evaluation.json")
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1),
                        help="CPU threads for training (fewer uses less memory)")
    args = parser.parse_args()
    began = time.time()

    bundle = joblib.load(MODEL_PATH)
    names = bundle["feature_names"]
    params = bundle["model"].get_params()
    params["n_jobs"] = args.jobs
    saved = bundle.get("evaluation", {})

    print("Reading the recordings and computing features (train_model.py's windows)...")
    recordings, steps = load(args.data, names)
    X, target, groups = steps["X"], steps["target"].astype(int), steps["participant"]
    clean = target >= 0
    Xc, yc, gc = X[clean], target[clean], groups[clean]
    print(f"{len(yc)} labelled windows ({int(yc.sum())} freeze), {len(target)} steps in all")

    print("Participant-level cross-validation...")
    rf_score = np.zeros(len(target))
    base_score = np.zeros(len(target))
    oof = np.zeros(len(yc), dtype=int)
    folds = []
    for fold, (train, test) in enumerate(GroupKFold(n_splits=FOLDS).split(Xc, yc, gc), start=1):
        model = RandomForestClassifier(**params).fit(Xc[train], yc[train])
        oof[test] = model.predict(Xc[test])
        held_out = sorted(set(gc[test]))
        rows = np.isin(groups, held_out)
        rf_score[rows] = model.predict_proba(X[rows])[:, list(model.classes_).index(1)]
        cut, gate = fit_baseline(steps["fi"][clean][train], steps["power"][clean][train], yc[train])
        base_score[rows] = ((steps["fi"][rows] >= cut) & (steps["power"][rows] >= gate)).astype(float)
        folds.append({"held_out": held_out, "fi_threshold": cut, "power_gate": gate})
        print(f"  fold {fold}: {', '.join(held_out)}  (baseline: freeze index >= {cut:.2f}, power >= {gate:.0f})")
        del model

    check = {
        "precision": precision_score(yc, oof, zero_division=0),
        "recall": recall_score(yc, oof, zero_division=0),
        "f1": f1_score(yc, oof, zero_division=0),
        "balanced_accuracy": balanced_accuracy_score(yc, oof),
    }
    same = all(abs(check[k] - saved[k]) < 1e-9 for k in check if k in saved) and saved
    print("Check against the saved model's numbers: "
          + ("the same" if same else "DIFFERENT") + " | "
          + ", ".join(f"{k} {check[k]:.4f} (saved {saved.get(k, float('nan')):.4f})" for k in check))

    # Every model, overall and per participant
    non_freeze_min = {}
    for rec in recordings:
        p = rec["participant"]
        non_freeze_min[p] = non_freeze_min.get(p, 0.0) + np.sum(rec["labels"] == 1) / SAMPLE_RATE / 60
    results = {}
    for key, score in (("random_forest", rf_score), ("freeze_index_threshold", base_score),
                       ("always_no_freeze", np.zeros(len(target)))):
        cue, switched_on = run_cue(steps, score)
        false_alarm = switched_on & ~steps["any_freeze"].astype(bool)
        outcomes = episode_outcomes(recordings, steps, cue)
        results[key] = {"score": score, "false_alarm": false_alarm, "outcomes": outcomes, "switched_on": switched_on}

    def block(key, who=None):
        r = results[key]
        mine = clean if who is None else clean & (groups == who)
        recs = [i for i, rec in enumerate(recordings) if who is None or rec["participant"] == who]
        n_ep = sum(r["outcomes"][i][0] for i in recs)
        n_missed = sum(len(r["outcomes"][i][1]) for i in recs)
        fa = int(np.sum(r["false_alarm"] & (np.ones(len(target), bool) if who is None else groups == who)))
        minutes = sum(non_freeze_min.values()) if who is None else non_freeze_min[who]
        return metrics(target[mine], r["score"][mine] >= THRESHOLD, fa, minutes, n_ep, n_missed)

    models = {key: block(key) for key in results}
    people = sorted(set(groups))
    participants = []
    for who in people:
        recs = [i for i, rec in enumerate(recordings) if rec["participant"] == who]
        n_ep = sum(results["random_forest"]["outcomes"][i][0] for i in recs)
        participants.append({"participant": who, "has_freeze": n_ep > 0,
                             "freeze_episodes": int(n_ep), "random_forest": block("random_forest", who),
                             "freeze_index_threshold": block("freeze_index_threshold", who)})

    labelled = np.concatenate([rec["labels"][np.isin(rec["labels"], [1, 2])] for rec in recordings])
    total_episodes = sum(len(episodes_of(rec["labels"])) for rec in recordings)
    examples = failure_examples(recordings, steps, rf_score, results["random_forest"]["switched_on"],
                                results["random_forest"]["outcomes"])

    evaluation = {
        "schema_version": "1.0",
        "is_sample": False,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset": {
            "name": "Daphnet Freezing of Gait (shank accelerometer)",
            "participants": len(people),
            "windows": int(len(yc)),
            "freeze_share": round(float(np.mean(labelled == 2)), 4),
            "window_s": WINDOW / SAMPLE_RATE,
            "step_s": STRIDE / SAMPLE_RATE,
            "sampling_hz": SAMPLE_RATE,
            "freeze_episodes": int(total_episodes),
        },
        "cross_validation": {"scheme": "GroupKFold", "groups": "participant", "folds": FOLDS},
        "models": models,
        "participants": participants,
        "failure_examples": examples,
        "method": (
            "Random Forest (300 trees, depth up to 14, balanced class weights) on 14 features of the "
            "shank acceleration magnitude: statistics, the share of movement at 0.5-3, 3-8 and 8-15 Hz, "
            "the freeze index and spectral entropy, from 2 s windows every 0.5 s. A window counts as "
            "freezing when at least 80% of its labelled samples are freezing and as not freezing when at "
            "most 20% are; windows in between are left out of the window counts. The cue rule (on after two "
            "steps in a row at or above 50, off after two below) "
            "runs over every step of each recording to count false alarms and missed episodes. The "
            "baseline is the freeze index (3-8 Hz power over 0.5-3 Hz power) with a power gate, as in the "
            "dataset authors' method, with both thresholds chosen on the training participants of each fold."
        ),
        "limitations": [
            "Only 10 participants, all recorded in one lab, so the results may not hold for other people.",
            "S04 and S10 never froze, so we can only report their false alarms.",
            "Windows that are partly freezing (20-80%) are left out of the window counts; the false alarms "
            "and missed episodes use every step.",
            "A freeze shorter than about 1 s is hard to catch: the cue needs two 0.5 s steps in a row.",
            "A cue that switches on just before a labelled freeze starts counts as a false alarm here.",
            "The baseline's two thresholds were tuned for balanced accuracy on the training participants; "
            "the Random Forest uses the fixed threshold of 50.",
            "The model learned from the Daphnet shank sensor; how it transfers to our ESP32 sensor is not "
            "measured yet.",
            "The score is not a calibrated probability.",
        ],
        "credits": [
            "scikit-learn (BSD-3-Clause) for the Random Forest and the cross-validation",
            "NumPy and pandas (BSD-3-Clause) for the features",
            "FastAPI and Uvicorn (MIT) for the backend",
        ],
    }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(evaluation, fh, indent=2, allow_nan=False)
        fh.write("\n")

    print("\nRESULTS (cue threshold 50)")
    for key, m in models.items():
        print(f"  {key:24s} recall {m['recall']}  precision {m['precision']}  "
              f"false alarms/min {m['false_alarms_per_min']}  missed episodes {m['missed_freeze_episodes']}")
    for row in participants:
        m = row["random_forest"]
        print(f"  {row['participant']}: recall {m['recall']}  false alarms/min {m['false_alarms_per_min']}  "
              f"missed {m['missed_freeze_episodes']} of {row['freeze_episodes']}")
    print(f"\nWrote {out.resolve()} in {time.time() - began:.0f} s")


if __name__ == "__main__":
    main()
