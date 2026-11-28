# StrideSense AI: frontend decisions

From the design interview on 2026-11-14. Rounds 1 and 2 are agreed and the team picked layout C from the prototype. The go was given on 2026-11-14 ("start building") and the build follows `SPEC.md`; `README.md` says how to run it. The full spec, with user stories and the data contract, is `SPEC.md` next to this file.

## Scope

- We build the dashboard (two screens), the data contract and the mock data. The firmware, the FastAPI/serial backend, model training and evaluation, and the Colab notebook belong to teammates.
- Named user: a physiotherapist or movement researcher running a supervised walking session. The patient wears the sensor and hears the cue.
- The ESP32 works but is not integrated yet, so development runs on a simulated stream. A no-hardware mode (badged SIMULATED or REPLAY) stays in the finished product.
- Code lives in `D:\StrideSense-AI\dashboard\`. The team owns git and GitHub.

## Data

- One source layer: the real backend over HTTP, or the built-in simulated demo. It never falls back to simulated data silently; if the backend is unreachable, the screen says so.
- Contract: poll about 4 times a second for recent samples, scores and status; send back the threshold and cue on/off. We write `CONTRACT.md`, a JSON schema and a checker script for the backend teammate. The model teammate writes `results/evaluation.json` (and optionally `results/crossdevice.json`) with an `is_sample` flag.
- The backend sends a cue on/off flag with every score step, so the cue-on shading shows what actually happened (the prototype recomputes it from the current threshold, which the real app must not do).

## Screen 1: Live (layout C, Console)

Arrangement: a left rail with the score, status, cue, controls, a few facts and the disclaimer; the main area with the status badges and a Raw channels button, the acceleration chart, the score chart (hovering one shows the same moment on both), a "Why this score?" strip, and the raw channels opening inline.

Content: status (LIVE / REPLAY / SIMULATED, connection, measured sample rate) · a large "Experimental similarity score" from 0 to 100 with the threshold marked and a plain status line · acceleration magnitude for the last 10 s with the model's 2 s window shaded · score history on the same time axis with the threshold and cue-on shading · the six raw channels collapsed · an optional "Why this score?" panel of band shares · three controls: threshold, cue on/off, pause view. No history, no recording.

## Screen 2: Evaluation

Same console style as screen 1. Three tabs. (1) Does it beat a baseline: Random Forest vs the Freeze-Index threshold vs "always no freeze", with missed freezes and false alarms shown separately, in words and per minute. (2) Who it fails for: every participant including the bad folds, S04 and S10 shown as n/a plus false alarms, and 2–3 plotted failure examples. (3) Our ESP32 test: false alarms per minute for walking, sitting and stairs against the Daphnet rate. A method-and-credits footer. Any missing results file shows "not available yet".

## Guard rails

Always "experimental similarity score", never "detected" or "diagnosis" · the footer "Research prototype, not a medical device and not medical advice" on both screens · a red SAMPLE DATA banner whenever `is_sample` is true · nothing that identifies the team on screen (Round 1 review is blind).

## Look

Calm light theme, teal accent `#00809a`, amber `#d97a06` only for above-threshold (both passed a colour-blind safety check), large numerals, no scrolling at 1920×1080, readable at 1366×768.

## Agreed (go given 2026-11-14)

1. **Stack:** a plain web app (HTML, CSS, JavaScript modules and ECharts, no build step) served by a standard-library `serve.py` that also plays the simulated backend and passes `/api` calls to the teammate's FastAPI. Fallback: Streamlit.
2. **Tests** only at three seams: contract to screen data, wording and presentation rules, and `serve.py` over HTTP. The look is checked with screenshots in Edge. Tools: `node --test` and `python -m unittest`.
3. **Skills:** `/prototype` and `/tdd` yes; `/implement` no (it commits); `/code-review` after the first commit.
4. **Layout:** C · Console, picked by the team on 2026-11-14.

## Order of work after the go

`CONTRACT.md` + schema + examples → `serve.py` (demo + pass-through, with an explicit MIME map) → screen 1 in layout C, rebuilt properly → screen 2 on sample results → checks in Edge → README for teammates. Credit Apache ECharts (Apache-2.0) and ship its LICENSE and NOTICE with the vendored file.
