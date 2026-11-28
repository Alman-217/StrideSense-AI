import { useEffect, useRef } from "react";

/*
  Live accelerometer chart that scrolls smoothly.

  Why the old Recharts chart could not: serial_bridge.py posts samples in chunks of 32 (one chunk every
  0.5 s), the page re-fetched everything once a second, and the x axis was the sample's place in a
  128-sample list, so the line could only jump about once a second.

  This chart keeps its own short buffer, fetches /api/imu/history every 150 ms outside React state (so
  nothing else on the page re-renders), and draws on a canvas every animation frame against a clock that
  runs a fixed delay behind the newest sample. The newest chunk has always arrived by the time the clock
  reaches it, so the line glides instead of jumping. Device time going backwards (an ESP32 restart, or its
  32-bit micros() wrapping after about 71 minutes) clears the buffer.
*/

const FETCH_MS = 150;
const DELAY_S = 1.1;     // drawn this far behind the newest sample: one 0.5 s chunk, fetch time and slack
const WINDOW_S = 6;      // seconds on screen
const KEEP_S = 12;       // seconds kept in the buffer
const RESTART_S = 1;     // device time going back by more than this starts a fresh buffer
const GAP_S = 0.1;       // a longer gap between samples breaks the line
const SERIES = [
  { key: "ax", color: "#61c8ff" },
  { key: "ay", color: "#b19aff" },
  { key: "az", color: "#4cdeba" },
] as const;

interface Sample { timestamp_us: number; ax_g: number; ay_g: number; az_g: number }

function niceStep(raw: number) {
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

export default function LiveSignalChart({ api, height = 270 }: { api: string; height?: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const empty = emptyRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !empty || !ctx) return;

    // the buffer: device time in seconds and the three axes in g, oldest first
    const t: number[] = [];
    const values: Record<(typeof SERIES)[number]["key"], number[]> = { ax: [], ay: [], az: [] };
    let lastUs: number | null = null;
    let offset: number | null = null;   // local clock minus device clock, in seconds
    let inFlight = false;
    let yMin = -0.5;
    let yMax = 1.5;
    const controller = new AbortController();

    const clear = () => {
      t.length = 0;
      for (const s of SERIES) values[s.key].length = 0;
      lastUs = null;
      offset = null;
    };

    async function fetchNew() {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const response = await fetch(`${api}/api/imu/history`, { signal: controller.signal });
        if (!response.ok) return;
        const rows: Sample[] = await response.json();
        const arrived = performance.now() / 1000;
        if (!rows.length) return;
        if (lastUs !== null && rows[rows.length - 1].timestamp_us < lastUs - RESTART_S * 1e6) clear();
        let added = false;
        for (const row of rows) {
          if (lastUs !== null && row.timestamp_us <= lastUs) continue; // already have it
          t.push(row.timestamp_us / 1e6);
          values.ax.push(row.ax_g);
          values.ay.push(row.ay_g);
          values.az.push(row.az_g);
          lastUs = row.timestamp_us;
          added = true;
        }
        if (!added || lastUs === null) return;
        // The smallest delay seen keeps every sample at or before "now". It may creep up slowly, so a
        // device clock that runs a little slow can never leave the line behind.
        const seen = arrived - lastUs / 1e6;
        offset = offset === null ? seen : Math.min(seen, offset + 0.002);
        const keepFrom = t[t.length - 1] - KEEP_S;
        let cut = 0;
        while (cut < t.length && t[cut] < keepFrom) cut += 1;
        if (cut) {
          t.splice(0, cut);
          for (const s of SERIES) values[s.key].splice(0, cut);
        }
      } catch {
        // backend down or the chart was closed; the page reports the connection elsewhere
      } finally {
        inFlight = false;
      }
    }

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(wrap.clientWidth * dpr);
      canvas.height = Math.round(wrap.clientHeight * dpr);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    resize();

    let frameId = 0;
    let frames = 0;
    const draw = () => {
      frameId = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const L = 40, R = 12, T = 8, B = 22;
      const pw = Math.max(1, W - L - R);
      const ph = Math.max(1, H - T - B);

      const ready = offset !== null && t.length > 1;
      const now = ready ? performance.now() / 1000 - (offset as number) - DELAY_S : 0; // device time at the right edge
      const start = now - WINDOW_S;
      let first = 0;
      if (ready) {
        let lo = 0;
        let hi = t.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (t[mid] < start) lo = mid + 1; else hi = mid; }
        first = Math.max(0, lo - 1);
      }

      // the y range follows the visible data, eased so the axis never jumps
      let low = Infinity;
      let high = -Infinity;
      for (let i = first; i < t.length && t[i] <= now + GAP_S; i += 1) {
        for (const s of SERIES) {
          const v = values[s.key][i];
          if (v < low) low = v;
          if (v > high) high = v;
        }
      }
      if (low !== Infinity) {
        const pad = Math.max(0.15, (high - low) * 0.12);
        yMin += (low - pad - yMin) * 0.12;
        yMax += (high + pad - yMax) * 0.12;
      }
      const x = (time: number) => L + ((time - start) / WINDOW_S) * pw;
      const y = (v: number) => T + (1 - (v - yMin) / (yMax - yMin)) * ph;

      // grid: horizontal lines at round values, vertical lines every second that scroll with the data
      ctx.font = "10px 'DM Sans', sans-serif";
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#26384b";
      ctx.fillStyle = "#8297ad";
      ctx.setLineDash([3, 5]);
      const step = niceStep((yMax - yMin) / 4);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) {
        const yy = Math.round(y(v)) + 0.5;
        ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(L + pw, yy); ctx.stroke();
        ctx.fillText(Math.abs(v) < step / 2 ? "0" : v.toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0), L - 6, yy);
      }
      if (ready) {
        for (let s = Math.ceil(start); s <= now; s += 1) {
          const xx = Math.round(x(s)) + 0.5;
          ctx.beginPath(); ctx.moveTo(xx, T); ctx.lineTo(xx, T + ph); ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (let k = 0; k <= WINDOW_S; k += 1) {
        ctx.fillText(k === WINDOW_S ? "now" : `−${WINDOW_S - k} s`, L + (k / WINDOW_S) * pw, T + ph + 6);
      }
      if (yMin < 0 && yMax > 0) {
        ctx.strokeStyle = "#53677d";
        const y0 = Math.round(y(0)) + 0.5;
        ctx.beginPath(); ctx.moveTo(L, y0); ctx.lineTo(L + pw, y0); ctx.stroke();
      }

      // the three lines, clipped to the plot
      if (ready) {
        ctx.save();
        ctx.beginPath(); ctx.rect(L, T, pw, ph); ctx.clip();
        ctx.lineWidth = 1.8;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        for (const s of SERIES) {
          const v = values[s.key];
          ctx.strokeStyle = s.color;
          ctx.beginPath();
          let drawing = false;
          for (let i = first; i < t.length && t[i] <= now + GAP_S; i += 1) {
            const broken = i > first && t[i] - t[i - 1] > GAP_S;
            if (!drawing || broken) ctx.moveTo(x(t[i]), y(v[i]));
            else ctx.lineTo(x(t[i]), y(v[i]));
            drawing = true;
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // how far the newest sample is ahead of the right edge (negative: the stream has stopped)
      const lead = ready ? t[t.length - 1] - now : null;
      const showEmpty = lead === null || lead <= -WINDOW_S;
      if (showEmpty !== (empty.style.display !== "none")) empty.style.display = showEmpty ? "" : "none";
      frames += 1;
      canvas.dataset.frames = String(frames);
      canvas.dataset.leadS = lead === null ? "" : lead.toFixed(3);
    };

    const timer = window.setInterval(() => void fetchNew(), FETCH_MS);
    void fetchNew();
    frameId = requestAnimationFrame(draw);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [api]);

  return <div ref={wrapRef} className="live-signal" style={{ position: "relative", height }}>
    <canvas ref={canvasRef} role="img" aria-label="Live acceleration on the X, Y and Z axes, last 6 seconds"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
    <div ref={emptyRef} className="empty-chart" style={{ position: "absolute", inset: 0 }}>
      Waiting for sensor measurements…
    </div>
  </div>;
}
