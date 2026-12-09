// Changes an assistant proposes in an answer, as edit blocks (ai_runner.py's SYSTEM asks for them):
//
//   ```edit src/main/mule/orders.xml
//   <<<<<<< SEARCH
//   the lines as they are now
//   =======
//   the lines to put there
//   >>>>>>> REPLACE
//   ```
//
// One block per file; SEARCH/REPLACE pairs may follow each other. An empty SEARCH makes a new file.
// And the changes kept in the browser session until they are pushed or discarded (createChanges).

import { matchLines, merge3, resolvedText } from './merge.js';

const START = /^<{5,9}\s*SEARCH\s*$/;
const MID = /^={5,9}\s*$/;
const END = /^>{5,9}\s*REPLACE\s*$/;

/** The SEARCH/REPLACE pairs of a block's body: [{search, replace}] (texts), [] while none is complete. */
export function parseEdit(body) {
  const pairs = [];
  let cur = null;
  let into = null;
  for (const line of String(body || '').replace(/\r\n?/g, '\n').split('\n')) {
    if (START.test(line)) { cur = { search: [], replace: [] }; into = cur.search; continue; }
    if (!cur) continue;
    if (MID.test(line) && into === cur.search) { into = cur.replace; continue; }
    if (END.test(line) && into === cur.replace) { pairs.push({ search: cur.search.join('\n'), replace: cur.replace.join('\n') }); cur = null; continue; }
    into.push(line);
  }
  return pairs;
}

// the numbers the files were sent with ("12\t<flow ..."), should an answer copy them
const NUMBERED = /^\d+\t/;
const unnumber = (lines) => (lines.length && lines.every((l) => NUMBERED.test(l)) ? lines.map((l) => l.replace(NUMBERED, '')) : lines);

/**
 * text with the pairs applied in order: {text} or {error}. text null: the file does not exist (only an empty SEARCH
 * applies, making it). A SEARCH must match one place: as written, else line by line ignoring indentation.
 */
export function applyEdit(text, pairs) {
  let out = text;
  for (const [i, p] of pairs.entries()) {
    const which = pairs.length > 1 ? ` (change ${i + 1})` : '';
    if (!p.search.trim()) {
      if (out != null && out.trim()) return { error: `The file exists already${which}.` };
      out = p.replace;
      continue;
    }
    if (out == null) return { error: 'There is no such file.' };
    const search = unnumber(p.search.split('\n')).join('\n');
    const at = out.indexOf(search);
    if (at >= 0) {
      if (out.indexOf(search, at + 1) >= 0) return { error: `The lines to change appear more than once${which}.` };
      // nothing in their place: the lines go, with their line break
      let endAt = at + search.length;
      if (!p.replace && (at === 0 || out[at - 1] === '\n') && out[endAt] === '\n') endAt++;
      out = out.slice(0, at) + p.replace + out.slice(endAt);
      continue;
    }
    // the same lines with other indentation or trailing spaces
    const lines = out.split('\n');
    const want = search.split('\n').map((l) => l.trim());
    while (want.length && !want.at(-1)) want.pop();
    const hits = [];
    for (let k = 0; k + want.length <= lines.length && hits.length < 2; k++) {
      if (want.every((w, j) => lines[k + j].trim() === w)) hits.push(k);
    }
    if (hits.length !== 1) return { error: hits.length ? `The lines to change appear more than once${which}.` : `The lines to change are not in the file${which}: it may have changed since.` };
    lines.splice(hits[0], want.length, ...(p.replace ? p.replace.split('\n') : []));
    out = lines.join('\n');
  }
  return { text: out };
}

/** A unified diff (git apply reads it) of one file; before/after null: absent. */
const NO_EOL = '\u0000';   // marks a last line without a newline: it differs from the same line with one

function linesOf(text) {
  if (!text) return [];
  const eol = text.endsWith('\n');
  const lines = (eol ? text.slice(0, -1) : text).split('\n');
  if (!eol) lines[lines.length - 1] += NO_EOL;
  return lines;
}

export function unifiedDiff(path, before, after, context = 3) {
  const a = linesOf(before);
  const b = linesOf(after);
  const map = matchLines(a, b) || new Int32Array(a.length).fill(-1);
  // the edit script: ' ' kept, '-' only in a, '+' only in b
  const ops = [];
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    if (map[i] < 0) { ops.push(['-', a[i], i, j]); continue; }
    while (j < map[i]) { ops.push(['+', b[j], i, j]); j++; }
    ops.push([' ', a[i], i, j]);
    j++;
  }
  while (j < b.length) { ops.push(['+', b[j], a.length, j]); j++; }
  // changes closer than two contexts apart share a hunk
  const changed = ops.flatMap((o, i) => (o[0] === ' ' ? [] : [i]));
  const hunks = [];
  for (const i of changed) {
    const last = hunks.at(-1);
    if (last && i - last.lastChange <= context * 2) last.lastChange = i;
    else hunks.push({ start: Math.max(0, i - context), lastChange: i });
  }
  for (const x of hunks) x.end = Math.min(ops.length, x.lastChange + context + 1);
  if (!hunks.length) return '';
  const out = [];
  if (before == null) out.push('new file mode 100644');
  if (after == null) out.push('deleted file mode 100644');
  out.push(`--- ${before == null ? '/dev/null' : `a/${path}`}`, `+++ ${after == null ? '/dev/null' : `b/${path}`}`);
  for (const { start, end } of hunks) {
    const part = ops.slice(start, end);
    const oldN = part.filter((o) => o[0] !== '+').length;
    const newN = part.filter((o) => o[0] !== '-').length;
    const oldStart = oldN ? part.find((o) => o[0] !== '+')[2] + 1 : part[0][2];
    const newStart = newN ? part.find((o) => o[0] !== '-')[3] + 1 : part[0][3];
    out.push(`@@ -${oldStart},${oldN} +${newStart},${newN} @@`);
    for (const o of part) out.push(...(o[1].endsWith(NO_EOL) ? [o[0] + o[1].slice(0, -1), '\\ No newline at end of file'] : [o[0] + o[1]]));
  }
  return `diff --git a/${path} b/${path}\n${out.join('\n')}\n`;
}

/** Lines added and removed: {add, del}. */
export function countChanges(before, after) {
  const diff = unifiedDiff('x', before, after, 0).split('\n').filter((l) => !/^(---|\+\+\+|diff |@@|new file|deleted file)/.test(l));
  return { add: diff.filter((l) => l[0] === '+').length, del: diff.filter((l) => l[0] === '-').length };
}

/**
 * Your edit (base -> mine) onto the text as it is now (theirs): {text} or {conflict: true}. As a three-way merge, and
 * where both changed the same lines and one side's lines are the other's with more before or after them, the longer:
 * both made that change, one added to it.
 */
export function mergeEdit(base, mine, theirs) {
  const m = merge3(base, mine, theirs);
  // Require short.length > 0: an empty array (one side deleted the lines) must NEVER vacuously match an edit on the other side.
  const within = (short, long) => short.length > 0 && short.length < long.length
    && (short.every((l, i) => l === long[i]) || short.every((l, i) => l === long[long.length - short.length + i]));
  const picks = {};
  let n = 0;
  for (const x of m.hunks) {
    if (!x.conflict) continue;
    const { source, target } = x.conflict;
    const pick = within(target, source) ? 'source' : within(source, target) ? 'target' : null;
    if (!pick) return { conflict: true };
    picks[n++] = pick;
  }
  return { text: resolvedText(m.hunks, picks) };
}

/**
 * Kept changes onto where their branch is now: a file someone changed there since it was edited here gets both
 * changes (a three-way merge), unless they touch the same lines. kept: [{path, before, after}] (store.list());
 * readNow(path) -> the file's text at the branch's tip, null where absent.
 * -> {files: {path: text | null}, conflicts: [paths]}
 */
export async function rebaseChanges(kept, readNow) {
  const files = {};
  const conflicts = [];
  await Promise.all(kept.map(async (f) => {
    const now = await readNow(f.path);
    if (now === f.before || now === f.after) { files[f.path] = f.after; return; }
    // made, or deleted, here; changed there: nothing to merge
    if (f.before == null || f.after == null || now == null) { conflicts.push(f.path); return; }
    const m = mergeEdit(f.before, f.after, now);
    if (m.conflict) conflicts.push(f.path);
    else files[f.path] = m.text;
  }));
  return { files, conflicts: conflicts.sort() };
}

/** Branches nothing is pushed to directly: the default branch, and the usual names of shared ones. */
const STABLE = /^(main|master|trunk|develop|development|dev|int|integration|qa|test|testing|uat|sit|stage|staging|preprod|pre-prod|prod|production|live)$|^releases?[/-]/i;
export const isStableBranch = (name, defaultBranch = '') => {
  const n = String(name || '').replace(/^origin\//, '');
  return !!n && (n === String(defaultBranch || '').replace(/^origin\//, '') || STABLE.test(n));
};

/** A name git takes for a new branch (git check-ref-format, in short). */
export const validBranchName = (n) => /^[\w][\w./-]*$/.test(n) && !/\.\.|\/\/|\/$|\.$|\.lock$|@\{|\/\./.test(n);

/**
 * Changes to one branch of one project, kept in this browser session (sessionStorage) until pushed or discarded.
 * files: path -> {before, after}: before is the branch's text when first changed (null: a new file), after null: deleted.
 * meta: {isNew, from, fromSha} once known: a new branch starts at `from` (fromSha), where its files are read.
 */
export function createChanges(key, branch = '') {
  const storeKey = `mfv.changes.${key}`;
  let files = new Map();
  let applied = new Map();   // edit block id -> its path: what was added, so an answer shows it as added
  try {
    const saved = JSON.parse(sessionStorage.getItem(storeKey) || '{}');
    files = new Map(Object.entries(saved.files || {}));
    applied = new Map(saved.applied || []);
  } catch { /* none */ }
  let version = 0;
  let meta = null;
  try { meta = JSON.parse(sessionStorage.getItem(storeKey) || '{}').meta || null; } catch { /* none */ }
  const listeners = new Set();
  const MAX_HISTORY = 100;
  const undoStack = [];
  const redoStack = [];
  let batchDepth = 0;
  let batchSnap = null;
  let batchLabel = '';
  let batchChanged = false;

  const snap = () => ({
    files: new Map([...files].map(([k, v]) => [k, { ...v }])),
    applied: new Map(applied),
  });
  const sameSnap = (a, b) => {
    if (a.files.size !== b.files.size) return false;
    for (const [k, v] of a.files) {
      const o = b.files.get(k);
      if (!o || o.before !== v.before || o.after !== v.after) return false;
    }
    return true;
  };
  const pushUndo = (prev, label) => {
    if (sameSnap(prev, snap())) return;
    undoStack.push({ label: label || '', ...prev });
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  };
  const save = () => {
    try {
      if (files.size || meta) sessionStorage.setItem(storeKey, JSON.stringify({ files: Object.fromEntries(files), applied: [...applied], meta }));
      else sessionStorage.removeItem(storeKey);
    } catch { /* full */ }
    version++;
    for (const fn of listeners) fn();
  };
  return {
    key,
    branch,
    get meta() { return meta; },
    setMeta(m) { meta = m; save(); },
    get size() { return files.size; },
    get version() { return version; },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
    get undoCount() { return undoStack.length; },
    get undoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; },
    get redoLabel() { return redoStack.length ? redoStack[redoStack.length - 1].label : ''; },
    applied: (id) => applied.has(id),
    list: () => [...files].map(([path, f]) => ({ path, ...f })).sort((x, y) => x.path.localeCompare(y.path)),
    has: (path) => files.has(path),
    /** The text with the changes so far, or undefined where this file has none. */
    textOf: (path) => (files.has(path) ? files.get(path).after : undefined),
    /** Runs multiple set() calls as one atomic Undo/Redo step and fires onChange once at the end. */
    batch(fn, label = '') {
      if (batchDepth === 0) {
        batchSnap = snap();
        batchLabel = label;
        batchChanged = false;
      }
      batchDepth++;
      try {
        return fn();
      } finally {
        batchDepth--;
        if (batchDepth === 0) {
          const prev = batchSnap;
          const lbl = batchLabel;
          const changed = batchChanged;
          batchSnap = null;
          batchLabel = '';
          batchChanged = false;
          if (changed) {
            pushUndo(prev, lbl);
            save();
          }
        }
      }
    },
    /** id: the edit block's, when one made this change. */
    set(path, before, after, id, opts = {}) {
      const prev = batchDepth === 0 && opts.record !== false ? snap() : null;
      if (id) applied.set(id, path);
      const was = files.get(path);
      const first = was ? was.before : before;
      if (first === after) files.delete(path);
      else files.set(path, { before: first, after });
      if (batchDepth > 0) {
        batchChanged = true;
        return;
      }
      if (prev) pushUndo(prev, opts.label || '');
      save();
    },
    discard(path) {
      if (!files.has(path)) return;
      const prev = batchDepth === 0 ? snap() : null;
      files.delete(path);
      for (const [id, p] of applied) if (p === path) applied.delete(id);
      if (batchDepth > 0) { batchChanged = true; return; }
      if (prev) pushUndo(prev, `Revert ${path.split('/').pop()}`);
      save();
    },
    clear({ record = true } = {}) {
      if (!files.size && !applied.size) return;
      const prev = batchDepth === 0 && record ? snap() : null;
      files.clear();
      applied.clear();
      if (batchDepth > 0) { batchChanged = true; return; }
      if (prev) pushUndo(prev, 'Undo all changes');
      else { undoStack.length = 0; redoStack.length = 0; }
      save();
    },
    undo() {
      if (!undoStack.length) return null;
      const prev = undoStack.pop();
      redoStack.push({ label: prev.label, ...snap() });
      files = prev.files;
      applied = prev.applied;
      save();
      return { ok: true, label: prev.label };
    },
    redo() {
      if (!redoStack.length) return null;
      const next = redoStack.pop();
      undoStack.push({ label: next.label, ...snap() });
      files = next.files;
      applied = next.applied;
      save();
      return { ok: true, label: next.label };
    },
    patch: () => [...files].sort(([x], [y]) => x.localeCompare(y)).map(([p, f]) => unifiedDiff(p, f.before, f.after)).join(''),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/**
 * Where the element `node` (parsed from `src`) is in `text`, which may differ from `src` (other changes kept since):
 * {start, end} | {error}. Found by its own markup, once, outside comments and CDATA.
 */
export function locateElement(text, src, node) {
  if (!node || typeof src !== 'string' || !Number.isInteger(node.start) || !Number.isInteger(node.end)
    || node.start < 0 || node.end <= node.start || node.end > src.length) {
    return { error: 'Could not locate this element in the XML.' };
  }
  const piece = src.slice(node.start, node.end);
  if (!piece.trimStart().startsWith('<')) return { error: 'Element source offset is out of date: refresh and try again.' };
  if (text === src) return { start: node.start, end: node.end };
  const quoted = [...text.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g)].map((m) => [m.index, m.index + m[0].length]);
  const at = [];
  for (let i = text.indexOf(piece); i >= 0; i = text.indexOf(piece, i + 1)) if (!quoted.some(([a, b]) => i >= a && i < b)) at.push(i);
  if (at.length !== 1) return { error: at.length ? 'This element is in the file more than once: change it in the XML.' : 'This element is not in the file any more.' };
  return { start: at[0], end: at[0] + piece.length };
}

/**
 * `text` without the element `node` (parsed from `src`, which `text` may differ from: other changes kept since):
 * its lines go when it has them to itself. -> {text} | {error}
 */
export function removeElement(text, src, node) {
  const found = locateElement(text, src, node);
  if (found.error) return { error: found.error.replace('change it in', 'delete it in') };
  let { start, end } = found;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = text.indexOf('\n', end);
  if (lineEnd < 0) lineEnd = text.length;
  if (!text.slice(lineStart, start).trim() && !text.slice(end, lineEnd).trim()) {
    start = lineStart;
    end = Math.min(lineEnd + 1, text.length);
  }
  return { text: text.slice(0, start) + text.slice(end) };
}

/** Escapes a string for use inside a double-quoted XML attribute value. */
export function escapeXmlAttr(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Finds the closing `>` of an opening XML tag starting at `start`, safely skipping `>` inside quotes. */
function findOpenTagEnd(text, start) {
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/**
 * Updates, adds, or removes XML attributes on `node`'s opening tag without touching children or formatting.
 * `changes`: plain object `{ attrName: 'newValue' | null }` (`null` removes the attribute).
 * -> { text } | { error }
 */
export function updateElementAttrs(text, src, node, changes) {
  if (!changes || typeof changes !== 'object') return { text };
  const found = locateElement(text, src, node);
  if (found.error) return found;
  const tagEnd = findOpenTagEnd(text, found.start);
  if (tagEnd < 0 || tagEnd >= found.end) return { error: 'Could not parse opening tag.' };
  const openTag = text.slice(found.start, tagEnd + 1);
  const selfClosing = /\/\s*>$/.test(openTag);
  const nameMatch = /^<([^\s/>]+)/.exec(openTag);
  if (!nameMatch) return { error: 'Malformed opening tag.' };

  // Parse existing attributes with exact character spans so we preserve formatting & order.
  const bodyStart = nameMatch[0].length;
  const bodyEnd = selfClosing ? openTag.lastIndexOf('/') : openTag.length - 1;
  const body = openTag.slice(bodyStart, bodyEnd);
  const attrRe = /(\s+)([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const attrs = [];
  let m;
  while ((m = attrRe.exec(body)) !== null) {
    attrs.push({
      ws: m[1],
      name: m[2],
      fullStart: m.index,
      fullEnd: m.index + m[0].length,
      raw: m[0],
    });
  }

  const remaining = new Map(Object.entries(changes));
  const parts = [];
  let cursor = 0;
  for (const a of attrs) {
    parts.push(body.slice(cursor, a.fullStart));
    if (remaining.has(a.name)) {
      const nextVal = remaining.get(a.name);
      remaining.delete(a.name);
      if (nextVal !== null && nextVal !== undefined) {
        parts.push(`${a.ws}${a.name}="${escapeXmlAttr(nextVal)}"`);
      }
      // null/undefined removes the attribute cleanly (including its leading whitespace)
    } else {
      parts.push(a.raw);
    }
    cursor = a.fullEnd;
  }
  parts.push(body.slice(cursor));

  // Append any brand-new attributes that were not already present on the tag
  for (const [k, v] of remaining) {
    if (v === null || v === undefined) continue;
    if (!/^[A-Za-z_][\w:.-]*$/.test(k)) return { error: `Invalid attribute name "${k}".` };
    parts.push(` ${k}="${escapeXmlAttr(v)}"`);
  }

  // Ensure space before `/>` if the original had one or if attrs exist
  let rebuiltBody = parts.join('');
  if (selfClosing && rebuiltBody && !/\s$/.test(rebuiltBody)) rebuiltBody += ' ';
  const nextOpenTag = `${nameMatch[0]}${rebuiltBody}${selfClosing ? '/>' : '>'}`;
  return { text: text.slice(0, found.start) + nextOpenTag + text.slice(tagEnd + 1) };
}

function freshUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Replaces any `doc:id="..."` values in XML markup with fresh UUIDs so duplicates/pastes never collide. */
export function regenerateDocIds(markup) {
  return String(markup || '').replace(/\bdoc:id="[^"]*"/g, () => `doc:id="${freshUuid()}"`);
}

function reindentMarkup(markup, targetIndent) {
  const lines = String(markup || '').replace(/\r\n/g, '\n').trim().split('\n');
  if (!lines.length) return '';
  let minIndent = Infinity;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const len = lines[i].match(/^[ \t]*/)[0].length;
    if (len < minIndent) minIndent = len;
  }
  if (!Number.isFinite(minIndent)) minIndent = 0;
  return lines.map((l, idx) => {
    if (idx === 0) return targetIndent + l.trimStart();
    if (!l.trim()) return '';
    return targetIndent + l.slice(Math.min(minIndent, l.match(/^[ \t]*/)[0].length));
  }).join('\n');
}

function indentOfOffset(text, offset) {
  const ls = text.lastIndexOf('\n', offset - 1) + 1;
  return text.slice(ls, offset).match(/^[ \t]*/)?.[0] || '';
}

function stepIndentUnit(text) {
  return /\n\t/.test(text) ? '\t' : '  ';
}

/**
 * Inserts raw XML element markup `before`, `after`, or `into` `targetNode`.
 * `freshIds`: regenerate `doc:id` attributes (default true for paste/duplicate; false for move).
 * -> { text } | { error }
 */
export function insertElementMarkup(text, src, targetNode, side, markup, { freshIds = true } = {}) {
  const found = locateElement(text, src, targetNode);
  if (found.error) return found;
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const unit = stepIndentUnit(text);
  const raw = freshIds ? regenerateDocIds(markup) : String(markup || '');
  const baseIndent = indentOfOffset(text, found.start);

  if (side === 'into') {
    const innerIndent = baseIndent + unit;
    const block = reindentMarkup(raw, innerIndent).replace(/\n/g, eol);
    const openEnd = findOpenTagEnd(text, found.start);
    if (openEnd < 0) return { error: 'Malformed container tag.' };
    // Expand self-closing container (<try /> -> <try>\n...\n</try>)
    if (/\/\s*>$/.test(text.slice(found.start, openEnd + 1))) {
      const qname = /^<([^\s/>]+)/.exec(text.slice(found.start, openEnd + 1))?.[1];
      if (!qname) return { error: 'Malformed container tag.' };
      const openExpanded = text.slice(found.start, openEnd + 1).replace(/\s*\/\s*>$/, '>');
      const replacement = `${openExpanded}${eol}${block}${eol}${baseIndent}</${qname}>`;
      return { text: text.slice(0, found.start) + replacement + text.slice(found.end) };
    }
    const closeLt = text.lastIndexOf('<', found.end - 1);
    const closeLineStart = text.lastIndexOf('\n', closeLt - 1) + 1;
    const beforeClose = text.slice(closeLineStart, closeLt);
    const insPos = !beforeClose.trim() ? closeLineStart : closeLt;
    const prefix = insPos === closeLineStart ? '' : eol;
    const suffix = insPos === closeLineStart ? eol : `${eol}${baseIndent}`;
    return { text: text.slice(0, insPos) + prefix + block + suffix + text.slice(insPos) };
  }

  const block = reindentMarkup(raw, baseIndent).replace(/\n/g, eol);
  if (side === 'before') {
    const ls = text.lastIndexOf('\n', found.start - 1) + 1;
    const ownLine = !text.slice(ls, found.start).trim();
    if (ownLine) return { text: text.slice(0, ls) + block + eol + text.slice(ls) };
    return { text: text.slice(0, found.start) + block.trimStart() + text.slice(found.start) };
  }
  // side === 'after'
  let le = text.indexOf('\n', found.end);
  if (le < 0) le = text.length;
  const ownTail = !text.slice(found.end, le).trim();
  if (ownTail) {
    const afterLine = le < text.length ? le + 1 : text.length;
    const lead = le < text.length ? '' : eol;
    const trail = le < text.length ? eol : '';
    return { text: text.slice(0, afterLine) + lead + block + trail + text.slice(afterLine) };
  }
  return { text: text.slice(0, found.end) + eol + block + text.slice(found.end) };
}

/**
 * Atomically moves `fromNode` to `before`, `after`, or `into` `targetNode` within the same XML document.
 * Prevents moving an element onto itself or into its own descendant. -> { text } | { error }
 */
export function moveElement(text, src, fromNode, targetNode, side = 'after') {
  const from = locateElement(text, src, fromNode);
  if (from.error) return from;
  const target = locateElement(text, src, targetNode);
  if (target.error) return target;
  if (from.start === target.start && from.end === target.end) return { text };
  if (target.start >= from.start && target.end <= from.end) {
    return { error: 'Cannot move a scope inside itself.' };
  }
  const piece = text.slice(from.start, from.end);
  // First compute clean removal span for `from`
  let remStart = from.start;
  let remEnd = from.end;
  const ls = text.lastIndexOf('\n', remStart - 1) + 1;
  let le = text.indexOf('\n', remEnd);
  if (le < 0) le = text.length;
  if (!text.slice(ls, remStart).trim() && !text.slice(remEnd, le).trim()) {
    remStart = ls;
    remEnd = Math.min(le + 1, text.length);
  }
  const without = text.slice(0, remStart) + text.slice(remEnd);
  const delta = remEnd - remStart;
  const shiftedTarget = {
    start: target.start > remStart ? target.start - delta : target.start,
    end: target.end > remStart ? target.end - delta : target.end,
  };
  return insertElementMarkup(without, without, shiftedTarget, side, piece, { freshIds: false });
}

/**
 * Adds a new `<ee:set-variable variableName="...">` target to an `<ee:transform>` element
 * (creating `<ee:variables>` if not already present). -> { text } | { error }
 */
export function addTransformVariable(text, src, transformNode, varName, dwCode = '%dw 2.0\noutput application/java\n---\npayload') {
  const cleanName = String(varName || '').trim();
  if (!cleanName || !/^[A-Za-z_][\w.-]*$/.test(cleanName)) return { error: 'Enter a valid variable name (letters, digits, _, -, .).' };
  const found = locateElement(text, src, transformNode);
  if (found.error) return found;
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const unit = stepIndentUnit(text);
  const baseIndent = indentOfOffset(text, found.start);
  const chunk = text.slice(found.start, found.end);
  const varTag = `<ee:set-variable variableName="${escapeXmlAttr(cleanName)}"><![CDATA[${dwCode}]]></ee:set-variable>`;

  const closeVarsIdx = chunk.lastIndexOf('</ee:variables>');
  if (closeVarsIdx >= 0) {
    const absPos = found.start + closeVarsIdx;
    const varIndent = baseIndent + unit + unit;
    const lineStart = text.lastIndexOf('\n', absPos - 1) + 1;
    const ownLine = !text.slice(lineStart, absPos).trim();
    const ins = ownLine ? lineStart : absPos;
    const block = `${varIndent}${varTag}${eol}`;
    return { text: text.slice(0, ins) + (ownLine ? '' : eol) + block + (ownLine ? '' : baseIndent + unit) + text.slice(ins) };
  }

  // No <ee:variables> yet: insert right before </ee:transform>
  const closeTransformIdx = chunk.lastIndexOf('</');
  if (closeTransformIdx < 0) return { error: 'Cannot add variable to a self-closing transform.' };
  const absPos = found.start + closeTransformIdx;
  const lineStart = text.lastIndexOf('\n', absPos - 1) + 1;
  const ownLine = !text.slice(lineStart, absPos).trim();
  const ins = ownLine ? lineStart : absPos;
  const varsBlock = `${baseIndent}${unit}<ee:variables>${eol}${baseIndent}${unit}${unit}${varTag}${eol}${baseIndent}${unit}</ee:variables>${eol}`;
  return { text: text.slice(0, ins) + (ownLine ? '' : eol) + varsBlock + (ownLine ? '' : baseIndent) + text.slice(ins) };
}

/** Starter Mule 4 XML config file for `+ New XML`. */
export function newMuleConfigXml(flowName) {
  const safeFlow = String(flowName || 'new-flow').replace(/[^A-Za-z0-9_.:-]/g, '-');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<mule xmlns="http://www.mulesoft.org/schema/mule/core"',
    '      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"',
    '      xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core"',
    '      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '      xsi:schemaLocation="http://www.mulesoft.org/schema/mule/core http://www.mulesoft.org/schema/mule/core/current/mule.xsd',
    '                          http://www.mulesoft.org/schema/mule/ee/core http://www.mulesoft.org/schema/mule/ee/core/current/mule-ee.xsd">',
    `  <flow name="${escapeXmlAttr(safeFlow)}" doc:id="${freshUuid()}">`,
    `    <logger level="INFO" message="Start ${escapeXmlAttr(safeFlow)}" doc:name="Logger" doc:id="${freshUuid()}" />`,
    '  </flow>',
    '</mule>',
    '',
  ].join('\n');
}

/** Starter DataWeave 2.0 module for `+ New .dwl`. */
export function newDwlModule(name = 'helper') {
  return `%dw 2.0\n// ${name}.dwl\nfun transform(data) = data\n`;
}
