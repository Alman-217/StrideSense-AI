// PROTOTYPE variant C -- "Console": a dense research view.
// Hierarchy: the signal and the score history dominate as full-width synced charts
// (hover one, both show the same moment); everything else sits in a left rail.
import {
  FOOTER, brandHTML, tabsHTML, badgesHTML, pausedChip, meter, cueBadge, bands, thresholdControl,
  cueToggle, pauseButton, rawButton, rawGrid, magChart, scoreChart, statusFor, applyTone,
} from './widgets.js';

export default {
  key: 'C',
  name: 'Console: dense synced charts, for research',
  mount(root, ctx) {
    root.innerHTML = `
    <div class="app vc tone-calm">
      <aside class="vc-rail">
        ${brandHTML()}
        ${tabsHTML()}
        <section class="vc-block">
          <div class="kicker">Experimental similarity score</div>
          <div class="vc-big"><span data-score>0</span><span class="of">/ 100</span></div>
          <div data-slot="meter"></div>
          <div class="vc-status-box">
            <div class="vc-status" aria-live="polite"><span class="status-icon" aria-hidden="true"></span><span data-title></span></div>
            <div data-slot="cue"></div>
          </div>
        </section>
        <section class="vc-block">
          <div class="kicker">Controls</div>
          <div data-slot="thr"></div>
          <div data-slot="cuetoggle"></div>
          <div data-slot="pause"></div>
        </section>
        <dl class="vc-facts">
          <dt>Source</dt><dd>Simulated stream</dd>
          <dt>Window</dt><dd>2 s (128 samples)</dd>
          <dt>Score update</dt><dd>every 0.5 s</dd>
          <dt>Cue rule</dt><dd>2 windows in a row above the line</dd>
        </dl>
        <footer class="footer">${FOOTER}</footer>
      </aside>
      <main class="vc-main">
        <div class="vc-toolbar"><h2>Live session</h2><span class="muted">last 10 s · hover a chart to read both at the same moment</span><span class="spacer"></span><div class="badges">${badgesHTML()}</div><div data-slot="rawbtn"></div></div>
        <div class="vc-panel grow2"><div class="panel-h">Acceleration magnitude<span class="muted">g · what the model sees · shaded = the 2 s window being scored</span></div><div class="chart" data-chart="mag"></div></div>
        <div class="vc-panel grow1"><div class="panel-h">Experimental similarity score<span class="muted">dashed = cue threshold · amber shading = cue on</span></div><div class="chart" data-chart="score"></div></div>
        <div class="vc-panel vc-why"><div class="panel-h">Why this score?<span class="muted">share of movement in each frequency band · latest 2 s</span></div><div data-slot="bands"></div></div>
        <div class="vc-panel vc-raw" data-rawpanel hidden><div class="panel-h">Raw channels<span class="muted">accelerometer (g) and gyroscope (°/s)</span></div><div style="flex:1;min-height:0" data-slot="rawgrid"></div></div>
      </main>
    </div>`;
    const $ = (s) => root.querySelector(s);
    const app = $('.app');
    const chip = pausedChip(root, ctx);
    const mtr = meter($('[data-slot=meter]'));
    const cue = cueBadge($('[data-slot=cue]'));
    const bnd = bands($('[data-slot=bands]'));
    thresholdControl($('[data-slot=thr]'), ctx, { label: 'Threshold' });
    cueToggle($('[data-slot=cuetoggle]'), ctx);
    const pause = pauseButton($('[data-slot=pause]'), ctx);
    const rawBtn = rawButton($('[data-slot=rawbtn]'), ctx);
    const rawPanel = $('[data-rawpanel]');
    const grid = rawGrid($('[data-slot=rawgrid]'));
    const mag = magChart($('[data-chart=mag]'), { group: 'console' });
    const score = scoreChart($('[data-chart=score]'), { group: 'console' });
    window.echarts.connect('console');
    const scoreEl = $('[data-score]');
    const titleEl = $('[data-title]');

    const syncRaw = () => {
      rawPanel.hidden = !ctx.settings.rawOpen;
      requestAnimationFrame(() => {
        if (ctx.settings.rawOpen) grid.open(); else grid.close();
        mag.resize(); score.resize(); grid.resize();
      });
    };
    syncRaw();

    return {
      update(snap) {
        const st = statusFor(snap, ctx.settings);
        applyTone(app, st.tone);
        scoreEl.textContent = Math.round(snap.score);
        titleEl.textContent = st.title;
        mtr.update(snap.score, ctx.settings.threshold);
        cue.update(snap, ctx.settings);
        bnd.update(snap.features);
        chip.update(); pause.update(); rawBtn.update();
        mag.update(snap);
        score.update(snap, ctx.settings.threshold);
        grid.update(snap);
      },
      rawChanged: syncRaw,
      resize() { mag.resize(); score.resize(); grid.resize(); },
      destroy() { window.echarts.disconnect('console'); mag.dispose(); score.dispose(); grid.close(); },
    };
  },
};
