// Live screen model: pure functions, no page or chart code. Turns the status and live replies, the view
// settings and the current time into everything the live screen shows. All wording, rounding, states,
// badges and chart series are decided here (SPEC.md, "Screen model" and "Wording rules").
import { FORBIDDEN, problems } from './validate.js';

const CLOSE_POINTS = 10;  // "close to the threshold" = within 10 points below it
const STALE_AFTER_S = 1;  // newest sample more than 1 s older than the backend's clock = stale
const EXPECTED_HZ = 64;
const RATE_TOLERANCE = 0.1; // warn when the sample rate is more than 10% away from 64

// ---------- wording ----------
const alert = (title, detail) => ({ tone: 'alert', shape: 'diamond', title, detail, actions: [] });
const calm = (title, detail) => ({ tone: 'calm', shape: 'circle', title, detail, actions: [] });
const problem = (title, detail, actions = []) => ({ tone: 'problem', shape: 'triangle', title, detail, actions });
const RETRY = { id: 'retry', label: 'Retry' };
const USE_DEMO = { id: 'demo', label: 'Use simulated demo' };

const SOURCE_BADGES = {
  serial: { text: 'LIVE', kind: 'live', hint: 'Data from the sensor, right now' },
  replay: { text: 'REPLAY', kind: 'replay', hint: 'A recorded session, played back' },
  simulated: { text: 'SIMULATED', kind: 'simulated', hint: 'Made-up data from a simulation, not from a person' },
};
const NO_SOURCE = { text: 'NO DATA', kind: 'none', hint: 'No data source is answering' };

// The score rows of the wording table. The newest step's score and cue state come from the backend.
function scoreRow(step, threshold, cueEnabled) {
  const above = step.score >= threshold;
  if (step.cue && above) {
    return alert('Above cue threshold · rhythmic cue ON', 'Similarity to the freeze-like pattern is high (experimental).');
  }
  if (step.cue) {
    return calm('Below cue threshold · rhythmic cue ON', 'The cue stops after two windows in a row are below the threshold.');
  }
  if (above && !cueEnabled) {
    return alert('Above cue threshold · cue switched off', 'The score is high, but the rhythmic cue is disabled.');
  }
  if (above) {
    return alert('Above cue threshold', 'The cue starts after two windows in a row are above the threshold.');
  }
  if (step.score * 100 >= threshold * 100 - CLOSE_POINTS - 1e-9) {
    return calm('Below cue threshold', 'Close to the cue threshold (experimental).');
  }
  return calm('Below cue threshold', 'Similarity to the freeze-like pattern is low (experimental).');
}

// Whether the cue is playing right now, worded apart from the switch that allows it.
const CUE_OFF_SWITCH = { state: 'disabled', text: 'Rhythmic cue: switched off' };
const CUE_UNKNOWN = { state: 'unknown', text: 'Rhythmic cue: no recent score' };
function cueIndicator(step, cueEnabled) {
  if (!cueEnabled) return CUE_OFF_SWITCH;
  if (step.cue) return { state: 'on', text: 'Rhythmic cue: playing' };
  return { state: 'off', text: 'Rhythmic cue: not playing' };
}

const pct = (x) => Math.round(x * 100);
const NO_SCORE = { text: '–', fill: null };
const failed = (reply, kind) => reply != null && !reply.ok && reply.error.kind === kind;
const rateIsOff = (hz) => Math.abs(hz - EXPECTED_HZ) > EXPECTED_HZ * RATE_TOLERANCE + 1e-9;

// Seconds since the newest sample, on the backend's clock, plus the time since the reply arrived.
function dataAge(live, now) {
  const times = live.data.samples.t;
  if (!times.length) return null;
  return live.data.server_time - times[times.length - 1] + (now - live.at);
}

function describeError(endpoint, error) {
  if (error.status) return `${endpoint} answered with HTTP ${error.status}.`;
  if (error.kind === 'bad_json') return `${endpoint} did not answer with valid JSON.`;
  return `${endpoint} did not answer as the contract says.`;
}

// ---------- one look at the data flow, shared by the status box and the badges ----------
// kind: offline | unreachable | unexpected | waiting | ok   (ok also says whether data is fresh)
function assess(status, live, now) {
  if (failed(status, 'offline') || failed(live, 'offline')) return { kind: 'offline' };
  if (failed(status, 'unreachable') || failed(live, 'unreachable')) return { kind: 'unreachable' };
  for (const [endpoint, reply] of [['/api/status', status], ['/api/live', live]]) {
    if (reply != null && !reply.ok) return { kind: 'unexpected', detail: describeError(endpoint, reply.error) };
  }
  if (status == null || live == null) return { kind: 'waiting' };
  for (const [kind, endpoint, reply] of [['status', '/api/status', status], ['live', '/api/live', live]]) {
    const [first] = problems(kind, reply.data);
    if (first) {
      const field = first.path ? `“${first.path}” ${first.message}` : `the reply ${first.message}`;
      return { kind: 'unexpected', detail: `${endpoint}: ${field}.` };
    }
  }
  const age = dataAge(live, now);
  const fresh = status.data.connected && age !== null && age <= STALE_AFTER_S;
  return { kind: 'ok', status: status.data, live: live.data, age, fresh };
}

// Which problem message wins when several apply (SPEC.md, "Which message wins"); null = show the score.
function problemOf(a) {
  switch (a.kind) {
    case 'offline': return problem('Dashboard server not running', 'Start it again with: python serve.py', [RETRY]);
    case 'unreachable': return problem('Backend not reachable', 'Retry, or switch to the simulated demo.', [RETRY, USE_DEMO]);
    case 'unexpected': return problem('Unexpected data from the backend', a.detail, [RETRY]);
    case 'waiting': return { tone: 'wait', shape: 'ring', title: 'Waiting for data', detail: 'Asking the backend for its first data.', actions: [] };
    default: break;
  }
  if (!a.status.model.loaded) return problem('Model not loaded', 'Scores will appear once the backend loads the model.');
  if (!a.fresh) {
    return problem(a.age !== null && a.age >= 1 ? `No sensor data for ${Math.floor(a.age)} s` : 'No sensor data',
      'Check the sensor and the USB cable.');
  }
  if (!a.live.scores.length) {
    return { tone: 'wait', shape: 'ring', title: 'Waiting for data', detail: 'The first score comes once 2 s of movement have arrived.', actions: [] };
  }
  return null;
}

// "System status": one line each for the data, the backend and the model. Worded from the source, so a
// replay never claims a sensor is streaming. Always the newest data, even while the view is paused.
const RUNNING = { serial: 'Sensor streaming', replay: 'Recording playing back', simulated: 'Demo script running' };
const row = (key, tone, text) => ({ key, tone, text });
const MODEL_UNKNOWN = row('model', 'wait', 'Model unknown');

function systemOf(a) {
  switch (a.kind) {
    case 'offline': return [row('data', 'bad', 'No data'), row('backend', 'bad', 'Dashboard server stopped'), MODEL_UNKNOWN];
    case 'unreachable': return [row('data', 'bad', 'No data'), row('backend', 'bad', 'Backend not reachable'), MODEL_UNKNOWN];
    case 'unexpected': return [row('data', 'bad', 'No data'), row('backend', 'bad', 'Backend sent unexpected data'), MODEL_UNKNOWN];
    case 'waiting': return [row('data', 'wait', 'Waiting for data'), row('backend', 'wait', 'Connecting…'), MODEL_UNKNOWN];
    default: break;
  }
  const { source, sample_rate_hz: hz, model } = a.status;
  let data;
  if (!a.fresh) data = row('data', 'bad', a.age !== null && a.age >= 1 ? `No sensor data for ${Math.floor(a.age)} s` : 'No sensor data');
  else if (hz === null) data = row('data', 'ok', `${RUNNING[source]} · rate unknown`);
  else data = row('data', rateIsOff(hz) ? 'warn' : 'ok', `${RUNNING[source]} · ${hz.toFixed(1)} samples/s`);
  const backend = source === 'simulated' ? row('backend', 'ok', 'Demo running in the dashboard server') : row('backend', 'ok', 'Backend online');
  let modelRow;
  if (!model.loaded) modelRow = row('model', 'bad', 'Model not loaded');
  else if (model.stand_in) modelRow = row('model', 'ok', 'Stand-in formula (demo)');
  else modelRow = row('model', 'ok', `${safeText(model.name) || 'Model'} loaded`);
  return [data, backend, modelRow];
}

function warningsOf(a) {
  if (a.kind !== 'ok' || !a.status.connected) return [];
  const hz = a.status.sample_rate_hz;
  if (hz === null || !rateIsOff(hz)) return [];
  return [`Sample rate ${Math.round(hz)} per second instead of ${EXPECTED_HZ}: the score may be unreliable.`];
}

const BANDS = [
  ['walk', 'Walking rhythm', '0.5–3 Hz'],
  ['freeze', 'Freeze band', '3–8 Hz'],
  ['fast', 'Fast jolts', '8–15 Hz'],
];

// "Why this score?": each band's share of the movement in the newest window. Only what the backend sent.
function whyOf(features) {
  if (!features) return null;
  const power = features.band_power;
  const total = power.walk + power.freeze + power.fast || 1;
  const fi = features.freeze_index;
  return {
    bands: BANDS.map(([key, name, range]) => {
      const percent = Math.round((power[key] / total) * 100);
      return { key, name, range, percent, text: `${percent}%`, focus: key === 'freeze' };
    }),
    freezeIndex: fi >= 10 ? fi.toFixed(1) : fi.toFixed(2),
  };
}

// ---------- what the screen is showing ----------
const INTROS = {
  serial: 'Live from the sensor on the lower leg.',
  replay: 'A recorded session, played back.',
  simulated: 'Made-up walking from a demo script, not a real person.',
};
const MARKS_INTROS = {
  serial: 'Striped: where the backend marks a freeze. Does the score rise there?',
  replay: 'Striped: where the recording marks a freeze. Does the score rise there?',
  simulated: 'Striped: the script’s freeze-like tremor. Does the score rise there?',
};

// One sentence under the title; the stripes are mentioned only when the source sends marks.
function introOf(a) {
  if (a.kind !== 'ok') return null; // the status box explains what is wrong instead
  const source = a.status.source;
  return Array.isArray(a.live.marked_freeze) ? `${INTROS[source]} ${MARKS_INTROS[source]}` : INTROS[source];
}

// ---------- chart series ----------
const WINDOW_S = 2;
const MARK_NAMES = {
  serial: 'freeze marked by the backend',
  replay: 'freeze marked in the recording',
  simulated: 'the script’s freeze-like tremor',
};
const WINDOW_KEY = { kind: 'window', text: 'the 2 s being scored' };
const CUE_KEY = { kind: 'cue', text: 'rhythmic cue playing' };
const EMPTY_CHARTS = {
  magnitude: { points: [], window: null, marks: [], keys: [] },
  score: { points: [], over: [], cueAreas: [], marks: [], threshold: null, keys: [] },
  emptyText: 'No data to show',
};

// x = seconds before "now" on the backend's clock (its time when the reply was sent, plus the time
// since the reply arrived), so the traces scroll smoothly between replies.
function chartsOf(a, liveReply, now) {
  if (a.kind !== 'ok') return EMPTY_CHARTS;
  const backendNow = a.live.server_time + (now - liveReply.at);
  const { t, ax, ay, az } = a.live.samples;
  const magnitude = t.map((ti, i) => [ti - backendNow, Math.sqrt(ax[i] * ax[i] + ay[i] * ay[i] + az[i] * az[i])]);
  const steps = a.live.scores;
  const xs = steps.map((s) => s.t - backendNow);
  const points = steps.map((s, i) => [xs[i], s.score * 100]);
  const current = a.fresh && steps.length > 0;
  if (current) points.push([0, points[points.length - 1][1]]); // the newest score holds until now
  const threshold = a.status.threshold * 100;
  const over = []; // the amber overlay: stretches at or above the threshold (one series, broken by nulls)
  for (let i = 0; i < points.length - 1; i += 1) {
    const [x, y] = points[i];
    if (y >= threshold) {
      over.push([x, y], [points[i + 1][0], y]);
      if (points[i + 1][1] < threshold) over.push([points[i + 1][0], null]);
    }
  }
  const cueAreas = []; // what the backend reported, step by step: never recomputed from today's threshold
  let start = null;
  steps.forEach((s, i) => {
    if (s.cue && start === null) start = xs[i];
    if (!s.cue && start !== null) { cueAreas.push([start, xs[i]]); start = null; }
  });
  if (start !== null) cueAreas.push([start, current ? 0 : xs[xs.length - 1]]);
  const newest = xs[xs.length - 1];
  // Stretches the data itself marks as a freeze (null: this source has no marks, so no stripes and no key).
  const marked = a.live.marked_freeze;
  const marks = (marked ?? []).map((m) => [m.start - backendNow, m.end - backendNow]);
  const markKey = Array.isArray(marked) ? [{ kind: 'marked', text: MARK_NAMES[a.status.source] }] : [];
  return {
    magnitude: { points: magnitude, window: current ? [newest - WINDOW_S, newest] : null, marks, keys: [WINDOW_KEY, ...markKey] },
    score: { points, over, cueAreas, marks, threshold, keys: [CUE_KEY, ...markKey] },
    emptyText: null,
  };
}

const RAW_CHANNELS = [
  ['ax', 'Acceleration X', 'g'], ['ay', 'Acceleration Y', 'g'], ['az', 'Acceleration Z', 'g'],
  ['gx', 'Rotation X', '°/s'], ['gy', 'Rotation Y', '°/s'], ['gz', 'Rotation Z', '°/s'],
];

function rawOf(a, liveReply, now) {
  const backendNow = a.kind === 'ok' ? a.live.server_time + (now - liveReply.at) : 0;
  return RAW_CHANNELS.map(([key, label, unit]) => ({
    key, label, unit,
    points: a.kind === 'ok' ? a.live.samples.t.map((t, i) => [t - backendNow, a.live.samples[key][i]]) : [],
  }));
}

// ---------- the screen ----------
// Everything that freezes while the view is paused: the score, the status box, the charts.
// The technical details ("Why this score?", the raw channels) are only prepared while Details is open.
function pictureOf(status, live, now, detailsOpen) {
  const a = assess(status, live, now);
  const st = status?.ok && a.kind !== 'unexpected' ? status.data : null;
  const base = {
    threshold: st ? { value: pct(st.threshold), label: `cue threshold ${pct(st.threshold)}` } : null,
    standInNote: a.kind === 'ok' && a.status.model.stand_in ? 'Score from a stand-in formula, not the trained model.' : null,
    charts: { ...chartsOf(a, live, now), raw: detailsOpen ? rawOf(a, live, now) : null },
  };
  const trouble = problemOf(a);
  if (trouble) {
    return { ...base, score: NO_SCORE, status: trouble, cue: st && !st.cue_enabled ? CUE_OFF_SWITCH : CUE_UNKNOWN, why: null };
  }
  const steps = a.live.scores;
  const latest = steps[steps.length - 1];
  return {
    ...base,
    score: { text: String(pct(latest.score)), fill: latest.score * 100 },
    status: scoreRow(latest, a.status.threshold, a.status.cue_enabled),
    cue: cueIndicator(latest, a.status.cue_enabled),
    why: detailsOpen ? whyOf(a.live.features) : null,
  };
}

// ---------- controls ----------
// "Real data" is whatever the backend sends (the sensor or a recording); the badge says which.
const MODE_OPTIONS = [{ value: 'backend', label: 'Real data' }, { value: 'demo', label: 'Simulated demo' }];
const MODE_NAMES = { backend: 'real data', demo: 'the simulated demo' };

function whyFailed(error) {
  switch (error?.kind) {
    case 'unreachable': return 'the backend is not reachable';
    case 'offline': return 'the dashboard server is not running';
    case 'http': return `the backend answered with HTTP ${error.status}`;
    case 'bad_json': return 'the backend did not answer with valid JSON';
    default: return 'the answer did not match the contract';
  }
}

// Text from the backend is shown only if it is short and keeps to the wording rules.
const safeText = (text) => (typeof text === 'string' && !FORBIDDEN.test(text) ? text.trim().slice(0, 120) : '');

function noticeText(notice, inUse) {
  switch (notice.kind) {
    case 'threshold_refused': {
      const why = safeText(notice.message);
      return `The backend refused ${notice.value}${why ? `: ${why}` : ''}. The cue threshold stays at ${inUse}.`;
    }
    case 'threshold_failed': return `Could not change the cue threshold: ${whyFailed(notice.error)}. It stays at ${inUse}.`;
    case 'threshold_kept': return `The backend kept the cue threshold at ${inUse}.`;
    case 'cue_failed': return `Could not switch the rhythmic cue ${notice.value ? 'on' : 'off'}: ${whyFailed(notice.error)}.`;
    case 'cue_kept': return `The backend kept the rhythmic cue ${notice.value ? 'off' : 'on'}.`;
    case 'mode_failed': return `Could not switch to ${MODE_NAMES[notice.value]}: ${whyFailed(notice.error)}.`;
    default: return null;
  }
}

function controlsOf(a, mode, controls, now) {
  const st = a.kind === 'ok' ? a.status : null;
  const inUse = st ? String(pct(st.threshold)) : '–';
  const draft = controls.threshold;
  const cueDraft = controls.cue;
  const notice = controls.notice && controls.notice.until > now ? noticeText(controls.notice, inUse) : null;
  return {
    threshold: {
      value: draft ? draft.value : st ? pct(st.threshold) : 50,
      inUse,
      note: draft?.phase === 'sending' ? `Waiting for the backend to confirm ${draft.value}…` : '',
      disabled: !st,
    },
    cue: {
      checked: cueDraft ? cueDraft.value : st ? st.cue_enabled : false,
      disabled: !st || Boolean(cueDraft),
      note: cueDraft ? `Switching the rhythmic cue ${cueDraft.value ? 'on' : 'off'}…` : '',
    },
    mode: {
      value: mode?.ok ? mode.data.mode : null,
      options: MODE_OPTIONS,
      disabled: !mode?.ok || controls.mode?.phase === 'sending',
    },
    notice,
  };
}

const NOTICE_S = 6; // how long a notice about a failed change stays up

/**
 * What a reply to POST /api/config means for the screen. field: 'threshold' (sent on the 0-100 scale)
 * or 'cue' (sent: true or false). Returns the status to show from now on (only a valid one) and the
 * notice to show (null when the change went through as asked).
 */
export function afterConfigReply({ field, sent, reply, now }) {
  const until = now + NOTICE_S;
  const failedKind = field === 'threshold' ? 'threshold_failed' : 'cue_failed';
  if (!reply.ok) {
    const refused = reply.error.kind === 'http' && reply.error.status >= 400 && reply.error.status < 500;
    if (field === 'threshold' && refused) {
      return { status: null, notice: { kind: 'threshold_refused', value: sent, message: reply.error.message, until } };
    }
    return { status: null, notice: { kind: failedKind, value: sent, error: reply.error, until } };
  }
  if (problems('status', reply.data).length) {
    return { status: null, notice: { kind: failedKind, value: sent, error: { kind: 'invalid' }, until } };
  }
  const status = { ok: true, data: reply.data, at: reply.at };
  if (field === 'threshold' && pct(reply.data.threshold) !== sent) {
    return { status, notice: { kind: 'threshold_kept', value: sent, until } };
  }
  if (field === 'cue' && reply.data.cue_enabled !== sent) {
    return { status, notice: { kind: 'cue_kept', value: sent, until } };
  }
  return { status, notice: null };
}

// ---------- fixed wording ----------
export const SCORE_LABEL = 'Experimental similarity score';
export const SCORE_HINT = 'How much the last 2 s of leg movement look like a freeze: a sudden, brief inability to step.';
export const CUE_HINT = 'A steady beat meant to help the person start stepping again.';
export const DISCLAIMER = 'Research prototype, not a medical device and not medical advice';
const DATA_NAMES = { serial: 'ESP32 sensor over USB', replay: 'Recorded session, played back', simulated: 'Simulated walking script' };

function factsOf(a) {
  return [
    ['Data', a.kind === 'ok' ? DATA_NAMES[a.status.source] : '–'],
    ['Model', a.kind === 'ok' ? a.status.model.name : '–'],
    ['Window', '2 s (128 samples)'],
    ['Score update', 'every 0.5 s'],
    ['Cue rule', 'on after 2 windows in a row at or above the threshold, off after 2 below'],
  ];
}

const NOT_PAUSED = { paused: false, detailsOpen: false, frozen: null };

/**
 * status, live: the newest replies ({ok: true, data, at} or {ok: false, error: {kind, ...}, at}) or null.
 * view: {paused, detailsOpen, frozen: {status, live, now} saved when the view was paused}.
 * now: the screen's clock in seconds (the same clock as the replies' `at`).
 */
export function buildLiveScreen({ status, live, mode = null, view = NOT_PAUSED, controls = {}, now }) {
  const paused = Boolean(view.paused && view.frozen);
  const shown = paused ? view.frozen : { status, live, now };
  const detailsOpen = Boolean(view.detailsOpen);
  const picture = pictureOf(shown.status, shown.live, shown.now, detailsOpen);
  const a = assess(status, live, now); // the newest data: badges, the intro and the controls never freeze
  return {
    scoreLabel: SCORE_LABEL,
    scoreHint: SCORE_HINT,
    cueHint: CUE_HINT,
    disclaimer: DISCLAIMER,
    intro: introOf(a),
    facts: detailsOpen ? factsOf(a) : null,
    ...picture,
    badges: {
      source: a.kind === 'ok' ? SOURCE_BADGES[a.status.source] : NO_SOURCE,
      paused: paused ? 'Paused · view frozen' : null,
    },
    system: systemOf(a),
    warnings: warningsOf(a),
    controls: {
      ...controlsOf(a, mode, controls, now),
      pause: { pressed: paused, text: paused ? 'Resume view' : 'Pause view' },
      details: { expanded: detailsOpen },
    },
  };
}
