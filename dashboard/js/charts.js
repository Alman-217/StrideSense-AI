// Chart drawing (view code): ECharts options only. Every series and label comes from a screen model;
// these functions only draw them. Marks: 2 px lines, hairline solid grids, dashed only for the threshold.
const E = () => window.echarts;

// Dark theme. Teal #1aa78a and amber #d27d1c passed the colour-blind palette check against the chart
// surface #0f1b2b (lightness band, CVD separation, contrast); text uses the ink colours, never the data colour.
export const C = {
  ink: '#eef4fb', ink2: '#b4c4d6', muted: '#8297ad', line: '#1f2f43', line2: '#34465d',
  accent: '#1aa78a', accentWash: 'rgba(26, 167, 138, 0.16)', amber: '#d27d1c', amberWash: 'rgba(210, 125, 28, 0.22)',
  deemph: '#56687c', tipBg: '#0f1c2d', tipBorder: '#34465d', stripe: 'rgba(169, 189, 209, 0.42)',
  font: '"Atkinson Hyperlegible Next", "Segoe UI", system-ui, sans-serif',
};
const VIEW_S = 10;

export function axis(extra = {}) {
  return {
    axisLine: { lineStyle: { color: C.line2 } },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: C.line, width: 1 } },
    ...extra,
    axisLabel: { color: C.muted, fontSize: 11.5, fontFamily: C.font, ...(extra.axisLabel || {}) },
  };
}

const timeAxis = (fontSize = 11.5) => axis({
  type: 'value', min: -VIEW_S, max: 0, interval: 2,
  axisLabel: { fontSize, formatter: (v) => (v === 0 ? 'now' : `${v} s`) },
});
const ago = (x) => (x > -0.05 ? 'now' : `${Math.abs(x).toFixed(1)} s ago`);
const intoWindow = (x) => `${x.toFixed(2)} s into the window`;

export function tooltip(name, format, color = C.accent, when = ago) {
  return {
    trigger: 'axis',
    axisPointer: { type: 'line', lineStyle: { color: C.line2, width: 1 } },
    backgroundColor: C.tipBg, borderColor: C.tipBorder, borderWidth: 1, padding: [8, 10],
    textStyle: { color: C.ink, fontSize: 12, fontFamily: C.font },
    formatter(params) {
      const p = (Array.isArray(params) ? params : [params]).find((q) => q && Array.isArray(q.value) && q.value[1] !== null);
      if (!p) return '';
      const [x, y] = p.value;
      return `<div style="font-weight:700;font-size:14px">${format(y)}</div>`
        + `<div style="color:${C.muted};font-size:11.5px;margin-top:2px"><span style="display:inline-block;width:12px;height:2px;background:${color};vertical-align:middle;margin-right:6px"></span>${name} · ${when(x)}</div>`;
    },
  };
}

const base = (grid) => ({ animation: false, textStyle: { fontFamily: C.font }, grid });
const line = (color, width = 2) => ({ type: 'line', showSymbol: false, data: [], emphasis: { disabled: true }, lineStyle: { width, color, cap: 'round', join: 'round' } });

// Stretches the data itself marks as a freeze (a recording's labels, or the demo script's tremor) are
// striped in light grey, so they never read as the amber "cue on" shading. The key above each chart names them.
let hatchFill = null;
function hatch() {
  if (!hatchFill) {
    const tile = document.createElement('canvas');
    tile.width = 8;
    tile.height = 8;
    const g = tile.getContext('2d');
    g.strokeStyle = C.stripe;
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(-1, 9); g.lineTo(9, -1); // "/" across the tile, plus its corners so the tiles join up
    g.moveTo(-1, 1); g.lineTo(1, -1);
    g.moveTo(7, 9); g.lineTo(9, 7);
    g.stroke();
    hatchFill = { image: tile, repeat: 'repeat' };
  }
  return hatchFill;
}
const shaded = (pairs) => pairs.map(([a, b]) => [{ xAxis: a }, { xAxis: b }]);
const striped = (pairs) => pairs.map(([a, b]) => [{ xAxis: a, itemStyle: { color: hatch() } }, { xAxis: b }]);

// Show the tooltip of `chart` at time `value` on its x axis (used to link two charts' hover).
const showAt = (chart) => (value) => {
  const x = chart.convertToPixel({ xAxisIndex: 0 }, value);
  if (Number.isFinite(x)) chart.dispatchAction({ type: 'showTip', x, y: chart.getHeight() / 2 });
};

/** Hovering either chart shows the same moment on the other one. */
export function linkHover(a, b) {
  let busy = false; // showing a tip on the other chart makes it report back: do not echo that
  const follow = (from, to) => {
    from.chart.on('updateAxisPointer', (event) => {
      const value = event.axesInfo?.[0]?.value;
      if (busy || value === undefined) return;
      busy = true;
      try { to.showAt(value); } finally { busy = false; }
    });
    from.chart.getZr().on('globalout', () => to.chart.dispatchAction({ type: 'hideTip' }));
  };
  follow(a, b);
  follow(b, a);
}

export function magnitudeChart(el) {
  const chart = E().init(el, null, { renderer: 'canvas' });
  chart.setOption({
    ...base({ left: 44, right: 12, top: 14, bottom: 24 }),
    tooltip: tooltip('Acceleration magnitude', (v) => `${v.toFixed(2)} g`),
    xAxis: timeAxis(),
    yAxis: axis({ type: 'value', min: 0, max: (v) => Math.max(4, Math.ceil(v.max)), splitNumber: 4, axisLabel: { formatter: '{value} g' } }),
    series: [{
      ...line(C.accent),
      markArea: { silent: true, itemStyle: { color: C.accentWash }, label: { show: false }, data: [] },
    }],
  });
  return {
    chart,
    showAt: showAt(chart),
    update(m) {
      chart.setOption({ series: [{ data: m.points, markArea: { data: [...striped(m.marks), ...shaded(m.window ? [m.window] : [])] } }] });
    },
    resize: () => chart.resize(),
  };
}

export function scoreChart(el) {
  const chart = E().init(el, null, { renderer: 'canvas' });
  chart.setOption({
    ...base({ left: 44, right: 12, top: 12, bottom: 24 }),
    tooltip: tooltip('Experimental similarity score', (v) => `${Math.round(v)} / 100`),
    xAxis: timeAxis(),
    yAxis: axis({ type: 'value', min: 0, max: 100, interval: 50 }),
    // ECharts 6.1 throws when visualMap colours a line series, so "at or above the threshold" is a
    // second, amber series drawn only over those stretches (the screen model computes it).
    series: [{
      ...line(C.accent), step: 'end',
      markLine: { silent: true, symbol: 'none', animation: false, lineStyle: { color: C.amber, type: 'dashed', width: 1.5 },
        label: { show: true, position: 'insideEndTop', color: C.ink2, fontSize: 11 }, data: [] },
      markArea: { silent: true, itemStyle: { color: C.amberWash }, label: { show: false }, data: [] },
    }, {
      ...line(C.amber, 2.5), connectNulls: false, tooltip: { show: false },
    }],
  });
  return {
    chart,
    showAt: showAt(chart),
    update(m, thresholdLabel) {
      chart.setOption({
        series: [{
          data: m.points,
          markLine: { data: m.threshold === null ? [] : [{ yAxis: m.threshold, label: { formatter: thresholdLabel } }] },
          markArea: { data: [...shaded(m.cueAreas), ...striped(m.marks)] },
        }, { data: m.over }],
      });
    },
    resize: () => chart.resize(),
  };
}

// One failure example: the 2 s of acceleration magnitude the model scored.
export function exampleChart(el) {
  const chart = E().init(el, null, { renderer: 'canvas' });
  return {
    update(example) {
      chart.setOption({
        ...base({ left: 40, right: 10, top: 8, bottom: 20 }),
        tooltip: tooltip('Acceleration magnitude', (v) => `${v.toFixed(2)} g`, C.accent, intoWindow),
        xAxis: axis({ type: 'value', min: 0, max: 2, interval: 0.5, axisLabel: { formatter: (v) => `${v} s` } }),
        yAxis: axis({ type: 'value', scale: true, splitNumber: 3, axisLabel: { formatter: (v) => `${v.toFixed(1)} g` } }),
        series: [{ ...line(C.accent), data: example.points }],
      }, true);
    },
    resize: () => chart.resize(),
    dispose: () => chart.dispose(),
  };
}

export function rawChart(el, channel) {
  const chart = E().init(el, null, { renderer: 'canvas' });
  const isGyro = channel.unit !== 'g';
  chart.setOption({
    ...base({ left: 44, right: 8, top: 6, bottom: 18 }),
    tooltip: tooltip(channel.label, (v) => `${v.toFixed(isGyro ? 1 : 2)} ${channel.unit}`),
    xAxis: { ...timeAxis(10), axisLabel: { color: C.muted, fontSize: 10, formatter: (v) => (v === 0 ? 'now' : `${v}`) } },
    yAxis: axis({ type: 'value', scale: true, splitNumber: 2, axisLabel: { fontSize: 10 } }),
    series: [{ ...line(C.accent, 1.5) }],
  });
  return {
    update(points) { chart.setOption({ series: [{ data: points }] }); },
    resize: () => chart.resize(),
    dispose: () => chart.dispose(),
  };
}
