# Spec: StrideSense AI dashboard (live screen + evaluation screen)

- **Labels:** ready-for-agent
- **Tracker:** none configured yet, so this spec is kept in the project folder instead of an issue tracker.
- **Built from:** the design interview of 2026-11-14 (three rounds), the live-layout prototype (the team picked layout C, "Console"), and the one-page decision summary.
- **Status:** being built since 2026-11-14. "Start building" was taken as the team's OK on the two test seams in *Testing Decisions*. The contract kit is in `contract/` (`CONTRACT.md` is the teammates' version of the contract below).

## Problem Statement

StrideSense AI is a hackathon research prototype: a cheap motion sensor on the outer lower leg streams movement 64 times a second to a laptop, a machine-learning model trained on the public Daphnet dataset turns the latest 2 seconds of movement into an *experimental similarity score* (how much the movement resembles freezing of gait in Parkinson's disease), and above a threshold the sensor plays a rhythmic cue.

Nobody can see any of this yet. A physiotherapist running a supervised walking session has no screen that shows what the sensor is picking up, what the score is, or when the cue fires. The judges have no screen that shows, honestly, how well the model did in testing and how it behaves on the team's own cheap sensor. On top of that, the sensor, the backend program and the model are being built by other teammates at the same time, so the screens have to work before those parts exist, and the parts must fit together at the end without last-minute surprises. Everything has to stay honest: the score is experimental, never a diagnosis, and simulated or sample data must never pass as real.

## Solution

A two-screen dashboard that opens in a web browser and starts with one command that needs only Python.

- **Live screen** (the team's two designs combined on 2026-11-15: this dashboard's content in the React frontend's dark look): a sidebar with the navigation, a system status card (data, backend, model), the data-source switch and the disclaimer; a top bar with the source badge, Pause and Details; a row of three cards (the large experimental similarity score with one plain line saying what it means; the plain-language status and the cue state with one line saying what the cue is; the cue settings); then one sentence saying what is on screen, the last 10 seconds of leg movement (the 2-second window being scored is shaded), the score history on the same time axis (threshold line, cue-on periods shaded), a key above each chart, and stripes wherever the data itself marks a freeze (a replay's labels, the demo script's tremor). A "Details" button opens a drawer with the "Why this score?" strip, the method facts and the six raw sensor channels.
- **Evaluation screen** (same console style): does the model beat a simple baseline (answered in one sentence worked out from the results), who does it fail for, and how many false alarms it makes on the team's own sensor, all read from results files the model teammate produces.
- **A small local server** serves the screens and either plays a clearly labelled **simulated demo** (a scripted 60-second walk with a freeze-like tremor) or passes data through from the teammate's **real backend**. It never switches to fake data on its own.
- **A contract kit** for the teammates: a plain-language contract document, schemas, example payloads, and a checker they can run against their backend or their results files.

The live screen carries a LIVE / REPLAY / SIMULATED badge. Every screen carries the disclaimer "Research prototype, not a medical device and not medical advice", and a red SAMPLE DATA banner shows whenever results are placeholders. (Until 2026-11-15 the evaluation screen also showed the live badge; a first-time viewer read "Live data · REPLAY" as describing the results, which are never live, so it was removed.)

## User Stories

1. As a physiotherapist, I want a large experimental similarity score from 0 to 100 that updates every half second, so that I can tell at a glance how freeze-like the patient's last 2 seconds of movement look.
2. As a physiotherapist, I want a plain status line ("Below cue threshold" or "Above cue threshold · rhythmic cue ON"), so that I don't have to interpret the number myself.
3. As a physiotherapist, I want the status to change shape and colour as well as words (a teal circle below the threshold, an amber diamond above it), so that I can read it from across the room or if I am colour-blind.
4. As a physiotherapist, I want to see whether the rhythmic cue is on right now, so that I know what the patient is hearing.
5. As a physiotherapist, I want the cue threshold marked on the score bar, so that I can see how close the score is to starting the cue.
6. As a physiotherapist, I want a "close to the threshold" hint when the score is within 10 points below the line, so that I can anticipate a cue.
7. As a physiotherapist, I want to move the cue threshold with a slider, so that I can make the cue more or less sensitive for this patient.
8. As a physiotherapist, I want the screen to show the threshold the system actually confirmed, not just where I dragged the slider, so that I know the sensor uses the new value.
9. As a physiotherapist, I want the slider to snap back with a short message if the change was refused or failed, so that the screen never shows a threshold that is not in use.
10. As a physiotherapist, I want to switch the rhythmic cue off and on, so that I can run parts of the session without beeping.
11. As a physiotherapist, I want "cue switched off" shown in the status when the score is high but the cue is disabled, so that I understand why there is no beep.
12. As a physiotherapist, I want the last 10 seconds of leg movement as a scrolling chart, so that I can relate the score to what the patient just did.
13. As a physiotherapist, I want the 2-second window the model is scoring shaded on that chart, so that I understand which movement produced the score.
14. As a physiotherapist, I want the score history directly under the movement chart on the same time axis, with the threshold line and the cue-on periods shaded, so that I can see when and for how long the cue fired.
15. As a physiotherapist, I want the cue-on shading to show what the system actually did at the time, so that moving the slider later does not rewrite history.
16. As a physiotherapist, I want hovering over either chart to show the same moment on both, so that I can read the movement and the score for one instant.
17. As a physiotherapist, I want a "Pause view" button that freezes the picture while data keeps arriving, so that I can point something out to the patient or a colleague.
18. As a physiotherapist, I want a clear "Paused · view frozen" marker while paused, and resuming to jump back to live data, so that I never mistake a frozen picture for the present.
19. As a physiotherapist, I want a clear "No sensor data for N s" state when the stream stops, so that I don't trust a score that is no longer updating.
20. As a physiotherapist, I want a clear message when the backend program cannot be reached, with "Retry" and "Use simulated demo" choices, so that the screen never quietly shows fake data.
21. As a physiotherapist, I want a warning when the measured sample rate is far from 64 per second, so that I know the score may be unreliable.
22. As a physiotherapist, I want to know when the model is not loaded, so that I can tell a setup problem from a low score.
23. As a physiotherapist, I want the whole live screen to fit a laptop display without scrolling, so that nothing important is out of sight during the session.
24. As a movement researcher, I want a "Why this score?" strip showing how the last 2 seconds of movement split across the walking rhythm (0.5–3 Hz), the freeze band (3–8 Hz) and the fast jolts (8–15 Hz), plus the freeze index, so that I can see what drives the score.
25. As a movement researcher, I want the "Why this score?" strip hidden when the backend does not send those numbers, so that I never see invented values.
26. As a movement researcher, I want to open the six raw sensor channels (acceleration and rotation in three directions) inline, so that I can check the sensor is mounted and working.
27. As a movement researcher, I want the raw channels collapsed by default, so that the main view stays simple.
28. As a movement researcher, I want the method facts on screen (data source, 2-second window of 128 samples, update every 0.5 s, the cue rule), so that I can explain the system during questions.
29. As anyone watching, I want a LIVE, REPLAY or SIMULATED badge always visible on the live screen, so that I know whether the data is real, recorded or made up.
30. As anyone watching, I want a note when the score comes from the demo's stand-in formula instead of the trained model, so that a simulated demo is never mistaken for model output.
31. As anyone watching, I want the footer "Research prototype, not a medical device and not medical advice" on every screen, so that nobody reads the score as a diagnosis.
32. As the team, I want the screens never to use the words "detected" or "diagnosis", so that we never overclaim what an experimental score means.
33. As a judge, I want the Random Forest's results next to the Freeze-Index-threshold baseline and an "always no freeze" guess, so that I can see how much the model actually adds.
34. As a judge, I want missed freezes and false alarms reported separately, in words and per minute, so that I can weigh the trade-off instead of one accuracy number.
35. As a judge, I want to see that "always no freeze" scores about 90% accuracy while catching nothing, so that I can tell the team understands why accuracy misleads here.
36. As a judge, I want results for every participant, including those where the model does badly, so that I can see where it fails.
37. As a judge, I want participants with no freezes (S04 and S10) shown as "n/a" for missed freezes, with their false alarms still reported, so that undefined numbers are not faked.
38. As a judge, I want the weakest participants highlighted, so that the failure cases are easy to find.
39. As a judge, I want two or three plotted failure examples (at least one missed freeze and one false alarm) with the team's explanation, so that I can see where it fails and why the team thinks so.
40. As a judge, I want false alarms per minute on the team's own ESP32 sensor for walking, sitting and stairs, next to the rate on Daphnet, so that I can judge whether the model transfers to a cheap sensor.
41. As a judge, I want the method and credits (Daphnet citation and licence, participant-level cross-validation, Apache ECharts, the AI tools used), so that I can check the evaluation is fair and properly credited.
42. As a judge, I want a red SAMPLE DATA banner whenever a results file is marked as a sample, so that placeholder numbers can never pass as real results.
43. As a judge, I want to see when each results file was generated, so that I know which run I am looking at.
44. As a team member, I want each evaluation section to say "not available yet" when its results file is missing, so that we can demo before every result exists.
45. As a team member, I want a message naming the problem field when a results file has the wrong format, so that the model teammate can fix it quickly.
46. As the presenter recording the 2-minute video, I want the simulated demo to follow a repeatable 60-second script (walking, a freeze-like tremor, walking, standing, walking, a hesitant shuffle), so that I can rehearse and record the cue firing on cue.
47. As the presenter, I want the screens to read clearly in a 1920×1080 recording and stay readable at 1366×768, so that the video is legible.
48. As the presenter, I want nothing on screen that identifies our team, school or computer, so that the blind review stays blind.
49. As the presenter at the live finals, I want the charts to work without internet once the app is started, so that bad Wi-Fi cannot break the demo.
50. As the presenter, I want to switch between the backend and the simulated demo without restarting, so that a loose USB cable does not end the demo.
51. As a team member, I want to start the dashboard with one command that needs only Python and installs nothing, so that anyone on the team or a reviewer can run it.
52. As a team member, I want that command to print the address to open and to pick the next free port if the usual one is busy, so that starting it is foolproof.
53. As a team member, I want the dashboard reachable only from this computer, so that nobody on the network can see or change it.
54. As a reviewer, I want a short README with the one-command demo and what each screen shows, so that I can check it works without the hardware.
55. As the backend teammate, I want a plain-language contract listing exactly which endpoints and fields the dashboard needs, with examples, so that I can build the backend without guessing.
56. As the backend teammate, I want a checker I can run against my running backend that lists every mismatch, so that integration does not fail at the last minute.
57. As the backend teammate, I want the dashboard to reach my backend through its own local server, so that I don't have to add cross-origin (CORS) settings to FastAPI.
58. As the backend teammate, I want threshold and cue on/off changes to arrive as one small config request, so that my backend stays the only owner of the cue logic.
59. As the backend teammate, I want the dashboard to show the cue state my backend reports for every score step, so that the cue history on screen matches what the device did.
60. As the model teammate, I want a documented results-file format with a filled-in sample file, so that my evaluation script writes exactly what the evaluation screen reads.
61. As the model teammate, I want the same checker to validate my results files, so that format problems show up before the demo.
62. As the model teammate, I want the false-alarm definition written down, so that the Daphnet and ESP32 false-alarm rates mean the same thing.
63. As a colour-blind viewer, I want the above-threshold state shown with a shape and words, not only amber, so that I can read it.
64. As a keyboard user, I want every control reachable and visibly focused, so that I can use the screen without a mouse.
65. As a viewer sensitive to motion, I want the pulsing cue animation to stop when my system asks for reduced motion, so that the screen is comfortable to watch.

## Implementation Decisions

### Stack and runtime
- A plain web app: HTML, CSS and JavaScript modules with no build step and no package install. Apache ECharts is the only library, vendored with the app so it works offline. Chosen by us under the team's instruction to use whatever is most beneficial; the agreed fallback was Streamlit.
- The browser only ever talks to the local server on the same origin. The local server is one Python script using only the standard library, bound to 127.0.0.1, with an explicit content-type map (Windows can otherwise serve JavaScript as plain text, which browsers refuse to run as modules).

### Modules
1. **Local server.** Serves the dashboard's own files and the results folder, nothing else. Two modes: *demo* (it plays the backend's role with the simulated stream) and *backend* (it forwards `/api/*` requests to the teammate's FastAPI at a configured address). It has its own small control endpoints, outside `/api`, to report and switch the mode at runtime. When the backend cannot be reached it answers with an explicit error and never switches to demo by itself.
2. **API client.** The browser's only way to get data: read status, read the live window, send config, switch mode, read a results file. Errors come back as typed failures, never as empty data.
3. **Screen model.** Pure functions with no page or chart code: one turns the status payload, the live payload, the view settings (paused, raw channels open) and the current time into everything the live screen shows; the other turns the two results files into everything the evaluation screen shows. All wording, rounding, states, badges, banners, "n/a" handling and chart series are decided here. This is the main test seam.
4. **Views.** Thin page and chart code for layout C and the evaluation tabs. They draw what the screen model says and forward clicks to the API client. No decisions live here.
5. **Contract kit.** The contract document in plain language, a schema for every payload and results file, valid example payloads (also used as test fixtures), a filled-in sample results file marked as a sample, and a standard-library checker that validates a running backend or a results file against the schemas and lists every mismatch.

### Live API contract (implemented by the backend; played by the local server in demo mode)
- `GET /api/status`, polled about once a second and after every config change: contract version; source (serial, replay or simulated); connected (whether samples are arriving); measured sample rate in Hz, or none; model name, whether it is loaded, and whether it is a stand-in; threshold from 0 to 1; cue enabled; the backend's current time in seconds.
- `GET /api/live?seconds=10`, polled about 4 times a second: the backend's current time; samples as equal-length arrays, oldest first, of time in seconds and the six channels (acceleration x/y/z in g, rotation x/y/z in degrees per second); scores as a list of steps every 0.5 s, each with time, score from 0 to 1 and the cue state the backend actually applied at that step; optionally the latest window's band powers (0.5–3, 3–8, 8–15 Hz) and freeze index; and optionally (contract 1.1, added 2026-11-15) `marked_freeze`, the stretches the data itself marks as a freeze, as start and end times on the same clock. A replay sends its recording's labels, the demo sends its scripted tremor, live sensor data sends null. The screen stripes them on both charts so a viewer can see whether the score rises during real freezes.
- `POST /api/config` with an optional threshold from 0 to 1 and an optional cue-enabled flag; the answer is the new status.
- The screen shows scores and thresholds multiplied by 100 and rounded. The dashboard computes acceleration magnitude (the square root of the sum of the squared axes) for the movement chart, the same quantity the model uses.
- Data counts as stale when the newest sample is more than 1 second older than the backend's current time, or when polling fails.

### Results files contract (written by the model teammate's evaluation)
- **Evaluation results:** schema version; is-sample flag; generation time; a dataset summary (participants, windows, share of freeze time, window and step length); the cross-validation scheme (participant-level GroupKFold); three models (Random Forest, Freeze-Index threshold, always "no freeze"), each with true/false positive and negative counts, precision, recall, F1, balanced accuracy, accuracy, false alarms per minute and missed freeze episodes, where any metric that is undefined is null; a per-participant list with the same metrics for the model and the baseline plus whether the participant had any freezes; two to three failure examples, each with its kind, participant, sampling rate, 128 magnitude values, score, label and a short note; plus method text, limitations and credits.
- **Cross-device results (optional):** schema version; is-sample flag; generation time; threshold; device description; per activity (walking, sitting, stairs and any others): minutes, alarms and false alarms per minute; the Daphnet false-alarm rate measured the same way.
- **False alarm,** for both files: the cue switching on while there is no true freeze, counted per minute of non-freeze time.
- The local server serves results only from the folder it is given. A start-up option points it at the bundled sample files, and the screen then shows the SAMPLE DATA banner.

### Cue ownership
- The backend owns the cue rule: the cue switches on after two score steps in a row at or above the threshold, and off after two in a row below it. The dashboard only displays the cue state it receives (per step and current) and sends threshold and cue-enabled changes. In demo mode the local server plays this role.

### Simulated demo (from the prototype)
- A deterministic, repeating 60-second script: walking 0–18 s, freeze-like tremor 18–27 s, walking 27–38 s, standing still 38–46 s, walking 46–52 s, hesitant shuffle 52–54.5 s, walking to 60 s. A start offset can be set so a recording can begin at a chosen moment.
- Stand-in score (not the trained model): the freeze index of the 2-second window (3–8 Hz power divided by 0.5–3 Hz power), gated to zero when the 0.5–8 Hz power is below quiet-standing level, passed through a logistic curve and capped below the maximum so it never shows a flat "100". In the prototype this gave about 1–5 while walking, 57–88 during the tremor with the cue on about 1.5 s after onset, 0 while standing, and a near miss of about 46 during the shuffle.
- Demo status reports source "simulated" and a stand-in model, so the screen shows the SIMULATED badge and the stand-in note.

### Wording rules (from the prototype, extended with the new states)
| Situation | Title | Detail |
|---|---|---|
| Cue on | Above cue threshold · rhythmic cue ON | Similarity to the freeze-like pattern is high (experimental). |
| Above, cue switched off | Above cue threshold · cue switched off | The score is high, but the rhythmic cue is disabled. |
| Above, cue not on yet | Above cue threshold | The cue starts after two windows in a row are above the threshold. |
| Below, within 10 points | Below cue threshold | Close to the cue threshold (experimental). |
| Below | Below cue threshold | Similarity to the freeze-like pattern is low (experimental). |
| No recent samples | No sensor data for N s | Check the sensor and the USB cable. |
| Backend unreachable | Backend not reachable | Retry, or switch to the simulated demo. |
| Model not loaded | Model not loaded | Scores will appear once the backend loads the model. |
| Unexpected data | Unexpected data from the backend | Names the first field that did not match the contract. |
| Below, cue still on (added 2026-11-14) | Below cue threshold · rhythmic cue ON | The cue stops after two windows in a row are below the threshold. |
| Dashboard server stopped (added) | Dashboard server not running | Start it again with: python serve.py |
| First moments (added) | Waiting for data | Asking the backend for its first data. |

The number is always labelled "Experimental similarity score". The words "detected" and "diagnosis" never appear.

Rules added on 2026-11-14 when the build started:
- **Which message wins** when several apply: dashboard server stopped, then backend not reachable, then unexpected data, then model not loaded, then no sensor data, then the score rows (waiting for data before the first replies).
- **The big number** shows "–" (and the score bar is empty) whenever a problem message is showing, so a number that is no longer updating is never on screen. Only the score rows show it.
- **Sample-rate warning:** shown when the measured rate is more than 10% away from 64 per second (below 57.6 or above 70.4); nothing is shown when the rate is unknown.
- **Score rows** compare the newest score step with the confirmed threshold; "close" means within 10 points below it. The cue state always comes from the backend's newest step.
- **Results text** (method, limitations, notes, credits) containing "detected" or "diagnos…" counts as a format problem in that field, and the checker reports it. Daphnet, Apache ECharts and Claude Code are credited by the dashboard itself, so the credits show even without results files.

Clarity pass (added 2026-11-15, after a first-time viewer found the screens confusing; the user chose to keep layout C and add the freeze stripes):
- **What the screen is showing**, one sentence under the title, from the newest status: LIVE "Live from the sensor on the lower leg."; REPLAY "A recorded session, played back."; SIMULATED "Made-up walking from a demo script, not a real person." When the source sends `marked_freeze`, it adds "Striped: where the recording marks a freeze. Does the score rise there?" (the demo: "Striped: the script's freeze-like tremor. …"). Nothing when there is no valid data: the status box explains.
- **Fixed lines:** under the number, "How much the last 2 s of leg movement look like a freeze: a sudden, brief inability to step."; under the cue, "A steady beat meant to help the person start stepping again." (It does not say "from the buzzer": nothing drives the buzzer yet, so "playing" means the backend's cue signal is on.)
- **The cue indicator** says whether the cue is playing, worded apart from the switch that allows it: "Rhythmic cue: playing / not playing / switched off / no recent score". The switch is labelled "Allow rhythmic cue".
- **Chart keys** replace the labels inside the charts: "the 2 s being scored", "rhythmic cue playing", and for stripes "freeze marked in the recording" (replay), "the script's freeze-like tremor" (demo) or "freeze marked by the backend" (live). The threshold line keeps its own label; the tick on the score bar has none, since the slider names the value.
- **Source switch:** "Real data" (whatever the backend sends: the sensor or a recording; the badge says which) and "Simulated demo". The connection badge says "samples/s" instead of "Hz".
- **Details**, closed by default: the "Why this score?" strip, the method facts and the raw channels (stories 24, 26–28 still hold, on demand).
- **Evaluation, tab 1:** one answer worked out from the results, comparing our model with the baseline on missed freeze episodes and false alarms per minute (as shown, to 2 decimals): "Yes" (better on one or both, worse on neither), "No" (worse on one or both, better on neither), "Not clearly" (better on one, worse on the other; the better one is named first) or "About the same"; none when a number is missing. Under it: "The baseline is a simple rule, not machine learning: it flags moments when the leg trembles more than it steps (the freeze index)." Two panels, both "Fewer is better" (freeze episodes missed; false alarms per minute), so every bar reads the same way; the accuracy note stays; the full table (with precision, F1, balanced accuracy, accuracy and freeze windows caught) is under "All the numbers".
- **Evaluation, tab 2:** a lead ("One row per person. Each was scored by a model trained only on the other people, so it never saw their data."), and each highlighted participant gets a reason in words: "caught X% of the freeze time, but only Y% of the moments it flagged were freezes" when precision is below recall, otherwise "only X% of the freeze time was caught; Y% of the moments it flagged were freezes".
- **Evaluation, tab 3:** a lead, and a missing file says what the tab will show. Messages take only the space they need.
- **Footer:** "How we tested" shows the data and testing lines; the results file's long method text is under "Model details". Credits stay visible.

### Layout (layout C's content in the combined design, 2026-11-15)
The user asked to combine the teammate's React frontend design with this dashboard. This dashboard stayed the base (its tests, the contract, the offline one-command start, and every judge requirement); from his design came the dark navy surfaces, the sidebar with icon navigation and a status card, the top bar with a breadcrumb, and cards with a soft top highlight. Left out on purpose: his session history, PDF reports and recordings (the brief forbids session history and reports), Google Fonts (they break offline use and the page's content policy), text smaller than 12 px, the score shown raw or in the accent colour, and "LIVE" or "ESP32 streaming" shown for any data.
- **Sidebar:** brand; navigation (Live session, Evaluation; on the evaluation screen, its three questions as vertical tabs); at the bottom a card (live screen: "System status" with one line each for the data, the backend and the model, plus the source switch; evaluation screen: "Results files" with Reload) and the disclaimer.
- **System status wording:** data: "Sensor streaming", "Recording playing back" or "Demo script running", then the rate in samples/s (amber diamond when more than 10% off 64), or "No sensor data for N s", "No data", "Waiting for data"; backend: "Backend online", "Demo running in the dashboard server", "Backend not reachable", "Dashboard server stopped", "Backend sent unexpected data", "Connecting…"; model: the model's name plus "loaded", "Stand-in formula (demo)", "Model not loaded", "Model unknown". It replaces the connection badge, and follows the newest data even while the view is paused.
- **Top bar:** breadcrumb and title; the LIVE / REPLAY / SIMULATED badge, the paused marker, Pause view and Details.
- **Live main area:** the sentence saying what is on screen; three cards (score, status and cue, cue settings); the movement chart (largest) and the score chart, hover-linked, each with its key. Details opens a drawer under the top bar (Close or Escape shuts it) with "Why this score?", the method facts and the raw channels.
- **Evaluation main area:** the SAMPLE DATA banner when needed, the top bar with the question as the title, the tab's content, and the method-and-credits footer.

### Look
- Dark theme (since 2026-11-15; light until then). Teal #1aa78a for data, amber #d27d1c only for above-threshold and cue-on: the pair passed the colour-blind palette validator against the dark chart surface #0f1b2b (lightness band, colour-blind separation, contrast). Mint #4addad is only an interface accent (navigation, status dots), never data. Text always uses ink colours, never the data colour; text is 12 px or larger (chart axis labels 10 to 11.5 px). 2 px lines, hairline solid grids, dashed lines only for the threshold. The large number uses proportional figures. Status always pairs colour with a shape and words.
- No page scrolling at 1920×1080; readable at 1366×768.

### Behaviour and performance
- Live data is polled about 4 times a second and status about once a second. Charts redraw at most 25 times a second; a frame took about 1 ms to compute in the prototype.
- Pause freezes the drawn picture while polling continues; resume shows the newest data.
- Threshold changes are sent after the slider settles (about 200 ms) and shown as confirmed only once status reflects them.
- Known library issue: ECharts 6.1 throws an error when visual-map colouring is used on line series, so above-threshold colouring uses a separate overlay series.

### Safety
- Bound to 127.0.0.1 only. The local server forwards only `/api/*`, only to the one configured backend address. Static files are served only from the dashboard and results folders, and path traversal is refused. The app shows no file paths or user names.

## Testing Decisions

- **What a good test is here:** it drives a public interface and checks what a user would see or what a teammate would receive. Expected values come from independent literals or worked examples, never recomputed the way the code computes them. One behaviour per test. Only real system boundaries are replaced: the backend (by a tiny stub server in the tests) and time (passed in as an input). Our own modules are never mocked.
- **Seam 1, the screen model (JavaScript, Node's built-in test runner).** Input: contract payloads, starting from the contract kit's examples plus deliberately broken variants (missing fields, stale data, wrong types, sample flags, no-freeze participants, a backend error). Output: what each screen shows. It catches contract mismatches, the honesty and wording rules, "n/a" handling, the per-minute wording, the badges and banners, and every state in the wording table. It misses layout and the network.
- **Seam 2, the local server over HTTP (Python's built-in unittest).** The server is started on a free port. In demo mode, its endpoints validate against the schemas, the script timing is right for a given start offset, config round-trips, and the mode switches. In backend mode, it forwards to a stub backend. An unreachable backend returns the explicit error and never falls back. Missing results return 404. Path traversal is refused. Content types are correct. It catches server/contract drift and proxy errors. It misses rendering.
- **Not unit-tested: the views.** They are checked by a scripted headless-Edge pass at 1920×1080 and 1366×768 in these states: walking, cue on, backend unreachable, sample results. The pass checks for no page scrolling (also with Details open), none of the forbidden words, the badges and disclaimer present, the sentence saying what is on screen and the chart keys, and charts drawn. Screenshots are reviewed by eye.
- **Shared fixtures:** the contract kit's example payloads are used by both seams and by the checker, so the docs, the demo, the tests and the real backend are all held to the same schemas.
- **Prior art:** none in the project yet (greenfield). The prototype's headless-browser check is the model for the view pass.
- **Process:** red then green, one test at a time, only at these two seams (the `tdd` skill).

## Out of Scope

- The ESP32 firmware, the FastAPI/serial backend, model training and evaluation code, the Colab notebook, and collecting the ESP32 recordings (all teammates' work).
- Session history, accounts, a recording screen, a mobile layout, a light/dark theme switch, hosting or a public link, WebSocket streaming.
- Creating or pushing to a GitHub repository (the team owns git).

## Further Notes

- **Vocabulary**
  - *Experimental similarity score*: 0–100, how much the latest 2 s of movement resemble freeze-like movement; never a diagnosis.
  - *Cue*: the rhythmic beep and LED on the sensor.
  - *Threshold*: the score line that starts the cue.
  - *Window*: the 2 s (128 samples) being scored.
  - *Freeze index*: 3–8 Hz power divided by 0.5–3 Hz power.
  - *Hz*: times per second.
  - *Baseline*: the simple method the model must beat.
  - *Contract*: the agreed data format between the backend and the screens.
  - *Seam*: the place where tests plug in.
  - *Stand-in score*: the demo's simple formula, not the model.
  - *Sample data*: placeholder results, always bannered.
- **Hackathon constraints that shaped this:** submissions close Sun 15 Nov 23:59 ET (Mon 16 Nov 08:59 UAE time). Judges look for a named user, a real input producing a result, a baseline next to the model, missed cases and false alarms reported separately, a failure example, and honest results. Round 1 review is blind. The write-up must say "This project is a prototype and is not medical advice." Credits must list Daphnet (CC BY 4.0, Bächlin et al. 2010), Apache ECharts (Apache-2.0, ship its LICENSE and NOTICE) and the AI tools used.
- **Daphnet facts for the evaluation screen:** 10 participants; S04 and S10 have no freezes; freezing is about 10% of the labelled time; 237 freeze episodes, median 5.3 s.
- **The prototype is throwaway.** Layout C is rebuilt properly rather than promoted. The prototype stays as a reference until the live screen is rebuilt, then it can be deleted with the team's OK.
- **Tracker:** no issue tracker is set up. Matt Pocock's setup skill (`/setup-matt-pocock-skills`, not installed) would configure one. Once the team's GitHub repo exists, this spec can become an issue labelled `ready-for-agent`.
