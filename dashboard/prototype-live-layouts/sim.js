// PROTOTYPE (throwaway) -- simulated sensor stream for the live-screen layout prototype.
//
// Everything here is SIMULATED. It is a pure function of time: no state, no randomness that
// depends on history, so any moment can be reproduced (?seek=24 lands inside the tremor scene).
// The score is a transparent STAND-IN built from the same band powers the real model will use
// (0.5-3 / 3-8 / 8-15 Hz on a 2 s window of acceleration magnitude). It is NOT the trained model.

export const FS = 64;              // samples per second (matches the ESP32 stream)
export const WINDOW_N = 128;       // 2 s model window
export const STEP_S = 0.5;         // the score updates every 0.5 s
export const LOOP_S = 60;          // the scripted scenario repeats every 60 s
export const VIEW_S = 10;          // seconds shown on the charts

// scene script (seconds inside the loop)
export const SCENES = [
  { id: 'walk',    label: 'Walking',                 from: 0,    to: 18 },
  { id: 'tremor',  label: 'Freeze-like tremor',      from: 18,   to: 27 },
  { id: 'walk',    label: 'Walking',                 from: 27,   to: 38 },
  { id: 'stand',   label: 'Standing still',          from: 38,   to: 46 },
  { id: 'walk',    label: 'Walking',                 from: 46,   to: 52 },
  { id: 'shuffle', label: 'Hesitant shuffle',        from: 52,   to: 54.5 },
  { id: 'walk',    label: 'Walking',                 from: 54.5, to: 60 },
];

export function sceneAt(ts) {
  const t = ((ts % LOOP_S) + LOOP_S) % LOOP_S;
  return SCENES.find((s) => t >= s.from && t < s.to) || SCENES[0];
}

// ---------- deterministic noise (same value for the same sample index, always) ----------
function hash(i) {
  let x = i | 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function gauss(i, ch) {
  const u1 = hash(i * 7 + ch * 1000003 + 1) || 1e-9;
  const u2 = hash(i * 13 + ch * 7919 + 2);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// how much of each scene is "active" at loop time t (soft 0.8 s hand-over between scenes)
function weights(tl) {
  const w = { walk: 0, stand: 0, tremor: 0, shuffle: 0 };
  const b = 0.4;
  for (const s of SCENES) {
    w[s.id] += smooth(s.from - b, s.from + b, tl) - smooth(s.to - b, s.to + b, tl);
  }
  // first/last scene are both "walk": clamp the loop edges so the sum stays 1
  const sum = w.walk + w.stand + w.tremor + w.shuffle || 1;
  for (const k in w) w[k] /= sum;
  return w;
}

// ---------- one sample of the six raw channels (+ magnitude) ----------
export function sampleAt(i) {
  const ts = i / FS;
  const tl = ((ts % LOOP_S) + LOOP_S) % LOOP_S;
  const w = weights(tl);
  let ax = 0, ay = 0, az = 0, gx = 0, gy = 0, gz = 0;

  if (w.walk > 0.001) {                       // walking: ~110 steps/min, heel-strike impacts
    const f = 0.92, om = 2 * Math.PI * f;
    const th = 0.42 * Math.sin(om * ts);
    const k = Math.floor((ts - 0.12) * f), dt = ts - 0.12 - k / f;
    const k2 = Math.floor((ts - 0.12 - 0.5 / f) * f), dt2 = ts - 0.12 - 0.5 / f - k2 / f;
    const imp = Math.exp(-dt / 0.035) * Math.cos(2 * Math.PI * 11 * dt);
    const imp2 = Math.exp(-dt2 / 0.04) * Math.cos(2 * Math.PI * 9 * dt2);
    ax += w.walk * (Math.sin(th) + 0.5 * Math.sin(om * ts + 1.2) + 0.22 * Math.sin(2 * om * ts + 0.4) + 0.6 * imp);
    ay += w.walk * (Math.cos(th) + 0.36 * Math.sin(2 * om * ts + 0.9) + 2.1 * imp + 0.7 * imp2);
    az += w.walk * (0.05 * Math.sin(om * ts + 2.0));
    gx += w.walk * 25 * Math.sin(om * ts + 1.0);
    gy += w.walk * 18 * Math.sin(2 * om * ts);
    gz += w.walk * (260 * Math.sin(om * ts - 0.3) + 60 * Math.sin(2 * om * ts + 0.8));
  }
  if (w.stand > 0.001) {                      // standing: nearly flat
    ax += w.stand * (0.02 + 0.006 * Math.sin(2 * Math.PI * 0.25 * ts));
    ay += w.stand * 0.9997;
    az += w.stand * 0.01;
  }
  if (w.tremor > 0.001) {                     // freeze-like trembling in place (~5 Hz)
    const wt = 2 * Math.PI * 5.3;
    const amp = 0.11 * (1 + 0.35 * Math.sin(2 * Math.PI * 0.35 * ts));
    const sway = 2 * Math.PI * 0.8;           // slow weight shifting while stuck
    ax += w.tremor * (0.03 + 0.7 * amp * Math.sin(wt * ts + 1.6) + 0.03 * Math.sin(sway * ts + 0.3));
    ay += w.tremor * (1.0 + amp * Math.sin(wt * ts) + 0.02 * Math.sin(2 * wt * ts + 0.7) + 0.04 * Math.sin(sway * ts));
    az += w.tremor * (0.02 + 0.3 * amp * Math.sin(wt * ts + 0.4));
    gx += w.tremor * 8 * Math.sin(wt * ts);
    gy += w.tremor * 10 * Math.sin(wt * ts + 0.5);
    gz += w.tremor * 35 * Math.sin(wt * ts + 1.0);
  }
  if (w.shuffle > 0.001) {                    // hesitant start: weak 3.6 Hz shuffle + slow rocking
    const ws = 2 * Math.PI * 3.6, wr = 2 * Math.PI * 1.4;
    ax += w.shuffle * (0.03 + 0.05 * Math.sin(wr * ts) + 0.06 * Math.sin(ws * ts + 0.5));
    ay += w.shuffle * (1.0 + 0.05 * Math.sin(wr * ts + 1.0) + 0.08 * Math.sin(ws * ts));
    az += w.shuffle * 0.02;
    gz += w.shuffle * (60 * Math.sin(wr * ts) + 25 * Math.sin(ws * ts));
  }

  // sensor noise: quiet when standing, noisier when moving
  const nAcc = 0.006 * w.stand + 0.012 * (w.tremor + w.shuffle) + 0.02 * w.walk;
  const nGyr = 0.4 * w.stand + 0.9 * (w.tremor + w.shuffle) + 1.2 * w.walk;
  ax += nAcc * gauss(i, 1); ay += nAcc * gauss(i, 2); az += nAcc * gauss(i, 3);
  gx += nGyr * gauss(i, 4); gy += nGyr * gauss(i, 5); gz += nGyr * gauss(i, 6);

  return { ax, ay, az, gx, gy, gz, mag: Math.sqrt(ax * ax + ay * ay + az * az) };
}

// ---------- band powers on a 2 s window (same recipe the real model will use) ----------
const HANN = new Float64Array(WINDOW_N);
let SUMW2 = 0;
for (let n = 0; n < WINDOW_N; n++) {
  HANN[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (WINDOW_N - 1));
  SUMW2 += HANN[n] * HANN[n];
}
const COS = [], SIN = [];
for (let k = 0; k < 30; k++) {
  COS[k] = new Float64Array(WINDOW_N);
  SIN[k] = new Float64Array(WINDOW_N);
  for (let n = 0; n < WINDOW_N; n++) {
    COS[k][n] = Math.cos((2 * Math.PI * k * n) / WINDOW_N);
    SIN[k][n] = Math.sin((2 * Math.PI * k * n) / WINDOW_N);
  }
}

// mag: array-like of 128 values (g). bins are 0.5 Hz wide: bin k = 0.5*k Hz.
export function bandFeatures(mag) {
  let mean = 0;
  for (let n = 0; n < WINDOW_N; n++) mean += mag[n];
  mean /= WINDOW_N;
  const P = new Float64Array(30);
  for (let k = 1; k < 30; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < WINDOW_N; n++) {
      const v = (mag[n] - mean) * HANN[n];
      re += v * COS[k][n];
      im -= v * SIN[k][n];
    }
    P[k] = (2 * (re * re + im * im)) / (WINDOW_N * SUMW2);   // variance (g^2) carried by this bin
  }
  let loco = 0, freeze = 0, high = 0;
  for (let k = 1; k <= 5; k++) loco += P[k];        // 0.5 - <3 Hz
  for (let k = 6; k <= 15; k++) freeze += P[k];     // 3 - <8 Hz
  for (let k = 16; k <= 29; k++) high += P[k];      // 8 - <15 Hz
  const fi = (freeze + 1e-9) / (loco + 1e-9);        // freeze index
  return { loco, freeze, high, fi, total: loco + freeze + high };
}

// STAND-IN score 0-100 (not the trained model): freeze index, gated so quiet standing scores ~0
export function standInScore(f) {
  const gate = smooth(2e-4, 1.5e-3, f.loco + f.freeze);
  const z = 1.2 * (Math.log(f.fi) - Math.log(1.5));
  return (97 * gate) / (1 + Math.exp(-z));          // never a flat "100": it is not a certainty
}

// ---------- everything a layout needs to draw one frame ----------
// settings: { threshold (0-100), cueEnabled }
export function snapshot(ts, settings) {
  const iEnd = Math.floor(ts * FS);
  const nView = VIEW_S * FS;
  const nWarm = 14 * STEP_S * FS;                        // extra history for score warm-up
  const first = iEnd - nView - WINDOW_N - nWarm;
  const total = iEnd - first + 1;
  const raw = new Array(total);
  const mag = new Float64Array(total);
  for (let j = 0; j < total; j++) { raw[j] = sampleAt(first + j); mag[j] = raw[j].mag; }

  // chart arrays (x = seconds relative to now, so the trace scrolls smoothly)
  const view = [];
  for (let j = total - nView; j < total; j++) view.push(j);
  const x = view.map((j) => (first + j) / FS - ts);
  const ch = (key) => view.map((j) => raw[j][key]);

  // score steps every 0.5 s, newest step <= ts
  const stepEnd = Math.floor(ts / STEP_S);
  const nSteps = Math.round(VIEW_S / STEP_S) + 12;
  const steps = [];
  let ema = null, above = 0, below = 0, on = false;
  let lastFeat = null;
  for (let s = stepEnd - nSteps + 1; s <= stepEnd; s++) {
    const iLast = Math.round(s * STEP_S * FS);
    const jLast = iLast - first;
    if (jLast - (WINDOW_N - 1) < 0) continue;
    const feat = bandFeatures(mag.subarray(jLast - WINDOW_N + 1, jLast + 1));
    const sc = standInScore(feat);
    ema = ema === null ? sc : 0.6 * sc + 0.4 * ema;
    if (ema >= settings.threshold) { above++; below = 0; } else { below++; above = 0; }
    if (!on && above >= 2) on = true;
    if (on && below >= 2) on = false;
    steps.push({ x: s * STEP_S - ts, score: ema, above: ema >= settings.threshold, cue: settings.cueEnabled && on });
    lastFeat = feat;
  }
  const shown = steps.filter((p) => p.x >= -VIEW_S - 0.01);
  const last = steps[steps.length - 1];
  const tot = lastFeat.loco + lastFeat.freeze + lastFeat.high || 1;

  return {
    ts,
    scene: sceneAt(ts),
    x, mag: view.map((j) => mag[j]),
    raw: { ax: ch('ax'), ay: ch('ay'), az: ch('az'), gx: ch('gx'), gy: ch('gy'), gz: ch('gz') },
    steps: shown,
    score: last.score,
    above: last.above,
    cue: last.cue,
    features: {
      loco: lastFeat.loco, freeze: lastFeat.freeze, high: lastFeat.high, fi: lastFeat.fi,
      shareLoco: lastFeat.loco / tot, shareFreeze: lastFeat.freeze / tot, shareHigh: lastFeat.high / tot,
    },
  };
}
