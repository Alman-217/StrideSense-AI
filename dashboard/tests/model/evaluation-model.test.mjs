// Seam 1: the evaluation screen model. Results files (the contract kit's sample files and broken or
// missing variants) go in; what the evaluation screen shows comes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEvaluationScreen } from '../../js/model/evaluation-model.js';
import { applyCase, FIXTURES, load } from './fixtures.mjs';

const EVAL = load('contract/sample-results/evaluation.json');
const CROSS = load('contract/sample-results/crossdevice.json');

const ok = (data) => ({ ok: true, data: structuredClone(data), at: 1 });
const missing = () => ({ ok: false, error: { kind: 'missing', status: 404 }, at: 1 });
const screen = ({ evaluation = ok(EVAL), crossdevice = ok(CROSS) } = {}) => buildEvaluationScreen({ evaluation, crossdevice });

// The sample file with the model's and the baseline's numbers replaced.
function withModels(rf, fi) {
  const m = EVAL.models;
  return ok({ ...EVAL, models: { ...m, random_forest: { ...m.random_forest, ...rf }, freeze_index_threshold: { ...m.freeze_index_threshold, ...fi } } });
}
const verdict = (rf, fi) => screen({ evaluation: withModels(rf, fi) }).baseline.verdict;

test('the baseline tab answers its own question from the results: better on both measures is a yes', () => {
  assert.deepEqual(screen().baseline.verdict, {
    answer: 'Yes',
    text: 'Our model misses fewer freezes (50 vs 66 of 237 episodes) and gives fewer false alarms (0.57 vs 1.05 per minute).',
  });
});

test('better on one measure and worse on the other is "not clearly", with the better one first', () => {
  assert.deepEqual(verdict({ missed_freeze_episodes: 34, false_alarms_per_min: 1.6962 }, { missed_freeze_episodes: 21, false_alarms_per_min: 2.3039 }), {
    answer: 'Not clearly',
    text: 'Our model gives fewer false alarms (1.70 vs 2.30 per minute) but misses more freezes (34 vs 21 of 237 episodes).',
  });
  assert.deepEqual(verdict({ missed_freeze_episodes: 20, false_alarms_per_min: 2 }, { missed_freeze_episodes: 30, false_alarms_per_min: 1 }), {
    answer: 'Not clearly',
    text: 'Our model misses fewer freezes (20 vs 30 of 237 episodes) but gives more false alarms (2.00 vs 1.00 per minute).',
  });
});

test('worse on both measures is a no', () => {
  assert.deepEqual(verdict({ missed_freeze_episodes: 70, false_alarms_per_min: 1.2 }, { missed_freeze_episodes: 66, false_alarms_per_min: 1.0535 }), {
    answer: 'No',
    text: 'Our model misses more freezes (70 vs 66 of 237 episodes) and gives more false alarms (1.20 vs 1.05 per minute).',
  });
});

test('a tie counts as neither better nor worse, judged on the numbers as shown', () => {
  assert.deepEqual(verdict({ missed_freeze_episodes: 66, false_alarms_per_min: 0.5684 }, { missed_freeze_episodes: 66, false_alarms_per_min: 1.0535 }), {
    answer: 'Yes',
    text: 'Our model misses the same number of freezes (66 of 237 episodes) and gives fewer false alarms (0.57 vs 1.05 per minute).',
  });
  assert.deepEqual(verdict({ missed_freeze_episodes: 66, false_alarms_per_min: 1.051 }, { missed_freeze_episodes: 66, false_alarms_per_min: 1.0535 }), {
    answer: 'About the same',
    text: 'Our model misses the same number of freezes (66 of 237 episodes) and gives the same rate of false alarms (1.05 per minute).',
  });
});

test('no answer is given when a number it needs is missing', () => {
  assert.equal(verdict({ missed_freeze_episodes: null }, {}), null);
  assert.equal(verdict({}, { false_alarms_per_min: null }), null);
});

test('the baseline is explained in plain words', () => {
  assert.equal(screen().baseline.baselineNote,
    'The baseline is a simple rule, not machine learning: it flags moments when the leg trembles more than it steps (the freeze index).');
});

test('sample results carry the SAMPLE DATA banner and say when they were generated', () => {
  const s = screen();
  assert.equal(s.banner, 'SAMPLE DATA · these numbers are placeholders, not real results');
  assert.deepEqual(s.files, [
    { name: 'Evaluation results', text: 'Generated 14 Nov 2026, 12:00 UTC · sample' },
    { name: 'ESP32 test', text: 'Generated 14 Nov 2026, 12:00 UTC · sample' },
  ]);
});

test('a missing results file makes its sections say "not available yet"', () => {
  const s = screen({ evaluation: missing(), crossdevice: missing() });
  assert.deepEqual(s.files.map((f) => f.text), ['Not available yet', 'Not available yet']);
  for (const section of [s.baseline, s.participants]) {
    assert.equal(section.state, 'missing');
    assert.equal(section.message, 'Not available yet: the evaluation has not written its results file.');
  }
  assert.equal(s.device.message, 'Not available yet: we have not recorded the ESP32 test. It will show how many false alarms '
    + 'our own sensor gives during walking, sitting and stairs, next to the Daphnet rate.');
  assert.equal(s.banner, null);
});

test('a results file with the wrong format names the problem field', async (t) => {
  for (const c of FIXTURES.broken.filter((b) => b.schema === 'evaluation' || b.schema === 'crossdevice')) {
    await t.test(c.name, () => {
      const bad = ok(applyCase(load(c.file), c));
      const s = c.schema === 'evaluation' ? screen({ evaluation: bad }) : screen({ crossdevice: bad });
      const section = c.schema === 'evaluation' ? s.baseline : s.device;
      assert.equal(section.state, 'problem');
      assert.ok(section.message.includes(`“${c.first_bad_field}” `), section.message);
    });
  }
});

test('a results file that cannot be loaded says why', () => {
  const s = screen({ evaluation: { ok: false, error: { kind: 'offline' }, at: 1 } });
  assert.equal(s.baseline.message, 'Could not load the evaluation results: the dashboard server is not running.');
  assert.equal(s.files[0].text, 'Could not be loaded');
});

test('the baseline tab compares the model with both baselines, missed freezes and false alarms apart', () => {
  const b = screen().baseline;
  assert.deepEqual(b.columns, ['Model', 'Freeze windows caught', 'Freeze episodes missed', 'False alarms', 'Precision', 'F1', 'Balanced accuracy', 'Accuracy']);
  assert.deepEqual(b.rows.map((r) => [r.name, ...r.cells]), [
    ['Random Forest (our model)', '68%', '50 of 237', '0.57 per min', '49%', '0.57', '80%', '90%'],
    ['Freeze-Index threshold (baseline)', '56%', '66 of 237', '1.05 per min', '35%', '0.43', '72%', '85%'],
    ['Always “no freeze”', '0%', '237 of 237', '0.00 per min', 'n/a', 'n/a', '50%', '90%'],
  ]);
  assert.deepEqual(b.rows.map((r) => r.focus), [true, false, false]);
});

test('the baseline tab compares the three on missed freezes and on false alarms, both read "fewer is better"', () => {
  const comparisons = screen().baseline.comparisons;
  assert.equal(comparisons.length, 2);
  const [missed, alarms] = comparisons;
  assert.deepEqual([missed.title, missed.better], ['Freeze episodes missed', 'Fewer is better']);
  assert.deepEqual(missed.rows.map((r) => [r.name, r.text, r.focus]), [
    ['Random Forest (our model)', '50 of 237', true],
    ['Freeze-Index threshold (baseline)', '66 of 237', false],
    ['Always “no freeze”', '237 of 237', false],
  ]);
  assert.deepEqual([alarms.title, alarms.better], ['False alarms per minute', 'Fewer is better']);
  assert.deepEqual(alarms.rows.map((r) => [r.text, r.detail]),
    [['0.57', 'about one every 1.8 minutes'], ['1.05', 'about one every 57 seconds'], ['0.00', 'no false alarms']]);
});

test('comparison bars are drawn to scale; a missing value draws no bar, and all zeros draw empty bars', () => {
  const [missed, alarms] = screen().baseline.comparisons;
  assert.deepEqual(missed.rows.map((r) => Math.round(r.share * 1000) / 1000), [0.211, 0.278, 1]); // share of 237 episodes
  assert.equal(alarms.rows[1].share, 1); // the highest rate fills its bar
  const m = EVAL.models;
  const noRate = ok({ ...EVAL, models: { ...m, random_forest: { ...m.random_forest, false_alarms_per_min: null } } });
  const row = screen({ evaluation: noRate }).baseline.comparisons[1].rows[0];
  assert.deepEqual([row.text, row.detail, row.share], ['n/a', null, null]);
  const zero = (x) => ({ ...x, false_alarms_per_min: 0 });
  const allZero = ok({ ...EVAL, models: { random_forest: zero(m.random_forest), freeze_index_threshold: zero(m.freeze_index_threshold), always_no_freeze: zero(m.always_no_freeze) } });
  assert.deepEqual(screen({ evaluation: allZero }).baseline.comparisons[1].rows.map((r) => r.share), [0, 0, 0]);
});

test('the baseline tab explains why accuracy alone misleads', () => {
  assert.equal(screen().baseline.accuracyNote,
    'Always “no freeze” scores 90% accuracy but catches none of the freezes, because freezing is only about 10% of the time. That is why this screen reports missed freezes and false alarms instead of accuracy.');
});

test('every participant gets a row; participants with no freezes show n/a but keep their false alarms', () => {
  const p = screen().participants;
  assert.equal(p.lead, 'One row per person. Each was scored by a model trained only on the other people, so it never saw their data.');
  assert.deepEqual(p.columns, ['Participant', 'Freeze episodes', 'Freeze time caught (ours / baseline)', 'Episodes missed (ours)',
    'False alarms per min (ours / baseline)', 'F1 (ours)']);
  assert.equal(p.rows.length, 10);
  const rows = Object.fromEntries(p.rows.map((r) => [r.participant, r]));
  assert.deepEqual(rows.S01.cells, ['30', '74% / 62%', '5 of 30', '0.45 / 0.90', '0.63']);
  assert.deepEqual(rows.S04.cells, ['0', 'n/a (no freezes)', 'n/a', '0.35 / 0.70', 'n/a']);
  assert.deepEqual(rows.S07.cells, ['14', '31% / 25%', '6 of 14', '0.95 / 1.60', '0.26']);
});

test('the two weakest participants are highlighted, each with the reason in words', () => {
  const p = screen().participants;
  assert.deepEqual(p.rows.filter((r) => r.weakest).map((r) => r.participant), ['S07', 'S09']);
  assert.equal(p.weakestNote,
    'Highlighted: the two people the model does worst for overall (lowest F1, a 0 to 1 score that balances catching freezes against false alarms).');
  assert.deepEqual(p.weakestReasons, [
    'S07: caught 31% of the freeze time, but only 22% of the moments it flagged were freezes.',
    'S09: caught 44% of the freeze time, but only 35% of the moments it flagged were freezes.',
  ]);
});

test('a weakest participant whose flags were mostly right is described by the freezes it missed', () => {
  const participants = EVAL.participants.map((x) => (x.participant === 'S07' ? { ...x, random_forest: { ...x.random_forest, precision: 0.9 } } : x));
  const p = screen({ evaluation: ok({ ...EVAL, participants }) }).participants;
  assert.equal(p.weakestReasons[0], 'S07: only 31% of the freeze time was caught; 90% of the moments it flagged were freezes.');
});

test('failure examples are plotted with what the team thinks went wrong', () => {
  const examples = screen().participants.examples;
  assert.deepEqual(examples.map((e) => [e.title, e.subtitle]), [
    ['Missed freeze · S07', 'Score 31 · cue threshold 50 · labelled freeze'],
    ['False alarm · S09', 'Score 68 · cue threshold 50 · labelled no freeze'],
    ['Missed freeze · S02', 'Score 38 · cue threshold 50 · labelled freeze'],
  ]);
  assert.equal(examples[1].note, EVAL.failure_examples[1].note);
  assert.equal(examples[0].points.length, 128);
  assert.deepEqual(examples[0].points[64], [1, EVAL.failure_examples[0].magnitude_g[64]]); // 64 samples in = 1 s
  assert.equal(screen().participants.examplesNote, null);
});

test('missing kinds of failure example are pointed out', () => {
  const noFalseAlarm = ok({ ...EVAL, failure_examples: EVAL.failure_examples.filter((e) => e.kind !== 'false_alarm') });
  assert.equal(screen({ evaluation: noFalseAlarm }).participants.examplesNote, 'The results file has no false alarm example yet.');
  const none = ok({ ...EVAL, failure_examples: [] });
  assert.equal(screen({ evaluation: none }).participants.examplesNote, 'The results file has no missed freeze or false alarm example yet.');
});

test('the ESP32 tab puts false alarms per activity next to the Daphnet rate', () => {
  const d = screen().device;
  assert.deepEqual(d.columns, ['Activity', 'Minutes recorded', 'Alarms', 'False alarms per minute']);
  assert.deepEqual(d.rows.map((r) => r.cells), [['Walking', '6.0', '5', '0.83'], ['Sitting', '5.0', '0', '0.00'], ['Stairs', '3.0', '6', '2.00']]);
  assert.equal(d.headline, 'False alarms per minute on our ESP32 sensor: walking 0.83, sitting 0.00, stairs 2.00. On Daphnet non-freeze time, measured the same way: 0.57.');
  assert.equal(d.setup, 'ESP32 + MPU-6500 (GY-6500) on the outer lower leg, 64 Hz · cue threshold 50');
  assert.equal(d.note, CROSS.note);
  assert.equal(d.lead, 'False alarms on our own ESP32 sensor during everyday activities, where nobody freezes, next to the rate on the Daphnet data.');
});

test('the ESP32 bars are drawn to scale with a marker at the Daphnet rate', () => {
  const d = screen().device;
  assert.deepEqual(d.bars.map((b) => [b.name, b.text, Math.round(b.share * 100) / 100]), [['Walking', '0.83', 0.42], ['Sitting', '0.00', 0], ['Stairs', '2.00', 1]]);
  assert.deepEqual([d.reference.name, d.reference.text, Math.round(d.reference.share * 10000) / 10000], ['Daphnet non-freeze time', '0.57', 0.2842]);
  const quiet = ok({ ...CROSS, activities: CROSS.activities.map((a) => ({ ...a, alarms: 0, false_alarms_per_min: 0 })), daphnet_false_alarms_per_min: 0 });
  assert.deepEqual(screen({ crossdevice: quiet }).device.bars.map((b) => b.share), [0, 0, 0]);
});

const FIXED_CREDITS = [
  'Daphnet Freezing of Gait dataset: M. Bächlin et al., “Wearable assistant for Parkinson’s disease patients with the freezing of gait symptom”, IEEE Transactions on Information Technology in Biomedicine 14(2), 436–446, 2010 · licence CC BY 4.0',
  'Charts: Apache ECharts 6.1 (Apache-2.0)',
  'AI tools: built with the help of Claude Code (Anthropic), an AI coding assistant',
];

test('the footer gives the method in short, the model details on request, and the credits', () => {
  const f = screen().footer;
  assert.deepEqual(f.method, [
    'Data: Daphnet Freezing of Gait (shank accelerometer), 10 participants, 35,760 windows of 2 s every 0.5 s at 64 Hz; freezing is about 10% of the time, in 237 episodes.',
    'Testing: GroupKFold by participant, 10 folds, so every participant is scored by a model that never saw their data.',
  ]);
  assert.equal(f.methodMore, EVAL.method);
  assert.deepEqual(f.credits, [...FIXED_CREDITS, ...EVAL.credits]);
});

test('the dataset, chart library and AI tools are credited even without results files', () => {
  const f = screen({ evaluation: missing(), crossdevice: missing() }).footer;
  assert.deepEqual(f.credits, FIXED_CREDITS);
  assert.deepEqual(f.method, ['The method appears here once the evaluation results file is written.']);
  assert.equal(f.methodMore, null);
});

test('every state carries the tabs and the disclaimer, and never the forbidden words', () => {
  const broken = FIXTURES.broken.filter((b) => b.schema === 'evaluation').map((c) => screen({ evaluation: ok(applyCase(load(c.file), c)) }));
  const states = [screen(), screen({ evaluation: missing(), crossdevice: missing() }), screen({ evaluation: null, crossdevice: null }),
    screen({ evaluation: { ok: false, error: { kind: 'http', status: 500 }, at: 1 } }), ...broken];
  for (const s of states) {
    assert.deepEqual(s.tabs, [{ id: 'baseline', label: 'Does it beat a baseline?' }, { id: 'participants', label: 'Who it fails for' }, { id: 'device', label: 'Our ESP32 test' }]);
    assert.equal(s.disclaimer, 'Research prototype, not a medical device and not medical advice');
    assert.doesNotMatch(JSON.stringify(s), /detected|diagnos/i);
  }
});

test('real results carry no banner', () => {
  const real = ok({ ...EVAL, is_sample: false, generated_at: '2026-11-15T09:30:00+04:00' });
  const s = screen({ evaluation: real, crossdevice: missing() });
  assert.equal(s.banner, null);
  assert.deepEqual(s.files[0], { name: 'Evaluation results', text: 'Generated 15 Nov 2026, 05:30 UTC' });
});
