# PROTOTYPE: live-screen layout C (throwaway, safe to delete)

The team picked layout C, "Console", for the live screen (2026-11-14). This folder keeps only that layout,
as a reference; the real live screen (`../index.html`) was rebuilt from it with the agreed data contract.
The other two layouts that were compared are not part of the project.

## Run it

```
python serve_prototype.py
```

Open `http://127.0.0.1:8080/` (standard library only; it moves to 8081+ if 8080 is taken).
Add `?seek=24` to land in the tremor and `&hold=1` to freeze the clock.

## Layout C · Console

Full-width synced charts (hover one, both show that moment), with the score, status, cue and controls in
a rail on the left. Built for research and Q&A, readable in a 1920×1080 recording.

## The simulated stream

A scripted 60 s loop: walking 0–18 s, freeze-like tremor 18–27 s (the cue starts about 2.5 s in),
walking 27–38 s, standing 38–46 s, walking 46–52 s, hesitant shuffle 52–54.5 s (a near miss), walking
to 60 s. The score is a STAND-IN (a freeze-index formula on the same three frequency bands), not the
trained model.

Known prototype shortcut: the cue-on shading is recomputed for the whole 10 s from the threshold the
slider shows now. The real app shows what the backend reported at each step instead.
