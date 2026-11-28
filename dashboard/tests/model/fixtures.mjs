// Shared test fixtures: the contract kit's files and the broken-payload cases (also used by the Python tests).
import { readFileSync } from 'node:fs';

const DASH = new URL('../../', import.meta.url);
export const load = (rel) => JSON.parse(readFileSync(new URL(rel, DASH), 'utf8'));
export const FIXTURES = load('tests/fixtures/broken-payloads.json');

const keysOf = (path) => [...path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map(([, k, i]) => (i !== undefined ? Number(i) : k));
function parentOf(doc, path) {
  const keys = keysOf(path);
  let node = doc;
  for (const k of keys.slice(0, -1)) node = node[k];
  return [node, keys.at(-1)];
}

/** Turn a valid document into the broken variant a fixture case describes. */
export function applyCase(doc, c) {
  const out = structuredClone(doc);
  for (const p of c.remove ?? []) { const [n, k] = parentOf(out, p); if (Array.isArray(n)) n.splice(k, 1); else delete n[k]; }
  for (const [p, v] of Object.entries(c.set ?? {})) { const [n, k] = parentOf(out, p); n[k] = v; }
  for (const p of c.drop_last ?? []) { const [n, k] = parentOf(out, p); n[k] = n[k].slice(0, -1); }
  for (const p of c.reverse ?? []) { const [n, k] = parentOf(out, p); n[k] = [...n[k]].reverse(); }
  for (const [p, len] of Object.entries(c.truncate ?? {})) { const [n, k] = parentOf(out, p); n[k] = n[k].slice(0, len); }
  return out;
}
