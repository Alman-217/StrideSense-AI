// PROTOTYPE (throwaway) -- the pieces layout C ("Console") is built from.
import { VIEW_S } from './sim.js';

const E = () => window.echarts;

// chart tokens (accent + amber passed the dataviz palette validator; text never uses series colour)
export const C = {
  ink: '#13202a', ink2: '#364754', muted: '#677885', line: '#e6ecf0', line2: '#cbd6dd',
  accent: '#00809a', accentWash: 'rgba(0, 128, 154, 0.10)', amber: '#d97a06',
  amberWash: 'rgba(217, 122, 6, 0.15)', font: 'Segoe UI, system-ui, sans-serif',
};

export const FOOTER = 'Research prototype · not a medical device and not medical advice · the data on this screen is simulated';

const WAVE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 13h3l2.5-6 4 11 3-8 2 3H22"/></svg>';

// ---------- wording rules (the honesty guard rails live here) ----------
// Never "detected", never "diagnosis": it is an experimental similarity score.
export function statusFor(snap, settings) {
  const thr = settings.threshold;
  if (snap.cue) {
    return { tone: 'alert', title: 'Above cue threshold · rhythmic cue ON', detail: 'Similarity to the freeze-like pattern is high (experimental).' };
  }
  if (snap.above && !settings.cueEnabled) {
    return { tone: 'alert', title: 'Above cue threshold · cue switched off', detail: 'The score is high, but the rhythmic cue is disabled.' };
  }
  if (snap.above) {
    return { tone: 'alert', title: 'Above cue threshold', detail: 'The cue starts after two windows in a row are above the threshold.' };
  }
  if (snap.score >= thr - 10) {
    return { tone: 'calm', title: 'Below cue threshold', detail: 'Close to the threshold. Similarity to the freeze-like pattern is rising (experimental).' };
  }
  return { tone: 'calm', title: 'Below cue threshold', detail: 'Similarity to the freeze-like pattern is low (experimental).' };
}

export function applyTone(node, tone) {
  node.classList.toggle('tone-alert', tone === 'alert');
  node.classList.toggle('tone-calm', tone !== 'alert');
}

// ---------- header + badges ----------
export function badgesHTML() {
  return '<span class="badge sim" title="The data on this screen is simulated, not from the sensor">SIMULATED</span>'
    + '<span class="badge"><span class="dot"></span>Connected · <span class="num">64.0</span> Hz</span>'
    + '<span class="badge paused" data-paused hidden>Paused · view frozen</span>';
}
export function brandHTML() {
  return `<div class="brand"><span class="mark">${WAVE_SVG}</span><span>StrideSense AI</span><span class="sub">Live session</span></div>`;
}
export function tabsHTML() {
  return '<nav class="tabs" aria-label="Screens"><a class="on" aria-current="page">Live</a><a class="off" aria-disabled="true" title="The evaluation screen is not part of this prototype">Evaluation</a></nav>';
}
export function pausedChip(scope, ctx) {
  const chip = scope.querySelector('[data-paused]');
  return { update() { chip.hidden = !ctx.settings.paused; } };
}

// ---------- meter with threshold marker ----------
export function meter(slot) {
  slot.innerHTML = '<div class="meter"><div class="meter-track"><div class="meter-fill"></div><div class="meter-thr"><span></span></div></div><div class="meter-scale"><span>0</span><span>100</span></div></div>';
  const fill = slot.querySelector('.meter-fill');
  const thr = slot.querySelector('.meter-thr');
  const lbl = thr.querySelector('span');
  return {
    update(score, threshold) {
      fill.style.width = `${Math.max(0, Math.min(100, score))}%`;
      thr.style.left = `${threshold}%`;
      lbl.textContent = `cue threshold ${threshold}`;
    },
  };
}

// ---------- rhythmic cue indicator ----------
export function cueBadge(slot, { big = false } = {}) {
  slot.innerHTML = `<div class="cue${big ? ' big' : ''}" role="status"><span class="ring" aria-hidden="true"></span><span class="txt"></span></div>`;
  const box = slot.firstElementChild;
  const txt = box.querySelector('.txt');
  return {
    update(snap, settings) {
      box.classList.toggle('on', snap.cue);
      box.classList.toggle('disabled', !settings.cueEnabled);
      txt.textContent = !settings.cueEnabled ? 'Rhythmic cue · switched off' : snap.cue ? 'Rhythmic cue · ON' : 'Rhythmic cue · off';
    },
  };
}

// ---------- "why this score?": share of 0.5-15 Hz power in each band ----------
const BANDS = [
  ['shareLoco', 'Walking rhythm', '0.5–3 Hz'],
  ['shareFreeze', 'Freeze band', '3–8 Hz'],
  ['shareHigh', 'Fast jolts', '8–15 Hz'],
];
export function bands(slot) {
  slot.innerHTML = '<div class="bands">'
    + BANDS.map(([k, n, f]) => `<div class="band-row${k === 'shareFreeze' ? ' focus' : ''}" data-k="${k}"><span class="name">${n}<small>${f}</small></span><span class="val num">0%</span><div class="track"><div class="fill"></div></div></div>`).join('')
    + '<div class="fi-line">Freeze index (freeze band ÷ walking rhythm): <b class="num" data-fi>0</b></div></div>';
  const rows = BANDS.map(([k]) => {
    const r = slot.querySelector(`[data-k=${k}]`);
    return [k, r.querySelector('.fill'), r.querySelector('.val')];
  });
  const fi = slot.querySelector('[data-fi]');
  return {
    update(feat) {
      for (const [k, fill, val] of rows) {
        const pct = Math.round(feat[k] * 100);
        fill.style.width = `${pct}%`;
        val.textContent = `${pct}%`;
      }
      fi.textContent = feat.fi >= 10 ? feat.fi.toFixed(1) : feat.fi.toFixed(2);
    },
  };
}

// ---------- controls (each one separate, so layouts can place them anywhere) ----------
export function thresholdControl(slot, ctx, { label = 'Cue threshold' } = {}) {
  slot.innerHTML = `<label class="ctl"><span>${label}</span><input type="range" min="10" max="95" step="1" aria-label="Cue threshold"><b class="num"></b></label>`;
  const input = slot.querySelector('input');
  const out = slot.querySelector('b');
  input.value = ctx.settings.threshold;
  out.textContent = ctx.settings.threshold;
  input.addEventListener('input', () => {
    ctx.settings.threshold = Number(input.value);
    out.textContent = input.value;
    ctx.changed();
  });
}
export function cueToggle(slot, ctx) {
  slot.innerHTML = '<label class="toggle"><input type="checkbox"><span>Rhythmic cue</span></label>';
  const input = slot.querySelector('input');
  input.checked = ctx.settings.cueEnabled;
  input.addEventListener('change', () => { ctx.settings.cueEnabled = input.checked; ctx.changed(); });
}
export function pauseButton(slot, ctx) {
  slot.innerHTML = '<button class="btn" type="button" aria-pressed="false">Pause view</button>';
  const b = slot.querySelector('button');
  b.addEventListener('click', () => ctx.togglePause());
  return { update() { b.setAttribute('aria-pressed', String(ctx.settings.paused)); b.textContent = ctx.settings.paused ? 'Resume view' : 'Pause view'; } };
}
export function rawButton(slot, ctx) {
  slot.innerHTML = '<button class="btn" type="button" aria-expanded="false">Raw channels</button>';
  const b = slot.querySelector('button');
  b.addEventListener('click', () => ctx.toggleRaw());
  return { update() { b.setAttribute('aria-expanded', String(ctx.settings.rawOpen)); } };
}

// ---------- charts ----------
const axis = (extra) => ({
  axisLine: { lineStyle: { color: C.line2 } },
  axisTick: { show: false },
  splitLine: { lineStyle: { color: C.line, width: 1 } },
  ...extra,
  axisLabel: { color: C.muted, fontSize: 11, fontFamily: C.font, ...(extra.axisLabel || {}) },
});
const timeAxis = () => axis({ type: 'value', min: -VIEW_S, max: 0, interval: 2, axisLabel: { formatter: (v) => (v === 0 ? 'now' : `${v} s`) } });
const ago = (x) => (x > -0.05 ? 'now' : `${x.toFixed(1)} s`);
function tip(name, fmt) {
  return {
    trigger: 'axis',
    axisPointer: { type: 'line', lineStyle: { color: C.line2, width: 1 } },
    backgroundColor: '#ffffff', borderColor: C.line, borderWidth: 1, padding: [8, 10],
    textStyle: { color: C.ink, fontSize: 12, fontFamily: C.font },
    formatter(ps) {
      const p = Array.isArray(ps) ? ps[0] : ps;
      if (!p || !p.value) return '';
      const [x, y] = p.value;
      return `<div style="font-weight:700;font-size:14px">${fmt(y)}</div>`
        + `<div style="color:${C.muted};font-size:11.5px;margin-top:2px"><span style="display:inline-block;width:12px;height:2px;background:${C.accent};vertical-align:middle;margin-right:6px"></span>${name} · ${ago(x)}</div>`;
    },
  };
}

export function magChart(el, { windowLabel = true, yMax = 4, group } = {}) {
  const chart = E().init(el, null, { renderer: 'canvas' });
  if (group) chart.group = group;
  chart.setOption({
    animation: false,
    textStyle: { fontFamily: C.font },
    grid: { left: 44, right: 12, top: 14, bottom: 24 },
    tooltip: tip('Acceleration magnitude', (v) => `${v.toFixed(2)} g`),
    xAxis: timeAxis(),
    yAxis: axis({ type: 'value', min: 0, max: yMax, interval: 1, axisLabel: { formatter: '{value} g' } }),
    series: [{
      type: 'line', showSymbol: false, data: [], emphasis: { disabled: true },
      lineStyle: { width: 2, color: C.accent, cap: 'round', join: 'round' },
      markArea: {
        silent: true, itemStyle: { color: C.accentWash },
        label: { show: windowLabel, position: 'insideTop', color: C.ink2, fontSize: 11, formatter: 'model’s 2 s window' },
        data: [[{ xAxis: -2 }, { xAxis: 0 }]],
      },
    }],
  });
  return {
    chart,
    update(snap) { chart.setOption({ series: [{ data: snap.x.map((x, i) => [x, snap.mag[i]]) }] }); },
    resize: () => chart.resize(),
    dispose: () => chart.dispose(),
  };
}

function cueAreas(steps) {
  const out = [];
  let start = null;
  for (const p of steps) {
    if (p.cue && start === null) start = p.x;
    if (!p.cue && start !== null) { out.push([{ xAxis: start }, { xAxis: p.x }]); start = null; }
  }
  if (start !== null) out.push([{ xAxis: start }, { xAxis: 0 }]);
  return out;
}

export function scoreChart(el, { group, labels = true } = {}) {
  const chart = E().init(el, null, { renderer: 'canvas' });
  if (group) chart.group = group;
  chart.setOption({
    animation: false,
    textStyle: { fontFamily: C.font },
    grid: { left: 44, right: 12, top: 12, bottom: 24 },
    tooltip: tip('Experimental similarity score', (v) => `${Math.round(v)} / 100`),
    xAxis: timeAxis(),
    yAxis: axis({ type: 'value', min: 0, max: 100, interval: 50 }),
    // ECharts 6.1 throws with visualMap on line series, so "above the threshold" is a second, amber
    // series drawn only over the steps at or above the line (explicit horizontal segments).
    series: [{
      type: 'line', step: 'end', showSymbol: false, data: [], emphasis: { disabled: true },
      lineStyle: { width: 2, color: C.accent, cap: 'round', join: 'round' }, areaStyle: { color: C.accentWash },
      markLine: {
        silent: true, symbol: 'none', animation: false,
        lineStyle: { color: C.amber, type: 'dashed', width: 1.5 },
        label: { show: labels, position: 'insideEndTop', color: C.ink2, fontSize: 11 },
        data: [{ yAxis: 50 }],
      },
      markArea: { silent: true, itemStyle: { color: C.amberWash }, label: { show: labels, position: 'insideTopLeft', color: C.ink2, fontSize: 11, formatter: 'cue on' }, data: [] },
    }, {
      type: 'line', showSymbol: false, data: [], emphasis: { disabled: true }, connectNulls: false, tooltip: { show: false },
      lineStyle: { width: 2.5, color: C.amber, cap: 'round', join: 'round' },
    }],
  });
  return {
    chart,
    update(snap, threshold) {
      const data = snap.steps.map((p) => [p.x, p.score]);
      data.push([0, snap.score]);
      const over = [];
      for (let i = 0; i < data.length - 1; i++) {
        const [x, y] = data[i];
        if (y >= threshold) { over.push([x, y], [data[i + 1][0], y]); if (data[i + 1][1] < threshold) over.push([data[i + 1][0], null]); }
      }
      chart.setOption({
        series: [{
          data,
          markLine: { data: [{ yAxis: threshold, label: { formatter: `cue threshold ${threshold}` } }] },
          markArea: { data: cueAreas(snap.steps) },
        }, { data: over }],
      });
    },
    resize: () => chart.resize(),
    dispose: () => chart.dispose(),
  };
}

// ---------- raw channels: six small multiples, one series each ----------
const RAW = [
  ['ax', 'Accel X', 'g', -2, 4], ['ay', 'Accel Y', 'g', -2, 4], ['az', 'Accel Z', 'g', -2, 4],
  ['gx', 'Gyro X', '°/s', -350, 350], ['gy', 'Gyro Y', '°/s', -350, 350], ['gz', 'Gyro Z', '°/s', -350, 350],
];
export function rawGrid(slot) {
  slot.innerHTML = `<div class="raw-grid">${RAW.map(([k, n, u]) => `<div class="raw-cell"><div class="lbl"><b>${n}</b> · ${u}</div><div class="chart" data-raw="${k}"></div></div>`).join('')}</div>`;
  let charts = null;
  let frame = 0;
  return {
    open() {
      if (charts) return;
      charts = RAW.map(([k, , , lo, hi]) => {
        const c = E().init(slot.querySelector(`[data-raw=${k}]`), null, { renderer: 'canvas' });
        c.setOption({
          animation: false, textStyle: { fontFamily: C.font },
          grid: { left: 40, right: 8, top: 6, bottom: 18 },
          xAxis: { ...timeAxis(), axisLabel: { color: C.muted, fontSize: 10, formatter: (v) => (v === 0 ? 'now' : `${v}`) } },
          yAxis: axis({ type: 'value', min: lo, max: hi, splitNumber: 2, axisLabel: { fontSize: 10 } }),
          series: [{ type: 'line', showSymbol: false, data: [], emphasis: { disabled: true }, lineStyle: { width: 1.5, color: C.accent } }],
        });
        return [k, c];
      });
    },
    close() { if (charts) charts.forEach(([, c]) => c.dispose()); charts = null; },
    update(snap) {
      if (!charts || frame++ % 2) return;
      for (const [k, c] of charts) c.setOption({ series: [{ data: snap.x.map((x, i) => [x, snap.raw[k][i]]) }] });
    },
    resize() { if (charts) charts.forEach(([, c]) => c.resize()); },
  };
}
