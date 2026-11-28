// API client: the browser's only way to get data. It talks only to the dashboard's own local server.
// Every call resolves (never throws) to {ok: true, data, at} or {ok: false, error: {kind, ...}, at},
// where `at` is the screen's clock in seconds. Errors are typed failures, never empty data:
//   offline      the dashboard's local server did not answer
//   unreachable  the local server could not reach the backend (it never falls back to the demo)
//   missing      HTTP 404 (for example a results file that does not exist yet)
//   http         any other answer that is not 2xx (status, and the backend's message if it sent one)
//   bad_json     a 2xx answer that is not valid JSON

const TIMEOUT_MS = 4000;
export const nowS = () => performance.now() / 1000;

function messageOf(data) {
  const detail = data?.detail ?? data?.message;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg); // FastAPI's 422 format
  return '';
}

function interpret(code, text) {
  const at = nowS();
  let data;
  let parsed = false;
  try {
    data = JSON.parse(text);
    parsed = true;
  } catch {
    // not JSON
  }
  if (code >= 200 && code < 300) return parsed ? { ok: true, data, at } : { ok: false, error: { kind: 'bad_json' }, at };
  if (code === 502 && parsed && data?.error === 'backend_unreachable') return { ok: false, error: { kind: 'unreachable' }, at };
  if (code === 404) return { ok: false, error: { kind: 'missing', status: 404 }, at };
  return { ok: false, error: { kind: 'http', status: code, message: parsed ? messageOf(data) : '' }, at };
}

async function call(method, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      method,
      cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    return interpret(res.status, await res.text());
  } catch {
    return { ok: false, error: { kind: 'offline' }, at: nowS() };
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  status: () => call('GET', '/api/status'),
  live: (seconds = 10) => call('GET', `/api/live?seconds=${seconds}`),
  config: (change) => call('POST', '/api/config', change),
  mode: () => call('GET', '/local/mode'),
  setMode: (mode) => call('POST', '/local/mode', { mode }),
  results: (name) => call('GET', `/results/${encodeURIComponent(name)}.json`),
};
