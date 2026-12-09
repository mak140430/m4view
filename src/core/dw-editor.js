// The DataWeave Playground script editor: a syntax-highlighted <pre> under a transparent <textarea> (same monospace
// metrics so the caret lines up letter for letter), with three layers of Cursor-style mapping assistance:
// 1. 0 ms deterministic completions from live sample inputs (JSON, XML, CSV field paths on payload, attributes, vars,
//    plus lambda item/$ bindings and local var aliases), project p('…') properties, lookup('…') flows, .dwl modules,
//    and DataWeave 2.0 core functions/directives — shown as both inline suffix ghost text and a popup list (Tab takes).
// 2. Idle-debounced (or Alt+\ on-demand) multi-line AI ghost completions & refactor continuation powered by Slot 1's
//    fast model, enriched with live input shapes, recent edit context, imported modules, and any live DW error
//    (Tab takes all, Alt/Ctrl+→ takes next word, ⌘→ at line-end takes next line, Esc dismisses).
// 3. Inline ⌘K / Ctrl+K quick-refactor bar with preset chips and diff preview (Tab/Enter applies with native ⌘Z undo).

import { h } from './dom.js';
import { highlightDataWeave, dwImports, modulePath } from './dataweave.js';

const IDENT_RE = /^[A-Za-z_$][\w$]*$/;

const DW_KEYWORDS = [
  'payload', 'vars', 'attributes', 'default', 'map', 'filter', 'flatMap', 'reduce', 'groupBy', 'distinctBy',
  'orderBy', 'pluck', 'mapObject', 'filterObject', 'update', 'case', 'match', 'if', 'else', 'using', 'do',
  'as', 'is', 'and', 'or', 'not', 'unless', 'null', 'true', 'false',
];

const DW_FUNCTIONS = [
  ['sizeOf', 'sizeOf(|)', 'fn(collection)'],
  ['isEmpty', 'isEmpty(|)', 'fn(value)'],
  ['typeOf', 'typeOf(|)', 'fn(value)'],
  ['upper', 'upper(|)', 'fn(text)'],
  ['lower', 'lower(|)', 'fn(text)'],
  ['trim', 'trim(|)', 'fn(text)'],
  ['splitBy', 'splitBy |', 'text splitBy sep'],
  ['joinBy', 'joinBy |', 'array joinBy sep'],
  ['replace', 'replace | with ""', 'regex/text replace'],
  ['contains', 'contains |', 'collection/text'],
  ['startsWith', 'startsWith |', 'prefix check'],
  ['endsWith', 'endsWith |', 'suffix check'],
  ['now', 'now()', 'DateTime'],
  ['daysBetween', 'daysBetween(|)', 'fn(from, to)'],
  ['uuid', 'uuid()', 'random UUID'],
  ['p', "p('|')", 'property value'],
  ['lookup', "lookup('|', payload)", 'call flow'],
  ['log', 'log(|)', 'debug trace'],
  ['entriesOf', 'entriesOf(|)', 'object entries'],
  ['keysOf', 'keysOf(|)', 'object keys'],
  ['valuesOf', 'valuesOf(|)', 'object values'],
  [' abs', null, null],
].filter(([n]) => !n.startsWith(' '));

const DW_OUTPUT_MIMES = [
  'application/json', 'application/xml', 'application/csv', 'application/dw',
  'application/java', 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data',
];

const STDLIB_MODULES = [
  { name: 'dw::core::Strings', exports: ['camelize', 'capitalize', 'dasherize', 'leftPad', 'rightPad', 'pluralize', 'singularize', 'substringBefore', 'substringAfter', 'substringBeforeLast', 'substringAfterLast', 'underscore', ' isNumeric', 'repeat'].map((s) => ({ name: s.trim(), kind: 'fun' })) },
  { name: 'dw::core::Arrays', exports: ['countBy', 'divideBy', 'drop', 'every', 'firstWith', 'indexWhere', 'join', 'leftJoin', 'outerJoin', 'partition', 'slice', 'some', 'splitAt', ' splitWhere', 'sumBy', 'take', 'takeWhile'].map((s) => ({ name: s.trim(), kind: 'fun' })) },
  { name: 'dw::core::Objects', exports: ['entrySet', 'keySet', 'mergeWith', 'nameSet', ' takeWhile', 'valueSet', 'divideBy', 'everyEntry', 'someEntry'].map((s) => ({ name: s.trim(), kind: 'fun' })) },
  { name: 'dw::core::Periods', exports: ['between', 'days', 'hours', 'minutes', 'months', 'period', 'seconds', 'years'].map((name) => ({ name, kind: 'fun' })) },
  { name: 'dw::core::Binaries', exports: ['fromBase64', 'toBase64', 'fromHex', 'toHex'].map((name) => ({ name, kind: 'fun' })) },
  { name: 'dw::core::URL', exports: ['decodeURI', 'encodeURI', 'decodeURIComponent', 'encodeURIComponent', 'parseURI', 'compose'].map((name) => ({ name, kind: 'fun' })) },
  { name: 'dw::Crypto', exports: ['HMACBinary', 'HMACWith', 'MD5', 'SHA1', 'hashWith'].map((name) => ({ name, kind: 'fun' })) },
  { name: 'dw::Runtime', exports: ['fail', 'failIf', 'try', 'orElse', 'orElseTry', 'wait', 'prop', 'props'].map((name) => ({ name, kind: 'fun' })) },
  { name: 'dw::util::Values', exports: ['attr', 'field', 'index', 'mask', 'update'].map((name) => ({ name, kind: 'fun' })) },
];

const DEFAULT_HTTP_ATTRS = ['headers', 'queryParams', 'uriParams', 'method', 'requestPath', 'rawRequestPath', 'remoteAddress', 'statusCode'];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ------------------------------------------------------------------ secret redaction

/** Replaces any decrypted secure:: property values in text with [REDACTED] before prompts leave to an AI CLI. */
export function redactSecrets(text, project) {
  if (!text || !project?.secrets?.size) return text || '';
  const secrets = new Set();
  for (const envMap of project.secrets.values()) {
    if (!envMap || typeof envMap.values !== 'function') continue;
    for (const plain of envMap.values()) {
      if (typeof plain === 'string' && plain.length >= 3) secrets.add(plain);
    }
  }
  if (!secrets.size) return text;
  let out = text;
  // longest first so partial overlapping secrets don't leave tails behind
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) {
    if (out.includes(s)) out = out.split(s).join('[REDACTED]');
  }
  return out;
}

// ------------------------------------------------------------------ live input schema inference

const makeNode = (kind = 'object', hint = kind) => ({ kind, hint, children: new Map(), elem: null });

function shortHint(val) {
  if (val === null) return 'null';
  if (Array.isArray(val)) return `array[${val.length}]`;
  const t = typeof val;
  if (t === 'object') return 'object';
  if (t === 'string') return val.length > 22 ? `"${val.slice(0, 19)}…"` : JSON.stringify(val);
  return String(val);
}

function mergeJsonNode(target, val, depth = 0, budget = { left: 500 }) {
  if (depth > 6 || budget.left <= 0 || val === undefined) return target;
  if (Array.isArray(val)) {
    target.kind = 'array';
    target.hint = `array[${val.length}]`;
    target.elem ||= makeNode('object', 'item');
    for (const item of val.slice(0, 10)) mergeJsonNode(target.elem, item, depth + 1, budget);
    for (const [k, child] of target.elem.children) {
      if (!target.children.has(k)) target.children.set(k, child);
    }
    return target;
  }
  if (val && typeof val === 'object') {
    target.kind = 'object';
    for (const [k, v] of Object.entries(val)) {
      if (budget.left-- <= 0) break;
      const existing = target.children.get(k) || makeNode(Array.isArray(v) ? 'array' : (v && typeof v === 'object' ? 'object' : 'value'), shortHint(v));
      if (v && typeof v === 'object') mergeJsonNode(existing, v, depth + 1, budget);
      target.children.set(k, existing);
    }
    return target;
  }
  target.kind = 'value';
  target.hint = shortHint(val);
  return target;
}

/** Lightweight zero-DOM XML tag/attribute schema extractor (runs identically in Node tests and browser). */
function parseXmlSchema(xml) {
  const root = makeNode('object', 'xml');
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<\?[\s\S]*?\?>/g, '');
  const stack = [root];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>/g;
  let m;
  let count = 0;
  while ((m = tagRe.exec(clean)) && count++ < 500) {
    const [, closing, rawName, attrText, selfClose] = m;
    const local = rawName.includes(':') ? rawName.split(':').pop() : rawName;
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const parent = stack[stack.length - 1];
    const node = parent.children.get(local) || makeNode('object', 'xml');
    parent.children.set(local, node);
    const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am;
    while ((am = attrRe.exec(attrText))) {
      const aLocal = am[1].startsWith('xmlns') ? null : (am[1].includes(':') ? am[1].split(':').pop() : am[1]);
      if (!aLocal) continue;
      const aval = am[2] ?? am[3] ?? '';
      node.children.set(`@${aLocal}`, makeNode('value', aval ? shortHint(aval) : 'attr'));
    }
    if (!selfClose && stack.length < 8) stack.push(node);
  }
  return root;
}

function parseCsvSchema(csv) {
  const firstLine = (csv || '').split(/\r?\n/).find((l) => l.trim());
  const root = makeNode('array', 'csv');
  root.elem = makeNode('object', 'row');
  if (!firstLine) return root;
  const delim = [',', ';', '\t', '|'].sort((a, b) => (firstLine.split(b).length - firstLine.split(a).length))[0] || ',';
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === delim && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cols.push(cur.trim());
  for (const col of cols.filter(Boolean)) {
    const n = makeNode('value', 'csv column');
    root.elem.children.set(col, n);
    root.children.set(col, n);
  }
  return root;
}

function parseSingleInput(mime, text) {
  const trimmed = (text || '').trim();
  if (!trimmed) return makeNode('object', mime || 'empty');
  const m = (mime || '').toLowerCase();
  if (m.includes('json') || (!m.includes('xml') && !m.includes('csv') && /^[{[]/.test(trimmed))) {
    try { return mergeJsonNode(makeNode('object', 'json'), JSON.parse(trimmed)); } catch { /* fall through */ }
  }
  if (m.includes('xml') || trimmed.startsWith('<')) return parseXmlSchema(trimmed);
  if (m.includes('csv')) return parseCsvSchema(trimmed);
  return makeNode('value', m || 'text');
}

let lastSchemaKey = '';
let lastSchemaVal = null;

/** Infers navigable field trees for `payload`, `vars`, and `attributes` from Playground sample inputs. */
export function extractInputSchema(inputs = []) {
  const sig = inputs.map((i) => `${i.name}\0${i.mime}\0${(i.text || '').length}\0${(i.text || '').slice(0, 80)}\0${(i.text || '').slice(-80)}`).join('\x01');
  if (sig === lastSchemaKey && lastSchemaVal) return lastSchemaVal;

  const roots = new Map();
  const varsNode = makeNode('object', 'vars');
  let attrsNode = null;

  for (const inp of inputs) {
    if (!inp?.name) continue;
    if (inp.name === 'payload') {
      roots.set('payload', parseSingleInput(inp.mime, inp.text));
    } else if (inp.name === 'attributes') {
      attrsNode = parseSingleInput(inp.mime, inp.text);
    } else if (inp.name === 'vars') {
      const parsed = parseSingleInput(inp.mime, inp.text);
      for (const [k, v] of parsed.children) varsNode.children.set(k, v);
    } else if (inp.name.startsWith('vars.')) {
      const vName = inp.name.slice(5);
      if (vName) varsNode.children.set(vName, parseSingleInput(inp.mime, inp.text));
    }
  }
  if (!roots.has('payload')) roots.set('payload', makeNode('object', 'payload'));
  attrsNode ||= makeNode('object', 'attributes');
  for (const k of DEFAULT_HTTP_ATTRS) {
    if (!attrsNode.children.has(k)) attrsNode.children.set(k, makeNode(k.endsWith('Params') || k === 'headers' ? 'object' : 'value', 'http'));
  }
  roots.set('vars', varsNode);
  roots.set('attributes', attrsNode);

  lastSchemaKey = sig;
  lastSchemaVal = { roots };
  return lastSchemaVal;
}

// ------------------------------------------------------------------ project metadata

const projectCache = new WeakMap();

function parseDwlExports(code) {
  const header = (code || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const out = [];
  for (const m of header.matchAll(/^\s*(fun|var)\s+([A-Za-z_$][\w$]*)\s*(\([^)]*\))?/gm)) {
    out.push({ kind: m[1], name: m[2], sig: m[3] ? `${m[2]}${m[3]}` : m[2] });
  }
  return out;
}

/** Extracts property keys, flow names, and .dwl module exports from a loaded Project (memoized). */
export function projectDwData(project) {
  if (!project) return { properties: [], flows: [], modules: [...STDLIB_MODULES] };
  if (projectCache.has(project)) return projectCache.get(project);
  const propSet = new Set();
  for (const pf of project.propertyFiles || []) {
    for (const [k, meta] of Object.entries(pf.values || {})) {
      propSet.add(k);
      if (/^!\[/.test(meta?.value || '')) propSet.add(`secure::${k}`);
    }
  }
  const flows = [...(project.flows?.keys?.() || [])].filter(Boolean).sort();
  const projectMods = [];
  for (const [path, d] of project.dwl || []) {
    const name = path.replace(/\.dwl$/i, '').split('/').join('::');
    projectMods.push({ name, path, exports: parseDwlExports(d.code) });
  }
  projectMods.sort((a, b) => a.name.localeCompare(b.name));
  const res = { properties: [...propSet].sort(), flows, modules: [...projectMods, ...STDLIB_MODULES] };
  projectCache.set(project, res);
  return res;
}

// ------------------------------------------------------------------ deterministic 0 ms completion engine

function inCommentOrString(before) {
  // stateful scan so "//" inside "https://..." isn't mistaken for a comment
  let inSingle = false;
  let inDouble = false;
  let inBack = false;
  let inBlock = false;
  let inLine = false;
  let strStart = -1;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    const next = before[i + 1];
    if (inLine) { if (ch === '\n') inLine = false; continue; }
    if (inBlock) { if (ch === '*' && next === '/') { inBlock = false; i++; } continue; }
    if (inSingle) { if (ch === '\\') i++; else if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '\\') i++; else if (ch === '"') inDouble = false; continue; }
    if (inBack) { if (ch === '\\') i++; else if (ch === '`') inBack = false; continue; }
    if (ch === '/' && next === '/') { inLine = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlock = true; i++; continue; }
    if (ch === "'") { inSingle = true; strStart = i; }
    else if (ch === '"') { inDouble = true; strStart = i; }
    else if (ch === '`') { inBack = true; strStart = i; }
  }
  return { comment: inLine || inBlock, string: inSingle || inDouble || inBack, quote: inSingle ? "'" : inDouble ? '"' : inBack ? '`' : '', strStart };
}

function parsePathSteps(expr) {
  // e.g. "payload.order.items[0]" or 'vars.user."custom-field"' -> ['payload', 'order', 'items']
  const clean = expr.trim().replace(/\[\s*\d+\s*\]/g, '').replace(/[?!]+/g, '');
  const parts = [];
  const re = /(?:"([^"]+)"|'([^']+)'|(@?[A-Za-z_$][\w$]*))/g;
  let m;
  let end = 0;
  while ((m = re.exec(clean))) {
    const between = clean.slice(end, m.index);
    if (end > 0 && !/^\s*\.\*?\s*$/.test(between)) return null;
    parts.push(m[1] || m[2] || m[3]);
    end = m.index + m[0].length;
  }
  return parts.length && !clean.slice(end).trim() ? parts : null;
}

function resolveSteps(steps, roots, aliases, depth = 0) {
  if (!steps?.length || depth > 5) return null;
  const [head, ...rest] = steps;
  let cur = roots.get(head);
  if (!cur && aliases.has(head)) cur = resolveAlias(aliases.get(head), roots, aliases, depth + 1);
  for (const step of rest) {
    if (!cur) return null;
    const pool = cur.children.size ? cur.children : cur.elem?.children;
    cur = pool?.get(step) || null;
  }
  return cur;
}

function resolveAlias(rhs, roots, aliases, depth) {
  if (!rhs || depth > 5) return null;
  if (rhs.elemOf) {
    const coll = resolveSteps(parsePathSteps(rhs.elemOf), roots, aliases, depth + 1);
    return coll?.elem || coll || null;
  }
  return resolveSteps(parsePathSteps(rhs.path), roots, aliases, depth + 1);
}

function collectScope(before, fullText) {
  const aliases = new Map();
  const locals = [];
  // var foo = payload.order  OR  fun helper(x) = ...
  const src = (fullText || before).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const m of src.matchAll(/^\s*(var|fun)\s+([A-Za-z_$][\w$]*)\s*(?:\(([^)]*)\))?\s*=\s*([^\n]+)/gm)) {
    const [, kind, name, params, rhs] = m;
    locals.push({ name, kind, sig: params != null ? `${name}(${params})` : name });
    if (kind === 'var') aliases.set(name, { path: rhs.replace(/,\s*$/, '').trim() });
  }
  // Enclosing collection lambda before cursor: e.g. `payload.items map ((item, idx) ->`, `payload.items map { id: $.`, `payload.items filter $.`
  const tail = before.slice(-1200);
  const lambdaRe = /([A-Za-z_$](?:[\w$.[\]]|"[^"]*"|'[^']*')*)\s+(?:map|filter|flatMap|groupBy|distinctBy|orderBy|minBy|maxBy)\b(?:\s*(?:\(\s*\(\s*([A-Za-z_$][\w$]*)(?:\s*,\s*([A-Za-z_$][\w$]*))?\s*\)\s*->|\(\s*([A-Za-z_$][\w$]*)\s*\)\s*->|([A-Za-z_$][\w$]*)\s*->))?/g;
  const matches = [...tail.matchAll(lambdaRe)];
  if (matches.length) {
    const lm = matches[matches.length - 1];
    const collExpr = lm[1];
    const itemParam = lm[2] || lm[4] || lm[5];
    const idxParam = lm[3];
    if (itemParam) {
      aliases.set(itemParam, { elemOf: collExpr });
      locals.push({ name: itemParam, kind: 'param', sig: `${itemParam} (${collExpr} item)` });
    } else {
      aliases.set('$', { elemOf: collExpr });
    }
    if (idxParam) locals.push({ name: idxParam, kind: 'param', sig: 'index' });
  }
  return { aliases, locals };
}

function formatFieldInsert(key) {
  if (key.startsWith('@') || IDENT_RE.test(key)) return key;
  return JSON.stringify(key);
}

function pickItems(from, typed, items) {
  const q = typed.toLowerCase();
  const seen = new Set();
  const uniq = [];
  for (const it of items) {
    if (seen.has(it.label) || it.label === typed) continue;
    seen.add(it.label);
    if (!q || it.label.toLowerCase().includes(q)) uniq.push({ ...it, _order: uniq.length });
  }
  if (q) {
    uniq.sort((a, b) => (
      (b.label.toLowerCase().startsWith(q) - a.label.toLowerCase().startsWith(q))
      || a._order - b._order
    ));
  }
  return uniq.length ? { from, items: uniq.slice(0, 50).map(({ _order, ...rest }) => rest) } : null;
}

/**
 * Instant 0 ms schema-aware ghost Tab completion for common DataWeave 2.0 idioms
 * (`map `, `filter `, `reduce `, `groupBy `, `orderBy `, `distinctBy `, `flatMap `, `mapObject `,
 * `filterObject `, `pluck `, `default `, `output `, `if (`, `match {`, etc.).
 * Returns the ghost suffix string, or '' when none applies.
 */
export function localDwGhost(text, pos, data = {}) {
  const before = (text || '').slice(0, pos);
  const after = (text || '').slice(pos);
  const lineEnd = after.indexOf('\n');
  const restOfLine = lineEnd < 0 ? after : after.slice(0, lineEnd);
  if (!/^[\s,}\])]*$/.test(restOfLine)) return '';
  const state = inCommentOrString(before);
  if (state.comment || state.string) return '';

  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);
  const ind = /^[ \t]*/.exec(line)?.[0] || '';
  const roots = data.schema?.roots || (data.schema instanceof Map ? data.schema : new Map());
  const { aliases } = collectScope(before, text);

  // Header directives
  if (/^\s*output\s+$/.test(line)) return 'application/json';
  if (/^\s*import\s+$/.test(line)) return '* from dw::core::Strings';

  // Collection operators: `payload.items map ` / `filter ` / `groupBy ` / `orderBy ` / `distinctBy ` / `flatMap ` / `reduce ` / `mapObject ` / `filterObject ` / `pluck `
  const collOp = /([A-Za-z_$](?:[\w$.[\]]|"[^"]*"|'[^']*')*)\s+(map|filter|reduce|groupBy|orderBy|distinctBy|flatMap|mapObject|filterObject|pluck)\s+$/.exec(line);
  if (collOp) {
    const [, expr, op] = collOp;
    const node = resolveSteps(parsePathSteps(expr), roots, aliases);
    const elemFields = node?.elem?.children?.size ? [...node.elem.children.keys()]
      : node?.children?.size ? [...node.children.keys()] : [];
    const firstField = elemFields[0] ? formatFieldInsert(elemFields[0]) : '';
    if (op === 'map') {
      if (elemFields.length) {
        const mapped = elemFields.slice(0, 6).map((k) => `${ind}  ${formatFieldInsert(k)}: item.${formatFieldInsert(k)}`).join(',\n');
        return `((item, index) -> {\n${mapped}\n${ind}})`;
      }
      return '((item, index) -> item)';
    }
    if (op === 'filter') return firstField ? `((item) -> item.${firstField} != null)` : '((item) -> item != null)';
    if (op === 'reduce') return '((item, acc = []) -> acc + item)';
    if (op === 'groupBy') return firstField ? `((item) -> item.${firstField})` : '((item) -> item)';
    if (op === 'orderBy') return firstField ? `((item) -> item.${firstField})` : '((item) -> item)';
    if (op === 'distinctBy') return firstField ? `((item) -> item.${firstField})` : '((item) -> item)';
    if (op === 'flatMap') return '((item) -> [item])';
    if (op === 'mapObject') return '((value, key, index) -> (key): value)';
    if (op === 'filterObject') return '((value, key) -> value != null)';
    if (op === 'pluck') return '((value, key, index) -> { key: key, value: value })';
  }

  // `default ` fallback
  if (/\bdefault\s+$/.test(line)) return '""';
  // `if (` condition
  if (/\bif\s*\($/.test(line)) return 'payload != null) payload else null';
  // `match {`
  if (/\bmatch\s*\{$/.test(line)) return `\n${ind}  case is Object -> $\n${ind}  else -> null\n${ind}}`;

  // Blank indented line inside an object literal `{ ... }`: suggest the next unmapped field from live `payload` schema in 0 ms
  if (/^[ \t]*$/.test(line)) {
    const prevNonEmpty = before.slice(0, lineStart).trimEnd();
    if (/[{,]\s*$/.test(prevNonEmpty)) {
      const payloadNode = roots.get('payload');
      const keys = payloadNode?.children?.size ? [...payloadNode.children.keys()] : [];
      if (keys.length) {
        const bodyStart = text.indexOf('---');
        const body = bodyStart >= 0 ? text.slice(bodyStart) : text;
        const missing = keys.find((k) => !new RegExp(`\\bpayload\\.${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(body));
        if (missing) {
          const fld = formatFieldInsert(missing);
          const pad = line ? '' : '  ';
          return `${pad}${fld}: payload.${fld}`;
        }
      }
    }
  }
  return '';
}

/**
 * Deterministic 0 ms completion at the cursor.
 * data: { schema: { roots }, properties: [string], flows: [string], modules: [{name, exports}] }.
 * -> { from, items: [{ label, insert, hint? }] } | null.
 */
export function dwSuggestFor(before, data, { fullText = '', after = '', force = false } = {}) {
  const state = inCommentOrString(before);
  if (state.comment) return null;

  const properties = data?.properties || [];
  const flows = data?.flows || [];
  const modules = data?.modules || STDLIB_MODULES;
  const roots = data?.schema?.roots || new Map();

  // 1. Inside string literals: p('prop.key') or Mule::p("prop.key") or lookup('flowName', ...)
  if (state.string) {
    const prefix = before.slice(0, state.strStart);
    const typed = before.slice(state.strStart + 1);
    const q = state.quote;
    if (/(?:Mule::)?\bp\(\s*$/.test(prefix)) {
      const hasCloseQuote = after.startsWith(q);
      const hasCloseParen = new RegExp(`^\\${q}\\s*\\)`).test(after);
      const tail = hasCloseParen ? '' : hasCloseQuote ? '' : `${q})`;
      return pickItems(state.strStart + 1, typed, properties.map((k) => ({ label: k, insert: `${k}${tail}`, hint: k.startsWith('secure::') ? 'secure' : 'property' })));
    }
    if (/\blookup\(\s*$/.test(prefix)) {
      const hasCloseQuote = after.startsWith(q);
      return pickItems(state.strStart + 1, typed, flows.map((f) => ({ label: f, insert: hasCloseQuote ? f : `${f}${q}`, hint: 'flow' })));
    }
    return null;
  }

  const hasHeaderSep = /^\s*---\s*$/m.test(before);
  const line = before.slice(before.lastIndexOf('\n') + 1);

  // 2. Header directives (above ---): output <mime>, import ... from <module>
  if (!hasHeaderSep) {
    const outM = /^\s*output\s+([\w/+.-]*)$/.exec(line);
    if (outM) {
      return pickItems(before.length - outM[1].length, outM[1], DW_OUTPUT_MIMES.map((m) => ({ label: m, insert: m, hint: 'mime' })));
    }
    const impFrom = /^\s*import\s+.+\s+from\s+([\w$:]*)$/.exec(line);
    if (impFrom) {
      return pickItems(before.length - impFrom[1].length, impFrom[1], modules.map((m) => ({ label: m.name, insert: m.name, hint: m.path ? 'project .dwl' : 'dw stdlib' })));
    }
    const impBare = /^\s*import\s+([\w$:* ]*)$/.exec(line);
    if (impBare && !/\bfrom\b/.test(impBare[1])) {
      const typed = impBare[1].trim();
      return pickItems(before.length - impBare[1].length, typed, modules.map((m) => ({
        label: `* from ${m.name}`,
        insert: `* from ${m.name}`,
        hint: m.path ? 'project .dwl' : 'dw stdlib',
      })));
    }
  }

  // 3. Module::member qualification (e.g. Strings::cap or Common::format)
  const nsMatch = /\b([A-Za-z_$][\w$]*)::([A-Za-z_$][\w$]*)?$/.exec(line);
  if (nsMatch) {
    const [, modShort, typed = ''] = nsMatch;
    const mod = modules.find((m) => m.name === modShort || m.name.endsWith(`::${modShort}`));
    if (mod?.exports?.length) {
      return pickItems(before.length - typed.length, typed, mod.exports.map((ex) => ({
        label: ex.name,
        insert: ex.kind === 'fun' && !after.startsWith('(') ? `${ex.name}(|)` : ex.name,
        hint: ex.sig || ex.kind,
      })));
    }
  }

  const { aliases, locals } = collectScope(before, fullText || `${before}${after}`);

  // 4. Dot-path / selector traversal: payload.ord, payload.items[0].sku, vars."my-order"., item., $.
  const dotMatch = /([A-Za-z_$](?:[\w$.[\]?!*]|"[^"]*"|'[^']*')*)\.\*?(@?[A-Za-z_$][\w$]*)?$/.exec(line);
  if (dotMatch) {
    const [, rawReceiver, typed = ''] = dotMatch;
    const steps = parsePathSteps(rawReceiver);
    const node = resolveSteps(steps, roots, aliases);
    const pool = node?.children?.size ? node.children : node?.elem?.children;
    if (pool?.size) {
      const items = [...pool.entries()].map(([k, child]) => ({
        label: k,
        insert: formatFieldInsert(k),
        hint: child.hint || child.kind,
      }));
      return pickItems(before.length - typed.length, typed, items);
    }
  }

  // 5. Bare identifier / expression completion
  const wordMatch = /(?:^|[^\w$.:@])([A-Za-z_$][\w$]*)$/.exec(line);
  if (!wordMatch && !force) return null;
  const typed = wordMatch ? wordMatch[1] : '';
  if (!typed && !force) return null;
  const from = before.length - typed.length;

  // Exported symbols from modules already imported in the script header
  const importedNames = dwImports(fullText || before);
  const importedSymbols = [];
  for (const imp of importedNames) {
    const mod = modules.find((m) => m.name === imp || modulePath(imp) === m.path);
    for (const ex of mod?.exports || []) {
      importedSymbols.push({
        label: ex.name,
        insert: ex.kind === 'fun' && !after.startsWith('(') ? `${ex.name}(|)` : ex.name,
        hint: imp.split('::').pop(),
      });
    }
  }

  const items = [
    ...locals.map((l) => ({ label: l.name, insert: l.name, hint: l.sig })),
    ...importedSymbols,
    ...DW_KEYWORDS.map((k) => ({ label: k, insert: k, hint: roots.has(k) ? (roots.get(k).hint || 'input') : 'dw' })),
    ...DW_FUNCTIONS.map(([name, ins, hint]) => ({ label: name, insert: after.startsWith('(') ? name : ins, hint })),
  ];
  return pickItems(from, typed, items);
}

// ------------------------------------------------------------------ AI prompt & ghost post-processing

function summarizeInputs(inputs = [], project = null, budget = 1800) {
  const parts = [];
  let left = budget;
  for (const inp of inputs) {
    if (!inp?.name || left <= 80) continue;
    const raw = redactSecrets((inp.text || '').trim(), project);
    if (!raw) {
      parts.push(`${inp.name} (${inp.mime || 'empty'}): <empty>`);
      continue;
    }
    const cap = Math.min(left, inp.name === 'payload' ? 950 : 450);
    const snippet = raw.length > cap ? `${raw.slice(0, cap)}…` : raw;
    left -= snippet.length;
    parts.push(`${inp.name} (${inp.mime || 'application/json'}):\n${snippet}`);
  }
  return parts.join('\n\n');
}

function summarizeModules(moduleMap = {}, project = null, budget = 900) {
  const entries = Object.entries(moduleMap || {});
  if (!entries.length) return '';
  let left = budget;
  const out = [];
  for (const [path, code] of entries) {
    if (left <= 60) break;
    const clean = redactSecrets(code || '', project).trim();
    const snippet = clean.length > left ? `${clean.slice(0, left)}…` : clean;
    left -= snippet.length;
    out.push(`// ${path}\n${snippet}`);
  }
  return out.join('\n\n');
}

/** Builds a compact, secret-redacted prompt for Cursor-style Tab completion & refactor continuation. */
export function buildDwAiPrompt({ before, after, inputs = [], modules = {}, recentBefore = '', lastError = '', project = null }) {
  const pre = redactSecrets(before.slice(-3000), project);
  const post = redactSecrets(after.slice(0, 1200), project);
  const sampleText = summarizeInputs(inputs, project);
  const modText = summarizeModules(modules, project);
  const currentFull = `${before}${after}`;
  const hasRefactorCtx = recentBefore && recentBefore !== currentFull && Math.abs(recentBefore.length - currentFull.length) < 1800;
  const recentSnippet = hasRefactorCtx ? redactSecrets(recentBefore.slice(0, 1000), project) : '';
  const errSnippet = lastError ? redactSecrets(String(lastError).slice(0, 320), project) : '';

  const sections = [
    'You are an inline Mule 4 DataWeave 2.0 autocomplete engine (like Cursor Tab). Use strictly valid DataWeave 2.0 syntax (sizeOf(arr), map ((item, idx) -> ...), filter, reduce, default, ++ — NEVER Jinja/Python/JS syntax like `| length` or `.length`).',
    'Below is the DataWeave script with ⟨CURSOR⟩ at the caret, plus live sample inputs.',
    'Reply with ONLY the exact DataWeave code to insert at ⟨CURSOR⟩: no prose, no explanation, no markdown fences, and do NOT repeat code already before or after ⟨CURSOR⟩.',
    'Complete the current expression/field, or write the multi-line mapping that naturally follows (matching 2-space indentation and exact input field names). If recent edits show a refactoring pattern (renaming keys, adding defaults, changing shape), continue that same pattern. If nothing clearly fits, reply with nothing.',
  ];
  if (sampleText) sections.push(`SAMPLE INPUTS:\n${sampleText}`);
  if (modText) sections.push(`IMPORTED MODULES:\n${modText}`);
  if (recentSnippet) sections.push(`PREVIOUS SCRIPT SNAPSHOT (for refactor pattern continuity):\n${recentSnippet}`);
  if (errSnippet) sections.push(`CURRENT DATAWEAVE ERROR (fix if relevant at cursor):\n${errSnippet}`);
  sections.push(`SCRIPT:\n${pre}⟨CURSOR⟩${post}`);
  return sections.join('\n\n');
}

/** Builds a secret-redacted prompt for inline ⌘K DataWeave selection/mapping refactoring. */
export function buildDwRefactorPrompt({ script, from, to, instruction, inputs = [], modules = {}, lastError = '', project = null }) {
  const pre = redactSecrets(script.slice(0, from).slice(-1400), project);
  const target = redactSecrets(script.slice(from, to), project);
  const post = redactSecrets(script.slice(to, to + 1000), project);
  const sampleText = summarizeInputs(inputs, project, 1400);
  const modText = summarizeModules(modules, project, 700);
  const errSnippet = lastError ? redactSecrets(String(lastError).slice(0, 400), project) : '';

  const sections = [
    'You refactor DataWeave 2.0 code in-place (like Cursor ⌘K).',
    `INSTRUCTION: ${redactSecrets(instruction, project)}`,
    'Rewrite ONLY the code inside ⟨TARGET⟩...⟨/TARGET⟩ so it seamlessly replaces that region between BEFORE and AFTER.',
    'Reply with ONLY the replacement DataWeave code for the target region — no markdown fences, no commentary, and do NOT repeat BEFORE or AFTER.',
  ];
  if (sampleText) sections.push(`SAMPLE INPUTS:\n${sampleText}`);
  if (modText) sections.push(`IMPORTED MODULES:\n${modText}`);
  if (errSnippet) sections.push(`CURRENT DATAWEAVE ERROR:\n${errSnippet}`);
  sections.push(`BEFORE:\n${pre}\n⟨TARGET⟩\n${target}\n⟨/TARGET⟩\nAFTER:\n${post}`);
  return sections.join('\n\n');
}

/** Cleans raw model output into safe inline ghost text, stripping fences and prefix/suffix overlaps. */
export function cleanGhostSuggestion(raw, before = '', after = '') {
  if (!raw) return '';
  let s = String(raw).replace(/^\s*```[\w-]*\r?\n?|\r?\n?```\s*$/g, '');
  if (!s.trim() || s.length > 2000) return '';
  if (/^(?:Here(?:'s| is)\b|Sure[,!\s]|To complete\b|I (?:cannot|can't)\b|Below is\b)/i.test(s.trim())) return '';

  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (!line.trim()) {
    // Cursor is on an indentation-only line: strip leading spaces that duplicate existing indentation on this line
    const indentLen = line.length;
    const lead = /^[ \t]*/.exec(s)[0];
    if (lead.length >= indentLen && line && s.startsWith(line)) s = s.slice(indentLen);
    else if (indentLen > 0) s = s.replace(/^[ \t]+/, '');
    s = s.replace(/\s+$/, '');
  } else {
    // Strip any end-of-line prefix the model echoed back
    const typed = line.trimStart();
    const replyTrim = s.trimStart();
    let stripped = false;
    for (let n = Math.min(typed.length, replyTrim.length); n >= 2; n--) {
      if (replyTrim.startsWith(typed.slice(-n))) {
        s = replyTrim.slice(n);
        stripped = true;
        break;
      }
    }
    if (!stripped && /\s$/.test(line) && /^\s+/.test(s) && !s.startsWith('\n')) s = s.replace(/^[ \t]+/, '');
    s = s.replace(/\s+$/, '');
  }

  // Strip suffix overlap with text immediately following the cursor (e.g. closing `}` or `,` already in buffer)
  const afterTrim = after.replace(/^[ \t]*/, '');
  if (afterTrim && s) {
    const maxOverlap = Math.min(s.length, afterTrim.length, 120);
    for (let n = maxOverlap; n >= 1; n--) {
      const tail = s.slice(-n);
      if ((n >= 2 || /^[}\]),]/.test(tail)) && afterTrim.startsWith(tail)) {
        s = s.slice(0, -n).replace(/[ \t]+$/, '');
        break;
      }
    }
  }
  return s;
}

/** Next word/token slice of ghost text for partial accept (Alt+→ / Ctrl+→). */
export function nextGhostChunk(ghost) {
  if (!ghost) return '';
  if (ghost.startsWith('\n')) {
    const m = /^\n[ \t]*(?:[\w$]+|[^\s\w$]+)?/.exec(ghost);
    return m ? m[0] : '\n';
  }
  const m = /^[ \t]*(?:[\w$]+|[^\s\w$]+)/.exec(ghost);
  return m ? m[0] : ghost;
}

/** Current/next line slice of ghost text for line-by-line accept (⌘→ at end of line). */
export function nextGhostLine(ghost) {
  if (!ghost) return '';
  const nl = ghost.indexOf('\n', ghost.startsWith('\n') ? 1 : 0);
  return nl < 0 ? ghost : ghost.slice(0, nl);
}

/** Simple line-based unified diff preview for ⌘K refactoring. */
export function diffLines(oldText, newText) {
  const a = (oldText || '').split('\n');
  const b = (newText || '').split('\n');
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const out = [];
  if (prefix > 0) out.push({ kind: 'ctx', text: `  ${a[prefix - 1]}` });
  for (let i = prefix; i < a.length - suffix; i++) out.push({ kind: 'del', text: `- ${a[i]}` });
  for (let i = prefix; i < b.length - suffix; i++) out.push({ kind: 'add', text: `+ ${b[i]}` });
  if (suffix > 0) out.push({ kind: 'ctx', text: `  ${a[a.length - suffix]}` });
  return out;
}

// ------------------------------------------------------------------ interactive DataWeave editor component

const REFACTOR_PRESETS = [
  ['Null-safe defaults', 'Add idiomatic null-safe `default` fallbacks so missing fields cannot fail at runtime'],
  ['camelCase → snake_case', 'Convert output object keys from camelCase to snake_case'],
  ['snake_case → camelCase', 'Convert output object keys from snake_case to camelCase'],
  ['Extract helper fun', 'Extract repeated or complex logic into clean `fun` declarations in the DataWeave header'],
];

/**
 * opts: {
 *   text,
 *   data() -> { schema, properties, flows, modules },
 *   onInput(text),
 *   onRun(),
 *   lastError?() -> string,
 *   ai?: {
 *     on() -> bool,
 *     toggle(on),
 *     suggest({ before, after, recentBefore }, signal) -> Promise<string>,
 *     refactor({ script, from, to, instruction }, signal) -> Promise<{ text?: string, error?: string }>,
 *   },
 * }
 */
export function dwEditor(opts) {
  const input = h('textarea.dw-edit-input.play-script.mono', {
    spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'DataWeave script',
  });
  input.value = opts.text || '';
  const back = h('pre.dw-edit-back.mono', { 'aria-hidden': 'true' });
  const pop = h('div.xml-suggest.dw-suggest', { hidden: true, role: 'listbox' });
  const hintBar = h('div.dw-ghost-hint', { hidden: true });

  // Header controls placed into Playground's Script column header
  const hintsApi = opts.ai?.hints || null;
  const thinking = h('span.muted.dw-edit-thinking', { hidden: true }, 'Thinking…');
  const aiBox = hintsApi && h('input', { type: 'checkbox', checked: hintsApi.on() });
  const hintsPicker = hintsApi?.fillPicker && h('select.dw-model-pick.fh-active-pick', {
    'aria-label': 'Active Fast Ghost Hints key',
    title: 'Choose which saved API key powers fast inline ghost hints (Cerebras, Groq, Gemini, Vertex…)',
    onchange: (e) => hintsApi.selectProvider?.(e.target.value, e.target),
  });
  const hintsGear = hintsApi && h('button.fh-gear-btn', {
    type: 'button',
    title: 'Add or manage Fast Ghost Hints API keys (Cerebras, Groq, Gemini, Vertex…)',
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); hintsApi.configure(e.currentTarget); },
  }, '⚙');
  const hintsSetupBtn = hintsApi && h('button.fh-setup-btn', {
    type: 'button',
    title: 'Optional: set up a free Cerebras, Groq, or Gemini key for ~200 ms ghost hints (built-in 0 ms completions already work)',
    onclick: (e) => hintsApi.configure(e.currentTarget),
  }, '⚡ Fast hints');
  const hintsCheckWrap = hintsApi && h('label.dw-edit-ai', {
    title: 'Fast ~200–650 ms inline AI ghost hints (Alt+\\ triggers now, Tab accepts, Alt+→ accepts next word)',
  }, aiBox, 'Hints');
  const aiToggle = hintsApi && h('span.fh-ctrl', hintsSetupBtn, hintsCheckWrap, hintsPicker, hintsGear);
  function refreshHints() {
    if (!hintsApi) return;
    const ready = hintsApi.configured();
    hintsSetupBtn.hidden = ready;
    hintsCheckWrap.hidden = !ready;
    if (hintsPicker) hintsPicker.hidden = !ready;
    hintsGear.hidden = !ready;
    if (ready) {
      aiBox.checked = hintsApi.on();
      hintsApi.fillPicker?.(hintsPicker);
    }
  }
  refreshHints();

  const modelPick = null;
  const refactorBtn = opts.ai?.refactor && h('button.branch-button.dw-refactor-btn', {
    title: 'Refactor selected lines or mapping with AI (⌘K / Ctrl+K)',
    onclick: () => openRefactorBar(),
  }, 'Refactor ⌘K');

  let modelInfo = null;       // { providers: [{id, name, models: [{id, name}]}], current: {id, model} }
  const modelSelects = new Set();

  const encodeChoice = (id, model) => `${id}\0${model || ''}`;
  const decodeChoice = (val) => {
    const i = String(val || '').indexOf('\0');
    return i < 0 ? { id: val, model: '' } : { id: val.slice(0, i), model: val.slice(i + 1) };
  };

  function populateSelect(sel, info) {
    const providers = info?.providers || [];
    if (!providers.length) { sel.hidden = true; return; }
    sel.hidden = false;
    const curModel = info.current?.model || '';
    const pickTop = (p, curId) => {
      const list = p.models || [{ id: '', name: 'Default' }];
      if (list.length <= 6) return list;
      const score = (m) => (!m.id ? 100 : m.id === curId ? 95 : /(sonnet|haiku|flash|opus|gpt-5|codex|pro)/i.test(m.id) ? 50 : 10);
      return [...list].sort((a, b) => score(b) - score(a)).slice(0, 6);
    };
    const shortName = (n) => String(n || 'Default').replace(/^[^/]+\//, '').replace(/@default$/, '');
    sel.replaceChildren(...providers.flatMap((p) => pickTop(p, info.current?.id === p.id ? curModel : '')
      .map((m) => h('option', {
        value: encodeChoice(p.id, m.id),
      }, `${p.name} · ${shortName(m.name)}`))));
    if (info.current) {
      const target = encodeChoice(info.current.id, curModel);
      if ([...sel.options].some((o) => o.value === target)) sel.value = target;
    }
  }

  function applyModelChoice(rawVal, onPicked) {
    const { id, model } = decodeChoice(rawVal);
    if (!id) return;
    if (modelInfo) modelInfo.current = { id, model };
    opts.ai?.setModel?.(id, model);
    for (const s of modelSelects) if (s.value !== rawVal) s.value = rawVal;
    onPicked?.();
  }

  async function refreshModels() {
    if (!opts.ai?.listModels) return null;
    try {
      modelInfo = await opts.ai.listModels();
      for (const s of modelSelects) populateSelect(s, modelInfo);
      return modelInfo;
    } catch {
      return null;
    }
  }
  modelPick?.addEventListener('change', () => applyModelChoice(modelPick.value));
  if (opts.ai?.listModels) refreshModels();

  // Floating ⌘K inline refactor bar & diff preview
  const refactorPanel = h('div.dw-refactor', { hidden: true });
  const box = h('div.dw-edit-box', refactorPanel, back, input, pop, hintBar);

  let ghost = '';            // AI multi-line ghost text at ghostAt
  let ghostAt = -1;
  let askingAt = -1;
  let list = null;           // { from, items, active, navigated }
  let timer = 0;
  let asking = null;         // AbortController for Tab ghost request
  let refactorCtrl = null;   // AbortController for ⌘K refactor request
  let refactorPreview = null;// { from, to, replacement }
  let baseline = input.value;// pre-edit snapshot for refactor continuation
  let baselineTimer = 0;
  let inserting = false;

  function inlineSuffixOfList() {
    if (ghost || !list || input.selectionStart !== input.selectionEnd) return '';
    const at = input.selectionStart;
    const typed = input.value.slice(list.from, at);
    if (!typed) return '';
    const top = list.items[list.active];
    const clean = (top?.insert || '').replace('|', '');
    return clean.startsWith(typed) ? clean.slice(typed.length) : '';
  }

  function updateHintBar(activeGhost, isAi) {
    if (!activeGhost) { hintBar.hidden = true; return; }
    hintBar.hidden = false;
    hintBar.replaceChildren(
      h('kbd', 'Tab'), ' accept',
      ...(isAi ? [' · ', h('kbd', '⌥→'), ' word · ', h('kbd', 'Esc'), ' dismiss'] : []),
    );
  }

  function paint() {
    const v = input.value;
    const at = input.selectionStart;
    const aiActive = Boolean(ghost && ghostAt === at && at === input.selectionEnd);
    const listSuffix = aiActive ? '' : inlineSuffixOfList();
    const shownGhost = aiActive ? ghost : listSuffix;
    const html = shownGhost
      ? `${highlightDataWeave(v.slice(0, at))}<span class="dw-ghost">${esc(shownGhost)}</span>${highlightDataWeave(v.slice(at))}`
      : highlightDataWeave(v);
    back.innerHTML = `${html}\n `;
    updateHintBar(shownGhost, aiActive);
    sync();
  }

  function sync() {
    const gutterX = input.offsetWidth - input.clientWidth;
    const gutterY = input.offsetHeight - input.clientHeight;
    if (gutterX !== sync.x || gutterY !== sync.y) {
      sync.x = gutterX;
      sync.y = gutterY;
      back.style.paddingRight = `calc(14px + ${gutterX}px)`;
      back.style.paddingBottom = `calc(12px + ${gutterY}px)`;
    }
    back.scrollTop = input.scrollTop;
    back.scrollLeft = input.scrollLeft;
  }

  let frame = 0;
  const paintSoon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); };

  let cell = null;
  function caretXY(at) {
    if (!cell) {
      const probe = h('span.mono', { style: 'position:absolute; visibility:hidden; white-space:pre; font:12.5px/20px var(--mono)' }, 'M'.repeat(40));
      box.append(probe);
      const r = probe.getBoundingClientRect();
      cell = { w: (r.width / 40) || 7.5, h: parseFloat(getComputedStyle(input).lineHeight) || r.height || 20 };
      probe.remove();
    }
    const before = input.value.slice(0, at);
    const lineIdx = before.split('\n').length - 1;
    let col = 0;
    for (const ch of before.slice(before.lastIndexOf('\n') + 1)) col = ch === '\t' ? col + 2 - (col % 2) : col + 1;
    const cs = getComputedStyle(input);
    return {
      x: (parseFloat(cs.paddingLeft) || 14) + col * cell.w - input.scrollLeft,
      y: (parseFloat(cs.paddingTop) || 12) + (lineIdx + 1) * cell.h - input.scrollTop,
    };
  }

  function showList() {
    if (!list) { pop.hidden = true; return; }
    pop.replaceChildren(...list.items.map((it, i) => h(`div.xml-suggest-item${i === list.active ? '.active' : ''}`, {
      role: 'option',
      onmousedown: (e) => { e.preventDefault(); list.active = i; takeList(); },
    }, h('span', it.label), it.hint ? h('span.muted', it.hint) : null)));
    const { x, y } = caretXY(list.from);
    pop.hidden = false;
    pop.style.left = `${Math.max(4, Math.min(x, Math.max(4, box.clientWidth - pop.offsetWidth - 6)))}px`;
    pop.style.top = `${Math.max(4, Math.min(y + 2, Math.max(4, box.clientHeight - pop.offsetHeight - 6)))}px`;
    pop.children[list.active]?.scrollIntoView({ block: 'nearest' });
  }

  function suggest(force = false) {
    const at = input.selectionStart;
    if (at !== input.selectionEnd || !refactorPanel.hidden) { list = null; showList(); paintSoon(); return; }
    const v = input.value;
    const r = dwSuggestFor(v.slice(0, at), opts.data?.(), { fullText: v, after: v.slice(at, at + 160), force });
    list = r ? { ...r, active: 0, navigated: force } : null;
    showList();
    paintSoon();
  }

  // Undo-preserving insertion into the underlying textarea
  function insert(text, from = input.selectionStart, to = input.selectionEnd, caret = -1, { keepGhost = false } = {}) {
    input.focus();
    input.setSelectionRange(from, to);
    inserting = true;
    let native = false;
    try { native = document.execCommand('insertText', false, text); } catch { native = false; }
    inserting = false;
    if (!native) input.setRangeText(text, from, to, 'end');
    if (caret >= 0) input.setSelectionRange(from + caret, from + caret);
    if (!native) onTextChanged(keepGhost);
    if (caret >= 0) suggest();
  }

  function takeList() {
    if (!list) return;
    const it = list.items[list.active];
    const { from } = list;
    list = null;
    showList();
    const at = input.selectionStart;
    if (at < from) return;
    const caret = it.insert.indexOf('|');
    insert(it.insert.replace('|', ''), from, at, caret);
  }

  function rotateBaselineLater() {
    clearTimeout(baselineTimer);
    if (Math.abs(input.value.length - baseline.length) > 1600) {
      baseline = input.value;
      return;
    }
    baselineTimer = setTimeout(() => { baseline = input.value; }, 22000);
  }

  function applyLocalGhost() {
    if (input.selectionStart !== input.selectionEnd || list) return false;
    const at = input.selectionStart;
    const local = localDwGhost(input.value, at, opts.data?.() || {});
    if (!local) return false;
    ghost = local;
    ghostAt = at;
    return true;
  }

  function onTextChanged(keepGhost = false) {
    if (!keepGhost) {
      ghost = '';
      ghostAt = -1;
      applyLocalGhost();
    }
    rotateBaselineLater();
    paintSoon();
    opts.onInput?.(input.value);
    if (!keepGhost) askGhostLater();
  }

  async function requestAiGhost(force = false) {
    clearTimeout(timer);
    asking?.abort();
    asking = null;
    thinking.hidden = true;
    thinking.textContent = 'Thinking…';
    if (!hintsApi?.suggest) return;
    if (!hintsApi.configured()) {
      if (force) hintsApi.configure(hintsSetupBtn || box);
      return;
    }
    if (!force && !hintsApi.on()) return;
    const at = input.selectionStart;
    const v = input.value;
    if (at !== input.selectionEnd || (!force && (document.activeElement !== input || v.trim().length < 6))) return;
    const lineEnd = v.indexOf('\n', at);
    const restOfLine = v.slice(at, lineEnd < 0 ? v.length : lineEnd);
    // On passive idle, only trigger at end of line or before closing delimiters/commas, and not while picking a field name
    if (!force && (!/^[\s,}\])]*$/.test(restOfLine) || list)) return;
    if (force && list) { list = null; showList(); }

    const ctrl = new AbortController();
    const hardTimeout = setTimeout(() => ctrl.abort('timeout'), 6000);
    asking = ctrl;
    askingAt = at;
    thinking.hidden = false;
    let suggestion = '';
    let errMsg = '';
    try {
      const res = await hintsApi.suggest({ before: v.slice(0, at), after: v.slice(at), recentBefore: baseline }, ctrl.signal);
      if (typeof res === 'string') suggestion = res;
      else if (res) { suggestion = res.text || ''; errMsg = res.error || ''; }
    } catch {
      suggestion = '';
    } finally {
      clearTimeout(hardTimeout);
    }
    if (asking !== ctrl) return;
    asking = null;
    askingAt = -1;
    if (ctrl.signal.aborted && ctrl.signal.reason === 'timeout') {
      thinking.textContent = 'Hints timed out (Alt+\\ to retry)';
      thinking.hidden = false;
      setTimeout(() => { if (!asking && thinking.textContent.startsWith('Hints ')) thinking.hidden = true; }, 3500);
      return;
    }
    if (errMsg) {
      thinking.textContent = `Hints: ${errMsg.slice(0, 70)}`;
      thinking.hidden = false;
      setTimeout(() => { if (!asking && thinking.textContent.startsWith('Hints:')) thinking.hidden = true; }, 4500);
      return;
    }
    thinking.hidden = true;
    if (!suggestion || input.value !== v || input.selectionStart !== at) return;
    ghost = suggestion;
    ghostAt = at;
    paint();
  }

  function askGhostLater() {
    clearTimeout(timer);
    asking?.abort();
    asking = null;
    thinking.hidden = true;
    if (!hintsApi?.on()) return;
    timer = setTimeout(() => requestAiGhost(false), 220);
  }

  function indent(out) {
    const v = input.value;
    const s0 = input.selectionStart;
    const s1 = input.selectionEnd;
    if (s0 === s1 && !out) return insert('  ');
    const from = v.lastIndexOf('\n', s0 - 1) + 1;
    const to = s1 > s0 && v[s1 - 1] === '\n' ? s1 - 1 : (v.indexOf('\n', s1) < 0 ? v.length : v.indexOf('\n', s1));
    const lines = v.slice(from, to).split('\n');
    const next = lines.map((l) => (out ? l.replace(/^(?: {1,2}|\t)/, '') : (l ? `  ${l}` : l))).join('\n');
    insert(next, from, to);
    input.setSelectionRange(from, from + next.length);
  }

  // ---------------------------------------------------------------- inline ⌘K refactor bar

  function targetRange() {
    const v = input.value;
    const s0 = input.selectionStart;
    const s1 = input.selectionEnd;
    if (s0 !== s1) {
      const from = v.lastIndexOf('\n', s0 - 1) + 1;
      const rawEnd = s1 > s0 && v[s1 - 1] === '\n' ? s1 - 1 : s1;
      const nl = v.indexOf('\n', rawEnd);
      const to = nl < 0 ? v.length : nl;
      const startLine = v.slice(0, from).split('\n').length;
      const endLine = v.slice(0, to).split('\n').length;
      return { from, to, label: startLine === endLine ? `Line ${startLine}` : `Lines ${startLine}–${endLine}` };
    }
    const sep = /^\s*---\s*$/m.exec(v);
    if (sep) {
      const bodyStart = sep.index + sep[0].length + (v[sep.index + sep[0].length] === '\n' ? 1 : 0);
      if (bodyStart < v.length) return { from: bodyStart, to: v.length, label: 'Body mapping' };
    }
    return { from: 0, to: v.length, label: 'Entire script' };
  }

  function closeRefactorBar(focusEditor = true) {
    refactorCtrl?.abort();
    refactorCtrl = null;
    refactorPreview = null;
    for (const s of [...modelSelects]) if (s !== modelPick) modelSelects.delete(s);
    refactorPanel.hidden = true;
    refactorPanel.replaceChildren();
    if (focusEditor) input.focus();
  }

  function acceptRefactor() {
    if (!refactorPreview) return;
    const { from, to, replacement } = refactorPreview;
    closeRefactorBar(true);
    insert(replacement, from, to);
  }

  function openRefactorBar() {
    if (!opts.ai?.refactor) return;
    list = null;
    showList();
    ghost = '';
    paint();

    const range = targetRange();
    refactorPreview = null;
    const promptInput = h('input.dw-refactor-input', {
      type: 'text',
      placeholder: 'Describe refactor (e.g. add null-safe defaults, group items by category…)',
      spellcheck: 'false',
    });
    const runBtn = h('button.run-button.dw-refactor-go', { type: 'submit' }, 'Preview');
    const cancelBtn = h('button.dw-refactor-cancel', { type: 'button', onclick: () => closeRefactorBar(true) }, 'Esc');
    const statusRow = h('div.dw-refactor-status', { hidden: true });
    const diffBox = h('div.dw-refactor-diff-wrap', { hidden: true });
    const inlineModel = opts.ai?.listModels && h('select.dw-model-pick.dw-refactor-model', {
      hidden: true,
      'aria-label': 'AI model for refactor',
      title: 'Switch AI CLI / model (updates Slot 1 default)',
    });
    if (inlineModel) {
      modelSelects.add(inlineModel);
      if (modelInfo) populateSelect(inlineModel, modelInfo);
      else refreshModels();
      inlineModel.addEventListener('change', () => applyModelChoice(inlineModel.value, () => { statusRow.hidden = true; }));
    }

    const errNow = opts.lastError?.() || '';
    const presets = [
      ...(errNow ? [['Fix error', `Fix this DataWeave error while preserving intended output:\n${errNow.slice(0, 240)}`]] : []),
      ...REFACTOR_PRESETS,
    ];
    const chips = h('div.dw-refactor-chips',
      h('span.dw-refactor-scope', range.label),
      ...presets.map(([label, text]) => h('button.dw-refactor-chip', {
        type: 'button',
        onclick: () => { promptInput.value = text; submitRefactor(text); },
      }, label)));

    async function submitRefactor(rawText) {
      const instruction = (rawText ?? promptInput.value).trim();
      if (!instruction) return;
      refactorCtrl?.abort();
      const ctrl = new AbortController();
      refactorCtrl = ctrl;
      refactorPreview = null;
      runBtn.disabled = true;
      runBtn.textContent = 'Refactoring…';
      statusRow.hidden = true;
      diffBox.hidden = true;
      try {
        const res = await opts.ai.refactor({ script: input.value, from: range.from, to: range.to, instruction }, ctrl.signal);
        if (refactorCtrl !== ctrl) return;
        refactorCtrl = null;
        runBtn.disabled = false;
        runBtn.textContent = 'Preview';
        if (res?.error) {
          statusRow.hidden = false;
          statusRow.textContent = res.error;
          return;
        }
        const cleaned = String(res?.text || '').replace(/^\s*```[\w-]*\r?\n?|\r?\n?```\s*$/g, '').replace(/^\n+|\s+$/g, '');
        const original = input.value.slice(range.from, range.to);
        if (!cleaned || cleaned === original.trim()) {
          statusRow.hidden = false;
          statusRow.textContent = 'No changes suggested for that instruction.';
          return;
        }
        refactorPreview = { from: range.from, to: range.to, replacement: cleaned };
        const rows = diffLines(original, cleaned);
        const acceptBtn = h('button.run-button', { type: 'button', onclick: acceptRefactor }, 'Accept (Tab)');
        const discardBtn = h('button', { type: 'button', onclick: () => closeRefactorBar(true) }, 'Discard (Esc)');
        diffBox.hidden = false;
        diffBox.replaceChildren(
          h('pre.ask-edit-diff.dw-refactor-diff.mono', rows.map((r) => h(`div.${r.kind === 'add' ? 'add' : r.kind === 'del' ? 'del' : 'ctx'}`, r.text))),
          h('div.dw-refactor-actions', h('span.muted', '⌘Z undoes after accepting'), h('span.spacer'), discardBtn, acceptBtn),
        );
        acceptBtn.focus();
      } catch (e) {
        if (e.name === 'AbortError') return;
        runBtn.disabled = false;
        runBtn.textContent = 'Preview';
        statusRow.hidden = false;
        statusRow.textContent = e.message || 'Refactor failed.';
      }
    }

    const form = h('form.dw-refactor-form', {
      onsubmit: (e) => { e.preventDefault(); submitRefactor(); },
    }, promptInput, inlineModel, runBtn, cancelBtn);

    refactorPanel.replaceChildren(chips, form, statusRow, diffBox);
    refactorPanel.hidden = false;
    refactorPanel.onkeydown = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRefactorBar(true); }
      else if (e.key === 'Tab' && !e.shiftKey && refactorPreview) { e.preventDefault(); e.stopPropagation(); acceptRefactor(); }
    };
    promptInput.focus();
  }

  // ---------------------------------------------------------------- editor event listeners

  input.addEventListener('input', () => {
    const keepGhost = Boolean(inserting && ghost);
    onTextChanged(keepGhost);
    if (!inserting) suggest();
  });
  input.addEventListener('scroll', () => { sync(); if (list) showList(); }, { passive: true });
  input.addEventListener('click', () => { list = null; showList(); if (ghost) { ghost = ''; paint(); } });
  input.addEventListener('blur', () => { list = null; showList(); paintSoon(); });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;

    // ⌘Enter / Ctrl+Enter: run DataWeave immediately
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      opts.onRun?.();
      return;
    }

    // ⌘K / Ctrl+K inside editor: open inline DataWeave Refactor bar (stops global Go-anywhere palette)
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && opts.ai?.refactor) {
      e.preventDefault();
      e.stopPropagation();
      if (refactorPanel.hidden) openRefactorBar(); else closeRefactorBar(true);
      return;
    }

    // Alt+\ (or Ctrl+\): trigger AI ghost completion on demand (e.code for macOS Option+\ which types '«')
    if ((e.altKey || e.ctrlKey) && (e.key === '\\' || e.code === 'Backslash')) {
      e.preventDefault();
      requestAiGhost(true);
      return;
    }

    // Ctrl+Space / Alt+Space: open deterministic completion popup explicitly
    if ((e.key === ' ' || e.code === 'Space') && (e.ctrlKey || e.altKey)) {
      e.preventDefault();
      suggest(true);
      return;
    }

    // Active deterministic completion popup navigation
    if (list) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        list.navigated = true;
        list.active = (list.active + (e.key === 'ArrowDown' ? 1 : -1) + list.items.length) % list.items.length;
        showList();
        paint();
        return;
      }
      if (e.key === 'Tab' && !e.shiftKey && !ghost) {
        e.preventDefault();
        takeList();
        return;
      }
      if (e.key === 'Enter' && list.navigated && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        takeList();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        list = null;
        showList();
        paint();
        return;
      }
    }

    // Cursor-style AI ghost text acceptance: full (Tab), next word (Alt+→ / Ctrl+→), or next line (⌘→ at EOL)
    if (ghost && ghostAt === input.selectionStart && input.selectionStart === input.selectionEnd) {
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        const g = ghost;
        ghost = '';
        ghostAt = -1;
        insert(g);
        return;
      }
      if (e.key === 'ArrowRight' && (e.altKey || e.ctrlKey) && !e.shiftKey && !e.metaKey) {
        e.preventDefault();
        const chunk = nextGhostChunk(ghost);
        if (chunk) {
          const rest = ghost.slice(chunk.length);
          ghost = rest;
          ghostAt = input.selectionStart + chunk.length;
          insert(chunk, input.selectionStart, input.selectionEnd, -1, { keepGhost: Boolean(rest) });
          if (!rest) { ghost = ''; ghostAt = -1; }
          paint();
        }
        return;
      }
      if (e.key === 'ArrowRight' && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        const v = input.value;
        const lineEnd = v.indexOf('\n', input.selectionStart);
        if (lineEnd === input.selectionStart || (lineEnd < 0 && input.selectionStart === v.length)) {
          e.preventDefault();
          const chunk = nextGhostLine(ghost);
          if (chunk) {
            const rest = ghost.slice(chunk.length);
            ghost = rest;
            ghostAt = input.selectionStart + chunk.length;
            insert(chunk, input.selectionStart, input.selectionEnd, -1, { keepGhost: Boolean(rest) });
            if (!rest) { ghost = ''; ghostAt = -1; }
            paint();
          }
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        ghost = '';
        ghostAt = -1;
        paint();
        return;
      }
    }

    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      indent(e.shiftKey);
      return;
    }

    // Smart auto-indent on Enter (including `{|}` -> indented block expansion)
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      if (list) { list = null; showList(); }
      const at = input.selectionStart;
      const v = input.value;
      const line = v.slice(v.lastIndexOf('\n', at - 1) + 1, at);
      const baseInd = /^[ \t]*/.exec(line)[0];
      const prevChar = v[at - 1] || '';
      const nextChar = v[at] || '';
      if ((prevChar === '{' && nextChar === '}') || (prevChar === '[' && nextChar === ']') || (prevChar === '(' && nextChar === ')')) {
        const inner = `${baseInd}  `;
        insert(`\n${inner}\n${baseInd}`, at, input.selectionEnd, 1 + inner.length);
        return;
      }
      const more = /(\{|\[|\(|->|\bdo\s*\{|\belse)\s*$/.test(line) && !/^\s*---\s*$/.test(line) ? '  ' : '';
      insert(`\n${baseInd}${more}`);
    }
  });

  const moved = () => {
    if (!input.isConnected) {
      clearTimeout(timer);
      clearTimeout(baselineTimer);
      asking?.abort();
      refactorCtrl?.abort();
      document.removeEventListener('selectionchange', moved);
      return;
    }
    if (document.activeElement !== input) return;
    const at = input.selectionStart;
    if (list && (at < list.from || at !== input.selectionEnd || /[\s,(){}[\]]/.test(input.value.slice(list.from, at)))) {
      list = null;
      showList();
      paintSoon();
    }
    if (asking && at !== askingAt) {
      asking.abort();
      asking = null;
      askingAt = -1;
      thinking.hidden = true;
    }
    if (ghost && at !== ghostAt) {
      ghost = '';
      ghostAt = -1;
      paintSoon();
    }
  };
  document.addEventListener('selectionchange', moved);

  aiBox?.addEventListener('change', () => {
    hintsApi?.toggle(aiBox.checked);
    if (!aiBox.checked) {
      clearTimeout(timer);
      ghost = '';
      ghostAt = -1;
      asking?.abort();
      asking = null;
      thinking.hidden = true;
      paint();
    }
  });

  paint();

  return {
    el: box,
    textarea: input,
    controls: { thinking, aiToggle, modelPick, refactorBtn },
    refreshHints,
    focus: () => input.focus(),
    value: () => input.value,
    getBaseline: () => baseline,
    setText(text, { resetBaseline = true } = {}) {
      const next = text ?? '';
      clearTimeout(timer);
      asking?.abort();
      asking = null;
      thinking.hidden = true;
      ghost = '';
      ghostAt = -1;
      list = null;
      showList();
      closeRefactorBar(false);
      if (resetBaseline) baseline = next;
      if (next !== input.value) {
        input.value = next;
        input.setSelectionRange(0, 0);
      }
      paint();
    },
    destroy() {
      clearTimeout(timer);
      clearTimeout(baselineTimer);
      asking?.abort();
      refactorCtrl?.abort();
      document.removeEventListener('selectionchange', moved);
    },
  };
}
