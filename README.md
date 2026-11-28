# StrideSense AI

**This project is a prototype and is not medical advice.** It is a research prototype, not a medical device.

A small sensor on the lower leg (ESP32 + MPU-6500, 64 readings a second) streams movement to a backend.
A Random Forest trained on the public Daphnet dataset gives every 2 s window an *experimental similarity
score*: how much the movement resembles the freeze-like movement in that dataset. When the score stays
high, a rhythmic cue switches on. A browser dashboard shows the live score, and how well the model did in
testing on people it never saw.

```
ESP32 --USB--> serial_bridge.py --> backend (FastAPI + model) --> dashboard/serve.py --> browser
                replay_daphnet.py --^   (no hardware: a recorded Daphnet session, shown as REPLAY)
evaluate.py --> results/evaluation.json --> Evaluation screen
```

## What is where

| Folder | What |
|---|---|
| `backend/` | FastAPI backend, the trained model, the serial bridge, training, evaluation and replay scripts |
| `dashboard/` | The dashboard (Live and Evaluation screens), its local server and the data contract |
| `results/` | `evaluation.json`, written by `backend/evaluate.py` |
| `firmware/` | ESP32 firmware (not added yet) |
| `frontend/` | The first React frontend; it reads the backend's `/api/imu/*` endpoints directly |

## Run it (Python 3.11 or newer)

1. **Backend.** The first time, run `pip install -r backend/requirements.txt`. Then:
   ```
   cd backend
   uvicorn app:app --port 8000
   ```
2. **Data.** Use one of these, from `backend/`:
   - The ESP32 over USB: `python serial_bridge.py` (set `SERIAL_PORT` at the top of the file).
   - A recorded Daphnet session, with no hardware: `python replay_daphnet.py --file S03R01 --start 835`. A 17 s freeze starts 14 s in. The dashboard stripes the recording's own freeze labels, so you can see whether the score rises during them.
3. **Dashboard** (standard library only):
   ```
   cd dashboard
   python serve.py
   ```
   Open the address it prints, usually http://127.0.0.1:8080/. `python serve.py --demo` plays a
   simulated walk without the backend; the screen says SIMULATED.

The dashboard uses `/api/status`, `/api/live` and `/api/config`, which `backend/dashboard_api.py` adds to
the backend (see [`dashboard/contract/CONTRACT.md`](dashboard/contract/CONTRACT.md)). The backend owns the
cue rule: the cue goes on after two 0.5 s steps in a row at or above the threshold, and off after two
below it. The original `/api/imu/*`, `/api/health` and `/api/model/metrics` endpoints are unchanged.

## Evaluation

```
cd backend
python evaluate.py --data data/daphnet
```

This needs the Daphnet recordings (`S01R01.txt` ... `S10R01.txt`) in that folder. Download them from the
UCI Machine Learning Repository ("Daphnet Freezing of Gait"). The script:

- repeats `train_model.py`'s participant-level cross-validation and checks that it gets the same numbers
  as the saved model;
- adds the freeze-index baseline, results for every participant, false alarms per minute, missed freeze
  episodes and failure examples;
- writes them to `results/evaluation.json` for the Evaluation screen.

## Not done yet

- The ESP32 firmware is not in the repository, and nothing sends the cue back to the sensor yet: the
  bridge only reads.
- The cross-device test has not been recorded yet: false alarms per minute on our own sensor while
  walking, sitting and on stairs. The Evaluation screen says "not available yet" for it.

## Credits

- **Daphnet Freezing of Gait dataset:** M. Bächlin et al., "Wearable assistant for Parkinson's disease
  patients with the freezing of gait symptom", IEEE Transactions on Information Technology in
  Biomedicine 14(2), 436–446, 2010. Licence CC BY 4.0.
- **Libraries:** scikit-learn, NumPy, pandas, FastAPI, Uvicorn and pyserial. The dashboard ships Apache
  ECharts and the Atkinson Hyperlegible Next typeface; see [`dashboard/README.md`](dashboard/README.md).
- **AI tools:** built with the help of Claude Code (Anthropic), an AI coding assistant.
