// Seam 1: the live screen model. Contract payloads (the contract kit's examples and deliberately broken
// variants) go in; what the live screen shows comes out. Expected values come from the spec's wording
// table and worked examples, never recomputed the way the code computes them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterConfigReply, buildLiveScreen } from '../../js/model/live-model.js';
import { applyCase, FIXTURES, load } from './fixtures.mjs';

const STATUS = load('contract/examples/status.json');
const LIVE = load('contract/examples/live.json');

// A reply as the API client hands it over: the payload plus the moment (in s) it arrived.
const ok = (data, at = 100) => ({ ok: true, data: structuredClone(data), at });
const VIEW = { paused: false, detailsOpen: false, frozen: null };
const DETAILS = { ...VIEW, detailsOpen: true };

function screen({ status = ok(STATUS), live = ok(LIVE), mode = null, view = VIEW, controls = {}, now = 100 } = {}) {
  return buildLiveScreen({ status, live, mode, view, controls, now });
}

// The newest score step decides the status row; the threshold and the cue switch come from the status.
function withStep(score, cue, { threshold = 0.5, cueEnabled = true } = {}) {
  const live = structuredClone(LIVE);
  live.scores[live.scores.length - 1] = { ...live.scores.at(-1), score, cue };
  const status = { ...structuredClone(STATUS), threshold, cue_enabled: cueEnabled };
  return screen({ status: ok(status), live: ok(live) });
}

test('the status follows the wording table for every score situation', async (t) => {
  const rows = [
    // name, score, cue on at this step, cue enabled, title, detail, shape
    ['cue on', 0.84, true, true, 'Above cue threshold · rhythmic cue ON', 'Similarity to the freeze-like pattern is high (experimental).', 'diamond'],
    ['above, cue switched off', 0.84, false, false, 'Above cue threshold · cue switched off', 'The score is high, but the rhythmic cue is disabled.', 'diamond'],
    ['above, cue not on yet', 0.57, false, true, 'Above cue threshold', 'The cue starts after two windows in a row are above the threshold.', 'diamond'],
    ['exactly at the threshold counts as above', 0.5, false, true, 'Above cue threshold', 'The cue starts after two windows in a row are above the threshold.', 'diamond'],
    ['below, cue still on', 0.32, true, true, 'Below cue threshold · rhythmic cue ON', 'The cue stops after two windows in a row are below the threshold.', 'circle'],
    ['below, within 10 points', 0.43, false, true, 'Below cue threshold', 'Close to the cue threshold (experimental).', 'circle'],
    ['exactly 10 points below counts as close', 0.4, false, true, 'Below cue threshold', 'Close to the cue threshold (experimental).', 'circle'],
    ['below', 0.39, false, true, 'Below cue threshold', 'Similarity to the freeze-like pattern is low (experimental).', 'circle'],
  ];
  for (const [name, score, cue, cueEnabled, title, detail, shape] of rows) {
    await t.test(name, () => {
      const s = withStep(score, cue, { cueEnabled });
      assert.equal(s.status.title, title);
      assert.equal(s.status.detail, detail);
      assert.equal(s.status.shape, shape);
    });
  }
});

test('the cue indicator says whether the cue is playing right now, apart from whether it is allowed', () => {
  assert.deepEqual(withStep(0.84, true).cue, { state: 'on', text: 'Rhythmic cue: playing' });
  assert.deepEqual(withStep(0.05, false).cue, { state: 'off', text: 'Rhythmic cue: not playing' });
  assert.deepEqual(withStep(0.84, false, { cueEnabled: false }).cue, { state: 'disabled', text: 'Rhythmic cue: switched off' });
});

test('the score bar shows the score and the confirmed threshold, both times 100', () => {
  const s = withStep(0.25, false, { threshold: 0.456 });
  assert.equal(s.score.fill, 25);
  assert.deepEqual(s.threshold, { value: 46, label: 'cue threshold 46' });
});

test('when the newest sample is more than 1 s old the screen says so and hides the number', () => {
  const live = structuredClone(LIVE);
  live.server_time = live.samples.t.at(-1) + 3.2; // the backend's clock is 3.2 s past the newest sample
  const s = screen({ live: ok(live) });
  assert.equal(s.status.title, 'No sensor data for 3 s');
  assert.equal(s.status.detail, 'Check the sensor and the USB cable.');
  assert.equal(s.status.shape, 'triangle');
  assert.equal(s.score.text, '–');
  assert.equal(s.score.fill, null);
  assert.deepEqual(s.cue, { state: 'unknown', text: 'Rhythmic cue: no recent score' });
});

test('data also goes stale when no new reply has arrived for a while', () => {
  // fresh when it arrived at 100 s, but the screen's clock now says 104.5 s
  assert.equal(screen({ now: 104.5 }).status.title, 'No sensor data for 4 s');
});

test('a backend that reports no connection, or sends no samples, shows no sensor data', () => {
  assert.equal(screen({ status: ok({ ...STATUS, connected: false }) }).status.title, 'No sensor data');
  const live = structuredClone(LIVE);
  for (const key of Object.keys(live.samples)) live.samples[key] = [];
  live.scores = [];
  assert.equal(screen({ live: ok(live) }).status.title, 'No sensor data');
});

const fail = (kind, extra = {}) => ({ ok: false, error: { kind, ...extra }, at: 100 });

test('an unreachable backend is said plainly, with Retry and the simulated demo on offer', () => {
  const s = screen({ live: fail('unreachable') });
  assert.equal(s.status.title, 'Backend not reachable');
  assert.equal(s.status.detail, 'Retry, or switch to the simulated demo.');
  assert.deepEqual(s.status.actions, [{ id: 'retry', label: 'Retry' }, { id: 'demo', label: 'Use simulated demo' }]);
  assert.equal(s.score.text, '–');
});

test('a stopped dashboard server is told apart from an unreachable backend', () => {
  const s = screen({ status: fail('offline'), live: fail('offline') });
  assert.equal(s.status.title, 'Dashboard server not running');
  assert.equal(s.status.detail, 'Start it again with: python serve.py');
});

test('an error answer from the backend counts as unexpected data and names what went wrong', () => {
  const http = screen({ live: fail('http', { status: 500 }) });
  assert.equal(http.status.title, 'Unexpected data from the backend');
  assert.equal(http.status.detail, '/api/live answered with HTTP 500.');
  assert.equal(screen({ status: fail('bad_json') }).status.detail, '/api/status did not answer with valid JSON.');
  assert.equal(screen({ status: fail('missing', { status: 404 }) }).status.detail, '/api/status answered with HTTP 404.');
});

test('a backend without its model loaded says so instead of showing a score', () => {
  const s = screen({ status: ok({ ...STATUS, model: { ...STATUS.model, loaded: false } }) });
  assert.equal(s.status.title, 'Model not loaded');
  assert.equal(s.status.detail, 'Scores will appear once the backend loads the model.');
  assert.equal(s.score.text, '–');
});

test('before the first replies arrive the screen says it is waiting', () => {
  const s = screen({ status: null, live: null });
  assert.equal(s.status.title, 'Waiting for data');
  assert.equal(s.status.detail, 'Asking the backend for its first data.');
  assert.equal(s.score.text, '–');
});

test('when several problems apply, the most basic one wins', () => {
  // dashboard server stopped > backend not reachable > unexpected data > model not loaded > no sensor data
  const stale = structuredClone(LIVE);
  stale.server_time += 5;
  const noModel = ok({ ...STATUS, model: { ...STATUS.model, loaded: false } });
  assert.equal(screen({ status: noModel, live: ok(stale) }).status.title, 'Model not loaded');
  assert.equal(screen({ status: fail('http', { status: 500 }), live: ok(stale) }).status.title, 'Unexpected data from the backend');
  assert.equal(screen({ status: fail('http', { status: 500 }), live: fail('unreachable') }).status.title, 'Backend not reachable');
  assert.equal(screen({ status: fail('unreachable'), live: fail('offline') }).status.title, 'Dashboard server not running');
});

// The same broken cases the Python tests use (tests/fixtures/broken-payloads.json).
test('every broken payload shows as unexpected data naming its first wrong field', async (t) => {
  for (const c of FIXTURES.broken.filter((b) => b.schema === 'status' || b.schema === 'live')) {
    await t.test(c.name, () => {
      const bad = applyCase(load(c.file), c);
      const s = c.schema === 'status' ? screen({ status: ok(bad) }) : screen({ live: ok(bad) });
      assert.equal(s.status.title, 'Unexpected data from the backend');
      const endpoint = c.schema === 'status' ? '/api/status' : '/api/live';
      assert.ok(s.status.detail.startsWith(`${endpoint}: “${c.first_bad_field}” `), s.status.detail);
      assert.equal(s.score.text, '–');
    });
  }
});

test("the source badge says LIVE, REPLAY or SIMULATED from the backend's source", async (t) => {
  for (const [source, text] of [['serial', 'LIVE'], ['replay', 'REPLAY'], ['simulated', 'SIMULATED']]) {
    await t.test(source, () => assert.equal(screen({ status: ok({ ...STATUS, source }) }).badges.source.text, text));
  }
  await t.test('no status', () => assert.equal(screen({ status: fail('unreachable') }).badges.source.text, 'NO DATA'));
});

// The system status card: one line each for the data, the backend and the model.
const system = (s) => s.system.map((r) => [r.key, r.tone, r.text]);

test('the system status names where the data comes from, its rate, the backend and the model', () => {
  assert.deepEqual(system(screen()), [
    ['data', 'ok', 'Sensor streaming · 63.9 samples/s'],
    ['backend', 'ok', 'Backend online'],
    ['model', 'ok', 'Random Forest (Daphnet) loaded'],
  ]);
  assert.deepEqual(system(screen({ status: ok({ ...STATUS, source: 'replay' }) }))[0], ['data', 'ok', 'Recording playing back · 63.9 samples/s']);
  const demo = ok({ ...STATUS, source: 'simulated', model: { name: 'Freeze-index stand-in (demo)', loaded: true, stand_in: true } });
  assert.deepEqual(system(screen({ status: demo })), [
    ['data', 'ok', 'Demo script running · 63.9 samples/s'],
    ['backend', 'ok', 'Demo running in the dashboard server'],
    ['model', 'ok', 'Stand-in formula (demo)'],
  ]);
  assert.deepEqual(system(screen({ status: ok({ ...STATUS, sample_rate_hz: 52.3 }) }))[0], ['data', 'warn', 'Sensor streaming · 52.3 samples/s']);
  assert.deepEqual(system(screen({ status: ok({ ...STATUS, sample_rate_hz: null }) }))[0], ['data', 'ok', 'Sensor streaming · rate unknown']);
});

test('the system status says which part is not working', () => {
  assert.deepEqual(system(screen({ now: 104 }))[0], ['data', 'bad', 'No sensor data for 4 s']);
  assert.deepEqual(system(screen({ status: ok({ ...STATUS, connected: false }) }))[0], ['data', 'bad', 'No sensor data']);
  assert.deepEqual(system(screen({ status: ok({ ...STATUS, model: { ...STATUS.model, loaded: false } }) }))[2], ['model', 'bad', 'Model not loaded']);
  assert.deepEqual(system(screen({ live: fail('unreachable') })), [
    ['data', 'bad', 'No data'], ['backend', 'bad', 'Backend not reachable'], ['model', 'wait', 'Model unknown'],
  ]);
  assert.deepEqual(system(screen({ status: fail('offline') }))[1], ['backend', 'bad', 'Dashboard server stopped']);
  assert.deepEqual(system(screen({ live: fail('http', { status: 500 }) }))[1], ['backend', 'bad', 'Backend sent unexpected data']);
  assert.deepEqual(system(screen({ status: null, live: null })), [
    ['data', 'wait', 'Waiting for data'], ['backend', 'wait', 'Connecting…'], ['model', 'wait', 'Model unknown'],
  ]);
});

test('the system status follows the newest data even while the view is paused', () => {
  const frozen = { status: ok(STATUS), live: ok(LIVE), now: 100 };
  const s = screen({ status: fail('unreachable'), live: fail('unreachable'), now: 101, view: { paused: true, detailsOpen: false, frozen } });
  assert.equal(s.score.text, '2'); // the picture is frozen...
  assert.deepEqual(system(s)[1], ['backend', 'bad', 'Backend not reachable']); // ...the system status is not
});

test('a sample rate more than 10% away from 64 per second is flagged', () => {
  const at = (rate) => screen({ status: ok({ ...STATUS, sample_rate_hz: rate }) });
  assert.deepEqual(at(52.3).warnings, ['Sample rate 52 per second instead of 64: the score may be unreliable.']);
  assert.equal(at(52.3).system[0].tone, 'warn');
  assert.deepEqual(at(71).warnings, ['Sample rate 71 per second instead of 64: the score may be unreliable.']);
  assert.deepEqual(at(58).warnings, []); // within 10%
  assert.deepEqual(at(null).warnings, []);
});

test('a score from a stand-in formula is labelled as not the trained model', () => {
  const standIn = screen({ status: ok({ ...STATUS, source: 'simulated', model: { ...STATUS.model, stand_in: true } }) });
  assert.equal(standIn.standInNote, 'Score from a stand-in formula, not the trained model.');
  assert.equal(screen().standInNote, null);
});

test('fresh samples without any score yet show a waiting message, not a number', () => {
  const live = structuredClone(LIVE);
  live.scores = [];
  const s = screen({ live: ok(live) });
  assert.equal(s.status.title, 'Waiting for data');
  assert.equal(s.status.detail, 'The first score comes once 2 s of movement have arrived.');
  assert.equal(s.score.text, '–');
});

test('"Why this score?" is hidden when the backend sends no band powers', () => {
  const missing = structuredClone(LIVE);
  delete missing.features;
  assert.equal(screen({ live: ok(missing), view: DETAILS }).why, null);
  const nulled = structuredClone(LIVE);
  nulled.features = null;
  assert.equal(screen({ live: ok(nulled), view: DETAILS }).why, null);
});

test('"Why this score?" shows each band\'s share of the movement and the freeze index', () => {
  const live = structuredClone(LIVE);
  live.features = { band_power: { walk: 0.03, freeze: 0.01, fast: 0 }, freeze_index: 0.3333 };
  assert.deepEqual(screen({ live: ok(live), view: DETAILS }).why, {
    bands: [
      { key: 'walk', name: 'Walking rhythm', range: '0.5–3 Hz', percent: 75, text: '75%', focus: false },
      { key: 'freeze', name: 'Freeze band', range: '3–8 Hz', percent: 25, text: '25%', focus: true },
      { key: 'fast', name: 'Fast jolts', range: '8–15 Hz', percent: 0, text: '0%', focus: false },
    ],
    freezeIndex: '0.33',
  });
});

test('"Why this score?" is hidden when there is no current score to explain', () => {
  assert.equal(screen({ now: 104, view: DETAILS }).why, null); // stale
});

test('the technical details (why this score, the method facts, the raw channels) show only while Details is open', () => {
  const closed = screen();
  assert.equal(closed.why, null);
  assert.equal(closed.facts, null);
  assert.equal(closed.charts.raw, null);
  assert.deepEqual(closed.controls.details, { expanded: false });
  const open = screen({ view: DETAILS });
  assert.equal(open.why.bands.length, 3);
  assert.equal(open.facts.length, 5);
  assert.equal(open.charts.raw.length, 6);
  assert.deepEqual(open.controls.details, { expanded: true });
});

test('one sentence says what the screen is showing, depending on where the data comes from', () => {
  const marked = structuredClone(LIVE);
  marked.marked_freeze = [];
  const intro = (source, live = LIVE) => screen({ status: ok({ ...STATUS, source }), live: ok(live) }).intro;
  assert.equal(intro('serial'), 'Live from the sensor on the lower leg.');
  assert.equal(intro('replay'), 'A recorded session, played back.');
  assert.equal(intro('replay', marked), 'A recorded session, played back. Striped: where the recording marks a freeze. Does the score rise there?');
  assert.equal(intro('simulated', marked),
    'Made-up walking from a demo script, not a real person. Striped: the script’s freeze-like tremor. Does the score rise there?');
  assert.equal(screen({ live: fail('unreachable') }).intro, null); // the status box explains instead
});

test('stretches the data marks as a freeze are drawn on both charts, against seconds before now', () => {
  const live = structuredClone(LIVE);
  live.marked_freeze = [{ start: 1523.0, end: 1523.125 }];
  // backend clock 1523.25 when the reply arrived, 0.5 s ago: "now" is 1523.75 on the backend's clock
  const s = screen({ status: ok({ ...STATUS, source: 'replay' }), live: ok(live, 100), now: 100.5 });
  assert.deepEqual(s.charts.magnitude.marks, [[-0.75, -0.625]]);
  assert.deepEqual(s.charts.score.marks, [[-0.75, -0.625]]);
  assert.deepEqual(screen().charts.score.marks, []); // the live example carries no marks
});

test('each chart has a key, and the stripes are named after where the marks come from', () => {
  const marked = structuredClone(LIVE);
  marked.marked_freeze = [];
  const keys = (source, live) => {
    const c = screen({ status: ok({ ...STATUS, source }), live: ok(live) }).charts;
    return [c.magnitude.keys, c.score.keys];
  };
  assert.deepEqual(keys('replay', marked), [
    [{ kind: 'window', text: 'the 2 s being scored' }, { kind: 'marked', text: 'freeze marked in the recording' }],
    [{ kind: 'cue', text: 'rhythmic cue playing' }, { kind: 'marked', text: 'freeze marked in the recording' }],
  ]);
  assert.deepEqual(keys('simulated', marked)[1][1], { kind: 'marked', text: 'the script’s freeze-like tremor' });
  // a source without marks draws no stripes, so their key is left out
  assert.deepEqual(keys('serial', LIVE), [[{ kind: 'window', text: 'the 2 s being scored' }], [{ kind: 'cue', text: 'rhythmic cue playing' }]]);
  assert.deepEqual(screen({ live: fail('unreachable') }).charts.score.keys, []); // nothing drawn, nothing to explain
});

// Five score steps: below, above, above with the cue on, below with the cue still on, below.
function cueStory() {
  const live = structuredClone(LIVE);
  live.scores = [
    { t: 1521.0, score: 0.25, cue: false },
    { t: 1521.5, score: 0.75, cue: false },
    { t: 1522.0, score: 0.75, cue: true },
    { t: 1522.5, score: 0.25, cue: true },
    { t: 1523.0, score: 0.25, cue: false },
  ];
  return live;
}

test('the movement chart plots acceleration magnitude against seconds before now', () => {
  const live = structuredClone(LIVE);
  const n = live.samples.t.length;
  live.samples.ax = Array(n).fill(0);
  live.samples.ay = Array(n).fill(1.5);
  live.samples.az = Array(n).fill(2); // magnitude = 2.5 g
  // backend clock 1523.25 when the reply arrived, 0.5 s ago: "now" is 1523.75 on the backend's clock
  const s = screen({ live: ok(live, 100), now: 100.5 });
  const points = s.charts.magnitude.points;
  assert.equal(points.length, n);
  assert.deepEqual(points[0], [-0.75, 2.5]); // sample at 1523.0
  assert.deepEqual(points.at(-1), [-0.515625, 2.5]); // sample at 1523.234375
  assert.deepEqual(s.charts.magnitude.window, [-2.75, -0.75]); // the 2 s scored by the newest step (1523.0)
});

test('the score chart plots each step times 100 with the cue-on periods the backend reported', () => {
  const chart = screen({ live: ok(cueStory(), 100), now: 100 }).charts.score; // backend "now" = 1523.25
  assert.deepEqual(chart.points, [[-2.25, 25], [-1.75, 75], [-1.25, 75], [-0.75, 25], [-0.25, 25], [0, 25]]);
  assert.deepEqual(chart.cueAreas, [[-1.25, -0.25]]);
  assert.equal(chart.threshold, 50);
  // amber overlay: the stretches at or above the threshold, broken where the score drops below
  assert.deepEqual(chart.over, [[-1.75, 75], [-1.25, 75], [-1.25, 75], [-0.75, 75], [-0.75, null]]);
});

test('moving the threshold later does not rewrite when the cue was on', () => {
  const lowered = ok({ ...STATUS, threshold: 0.2 }); // every step is now above the line
  const chart = screen({ status: lowered, live: ok(cueStory(), 100), now: 100 }).charts.score;
  assert.deepEqual(chart.cueAreas, [[-1.25, -0.25]]);
  assert.equal(chart.threshold, 20);
});

test('when data is stale the charts keep the last samples but nothing is drawn up to "now"', () => {
  const s = screen({ live: ok(cueStory(), 100), now: 104 });
  assert.equal(s.charts.magnitude.points.length, LIVE.samples.t.length);
  assert.equal(s.charts.magnitude.window, null);
  assert.ok(s.charts.score.points.every(([x]) => x < -4));
});

test('with no usable data the charts are empty and say so', () => {
  const s = screen({ live: fail('unreachable') });
  assert.deepEqual(s.charts.magnitude.points, []);
  assert.deepEqual(s.charts.score.points, []);
  assert.equal(s.charts.emptyText, 'No data to show');
  assert.equal(screen().charts.emptyText, null);
});

test('the six raw channels are prepared only while Details is open', () => {
  assert.equal(screen().charts.raw, null);
  const raw = screen({ view: DETAILS }).charts.raw;
  assert.deepEqual(raw.map((c) => [c.key, c.label, c.unit]), [
    ['ax', 'Acceleration X', 'g'], ['ay', 'Acceleration Y', 'g'], ['az', 'Acceleration Z', 'g'],
    ['gx', 'Rotation X', '°/s'], ['gy', 'Rotation Y', '°/s'], ['gz', 'Rotation Z', '°/s'],
  ]);
  assert.deepEqual(raw[0].points[0], [-0.25, 0.7895]); // the example's first ax sample, at 1523.0 (now 1523.25)
  assert.equal(raw[5].points.length, LIVE.samples.t.length);
});

test('pausing freezes the picture while the badges and controls follow the newest data', () => {
  const frozen = { status: ok(STATUS), live: ok(cueStory(), 100), now: 100 }; // newest score there: 25
  const s = screen({
    status: ok({ ...STATUS, source: 'replay' }, 101),
    live: ok(LIVE, 101), // newest score here: 2
    now: 101,
    view: { paused: true, detailsOpen: false, frozen },
  });
  assert.equal(s.score.text, '25');
  assert.deepEqual(s.charts.score.cueAreas, [[-1.25, -0.25]]);
  assert.equal(s.badges.paused, 'Paused · view frozen');
  assert.equal(s.badges.source.text, 'REPLAY');
  assert.deepEqual(s.controls.pause, { pressed: true, text: 'Resume view' });
});

test('when not paused there is no paused marker and the button offers to pause', () => {
  const s = screen();
  assert.equal(s.badges.paused, null);
  assert.deepEqual(s.controls.pause, { pressed: false, text: 'Pause view' });
});

test('the threshold control shows the confirmed threshold, and a pending change as pending', () => {
  assert.deepEqual(screen().controls.threshold, { value: 50, inUse: '50', note: '', disabled: false });
  const sending = screen({ controls: { threshold: { value: 40, phase: 'sending' } } });
  assert.deepEqual(sending.controls.threshold, { value: 40, inUse: '50', note: 'Waiting for the backend to confirm 40…', disabled: false });
  const editing = screen({ controls: { threshold: { value: 42, phase: 'editing' } } });
  assert.deepEqual(editing.controls.threshold, { value: 42, inUse: '50', note: '', disabled: false });
  // the score bar and the chart keep the confirmed threshold until the backend reports the new one
  assert.equal(sending.threshold.value, 50);
  assert.equal(sending.charts.score.threshold, 50);
});

test('a refused or failed change is explained and the confirmed setting stays', () => {
  const notice = (n) => screen({ controls: { notice: { ...n, until: 105 } } }).controls.notice;
  assert.equal(notice({ kind: 'threshold_refused', value: 40, message: 'threshold must be at most 1' }),
    'The backend refused 40: threshold must be at most 1. The cue threshold stays at 50.');
  assert.equal(notice({ kind: 'threshold_failed', value: 40, error: { kind: 'unreachable' } }),
    'Could not change the cue threshold: the backend is not reachable. It stays at 50.');
  assert.equal(notice({ kind: 'threshold_kept', value: 40 }), 'The backend kept the cue threshold at 50.');
  assert.equal(notice({ kind: 'cue_failed', value: false, error: { kind: 'http', status: 500 } }),
    'Could not switch the rhythmic cue off: the backend answered with HTTP 500.');
  assert.equal(notice({ kind: 'mode_failed', value: 'demo', error: { kind: 'offline' } }),
    'Could not switch to the simulated demo: the dashboard server is not running.');
});

test('a notice disappears once its time is up', () => {
  const s = screen({ status: ok(STATUS, 106), live: ok(LIVE, 106), now: 106, controls: { notice: { kind: 'threshold_kept', value: 40, until: 105 } } });
  assert.equal(s.controls.notice, null);
});

test('the cue switch shows the confirmed setting and is locked while a change is being sent', () => {
  assert.deepEqual(screen().controls.cue, { checked: true, disabled: false, note: '' });
  assert.deepEqual(screen({ controls: { cue: { value: false, phase: 'sending' } } }).controls.cue,
    { checked: false, disabled: true, note: 'Switching the rhythmic cue off…' });
});

test('controls that need the backend are locked when there is no valid status', () => {
  const s = screen({ status: fail('unreachable') });
  assert.equal(s.controls.threshold.disabled, true);
  assert.equal(s.controls.threshold.inUse, '–');
  assert.equal(s.controls.cue.disabled, true);
});

test('the data-source switch shows which source the dashboard server is using', () => {
  const s = screen({ mode: ok({ mode: 'demo' }) });
  assert.equal(s.controls.mode.value, 'demo');
  assert.deepEqual(s.controls.mode.options, [{ value: 'backend', label: 'Real data' }, { value: 'demo', label: 'Simulated demo' }]);
  assert.equal(screen().controls.mode.value, null); // not known yet
});

test('the method facts describe the data, the model, the window, the update rate and the cue rule', () => {
  assert.deepEqual(screen({ view: DETAILS }).facts, [
    ['Data', 'ESP32 sensor over USB'],
    ['Model', 'Random Forest (Daphnet)'],
    ['Window', '2 s (128 samples)'],
    ['Score update', 'every 0.5 s'],
    ['Cue rule', 'on after 2 windows in a row at or above the threshold, off after 2 below'],
  ]);
  const simulated = ok({ ...STATUS, source: 'simulated', model: { name: 'Freeze-index stand-in (demo)', loaded: true, stand_in: true } });
  assert.deepEqual(screen({ status: simulated, view: DETAILS }).facts.slice(0, 2), [['Data', 'Simulated walking script'], ['Model', 'Freeze-index stand-in (demo)']]);
  assert.deepEqual(screen({ status: fail('unreachable'), view: DETAILS }).facts.slice(0, 2), [['Data', '–'], ['Model', '–']]);
});

test('every state carries the score label and the disclaimer, and never the forbidden words', () => {
  const broken = FIXTURES.broken.filter((b) => b.schema === 'live').map((c) => screen({ live: ok(applyCase(LIVE, c)) }));
  const notices = ['threshold_refused', 'threshold_failed', 'threshold_kept', 'cue_failed', 'mode_failed']
    .map((kind) => screen({ controls: { notice: { kind, value: 40, message: 'no', error: { kind: 'http', status: 422 }, until: 200 } } }));
  const states = [
    screen(), withStep(0.84, true), withStep(0.84, false, { cueEnabled: false }), withStep(0.57, false), withStep(0.32, true),
    withStep(0.43, false), screen({ now: 104 }), screen({ status: ok({ ...STATUS, connected: false }) }),
    screen({ live: fail('unreachable') }), screen({ status: fail('offline') }), screen({ live: fail('http', { status: 500 }) }),
    screen({ status: ok({ ...STATUS, model: { ...STATUS.model, loaded: false } }) }), screen({ status: null, live: null }),
    screen({ status: ok({ ...STATUS, sample_rate_hz: 40, model: { ...STATUS.model, stand_in: true } }) }),
    screen({ view: { paused: true, detailsOpen: true, frozen: { status: ok(STATUS), live: ok(LIVE), now: 100 } }, mode: ok({ mode: 'demo' }) }),
    screen({ status: ok({ ...STATUS, model: { ...STATUS.model, name: 'Freeze detected model' } }), view: DETAILS }), // backend text is refused, not shown
    ...['serial', 'replay', 'simulated'].map((source) => screen({ status: ok({ ...STATUS, source }), live: ok({ ...LIVE, marked_freeze: [] }), view: DETAILS })),
    ...broken, ...notices,
  ];
  for (const s of states) {
    assert.equal(s.scoreLabel, 'Experimental similarity score');
    assert.equal(s.scoreHint, 'How much the last 2 s of leg movement look like a freeze: a sudden, brief inability to step.');
    assert.equal(s.cueHint, 'A steady beat meant to help the person start stepping again.');
    assert.equal(s.disclaimer, 'Research prototype, not a medical device and not medical advice');
    assert.doesNotMatch(JSON.stringify(s), /detected|diagnos/i);
  }
});

test('a confirmed threshold change becomes the status shown, with no notice', () => {
  const reply = ok({ ...STATUS, threshold: 0.4 }, 101);
  const out = afterConfigReply({ field: 'threshold', sent: 40, reply, now: 101 });
  assert.equal(out.status.data.threshold, 0.4);
  assert.equal(out.notice, null);
});

test('a threshold change the backend refuses, cannot receive, or quietly keeps is reported', () => {
  const refused = afterConfigReply({ field: 'threshold', sent: 40, reply: fail('http', { status: 422, message: 'too low' }), now: 101 });
  assert.equal(refused.status, null);
  assert.deepEqual(refused.notice, { kind: 'threshold_refused', value: 40, message: 'too low', until: 107 });
  const lost = afterConfigReply({ field: 'threshold', sent: 40, reply: fail('unreachable'), now: 101 });
  assert.deepEqual(lost.notice, { kind: 'threshold_failed', value: 40, error: { kind: 'unreachable' }, until: 107 });
  const kept = afterConfigReply({ field: 'threshold', sent: 40, reply: ok(STATUS, 101), now: 101 });
  assert.equal(kept.status.data.threshold, 0.5); // the backend's answer is still the truth
  assert.deepEqual(kept.notice, { kind: 'threshold_kept', value: 40, until: 107 });
});

test('an answer to a config change that breaks the contract is not shown as the status', () => {
  const out = afterConfigReply({ field: 'cue', sent: false, reply: ok({ ...STATUS, threshold: 'high' }, 101), now: 101 });
  assert.equal(out.status, null);
  assert.equal(out.notice.kind, 'cue_failed');
  assert.equal(screen({ controls: { notice: out.notice } }).controls.notice,
    'Could not switch the rhythmic cue off: the answer did not match the contract.');
});

test('a cue switch the backend keeps unchanged is reported', () => {
  const out = afterConfigReply({ field: 'cue', sent: false, reply: ok(STATUS, 101), now: 101 }); // still enabled
  assert.equal(screen({ controls: { notice: out.notice } }).controls.notice, 'The backend kept the rhythmic cue on.');
});

test('a walking example shows a low score below the cue threshold', () => {
  const s = screen();
  assert.equal(s.score.text, '2'); // 0.0193 times 100, rounded
  assert.equal(s.status.title, 'Below cue threshold');
  assert.equal(s.status.detail, 'Similarity to the freeze-like pattern is low (experimental).');
  assert.equal(s.status.shape, 'circle');
});
