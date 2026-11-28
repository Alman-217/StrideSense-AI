# StrideSense AI: data contract, version 1.1

This is the agreement between the dashboard and the two parts other teammates build:

- **the backend** (FastAPI + the USB serial reader), which sends live data, and
- **the evaluation script** (model teammate), which writes the results files.

If your part follows this page, the screens work with it without last-minute surprises. The checker at
the bottom tells you exactly what does not match.

```
ESP32 sensor --USB--> backend (FastAPI) --HTTP--> serve.py (dashboard) --> browser: live screen
evaluation script --> results/evaluation.json, results/crossdevice.json --> serve.py --> browser: evaluation screen
```

## Ground rules (both teammates)

- **JSON, UTF-8, field names exactly as written here.** Extra fields are allowed and ignored, except in a
  `POST /api/config` body.
- **Scores and the threshold are 0 to 1.** The screen multiplies by 100 and rounds. Rates in the results
  files are also 0 to 1, never percentages.
- **Units:** acceleration in g, rotation in degrees per second, time in seconds.
- **One clock for every time.** `server_time`, `samples.t` and `scores[].t` are all seconds on the
  backend's own clock, for example `time.monotonic()` read when a sample arrives. Do not send the ESP32's
  microsecond counter unless you convert it to that clock first; the screen compares these times to decide
  whether data is stale.
- **Never NaN or Infinity.** Python's `json` writes them by default and browsers then cannot read the
  reply. Write with `json.dumps(..., allow_nan=False)` and use `null` where this page allows it.
- **Undefined is `null`, never 0.** For example recall for a participant who never froze.
- **Words.** The number is an *experimental similarity score*. No text you send may contain the words
  "detected" or "diagnosis" (or "diagnose", "diagnostic"); the dashboard refuses such text. It is a
  research prototype, not a medical device.

## How the dashboard reaches the backend

- `serve.py` (the dashboard's small local server) runs at `http://127.0.0.1:8080` and forwards every
  `/api/...` request to the backend, by default `http://127.0.0.1:8000`. Point it somewhere else with
  `python serve.py --backend http://127.0.0.1:8001`. The browser never talks to FastAPI directly, so
  **you need no CORS settings.**
- `serve.py` waits 2.5 s for an answer. If the backend does not answer, the screen says "Backend not
  reachable" and offers Retry or the simulated demo. It never switches to made-up data by itself.

## `GET /api/status`

Asked about once a second and right after every config change.

| Field | Type | Meaning |
|---|---|---|
| `contract_version` | text | `"1.1"`. The dashboard accepts any `1.x`. |
| `source` | `"serial"`, `"replay"` or `"simulated"` | Where samples come from. The screen badge shows LIVE, REPLAY or SIMULATED. |
| `connected` | true/false | true while samples are arriving. |
| `sample_rate_hz` | number or null | Measured samples per second over the last few seconds. About 64 expected; more than 10% away from 64 shows a warning. |
| `model.name` | text | Short model name shown on screen. |
| `model.loaded` | true/false | false until the model can score; the screen then says "Model not loaded". |
| `model.stand_in` | true/false | true if scores come from a stand-in formula instead of the trained model. |
| `threshold` | number 0 to 1 | The cue threshold in use. |
| `cue_enabled` | true/false | false when the rhythmic cue is switched off. |
| `server_time` | number | The backend's current time, same clock as the samples. |

Example: [`examples/status.json`](examples/status.json)

```json
{
  "contract_version": "1.1",
  "source": "serial",
  "connected": true,
  "sample_rate_hz": 63.9,
  "model": { "name": "Random Forest (Daphnet)", "loaded": true, "stand_in": false },
  "threshold": 0.5,
  "cue_enabled": true,
  "server_time": 1523.25
}
```

## `GET /api/live?seconds=10`

Asked about 4 times a second. Answer with everything from the last `seconds` seconds (the dashboard
always asks for 10).

| Field | Type | Meaning |
|---|---|---|
| `server_time` | number | The backend's current time. |
| `samples.t` | list of numbers | Sample times, **oldest first**. |
| `samples.ax`, `ay`, `az` | lists of numbers | Acceleration in g. **Same length as `samples.t`.** |
| `samples.gx`, `gy`, `gz` | lists of numbers | Rotation in degrees per second. Same length as `samples.t`. |
| `scores` | list, oldest first | One step every 0.5 s. |
| `scores[].t` | number | Time of the newest sample in the scored 2 s window (128 samples). |
| `scores[].score` | number 0 to 1 | The experimental similarity score for that window. |
| `scores[].cue` | true/false | Whether the cue was **actually on** at that step. Keep a history; never recompute old steps when the threshold changes. |
| `features` | object or null, optional | The newest window's band powers and freeze index for the "Why this score?" strip. Leave it out if you do not compute them. |
| `features.band_power.walk` | number ≥ 0 | Power of the acceleration magnitude from 0.5 to 3 Hz. |
| `features.band_power.freeze` | number ≥ 0 | Power from 3 to 8 Hz. |
| `features.band_power.fast` | number ≥ 0 | Power from 8 to 15 Hz. Any consistent unit; the screen shows each band's share. |
| `features.freeze_index` | number ≥ 0 | freeze power divided by walk power. |
| `marked_freeze` | list or null, optional (1.1) | Stretches the data **itself** marks as a freeze, each `{"start": t, "end": t}` on the same clock as `samples.t`, oldest first, `end` not before `start`. A replay sends its recording's labels; the simulated demo sends its scripted tremor. The screen stripes them on both charts so viewers can see whether the score rises during real freezes. Send `null` (or leave it out) when the source has no labels, which is always the case for live sensor data; send `[]` when it has labels but no freeze falls in the samples sent. |

The screen draws the acceleration magnitude, √(ax² + ay² + az²), which is the same quantity the model uses.
Data counts as **stale** ("No sensor data for N s") when the newest sample is more than 1 s older than
`server_time`, or when `connected` is false.

Example (shortened to 0.25 s; a real answer has 640 samples and 20 score steps):
[`examples/live.json`](examples/live.json)

## `POST /api/config`

The only way the dashboard changes anything. Send the body as JSON.

| Field | Type | Meaning |
|---|---|---|
| `threshold` | number 0 to 1, optional | New cue threshold. |
| `cue_enabled` | true/false, optional | false switches the rhythmic cue off. |

- At least one field. Any other field, or a value out of range, is refused with **HTTP 422** and a short
  message in `detail`. A FastAPI Pydantic model with `Field(ge=0, le=1)` and `extra="forbid"` does this.
- The answer is the **new status** (same format as `GET /api/status`). The screen shows the new threshold
  only once a status reports it, and snaps the slider back if the change is refused.
- A new threshold applies from the next score step. Steps already scored keep the cue state they had.

Example request: [`examples/config-request.json`](examples/config-request.json)

## The cue rule (the backend owns it)

- The cue switches **on** after two score steps in a row at or above the threshold, and **off** after two
  steps in a row below it.
- While `cue_enabled` is false the cue stays off (`cue: false` on every step). You may keep counting
  steps meanwhile, so switching it back on during a high stretch starts the cue at once.
- The dashboard never decides the cue; it only shows what you report.

## Errors

| Who | When | What the dashboard gets |
|---|---|---|
| `serve.py` | The backend does not answer within 2.5 s or refuses the connection | HTTP 502 with `{"error": "backend_unreachable", "message": "..."}` |
| The backend | Anything that is not 2xx | The screen shows "Unexpected data from the backend" with the HTTP code |
| The backend | A reply that breaks this contract | The screen shows "Unexpected data from the backend" and names the first wrong field |

## Results files (model teammate)

Put them in the repository's `results/` folder: `results/evaluation.json` and, optionally,
`results/crossdevice.json`. `serve.py` reads that folder by default (`--results` points elsewhere).
Each section of the evaluation screen says "not available yet" while its file is missing.

Filled-in examples (placeholder numbers, marked as samples):
[`sample-results/evaluation.json`](sample-results/evaluation.json) and
[`sample-results/crossdevice.json`](sample-results/crossdevice.json).
`python serve.py --sample-results` shows them, under a red SAMPLE DATA banner.

### Definitions (the same in both files)

- **Window:** 2 s of samples (128 at 64 Hz), one every 0.5 s. Say in `method` how a window gets its
  freeze or no-freeze label.
- **tp / fp / tn / fn:** window counts at the cue threshold. tp = freeze windows scored at or above it,
  fn = freeze windows scored below it (missed), fp = non-freeze windows at or above it, tn = the rest.
- **False alarm:** the cue switching on (two steps in a row at or above the threshold) while there is no
  true freeze, **counted per minute of non-freeze time**.
- **Missed freeze episode:** a labelled freeze episode during which the cue never switched on.

### `evaluation.json`

| Field | Meaning |
|---|---|
| `schema_version` | `"1.0"` |
| `is_sample` | true for placeholder numbers (red SAMPLE DATA banner), false for real results. |
| `generated_at` | When the evaluation ran, with a time zone: `datetime.now(timezone.utc).isoformat(timespec="seconds")` |
| `dataset` | `name`, `participants`, `windows`, `freeze_share` (0 to 1), `window_s`, `step_s`, `sampling_hz`, `freeze_episodes` |
| `cross_validation` | `scheme` (`"GroupKFold"`), `groups` (`"participant"`), `folds` |
| `models.random_forest`, `models.freeze_index_threshold`, `models.always_no_freeze` | Each: `tp`, `fp`, `tn`, `fn`, `precision`, `recall`, `f1`, `balanced_accuracy`, `accuracy` (0 to 1 or null), `false_alarms_per_min` (number or null), `missed_freeze_episodes` (whole number or null). |
| `participants[]` | One entry per participant, including the bad ones: `participant` (`"S01"`), `has_freeze` (false for S04 and S10), `freeze_episodes`, and the same metrics for `random_forest` and `freeze_index_threshold`. |
| `failure_examples[]` | Two or three, at least one missed freeze and one false alarm: `kind` (`"missed_freeze"` or `"false_alarm"`), `participant`, `sampling_hz`, `magnitude_g` (exactly 128 values in g, oldest first), `score` (0 to 1), `threshold` (0 to 1), `label` (`"freeze"` or `"no_freeze"`), `note` (why you think it failed). |
| `method` | A short paragraph on how the model was trained and tested. |
| `limitations` | A list of short sentences. |
| `credits` | Extra credits from the model side (libraries, tutorials). The dashboard always shows Daphnet, Apache ECharts and the AI tools itself. |

### `crossdevice.json` (optional)

| Field | Meaning |
|---|---|
| `schema_version`, `is_sample`, `generated_at` | As above. |
| `threshold` | The cue threshold used (0 to 1), the same as for the Daphnet rate. |
| `device` | Sensor and placement, for example "ESP32 + MPU-6500 on the outer lower leg, 64 Hz". |
| `activities[]` | `activity` (walking, sitting, stairs, ...), `minutes`, `alarms` (times the cue switched on), `false_alarms_per_min`. Nobody in these recordings freezes, so every alarm is a false alarm. |
| `daphnet_false_alarms_per_min` | The Random Forest's Daphnet rate, measured the same way. |
| `note` | Optional short note shown under the chart. |

Write the files with `json.dump(results, fh, indent=2, allow_nan=False)` and turn NumPy numbers into
plain Python numbers first (`float(x)`, `int(n)`).

## The checker

Standard library only, nothing to install. Run it from the `dashboard` folder:

```
python contract/check_contract.py backend http://127.0.0.1:8000
python contract/check_contract.py results ../results/evaluation.json ../results/crossdevice.json
```

It lists every mismatch it finds and ends with `OK` or the number of problems. Against a running backend
it only reads, and its config test sends back the current threshold and cue setting unchanged, so it never
changes a session in progress. For results files it also checks that the metrics agree with the window
counts.

## Versions

`contract_version` is `"1.1"` since 2026-11-15, when the optional `marked_freeze` was added to `/api/live`;
a backend still saying `"1.0"` keeps working. `schema_version` (results files) is `"1.0"`. Adding an
optional field raises the minor number and the dashboard keeps working; anything that breaks old readers
makes it 2.0, which this dashboard refuses.

## Files here

| Path | What |
|---|---|
| `schemas/*.schema.json` | One JSON Schema per payload and results file. These are what the checker and the dashboard check against. |
| `examples/` | A valid example of each live payload. |
| `sample-results/` | Filled-in results files marked `"is_sample": true`. |
| `check_contract.py` | The checker. |
