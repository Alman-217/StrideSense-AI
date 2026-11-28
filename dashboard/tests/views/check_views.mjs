// Scripted screen check in headless Edge (SPEC.md, "Not unit-tested: the views"). It starts its own
// dashboard servers, opens each state at 1920x1080 and 1366x768, checks what a viewer would see, and
// saves screenshots to look at by eye. It never touches a browser window that is already open.
//
// Needs playwright-core, which the dashboard itself does not install:
//   PLAYWRIGHT_CORE=<path to playwright-core/index.mjs> node tests/views/check_views.mjs --out <folder>
// Optional: EDGE_PATH (msedge.exe), PYTHON (python executable).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DASH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argOut = process.argv.indexOf('--out');
const OUT = path.resolve(argOut > 0 ? process.argv[argOut + 1] : 'view-check-shots');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PYTHON = process.env.PYTHON || 'python';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : 'playwright-core');
mkdirSync(OUT, { recursive: true });

// a port on this computer where nothing listens (stands in for a backend that is not running)
const closedPort = await new Promise((resolve) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const SIZES = [[1920, 1080], [1366, 768]];
const DEMO_KEYS = 'the 2 s being scored|the script’s freeze-like tremor|rhythmic cue playing|the script’s freeze-like tremor';
const STATES = [
  { name: 'walking', flags: ['--demo', '--demo-start', '12', '--demo-hold'], page: '/', title: 'Below cue threshold', source: 'SIMULATED', intro: 'Made-up walking', keys: DEMO_KEYS,
    system: 'Demo script running · 64.0 samples/s | Demo running in the dashboard server | Stand-in formula (demo)' },
  { name: 'cue-on', flags: ['--demo', '--demo-start', '24', '--demo-hold'], page: '/', title: 'Above cue threshold · rhythmic cue ON', source: 'SIMULATED', intro: 'Made-up walking', keys: DEMO_KEYS },
  { name: 'unreachable', flags: ['--backend', `http://127.0.0.1:${closedPort}`], page: '/', title: 'Backend not reachable', source: 'NO DATA', waitTitle: true, intro: '', keys: '',
    system: 'No data | Backend not reachable | Model unknown' },
  // the evaluation screen carries no live-data badge: its results are never live
  ...['baseline', 'participants', 'device'].map((tab, i) => ({
    name: `eval-sample-${tab}`, flags: ['--demo', '--sample-results'], page: `/evaluation.html#${tab}`, evaluation: true,
    banner: true, charts: [0, 3, 0][i], bars: [6, 0, 3][i], source: '',
  })),
  { name: 'eval-missing', flags: ['--demo', '--results', mkdtempSync(path.join(tmpdir(), 'no-results-'))], page: '/evaluation.html#baseline', evaluation: true, banner: false, charts: 0, message: 'Not available yet', source: '' },
];

// The demo with its clock running (no hold), as the presenter records it: the cue must switch on by
// itself, pause must hold the picture while data keeps arriving, and hovering one chart shows both.
async function checkRunningDemo(browser) {
  const { proc, base } = await startServer(['--demo', '--demo-start', '17']);
  const found = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + '/', { waitUntil: 'load' });
    await timeout(page.waitForFunction(() => document.body.dataset.ready === '1'), 15000, 'ready');
    const seen = [];
    for (let i = 0; i < 16; i += 1) {
      seen.push(await page.evaluate(() => [document.querySelector('[data-status-title]').textContent, document.querySelector('[data-score]').textContent]));
      await page.waitForTimeout(500);
    }
    const titles = seen.map(([t]) => t);
    const firstOn = titles.indexOf('Above cue threshold · rhythmic cue ON');
    if (!titles[0].startsWith('Below cue threshold')) found.push(`running demo: started with "${titles[0]}"`);
    if (firstOn < 0) found.push(`running demo: the cue never switched on (${[...new Set(titles)].join(' / ')})`);
    const odd = titles.filter((t) => !t.startsWith('Below cue threshold') && !t.startsWith('Above cue threshold'));
    if (odd.length) found.push(`running demo: unexpected status "${odd[0]}"`);
    await page.screenshot({ path: path.join(OUT, 'running-demo-tremor-1920x1080.png') });

    // linked hover: pointing at the movement chart shows the same moment on the score chart
    const box = await page.locator('[data-chart="magnitude"]').boundingBox();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await page.waitForTimeout(400);
    const tips = await page.evaluate(() => ['magnitude', 'score'].map((k) => [...document.querySelectorAll(`[data-chart="${k}"] div`)]
      .some((d) => d.style.display !== 'none' && getComputedStyle(d).visibility !== 'hidden' && /similarity score|magnitude/.test(d.textContent) && d.getBoundingClientRect().width > 0)));
    if (!tips[0] || !tips[1]) found.push(`linked hover: tooltip on movement chart ${tips[0]}, on score chart ${tips[1]}`);
    await page.screenshot({ path: path.join(OUT, 'running-demo-hover-1920x1080.png') });
    await page.mouse.move(5, 5);

    // pause holds the picture while new data keeps arriving; resume goes back to live
    await page.click('[data-pause]');
    // the screen redraws on its next frame: wait for the marker rather than racing it
    await page.waitForFunction(() => document.querySelector('[data-paused-badge]').textContent !== '', null, { timeout: 2000 }).catch(() => {});
    const held = await page.evaluate(() => [document.querySelector('[data-score]').textContent, document.querySelector('[data-paused-badge]').textContent]);
    const scores = [];
    for (let i = 0; i < 4; i += 1) {
      await page.waitForTimeout(500);
      scores.push(await page.evaluate(() => document.querySelector('[data-score]').textContent));
    }
    const dataRow = await page.evaluate(() => document.querySelector('[data-system] li[data-part="data"]').textContent);
    if (held[1] !== 'Paused · view frozen') found.push(`pause: marker "${held[1]}"`);
    if (scores.some((s) => s !== held[0])) found.push(`pause: the number changed while paused (${held[0]} -> ${scores.join(',')})`);
    if (!dataRow.startsWith('Demo script running')) found.push(`pause: data stopped arriving ("${dataRow}")`);
    await page.click('[data-pause]');
    const after = [];
    for (let i = 0; i < 6; i += 1) {
      await page.waitForTimeout(500);
      after.push(await page.evaluate(() => document.querySelector('[data-score]').textContent));
    }
    if (new Set(after).size < 2) found.push(`resume: the number did not move again (${after.join(',')})`);
    if (errors.length) found.push(`running demo console: ${[...new Set(errors)].slice(0, 3).join(' / ')}`);
    console.log(`running demo: ${titles.map((t, i) => `${seen[i][1]}${t.includes('ON') ? '*' : ''}`).join(' ')}  (* = cue on)`);
    await context.close();
  } finally {
    proc.kill();
  }
  return found;
}
const only = process.env.STATES ? process.env.STATES.split(',') : null;

function startServer(flags) {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON, [path.join(DASH, 'serve.py'), '--port', '0', ...flags], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const onData = (chunk) => {
      out += chunk;
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) resolve({ proc, base: `http://127.0.0.1:${m[1]}` });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', (c) => { out += c; });
    proc.on('exit', (code) => reject(new Error(`serve.py exited (${code}): ${out}`)));
    setTimeout(() => reject(new Error(`serve.py did not start: ${out}`)), 15000);
  });
}

const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout: ${what}`)), ms))]);

async function measure(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const text = document.body.innerText;
    // content spilling out of its box (overlapping what is next to it) is a problem; a box that
    // scrolls inside is fine, except the sidebar, whose controls must all be in view
    const overflow = [...document.querySelectorAll('.panel, .sidebar, .cards, .card, .tab-panel, .examples, .cols, .drawer-section')]
      .filter((e) => {
        if (e.offsetParent === null) return false;
        const spills = e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2;
        const scrolls = /auto|scroll/.test(getComputedStyle(e).overflowY);
        return spills && (!scrolls || e.classList.contains('sidebar'));
      })
      .map((e) => `${e.className.split(' ').slice(0, 2).join('.')} ${e.scrollWidth}x${e.scrollHeight}>${e.clientWidth}x${e.clientHeight}`);
    const charts = [...document.querySelectorAll('[data-chart], [data-raw], .chart')]
      .filter((c) => c.offsetParent !== null)
      .map((c) => { const cv = c.querySelector('canvas'); return cv ? Math.min(cv.clientWidth, cv.clientHeight) : 0; });
    return {
      vscroll: de.scrollHeight > innerHeight + 1 ? `${de.scrollHeight}>${innerHeight}` : '',
      hscroll: de.scrollWidth > innerWidth + 1 ? `${de.scrollWidth}>${innerWidth}` : '',
      forbidden: (text.match(/detected|diagnos/gi) || []).join(','),
      label: /Experimental similarity score/.test(text),
      disclaimer: /not a medical device and not medical advice/i.test(text),
      source: document.querySelector('[data-source-badge]')?.textContent || '',
      title: document.querySelector('[data-status-title]')?.textContent || '',
      intro: document.querySelector('[data-intro]')?.textContent || '',
      system: [...document.querySelectorAll('[data-system] li')].map((li) => li.textContent).join(' | '),
      keys: [...document.querySelectorAll('[data-keys] li')].map((li) => li.textContent).join('|'),
      banner: (() => { const b = document.querySelector('[data-banner]'); return b && !b.hidden ? b.textContent : ''; })(),
      message: document.querySelector('.tab-panel:not([hidden]) .section-message')?.textContent || '',
      bars: document.querySelectorAll('.tab-panel:not([hidden]) .bar').length,
      barsDrawn: [...document.querySelectorAll('.tab-panel:not([hidden]) .bar i')].filter((b) => b.getBoundingClientRect().width > 1).length,
      overflow,
      tinyCharts: charts.filter((s) => s < 40).length,
      charts: charts.length,
    };
  });
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const problems = [];
const rows = [];
for (const state of STATES.filter((s) => !only || only.includes(s.name))) {
  const { proc, base } = await startServer(state.flags);
  try {
    for (const [w, h] of SIZES) {
      const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors = [];
      // the browser logs every refused /api call (expected in some states); judge the requests instead
      page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('response', (r) => {
        const p = new URL(r.url()).pathname;
        if (r.status() >= 400 && !p.startsWith('/api/') && !p.startsWith('/results/')) errors.push(`HTTP ${r.status()} for ${p}`);
      });
      await page.goto(base + state.page, { waitUntil: 'load' });
      await timeout(page.waitForFunction(() => document.body.dataset.ready === '1'), 15000, 'ready');
      if (state.waitTitle) {
        await page.waitForFunction((t) => document.querySelector('[data-status-title]').textContent === t, state.title, { timeout: 15000 })
          .catch(() => {}); // a wrong title is reported below with what was on screen
      }
      await page.waitForTimeout(900);
      const m = await measure(page);
      await page.screenshot({ path: path.join(OUT, `${state.name}-${w}x${h}.png`) });
      const row = { state: state.name, size: `${w}x${h}`, title: m.title || m.banner.slice(0, 11) || m.message.slice(0, 17), source: m.source, charts: m.charts };
      const bad = [];
      if (m.vscroll) bad.push(`page scrolls vertically ${m.vscroll}`);
      if (m.hscroll) bad.push(`page scrolls sideways ${m.hscroll}`);
      if (m.forbidden) bad.push(`forbidden words: ${m.forbidden}`);
      if (!state.evaluation && !m.label) bad.push('score label missing');
      if (!m.disclaimer) bad.push('disclaimer missing');
      if (state.evaluation) {
        if (state.banner && !m.banner.startsWith('SAMPLE DATA')) bad.push('SAMPLE DATA banner missing');
        if (!state.banner && m.banner) bad.push(`unexpected banner "${m.banner}"`);
        if (m.charts !== state.charts) bad.push(`${m.charts} charts drawn, expected ${state.charts}`);
        if (state.bars !== undefined && m.bars !== state.bars) bad.push(`${m.bars} bars, expected ${state.bars}`);
        if (state.bars && !m.barsDrawn) bad.push('no bar has any length');
        if (state.message && !m.message.startsWith(state.message)) bad.push(`section says "${m.message}"`);
      }
      if (state.source !== undefined && m.source !== state.source) bad.push(`source badge "${m.source}"`);
      if (state.title && m.title !== state.title) bad.push(`status "${m.title}"`);
      if (state.intro !== undefined && !(state.intro ? m.intro.startsWith(state.intro) : m.intro === '')) bad.push(`intro "${m.intro}"`);
      if (state.keys !== undefined && m.keys !== state.keys) bad.push(`chart keys "${m.keys}"`);
      if (state.system !== undefined && m.system !== state.system) bad.push(`system status "${m.system}"`);
      if (m.overflow.length) bad.push(`overflowing: ${m.overflow.join(' | ')}`);
      if (m.tinyCharts) bad.push(`${m.tinyCharts} charts too small`);
      if (errors.length) bad.push(`console: ${[...new Set(errors)].slice(0, 4).join(' / ')}`);
      row.result = bad.length ? 'PROBLEM' : 'ok';
      rows.push(row);
      if (bad.length) problems.push(`${state.name} ${w}x${h}: ${bad.join('; ')}`);
      if (state.name === 'unreachable' && w === 1920) {
        // the screen offers the simulated demo, and taking it switches to clearly labelled made-up data
        const actions = await page.evaluate(() => [...document.querySelectorAll('[data-status-actions] button')].map((b) => b.textContent));
        if (actions.join(',') !== 'Retry,Use simulated demo') problems.push(`unreachable: actions "${actions}"`);
        await page.click('[data-action="demo"]');
        await timeout(page.waitForFunction(() => document.querySelector('[data-source-badge]').textContent === 'SIMULATED'), 15000, 'switch to demo');
        await page.waitForTimeout(600);
        await page.screenshot({ path: path.join(OUT, `unreachable-then-demo-${w}x${h}.png`) });
        // put the server back the way this state needs it for the next screen size
        await page.evaluate(() => fetch('/local/mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"mode":"backend"}' }));
      } else if (state.page === '/' && w === 1920) {
        // the threshold slider: keyboard-operable, and shown as in use only once the server confirms it
        await page.focus('[data-threshold]');
        for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowLeft');
        await page.waitForFunction(() => document.querySelector('[data-threshold-in-use]').textContent === '40', null, { timeout: 5000 })
          .catch(() => problems.push(`${state.name}: threshold 40 was not confirmed`));
        const tick = await page.evaluate(() => document.querySelector('[data-meter-thr]').style.left);
        if (tick !== '40%') problems.push(`${state.name}: the threshold tick is at "${tick}"`);
        for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.querySelector('[data-threshold-in-use]').textContent === '50', null, { timeout: 5000 })
          .catch(() => problems.push(`${state.name}: threshold 50 was not confirmed again`));
        await page.evaluate(() => document.activeElement.blur());
        // interactions on the live screen: Details opens the technical extras inline, pause freezes the picture
        const shut = await page.evaluate(() => ['[data-why]', '[data-raw-panel]', '[data-facts]'].map((s) => document.querySelector(s).hidden));
        if (shut.some((hidden) => !hidden)) problems.push(`${state.name}: details showing before Details was pressed (${shut})`);
        await page.click('[data-details-button]');
        await page.waitForTimeout(700);
        const raw = await page.evaluate(() => [...document.querySelectorAll('[data-raw]')].filter((c) => c.querySelector('canvas')).length);
        const why = await page.evaluate(() => !document.querySelector('[data-why]').hidden && !document.querySelector('[data-drawer]').hidden);
        const detailsScroll = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 1);
        await page.screenshot({ path: path.join(OUT, `${state.name}-details-${w}x${h}.png`) });
        await page.click('[data-details-button]');
        await page.click('[data-pause]');
        await page.waitForTimeout(300);
        const paused = await page.evaluate(() => document.querySelector('[data-paused-badge]').textContent);
        await page.click('[data-pause]');
        if (raw !== 6) problems.push(`${state.name}: raw channels drew ${raw} of 6 charts`);
        if (!why) problems.push(`${state.name}: the Details drawer did not open with "Why this score?"`);
        await page.click('[data-details-button]');
        await page.waitForTimeout(300);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        if (!(await page.evaluate(() => document.querySelector('[data-drawer]').hidden))) problems.push(`${state.name}: Escape did not close the Details drawer`);
        if (detailsScroll) problems.push(`${state.name}: page scrolls with Details open`);
        if (paused !== 'Paused · view frozen') problems.push(`${state.name}: paused marker "${paused}"`);
      }
      await context.close();
    }
  } finally {
    proc.kill();
  }
}
if (!only || only.includes('running-demo')) problems.push(...await checkRunningDemo(browser));
await browser.close();
console.table(rows);
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'NO PROBLEMS FOUND');
process.exitCode = problems.length ? 1 : 0;
