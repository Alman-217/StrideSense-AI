// PROTOTYPE (throwaway) -- layout C ("Console") of the live screen, the one the team picked, driven by a
// SIMULATED stream. Kept only as a reference: the real live screen (../index.html) was rebuilt from it.
// Test helpers in the URL: ?seek=24 starts the script at 24 s (inside the tremor), &hold=1 freezes the clock.
import { snapshot } from './sim.js';
import Console from './variantC.js';

const params = new URLSearchParams(location.search);
const seek = Number(params.get('seek')) || 0;
const hold = params.get('hold') === '1';
const t0 = performance.now();
const simNow = () => (hold ? seek : seek + (performance.now() - t0) / 1000);

const settings = { threshold: 50, cueEnabled: true, paused: false, rawOpen: false };
let frozenAt = null;
let view = null;
let last = null;

const ctx = {
  settings,
  changed() { render(); },
  togglePause() {
    settings.paused = !settings.paused;
    frozenAt = settings.paused ? simNow() : null;
    render();
  },
  toggleRaw() {
    settings.rawOpen = !settings.rawOpen;
    if (view && view.rawChanged) view.rawChanged();
    render();
  },
};

function render() {
  const ts = settings.paused ? frozenAt : simNow();
  last = snapshot(ts, settings);
  view.update(last);
  document.body.dataset.ready = '1';
}

window.addEventListener('resize', () => { if (view) view.resize(); });
window.__proto = { get last() { return last; } }; // read-only hook for screenshot scripts

view = Console.mount(document.getElementById('root'), ctx);
render();
let lastFrame = 0;
function loop(now) {
  if (!settings.paused && now - lastFrame >= 40) { lastFrame = now; render(); } // about 25 frames a second
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
