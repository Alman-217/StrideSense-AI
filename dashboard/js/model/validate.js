// Contract checks for the screens: the same JSON Schemas the Python checker uses (contract/schemas),
// the same rules and the same messages, so a mismatch is named the same way everywhere.
import statusSchema from '../../contract/schemas/status.schema.json' with { type: 'json' };
import liveSchema from '../../contract/schemas/live.schema.json' with { type: 'json' };
import evaluationSchema from '../../contract/schemas/evaluation.schema.json' with { type: 'json' };
import crossdeviceSchema from '../../contract/schemas/crossdevice.schema.json' with { type: 'json' };

const SCHEMAS = { status: statusSchema, live: liveSchema, evaluation: evaluationSchema, crossdevice: crossdeviceSchema };

// The screens never say these words; text that contains them is refused (CONTRACT.md, ground rules).
export const FORBIDDEN = /detected|diagnos/i;

const CHANNELS = ['ax', 'ay', 'az', 'gx', 'gy', 'gz'];
const TYPE_WORDS = {
  number: 'a number', integer: 'a whole number', string: 'text', boolean: 'true or false',
  object: 'an object', array: 'a list', null: 'null',
};

const cache = new WeakMap(); // the same reply object is checked once, however often the screen redraws

/** Every mismatch between value and the contract for kind ({path, message}), first one first. */
export function problems(kind, value) {
  const cacheable = value !== null && typeof value === 'object';
  if (cacheable && cache.get(value)?.kind === kind) return cache.get(value).found;
  const root = SCHEMAS[kind];
  if (!root) throw new Error(`unknown kind ${kind}`);
  const found = [];
  walk(root, value, '', found, root);
  if (!found.length && kind === 'live') liveExtras(value, found);
  if (cacheable) cache.set(value, { kind, found });
  return found;
}

function isType(value, t) {
  switch (t) {
    case 'null': return value === null;
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'array': return Array.isArray(value);
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    default: throw new Error(`unsupported schema type ${t}`);
  }
}

const join = (path, key) => (path ? `${path}.${key}` : key);
const add = (out, path, message) => { out.push({ path, message }); };

function walk(sch, value, path, out, root) {
  if (sch.$ref) sch = root.$defs[sch.$ref.split('/').pop()];
  if (sch.type !== undefined) {
    const types = Array.isArray(sch.type) ? sch.type : [sch.type];
    if (!types.some((t) => isType(value, t))) return add(out, path, `should be ${types.map((t) => TYPE_WORDS[t]).join(' or ')}`);
  }
  if (sch.enum && !sch.enum.some((v) => v === value)) return add(out, path, `should be one of ${sch.enum.join(', ')}`);
  if (typeof value === 'string') {
    if (value.length < (sch.minLength ?? 0)) return add(out, path, 'should not be empty');
    if (sch.pattern && !new RegExp(sch.pattern).test(value)) return add(out, path, `has an unexpected format: ${JSON.stringify(value).slice(0, 40)}`);
    // (the message must not spell the words out: it is shown on screen; the Python checker names them)
    if (FORBIDDEN.test(value)) return add(out, path, 'uses a word the screens never show (see the wording rule in CONTRACT.md)');
  }
  if (isType(value, 'number')) {
    if (sch.minimum !== undefined && value < sch.minimum) return add(out, path, `should be at least ${sch.minimum}`);
    if (sch.exclusiveMinimum !== undefined && value <= sch.exclusiveMinimum) return add(out, path, `should be more than ${sch.exclusiveMinimum}`);
    if (sch.maximum !== undefined && value > sch.maximum) return add(out, path, `should be at most ${sch.maximum}`);
  }
  if (Array.isArray(value)) {
    if (value.length < (sch.minItems ?? 0)) return add(out, path, `should have at least ${sch.minItems} items`);
    if (sch.maxItems !== undefined && value.length > sch.maxItems) return add(out, path, `should have at most ${sch.maxItems} items`);
    if (sch.items) value.forEach((item, i) => walk(sch.items, item, `${path}[${i}]`, out, root));
  }
  if (isType(value, 'object')) {
    const props = sch.properties ?? {};
    const required = sch.required ?? [];
    for (const [key, sub] of Object.entries(props)) {
      if (Object.hasOwn(value, key)) walk(sub, value[key], join(path, key), out, root);
      else if (required.includes(key)) add(out, join(path, key), 'is missing');
    }
    for (const key of required) {
      if (!Object.hasOwn(props, key) && !Object.hasOwn(value, key)) add(out, join(path, key), 'is missing');
    }
    if (sch.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!Object.hasOwn(props, key)) add(out, join(path, key), 'is not part of the contract');
    }
    if (Object.keys(value).length < (sch.minProperties ?? 0)) add(out, path, 'should contain at least one field');
  }
  return undefined;
}

// Rules JSON Schema cannot express: equal-length sample arrays, oldest first, marks that end after they start.
function liveExtras(value, out) {
  const { samples, scores } = value;
  const n = samples.t.length;
  for (const key of CHANNELS) {
    if (samples[key].length !== n) add(out, `samples.${key}`, `has ${samples[key].length} values but samples.t has ${n}`);
  }
  if (samples.t.some((t, i) => i > 0 && t < samples.t[i - 1])) add(out, 'samples.t', 'should be oldest first');
  if (scores.some((s, i) => i > 0 && s.t < scores[i - 1].t)) add(out, 'scores', 'should be oldest first');
  const marks = value.marked_freeze ?? [];
  marks.forEach((m, i) => { if (m.end < m.start) add(out, `marked_freeze[${i}]`, 'should not end before it starts'); });
  if (marks.some((m, i) => i > 0 && m.start < marks[i - 1].start)) add(out, 'marked_freeze', 'should be oldest first');
}
