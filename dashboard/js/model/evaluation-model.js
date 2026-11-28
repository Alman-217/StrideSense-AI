// Evaluation screen model: pure functions, no page or chart code. Turns the two results files into
// everything the evaluation screen shows: wording, rounding, "n/a", the banner and the chart series.
import { problems } from './validate.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');

function generatedText(file) {
  const d = new Date(file.generated_at);
  const when = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
  return `Generated ${when}${file.is_sample ? ' · sample' : ''}`;
}

function whyNotLoaded(error) {
  switch (error.kind) {
    case 'offline': return 'the dashboard server is not running';
    case 'bad_json': return 'it is not valid JSON';
    default: return error.status ? `the server answered with HTTP ${error.status}` : 'it could not be read';
  }
}

const FILES = {
  evaluation: { name: 'evaluation results', missing: 'Not available yet: the evaluation has not written its results file.' },
  crossdevice: {
    name: 'ESP32 test results',
    missing: 'Not available yet: we have not recorded the ESP32 test. It will show how many false alarms our own sensor gives '
      + 'during walking, sitting and stairs, next to the Daphnet rate.',
  },
};

// What one results file means for the screen: usable data, or the message to show in its place.
function readFile(kind, reply) {
  const words = FILES[kind];
  if (reply == null) return { state: 'loading', message: 'Loading…', fileText: 'Loading…' };
  if (!reply.ok) {
    if (reply.error.kind === 'missing') return { state: 'missing', message: words.missing, fileText: 'Not available yet' };
    return { state: 'problem', message: `Could not load the ${words.name}: ${whyNotLoaded(reply.error)}.`, fileText: 'Could not be loaded' };
  }
  const [first] = problems(kind, reply.data);
  if (first) {
    const field = first.path ? `“${first.path}” ${first.message}` : `the file ${first.message}`;
    return { state: 'problem', message: `The ${words.name} file has a format problem: ${field}.`, fileText: 'Has a format problem' };
  }
  return { state: 'ok', message: null, data: reply.data, fileText: generatedText(reply.data) };
}

const section = (file) => ({ state: file.state, message: file.message });

// ---------- number wording ----------
const NA = 'n/a';
const pctText = (x) => (x === null ? NA : `${Math.round(x * 100)}%`);
const decimals = (x) => (x === null ? NA : x.toFixed(2));
const perMin = (x) => (x === null ? NA : `${x.toFixed(2)} per min`);
function alarmGap(x) {
  if (x === null) return NA;
  if (x === 0) return 'no false alarms';
  if (x >= 1) return `about one every ${Math.round(60 / x)} seconds`;
  const minutes = 1 / x;
  return `about one every ${minutes >= 10 ? Math.round(minutes) : minutes.toFixed(1)} minutes`;
}
const missedOf = (missed, total) => (missed === null ? NA : `${missed} of ${total}`);

const MODELS = [
  ['random_forest', 'Random Forest (our model)', 'Random Forest', true],
  ['freeze_index_threshold', 'Freeze-Index threshold (baseline)', 'Freeze-Index threshold', false],
  ['always_no_freeze', 'Always “no freeze”', 'Always “no freeze”', false],
];

// Bar lengths as a share of the largest value (0 when every value is 0; null stays null: no bar).
function scaled(values) {
  const max = Math.max(0, ...values.filter((v) => v !== null));
  return values.map((v) => (v === null ? null : max > 0 ? v / max : 0));
}

// ---------- tab 1: does it beat a baseline? ----------
// The two numbers that matter for the cue, both "fewer is better", so every bar reads the same way.
function comparisonsOf(m, episodes) {
  const rows = (pick) => MODELS.map(([key, name, , focus]) => ({ name, focus, ...pick(m[key]) }));
  const alarmShares = scaled(MODELS.map(([key]) => m[key].false_alarms_per_min));
  return [
    {
      title: 'Freeze episodes missed', better: 'Fewer is better',
      rows: rows((x) => ({ text: missedOf(x.missed_freeze_episodes, episodes), detail: null,
        share: x.missed_freeze_episodes === null || !episodes ? null : x.missed_freeze_episodes / episodes })),
    },
    {
      title: 'False alarms per minute', better: 'Fewer is better',
      rows: rows((x) => ({ text: decimals(x.false_alarms_per_min), detail: x.false_alarms_per_min === null ? null : alarmGap(x.false_alarms_per_min) }))
        .map((row, i) => ({ ...row, share: alarmShares[i] })),
    },
  ];
}

// The tab's own question answered from the results: our model against the baseline on missed freeze
// episodes and false alarms per minute (as shown, to 2 decimals). null when a number is missing.
function verdictOf(m, episodes) {
  const rf = m.random_forest;
  const fi = m.freeze_index_threshold;
  if ([rf.missed_freeze_episodes, fi.missed_freeze_episodes, rf.false_alarms_per_min, fi.false_alarms_per_min].includes(null)) return null;
  const compare = (ours, theirs) => (ours < theirs ? 'better' : ours > theirs ? 'worse' : 'same'); // fewer is better
  const [ourMissed, theirMissed] = [rf.missed_freeze_episodes, fi.missed_freeze_episodes];
  const [ourRate, theirRate] = [rf.false_alarms_per_min.toFixed(2), fi.false_alarms_per_min.toFixed(2)];
  const missed = {
    how: compare(ourMissed, theirMissed),
    better: `misses fewer freezes (${ourMissed} vs ${theirMissed} of ${episodes} episodes)`,
    worse: `misses more freezes (${ourMissed} vs ${theirMissed} of ${episodes} episodes)`,
    same: `misses the same number of freezes (${ourMissed} of ${episodes} episodes)`,
  };
  const alarms = {
    how: compare(Number(ourRate), Number(theirRate)),
    better: `gives fewer false alarms (${ourRate} vs ${theirRate} per minute)`,
    worse: `gives more false alarms (${ourRate} vs ${theirRate} per minute)`,
    same: `gives the same rate of false alarms (${ourRate} per minute)`,
  };
  const hows = [missed.how, alarms.how];
  const mixed = hows.includes('better') && hows.includes('worse');
  const answer = mixed ? 'Not clearly' : hows.includes('better') ? 'Yes' : hows.includes('worse') ? 'No' : 'About the same';
  const [first, second] = mixed && alarms.how === 'better' ? [alarms, missed] : [missed, alarms];
  return { answer, text: `Our model ${first[first.how]} ${mixed ? 'but' : 'and'} ${second[second.how]}.` };
}

const BASELINE_NOTE = 'The baseline is a simple rule, not machine learning: it flags moments when the leg trembles more than it steps (the freeze index).';

function baselineOf(data) {
  const episodes = data.dataset.freeze_episodes;
  const m = data.models;
  const anf = m.always_no_freeze;
  const catches = anf.recall === 0 ? 'catches none of the freezes' : `catches ${pctText(anf.recall)} of the freezes`;
  return {
    state: 'ok',
    message: null,
    verdict: verdictOf(m, episodes),
    baselineNote: BASELINE_NOTE,
    columns: ['Model', 'Freeze windows caught', 'Freeze episodes missed', 'False alarms', 'Precision', 'F1', 'Balanced accuracy', 'Accuracy'],
    rows: MODELS.map(([key, name, , focus]) => {
      const x = m[key];
      return {
        name, focus,
        cells: [pctText(x.recall), missedOf(x.missed_freeze_episodes, episodes), perMin(x.false_alarms_per_min), pctText(x.precision),
          decimals(x.f1), pctText(x.balanced_accuracy), pctText(x.accuracy)],
      };
    }),
    comparisons: comparisonsOf(m, episodes),
    accuracyNote: `Always “no freeze” scores ${pctText(anf.accuracy)} accuracy but ${catches}, because freezing is only about `
      + `${pctText(data.dataset.freeze_share)} of the time. That is why this screen reports missed freezes and false alarms instead of accuracy.`,
  };
}

// ---------- tab 2: who it fails for ----------
const WEAKEST_COUNT = 2;
const KIND_NAMES = { missed_freeze: 'missed freeze', false_alarm: 'false alarm' };
const KIND_TITLES = { missed_freeze: 'Missed freeze', false_alarm: 'False alarm' };
const LABEL_NAMES = { freeze: 'freeze', no_freeze: 'no freeze' };

// Why a highlighted participant scores low, in words: few of its flags were freezes, or it missed freeze time.
function weakestReason(p) {
  const rf = p.random_forest;
  const caught = pctText(rf.recall);
  if (rf.precision === null) return `${p.participant}: caught ${caught} of the freeze time.`;
  const right = pctText(rf.precision);
  return rf.precision < rf.recall
    ? `${p.participant}: caught ${caught} of the freeze time, but only ${right} of the moments it flagged were freezes.`
    : `${p.participant}: only ${caught} of the freeze time was caught; ${right} of the moments it flagged were freezes.`;
}

function participantsOf(data) {
  const weakest = data.participants
    .filter((p) => p.has_freeze && p.random_forest.f1 !== null)
    .sort((a, b) => a.random_forest.f1 - b.random_forest.f1)
    .slice(0, WEAKEST_COUNT);
  const ranked = weakest.map((p) => p.participant);
  const rows = data.participants.map((p) => {
    const rf = p.random_forest;
    const fi = p.freeze_index_threshold;
    // undefined numbers are never faked: no freezes means nothing could be caught or missed
    return {
      participant: p.participant,
      weakest: ranked.includes(p.participant),
      cells: [
        String(p.freeze_episodes),
        p.has_freeze ? `${pctText(rf.recall)} / ${pctText(fi.recall)}` : 'n/a (no freezes)',
        p.has_freeze ? missedOf(rf.missed_freeze_episodes, p.freeze_episodes) : NA,
        `${decimals(rf.false_alarms_per_min)} / ${decimals(fi.false_alarms_per_min)}`,
        p.has_freeze ? decimals(rf.f1) : NA,
      ],
    };
  });
  const kinds = new Set(data.failure_examples.map((e) => e.kind));
  const lacking = ['missed_freeze', 'false_alarm'].filter((k) => !kinds.has(k)).map((k) => KIND_NAMES[k]);
  return {
    state: 'ok',
    message: null,
    lead: 'One row per person. Each was scored by a model trained only on the other people, so it never saw their data.',
    columns: ['Participant', 'Freeze episodes', 'Freeze time caught (ours / baseline)', 'Episodes missed (ours)',
      'False alarms per min (ours / baseline)', 'F1 (ours)'],
    rows,
    weakestNote: `Highlighted: the ${WEAKEST_COUNT === 2 ? 'two' : WEAKEST_COUNT} people the model does worst for overall `
      + '(lowest F1, a 0 to 1 score that balances catching freezes against false alarms).',
    weakestReasons: weakest.map(weakestReason),
    examples: data.failure_examples.map((e) => ({
      kind: e.kind,
      title: `${KIND_TITLES[e.kind]} · ${e.participant}`,
      subtitle: `Score ${Math.round(e.score * 100)} · cue threshold ${Math.round(e.threshold * 100)} · labelled ${LABEL_NAMES[e.label]}`,
      note: e.note,
      threshold: e.threshold,
      points: e.magnitude_g.map((v, i) => [i / e.sampling_hz, v]),
    })),
    examplesNote: lacking.length ? `The results file has no ${lacking.join(' or ')} example yet.` : null,
    limitations: data.limitations,
  };
}

// ---------- tab 3: our ESP32 test ----------
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function deviceOf(data) {
  const rate = (x) => x.toFixed(2);
  const shares = scaled([...data.activities.map((a) => a.false_alarms_per_min), data.daphnet_false_alarms_per_min]);
  return {
    state: 'ok',
    message: null,
    lead: 'False alarms on our own ESP32 sensor during everyday activities, where nobody freezes, next to the rate on the Daphnet data.',
    columns: ['Activity', 'Minutes recorded', 'Alarms', 'False alarms per minute'],
    rows: data.activities.map((a) => ({ cells: [capital(a.activity), a.minutes.toFixed(1), String(a.alarms), rate(a.false_alarms_per_min)] })),
    headline: `False alarms per minute on our ESP32 sensor: ${data.activities.map((a) => `${a.activity} ${rate(a.false_alarms_per_min)}`).join(', ')}. `
      + `On Daphnet non-freeze time, measured the same way: ${rate(data.daphnet_false_alarms_per_min)}.`,
    setup: `${data.device} · cue threshold ${Math.round(data.threshold * 100)}`,
    note: data.note ?? null,
    bars: data.activities.map((a, i) => ({ name: capital(a.activity), text: rate(a.false_alarms_per_min), share: shares[i] })),
    reference: { name: 'Daphnet non-freeze time', text: rate(data.daphnet_false_alarms_per_min), share: shares[shares.length - 1] },
  };
}

// ---------- footer: method and credits ----------
// Credited by the dashboard itself, so they show even before any results file exists.
const FIXED_CREDITS = [
  'Daphnet Freezing of Gait dataset: M. Bächlin et al., “Wearable assistant for Parkinson’s disease patients with the freezing of gait symptom”, IEEE Transactions on Information Technology in Biomedicine 14(2), 436–446, 2010 · licence CC BY 4.0',
  'Charts: Apache ECharts 6.1 (Apache-2.0)',
  'AI tools: built with the help of Claude Code (Anthropic), an AI coding assistant',
];

// The data and the testing scheme in short; the results file's own method text (the model details) on request.
function footerOf(ev) {
  if (ev.state !== 'ok') {
    return { method: ['The method appears here once the evaluation results file is written.'], methodMore: null, credits: FIXED_CREDITS };
  }
  const { dataset: d, cross_validation: cv } = ev.data;
  return {
    method: [
      `Data: ${d.name}, ${d.participants} participants, ${d.windows.toLocaleString('en-US')} windows of ${d.window_s} s every ${d.step_s} s at ${d.sampling_hz} Hz; `
        + `freezing is about ${pctText(d.freeze_share)} of the time, in ${d.freeze_episodes} episodes.`,
      `Testing: ${cv.scheme} by ${cv.groups}, ${cv.folds} folds, so every ${cv.groups} is scored by a model that never saw their data.`,
    ],
    methodMore: ev.data.method,
    credits: [...FIXED_CREDITS, ...ev.data.credits.filter((c) => !FIXED_CREDITS.includes(c))],
  };
}

export const DISCLAIMER = 'Research prototype, not a medical device and not medical advice';
const TABS = [{ id: 'baseline', label: 'Does it beat a baseline?' }, { id: 'participants', label: 'Who it fails for' }, { id: 'device', label: 'Our ESP32 test' }];

/**
 * evaluation, crossdevice: {ok: true, data} or {ok: false, error: {kind, ...}} for each results file, or null while loading.
 * (The live screen's LIVE / REPLAY / SIMULATED badge is not shown here: these results are never live.)
 */
export function buildEvaluationScreen({ evaluation, crossdevice }) {
  const ev = readFile('evaluation', evaluation);
  const cd = readFile('crossdevice', crossdevice);
  const shown = [ev, cd].filter((f) => f.state === 'ok').map((f) => f.data);
  return {
    tabs: TABS,
    banner: shown.some((f) => f.is_sample) ? 'SAMPLE DATA · these numbers are placeholders, not real results' : null,
    files: [{ name: 'Evaluation results', text: ev.fileText }, { name: 'ESP32 test', text: cd.fileText }],
    baseline: ev.state === 'ok' ? baselineOf(ev.data) : section(ev),
    participants: ev.state === 'ok' ? participantsOf(ev.data) : section(ev),
    device: cd.state === 'ok' ? deviceOf(cd.data) : section(cd),
    footer: footerOf(ev),
    disclaimer: DISCLAIMER,
  };
}
