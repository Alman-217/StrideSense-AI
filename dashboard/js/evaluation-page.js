// Evaluation screen: loads the two results files once (and on "Reload results"), and draws whatever the
// evaluation screen model says. No decisions live here: wording and states come from
// js/model/evaluation-model.js. Text from the results files is always inserted as text, never as HTML.
import { api } from './api.js';
import { buildEvaluationScreen } from './model/evaluation-model.js';
import { exampleChart } from './charts.js';

const $ = (sel, root = document) => root.querySelector(sel);
const TAB_IDS = ['baseline', 'participants', 'device'];

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const state = { evaluation: null, crossdevice: null, tab: tabFromHash() };
let screen = null;
let charts = [];
let pendingCharts = [];

function tabFromHash() {
  const id = location.hash.slice(1);
  return TAB_IDS.includes(id) ? id : 'baseline';
}

async function load() {
  state.evaluation = null;
  state.crossdevice = null;
  render();
  const [evaluation, crossdevice] = await Promise.all([api.results('evaluation'), api.results('crossdevice')]);
  state.evaluation = evaluation;
  state.crossdevice = crossdevice;
  render();
  document.body.dataset.ready = '1';
}

function render() {
  screen = buildEvaluationScreen(state);
  window.__stridesense = screen; // read-only hook for the scripted screen check
  const banner = $('[data-banner]');
  banner.hidden = !screen.banner;
  banner.textContent = screen.banner || '';
  $('[data-files]').replaceChildren(...screen.files.flatMap((f) => [h('dt', {}, f.name), h('dd', {}, f.text)]));
  renderTabs();
  renderPanel();
  $('[data-method]').replaceChildren(...screen.footer.method.map((line) => h('li', {}, line)));
  $('[data-method-more]').hidden = !screen.footer.methodMore;
  $('[data-method-more-text]').textContent = screen.footer.methodMore || '';
  $('[data-credits]').replaceChildren(...screen.footer.credits.map((line) => h('li', {}, line)));
  $('[data-disclaimer]').textContent = screen.disclaimer;
}

// ---------- tabs (the ARIA tabs pattern: click, or the arrow keys) ----------
function renderTabs() {
  const list = $('[data-tabs]');
  if (!list.firstChild) {
    list.replaceChildren(...screen.tabs.map((t) => h('button', { type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': `panel-${t.id}`, 'data-tab': t.id }, t.label)));
  }
  for (const button of list.querySelectorAll('[role="tab"]')) {
    const selected = button.dataset.tab === state.tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  $('[data-tab-title]').textContent = screen.tabs.find((t) => t.id === state.tab).label;
}

function selectTab(id, focus = false) {
  if (id === state.tab && !focus) return;
  state.tab = id;
  history.replaceState(null, '', `#${id}`);
  renderTabs();
  renderPanel();
  if (focus) $(`#tab-${id}`).focus();
}

$('[data-tabs]').addEventListener('click', (event) => {
  const button = event.target.closest('[role="tab"]');
  if (button) selectTab(button.dataset.tab);
});
$('[data-tabs]').addEventListener('keydown', (event) => {
  const i = TAB_IDS.indexOf(state.tab);
  const next = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: TAB_IDS.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  selectTab(TAB_IDS[(next + TAB_IDS.length) % TAB_IDS.length], true);
});
window.addEventListener('hashchange', () => selectTab(tabFromHash()));
$('[data-reload]').addEventListener('click', load);

// ---------- panels ----------
function chartCard(title, create, model, extra = [], subtitle = null) {
  const target = h('div', { class: 'chart' });
  pendingCharts.push(() => {
    const chart = create(target);
    chart.update(model);
    charts.push(chart);
  });
  return h('div', { class: 'card' }, h('h3', {}, title, subtitle ? h('small', {}, subtitle) : null), h('div', { class: 'chart-wrap' }, target), extra);
}

function table(columns, rows) {
  return h('table', { class: 'results' },
    h('thead', {}, h('tr', {}, columns.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: r.className || null }, r.cells.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c)))))));
}

// One bar drawn to scale with its value printed beside it (so no tooltip is needed); null draws no bar.
function measureRow(row, referenceShare = null) {
  const pct = (share) => `${(share * 100).toFixed(1)}%`;
  return h('div', { class: `measure-row${row.focus ? ' focus' : ''}` },
    h('span', { class: 'name', title: row.name }, row.name),
    h('span', { class: 'value' }, row.text),
    row.detail ? h('span', { class: 'detail' }, row.detail) : null,
    h('div', { class: 'bar' },
      row.share === null ? null : h('i', { style: `width:${pct(row.share)}` }),
      referenceShare === null ? null : h('span', { class: 'ref', style: `left:${pct(referenceShare)}` })));
}

const BUILDERS = {
  baseline: (s) => [
    // the tab's question answered in one sentence, with the baseline explained right under it
    h('div', { class: 'verdict' },
      s.verdict ? h('p', { class: 'answer' }, h('b', {}, `${s.verdict.answer}.`), ' ', s.verdict.text) : null,
      h('p', { class: 'muted' }, s.baselineNote)),
    h('div', { class: 'compare' }, s.comparisons.map((c) => h('section', { class: 'measure', 'aria-label': c.title },
      h('div', { class: 'measure-head' }, h('h3', {}, c.title), h('span', {}, c.better)),
      c.rows.map((r) => measureRow(r))))),
    h('p', { class: 'note-box' }, s.accuracyNote),
    h('details', { class: 'more' },
      h('summary', {}, 'All the numbers: precision, F1, balanced accuracy and accuracy'),
      h('div', { class: 'scroll' }, table(s.columns, s.rows.map((r) => ({ cells: [r.name, ...r.cells], className: r.focus ? 'focus' : '' }))))),
  ],
  participants: (s) => [
    h('p', { class: 'lead' }, s.lead),
    h('div', { class: 'cols wide-left' },
      h('div', { class: 'card scroll' },
        table(s.columns, s.rows.map((r) => ({
          cells: [h('span', {}, r.participant, r.weakest ? h('span', { class: 'tag' }, 'weakest') : null), ...r.cells],
          className: r.weakest ? 'weakest' : '',
        }))),
        h('p', {}, s.weakestNote),
        s.weakestReasons.length ? h('ul', { class: 'limits' }, s.weakestReasons.map((reason) => h('li', {}, reason))) : null,
        s.limitations.length ? [h('h3', {}, 'Known limitations'), h('ul', { class: 'limits' }, s.limitations.map((l) => h('li', {}, l)))] : null),
      h('div', { class: 'examples' },
        s.examples.map((e) => chartCard(e.title, exampleChart, e, [h('p', {}, e.note)], e.subtitle)),
        s.examplesNote ? h('p', { class: 'note-box' }, s.examplesNote) : null)),
  ],
  device: (s) => [
    h('p', { class: 'lead' }, s.lead),
    h('div', { class: 'headline' }, h('div', {}, s.headline), h('div', { class: 'muted' }, s.setup)),
    h('div', { class: 'cols two' },
      h('div', { class: 'card device-bars' }, h('h3', {}, s.columns[3]),
        s.bars.map((b) => measureRow(b, s.reference.share)),
        h('div', { class: 'ref-key' }, `${s.reference.name}: ${s.reference.text}`)),
      h('div', { class: 'card' }, table(s.columns, s.rows), s.note ? h('p', {}, s.note) : null)),
  ],
};

function renderPanel() {
  charts.forEach((c) => c.dispose());
  charts = [];
  pendingCharts = [];
  for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== state.tab;
  const panel = $(`[data-panel="${state.tab}"]`);
  const section = screen[state.tab];
  // the participants table fills the height; the other tabs and the messages take the space they need
  panel.classList.toggle('fill', state.tab === 'participants' && section.state === 'ok');
  panel.replaceChildren(...(section.state === 'ok' ? BUILDERS[state.tab](section) : [h('div', { class: 'section-message' }, section.message)]));
  // charts draw their text onto a canvas once: wait for the font and for the boxes' final size
  document.fonts.ready.then(() => requestAnimationFrame(() => {
    const draw = pendingCharts;
    pendingCharts = [];
    draw.forEach((init) => init());
  }));
}

window.addEventListener('resize', () => charts.forEach((c) => c.resize()));
load();
