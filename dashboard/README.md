# StrideSense AI dashboard

**This project is a prototype and is not medical advice.** It is a research prototype, not a medical
device. The number it shows is an *experimental similarity score*: how much the last 2 seconds of leg
movement resemble the freeze-like movement in the public Daphnet dataset. It never diagnoses anything.

Two screens in the browser:

- **Live**: what the sensor on the lower leg is picking up right now, the score, and when the rhythmic cue
  (the sensor's beep) is on. For a physiotherapist or movement researcher running a supervised walking session.
- **Evaluation**: how well the model did in testing. It answers three questions: does it beat a simple
  baseline, who does it fail for, and how many false alarms does it make on our own cheap sensor?

## Try it (needs only Python 3.11 or newer; installs nothing)

```
python serve.py --demo --sample-results
```

(On macOS and Linux, type `python3` instead of `python`.)

Open the address it prints (usually http://127.0.0.1:8080/). This plays the **simulated demo** (the
screen says SIMULATED) and shows the **sample results** (the screen says SAMPLE DATA in red). Nothing
made up ever appears without one of those labels. The charts work without internet.

| Command | What you get |
|---|---|
| `python serve.py` | Live data from the backend at http://127.0.0.1:8000, results from the `results/` folder next to this one. If the backend is not running the screen says so and offers the simulated demo; it never switches by itself. |
| `--demo` | Start with the simulated demo instead. You can switch between the two on the live screen at any time (Source). |
| `--backend URL` | A different backend address, for example `--backend http://127.0.0.1:8001`. |
| `--results FOLDER` | Read `evaluation.json` and `crossdevice.json` from another folder. |
| `--sample-results` | Show the bundled sample results (always marked SAMPLE DATA). |
| `--port 8090` | The first port to try. If it is busy, the next free one is used and printed. |
| `--demo-start 15` | Start the 60 s demo script at second 15, for example so a recording reaches the tremor quickly. |
| `--demo-hold` | Freeze the demo clock (for screenshots). |

Only this computer can open the dashboard (it listens on 127.0.0.1). Ctrl+C stops it.

### The simulated demo script (repeats every 60 s)

| Seconds | Movement | What the screen shows |
|---|---|---|
| 0–18 | walking | score about 1 to 5 |
| 18–27 | freeze-like trembling (about 5 times a second) | score climbs to 57–88; the cue switches on at about 20.5 s (two steps in a row above 50) |
| 27–38 | walking | the cue switches off after two steps below the threshold |
| 38–46 | standing still | score 0 |
| 46–52 | walking | low score |
| 52–54.5 | hesitant shuffle | one step just above 50: "Above cue threshold", but no cue (it needs two in a row) |
| 54.5–60 | walking | low score |

The demo's score is a stand-in formula (the freeze index of the window), not the trained model, and the
screen says so.

## What the live screen shows

The look comes from the team's React frontend (dark navy, sidebar, cards); the content is this dashboard's.

- **Sidebar:** the two screens; a "System status" card saying where the data comes from and its rate, whether
  the backend answers and which model is loaded; the switch between real data and the simulated demo; the
  disclaimer.
- **Top bar:** the LIVE / REPLAY / SIMULATED badge, Pause view and Details.
- **Cards:** the experimental similarity score (0 to 100) with one line saying what it means and a bar with a
  tick at the cue threshold; the status in words, colour and shape (teal circle below the threshold, amber
  diamond above it, grey triangle for a problem) and whether the rhythmic cue is playing, with one line saying
  what the cue is; the cue settings (threshold, allow the cue).
- **Charts:** one sentence saying what is on screen, then the last 10 s of leg movement with the 2 s being
  scored shaded, and the score history on the same time axis (dashed threshold, amber shading where the
  backend had the cue on; moving the slider later never rewrites that). A key above each chart says what each
  shading means. During a replay, the stretches the recording's own labels mark as a freeze are **striped** on
  both charts, so anyone can see whether the score rises during the real freezes (the demo stripes its
  scripted tremor). Hovering one chart shows the same moment on both.
- **Details** opens a drawer with the technical extras: "Why this score?" (how the movement splits across the
  walking rhythm, the freeze band and fast jolts), the method facts, and the six raw sensor channels.
- **When something is wrong**, the number becomes "–" and the status says what: dashboard server not
  running, backend not reachable (with Retry and Use simulated demo), unexpected data (naming the first
  wrong field), model not loaded, or no sensor data for N seconds.

## What the evaluation screen shows

- **Does it beat a baseline?** The answer in one sentence, worked out from the results file, then our
  Random Forest next to the Freeze-Index threshold and "always no freeze": freeze episodes missed and
  false alarms per minute, both "fewer is better", plus why 90% accuracy means little here. Every other
  number is under "All the numbers".
- **Who it fails for:** every participant, including the weak ones (highlighted, each with the reason in
  words), with "n/a" where a number is undefined (S04 and S10 never froze), and plotted failure examples
  with the team's explanation.
- **Our ESP32 test:** false alarms per minute on our own sensor (walking, sitting, stairs) next to the
  Daphnet rate measured the same way.
- **Method and credits** at the bottom. Each part says "not available yet" until its results file exists.

## For teammates

Everything the backend and the evaluation script need is in [`contract/`](contract/): the plain-language
[contract](contract/CONTRACT.md), a JSON Schema per payload, examples, filled-in sample results, and a checker.
The team's backend implements the live part in [`../backend/dashboard_api.py`](../backend/dashboard_api.py),
and [`../backend/evaluate.py`](../backend/evaluate.py) writes `../results/evaluation.json`.

```
python contract/check_contract.py backend http://127.0.0.1:8000
python contract/check_contract.py results ../results/evaluation.json ../results/crossdevice.json
```

## Tests

| Command (from this folder) | What it checks |
|---|---|
| `node --test` | The screen logic: every state, wording rule, badge, banner, "n/a" and chart series, fed with the contract's examples and deliberately broken variants. |
| `python -m unittest discover -s tests/server` | The local server over HTTP: the demo against the schemas and the recorded script, config round trips, the source switch, passing requests to a stand-in backend, the explicit error when the backend is down, results files, refused paths, and the checker. |
| `node tests/views/check_views.mjs --out shots` | Opens every screen state in a headless Edge at 1920×1080 and 1366×768: no page scrolling, none of the forbidden words, badges and disclaimer present, charts drawn; saves screenshots. Needs `playwright-core` (set `PLAYWRIGHT_CORE` to its `index.mjs`), which the dashboard itself does not install. |

## Honesty rules built in

- The score is always labelled "Experimental similarity score"; the words "detected" and "diagnosis"
  never appear (results text that contains them is refused and the checker names it).
- Made-up data is always badged SIMULATED; placeholder results always carry the red SAMPLE DATA banner.
- The dashboard never falls back to made-up data on its own.
- Nothing on screen identifies the team, school or computer.

## Credits

- **Daphnet Freezing of Gait dataset:** M. Bächlin et al., "Wearable assistant for Parkinson's disease
  patients with the freezing of gait symptom", IEEE Transactions on Information Technology in
  Biomedicine 14(2), 436–446, 2010. Licence CC BY 4.0.
- **Apache ECharts 6.1.0** (Apache-2.0), shipped in [`vendor/echarts/`](vendor/echarts/) with its LICENSE
  and NOTICE; it includes code from d3 (BSD 3-Clause, `vendor/echarts/licenses/LICENSE-d3`).
- **Atkinson Hyperlegible Next** typeface by the Braille Institute (SIL Open Font License 1.1), shipped in
  [`vendor/fonts/atkinson-hyperlegible-next/`](vendor/fonts/atkinson-hyperlegible-next/) with its licence.
  It was designed for legibility, so similar letters and numbers are easy to tell apart.
- **AI tools:** built with the help of Claude Code (Anthropic), an AI coding assistant.

## Files

```
serve.py              the one command: local server, simulated demo, pass-through to the backend
index.html            live screen          evaluation.html   evaluation screen
css/app.css           the look (light theme, teal data colour, amber only above the threshold)
js/model/             the screen logic (pure functions, fully tested)
js/*.js               drawing and polling (no decisions)
contract/             the contract kit for teammates
tests/                model tests, server tests, the screen check and shared broken-data fixtures
vendor/               the chart library (ECharts) and the typeface, each with its licence
prototype-live-layouts/   the throwaway prototype of layout C, the one the team picked; safe to delete with the team's OK
```
