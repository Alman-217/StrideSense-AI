// Live screen (layout C): polls the local server, keeps the view settings, and draws whatever the
// screen model says. No decisions live here: wording and states come from js/model/live-model.js.
import { api, nowS } from './api.js';
import { afterConfigReply, buildLiveScreen } from './model/live-model.js';
import { linkHover, magnitudeChart, rawChart, scoreChart } from './charts.js';

const LIVE_EVERY_MS = 250;   // about 4 times a second
const STATUS_EVERY_MS = 1000;
const MODE_EVERY_MS = 3000;
const FRAME_MS = 40;         // at most 25 redraws a second
const SETTLE_MS = 200;       // a threshold is sent once the slider has settled
const NOTICE_S = 6;

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('.app');

const state = {
  status: null,
  live: null,
  mode: null,
  view: { paused: false, detailsOpen: false, frozen: null },
  controls: { threshold: null, cue: null, mode: null, notice: null },
};

// ---------- polling (one request of each kind at a time; replies from an older source are dropped) ----------
let generation = 0;
function poller(request, everyMs, apply) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    const asked = generation;
    try {
      const reply = await request();
      if (asked === generation) apply(reply);
    } finally {
      busy = false;
    }
  };
  setInterval(tick, everyMs);
  tick();
  return tick;
}
const pollLive = poller(() => api.live(10), LIVE_EVERY_MS, (r) => { state.live = r; });
const pollStatus = poller(api.status, STATUS_EVERY_MS, (r) => { state.status = r; });
const pollMode = poller(api.mode, MODE_EVERY_MS, (r) => { state.mode = r; });

// ---------- controls ----------
function applyConfigOutcome(outcome, stillMine) {
  if (outcome.status) {
    generation += 1; // an older status reply still on its way must not undo the confirmed one
    state.status = outcome.status;
  }
  if (stillMine) state.controls.notice = outcome.notice;
  pollStatus();
  pollLive();
}

const thresholdInput = $('[data-threshold]');
let settleTimer = null;
thresholdInput.addEventListener('input', () => {
  const value = Number(thresholdInput.value);
  state.controls.threshold = { value, phase: 'editing' };
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => sendThreshold(value), SETTLE_MS);
});
async function sendThreshold(value) {
  state.controls.threshold = { value, phase: 'sending' };
  const reply = await api.config({ threshold: value / 100 });
  const stillMine = state.controls.threshold?.value === value; // the slider may have moved on since
  applyConfigOutcome(afterConfigReply({ field: 'threshold', sent: value, reply, now: nowS() }), stillMine);
  if (stillMine) state.controls.threshold = null;
}

const cueSwitch = $('[data-cue-switch]');
cueSwitch.addEventListener('change', async () => {
  const value = cueSwitch.checked;
  state.controls.cue = { value, phase: 'sending' };
  const reply = await api.config({ cue_enabled: value });
  applyConfigOutcome(afterConfigReply({ field: 'cue', sent: value, reply, now: nowS() }), true);
  state.controls.cue = null;
});

$('[data-pause]').addEventListener('click', () => {
  const v = state.view;
  v.paused = !v.paused;
  v.frozen = v.paused ? { status: state.status, live: state.live, now: nowS() } : null;
  chartsDrawnWhilePaused = false;
});

// "Details": a drawer with the technical extras ("Why this score?", the method facts, the raw channels)
function setDetails(open) {
  if (state.view.detailsOpen === open) return;
  state.view.detailsOpen = open;
  chartsDrawnWhilePaused = false;
  syncDetails();
  if (!open) $('[data-details-button]').focus();
}
$('[data-details-button]').addEventListener('click', () => setDetails(!state.view.detailsOpen));
$('[data-details-close]').addEventListener('click', () => setDetails(false));
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setDetails(false); });

async function switchMode(mode) {
  state.controls.mode = { value: mode, phase: 'sending' };
  const reply = await api.setMode(mode);
  state.controls.mode = null;
  if (!reply.ok) {
    state.controls.notice = { kind: 'mode_failed', value: mode, error: reply.error, until: nowS() + NOTICE_S };
    return;
  }
  generation += 1; // nothing from the previous source may be shown under the new one
  state.mode = reply;
  state.status = null;
  state.live = null;
  state.view.paused = false;
  state.view.frozen = null;
  pollStatus();
  pollLive();
}

$('[data-status-actions]').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  if (button.dataset.action === 'retry') { pollStatus(); pollLive(); pollMode(); }
  if (button.dataset.action === 'demo') switchMode('demo');
});

const modeGroup = $('[data-mode]');
modeGroup.addEventListener('change', (event) => {
  if (event.target.name === 'mode') switchMode(event.target.value);
});

// ---------- charts ----------
const magChart = magnitudeChart($('[data-chart="magnitude"]'));
const scChart = scoreChart($('[data-chart="score"]'));
linkHover(magChart, scChart); // hover one chart and both show the same moment
// The cards above the charts settle their height after the first data arrives: follow the boxes, not just the window.
const chartBoxes = new ResizeObserver(() => { magChart.resize(); scChart.resize(); });
chartBoxes.observe($('[data-chart="magnitude"]'));
chartBoxes.observe($('[data-chart="score"]'));
let rawCharts = null;
let chartsDrawnWhilePaused = false;

// The drawer opens just under the top bar, so Pause and Details stay in reach while it is open.
function placeDrawer() {
  $('[data-drawer]').style.top = `${Math.round($('.topbar').getBoundingClientRect().bottom) + 8}px`;
}

function syncDetails() {
  const open = state.view.detailsOpen;
  if (open) placeDrawer();
  $('[data-drawer]').hidden = !open;
  $('[data-raw-panel]').hidden = !open;
  requestAnimationFrame(() => {
    const channels = buildLiveScreen({ ...state, now: nowS() }).charts.raw; // built with the panel open
    if (open && !rawCharts && channels) {
      const grid = $('[data-raw-grid]');
      grid.innerHTML = channels.map((c) => `<div class="raw-cell"><div class="lbl"><b>${c.label}</b> · ${c.unit}</div><div class="chart-wrap"><div class="chart" data-raw="${c.key}"></div></div></div>`).join('');
      rawCharts = Object.fromEntries(channels.map((c) => [c.key, rawChart($(`[data-raw="${c.key}"]`), c)]));
      chartsDrawnWhilePaused = false;
    }
    if (!open && rawCharts) {
      Object.values(rawCharts).forEach((c) => c.dispose());
      rawCharts = null;
      $('[data-raw-grid]').innerHTML = '';
    }
    magChart.resize();
    scChart.resize();
    if (rawCharts) Object.values(rawCharts).forEach((c) => c.resize());
  });
}
window.addEventListener('resize', () => {
  if (state.view.detailsOpen) placeDrawer();
  magChart.resize();
  scChart.resize();
  if (rawCharts) Object.values(rawCharts).forEach((c) => c.resize());
});

// ---------- drawing ----------
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
function setAttr(el, name, value) { if (el.getAttribute(name) !== value) el.setAttribute(name, value); }

let actionsKey = '';
let factsKey = '';
const keysKey = { magnitude: '', score: '' };

// The key above a chart: a swatch and a few words per kind of shading.
function renderKeys(name, keys) {
  const k = JSON.stringify(keys);
  if (k === keysKey[name]) return;
  keysKey[name] = k;
  $(`[data-keys="${name}"]`).replaceChildren(...keys.map((key) => {
    const li = Object.assign(document.createElement('li'), { className: 'key', textContent: key.text });
    li.dataset.kind = key.kind;
    return li;
  }));
}

function render(s) {
  app.dataset.tone = s.status.tone;
  setText($('[data-score-label]'), s.scoreLabel);
  setText($('[data-score-hint]'), s.scoreHint);
  setText($('[data-score]'), s.score.text);
  $('[data-meter-fill]').style.width = s.score.fill === null ? '0%' : `${Math.max(0, Math.min(100, s.score.fill))}%`;
  const thr = $('[data-meter-thr]');
  thr.hidden = !s.threshold;
  if (s.threshold) thr.style.left = `${s.threshold.value}%`; // the tick is the threshold; the slider below names it
  setText($('[data-intro]'), s.intro || '');
  const standin = $('[data-standin]');
  standin.hidden = !s.standInNote;
  setText(standin, s.standInNote || '');

  $('[data-status-icon]').dataset.shape = s.status.shape;
  setText($('[data-status-title]'), s.status.title);
  setText($('[data-status-detail]'), s.status.detail);
  const key = s.status.actions.map((a) => a.id).join(',');
  if (key !== actionsKey) {
    actionsKey = key;
    $('[data-status-actions]').innerHTML = s.status.actions.map((a) => `<button class="btn small" type="button" data-action="${a.id}">${a.label}</button>`).join('');
  }
  const cue = $('[data-cue]');
  cue.dataset.state = s.cue.state;
  setText($('[data-cue-text]'), s.cue.text);
  setText($('[data-cue-hint]'), s.cueHint);
  const list = $('[data-warnings]');
  const wKey = s.warnings.join('\n');
  if (list.dataset.key !== wKey) {
    list.dataset.key = wKey;
    list.replaceChildren(...s.warnings.map((w) => Object.assign(document.createElement('li'), { textContent: w })));
  }

  // controls (while the slider is being dragged the model already returns the dragged value)
  const c = s.controls;
  if (thresholdInput.value !== String(c.threshold.value)) thresholdInput.value = String(c.threshold.value);
  thresholdInput.disabled = c.threshold.disabled;
  setText($('[data-threshold-in-use]'), c.threshold.inUse);
  setText($('[data-threshold-note]'), c.threshold.note);
  cueSwitch.checked = c.cue.checked;
  cueSwitch.disabled = c.cue.disabled;
  setText($('[data-cue-note]'), c.cue.note);
  const pause = $('[data-pause]');
  setAttr(pause, 'aria-pressed', String(c.pause.pressed));
  setText(pause, c.pause.text);
  setAttr($('[data-details-button]'), 'aria-expanded', String(c.details.expanded));
  if (!modeGroup.firstChild) {
    modeGroup.innerHTML = c.mode.options.map((o) => `<label><input type="radio" name="mode" value="${o.value}"><span>${o.label}</span></label>`).join('');
  }
  for (const input of modeGroup.querySelectorAll('input')) {
    input.checked = input.value === c.mode.value;
    input.disabled = c.mode.disabled;
  }
  const notice = $('[data-notice]');
  notice.hidden = !c.notice;
  setText(notice, c.notice || '');

  const facts = $('[data-facts]');
  facts.hidden = !s.facts;
  const fKey = JSON.stringify(s.facts);
  if (s.facts && fKey !== factsKey) {
    factsKey = fKey;
    facts.innerHTML = s.facts.map(([dt]) => `<dt>${dt}</dt><dd></dd>`).join('');
    facts.querySelectorAll('dd').forEach((dd, i) => { dd.textContent = s.facts[i][1]; }); // backend text: never as HTML
  }
  setText($('[data-disclaimer]'), s.disclaimer);

  // badges and the system status card
  const src = $('[data-source-badge]');
  src.dataset.kind = s.badges.source.kind;
  setText(src, s.badges.source.text);
  setAttr(src, 'title', s.badges.source.hint);
  const sys = $('[data-system]');
  const sysKey = JSON.stringify(s.system);
  if (sys.dataset.key !== sysKey) {
    sys.dataset.key = sysKey;
    sys.replaceChildren(...s.system.map((r) => {
      const li = document.createElement('li');
      li.dataset.tone = r.tone;
      li.dataset.part = r.key;
      li.append(Object.assign(document.createElement('span'), { className: 'dot' }), Object.assign(document.createElement('span'), { textContent: r.text }));
      return li;
    }));
  }
  const pausedBadge = $('[data-paused-badge]');
  pausedBadge.hidden = !s.badges.paused;
  setText(pausedBadge, s.badges.paused || '');

  // "Why this score?"
  const why = $('[data-why]');
  why.hidden = !s.why;
  if (s.why) {
    for (const band of s.why.bands) {
      const row = $(`[data-band="${band.key}"]`);
      row.classList.toggle('focus', band.focus);
      const name = $('.name', row);
      if (!name.firstChild) name.innerHTML = `${band.name}<small>${band.range}</small>`;
      setText($('.val', row), band.text);
      $('.fill', row).style.width = `${band.percent}%`;
    }
    setText($('[data-freeze-index]'), s.why.freezeIndex);
  }

  // charts: while paused they are drawn once and then left alone
  if (s.badges.paused && chartsDrawnWhilePaused) return;
  chartsDrawnWhilePaused = Boolean(s.badges.paused);
  document.querySelectorAll('[data-chart-empty]').forEach((el) => {
    el.hidden = !s.charts.emptyText;
    setText(el, s.charts.emptyText || '');
  });
  renderKeys('magnitude', s.charts.magnitude.keys);
  renderKeys('score', s.charts.score.keys);
  magChart.update(s.charts.magnitude);
  scChart.update(s.charts.score, s.threshold ? s.threshold.label : '');
  if (rawCharts && s.charts.raw) for (const channel of s.charts.raw) rawCharts[channel.key]?.update(channel.points);
}

let lastScreen = null;
let lastFrame = 0;
function frame(t) {
  if (t - lastFrame >= FRAME_MS) {
    lastFrame = t;
    lastScreen = buildLiveScreen({ ...state, now: nowS() });
    render(lastScreen);
    window.__stridesense = lastScreen; // read-only hook for the scripted screen check
    if (state.status && state.live && !document.body.dataset.ready) document.body.dataset.ready = '1';
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
