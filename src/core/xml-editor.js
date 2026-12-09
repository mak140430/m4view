// The XML pane as an editor: a textarea over the highlighted text (the same font, so they line up), with
// - suggestions as you type, from the project itself (its elements and their attributes, configurations, flows,
//   property keys) and the connector catalog for the namespaces the file declares: Enter or Tab takes one;
// - optionally, an AI suggestion where you stop typing at the end of a line, shown as grey text: Tab takes it.
// The editor only edits; app.js keeps the text (when it parses) as a change of the branch, and draws it.

import { h } from './dom.js';
import { highlightXml } from './dataweave.js';

const CORE = ['flow', 'sub-flow', 'flow-ref', 'logger', 'set-payload', 'set-variable', 'remove-variable', 'choice', 'when', 'otherwise',
  'try', 'foreach', 'parallel-foreach', 'scatter-gather', 'route', 'first-successful', 'round-robin', 'until-successful', 'async',
  'raise-error', 'error-handler', 'on-error-propagate', 'on-error-continue', 'configuration-properties', 'global-property',
  'scheduler', 'scheduling-strategy', 'fixed-frequency', 'cron', 'ee:transform', 'ee:message', 'ee:set-payload', 'ee:variables',
  'ee:set-variable', 'ee:cache', 'object-to-string-transformer'];
const ATTRS = ['doc:name', 'doc:id', 'name', 'config-ref', 'message', 'level', 'value', 'variableName', 'path', 'method', 'target',
  'targetValue', 'type', 'when', 'expression', 'collection', 'maxConcurrency', 'file', 'key', 'doc:description'];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * What to suggest for the text before the caret. data: {elements, attributes(qname) -> [names], configs, flows,
 * properties}. -> {from (where the word being replaced starts), items: [{label, insert, hint?}]} | null.
 * An insert may hold '|': where the caret goes.
 */
export function suggestFor(before, data, { after = '', force = false } = {}) {
  // inside a comment or a DataWeave script (CDATA): text, not markup
  if (before.lastIndexOf('<![CDATA[') > before.lastIndexOf(']]>') || before.lastIndexOf('<!--') > before.lastIndexOf('-->')) return null;
  // a property key: ${par (its closing brace added unless one follows)
  const prop = /\$\{([\w.\-]*)$/.exec(before);
  const closed = /^[\w.\-]*\}/.test(after);
  if (prop) return pick(before.length - prop[1].length, prop[1], data.properties.map((k) => ({ label: k, insert: closed ? k : `${k}}`, hint: 'property' })));
  const lt = before.lastIndexOf('<');
  // a > inside a value (expression="#[a > 1]") does not end the tag
  if (lt < 0 || before.slice(lt).replace(/"[^"]*"|'[^']*'/g, '').includes('>')) return null;
  const tag = before.slice(lt + 1);
  // the element's name: <logg
  const name = /^([\w:.-]*)$/.exec(tag);
  if (name) return pick(lt + 1, name[1], data.elements.map((e) => ({ label: e, insert: e })));
  if (tag.startsWith('/') || tag.startsWith('!') || tag.startsWith('?')) return null;
  const qname = /^([\w:.-]+)/.exec(tag)?.[1] || '';
  // inside a value: config-ref="Htt, <flow-ref name="cre, <logger level="INF, <http:request sendBodyMode="AU
  const value = /([\w:.-]+)\s*=\s*"([^"]*)$/.exec(tag);
  if (value) {
    const [, attr, typed] = value;
    const from = before.length - typed.length;
    if (attr === 'config-ref') return pick(from, typed, data.configs.map((c) => ({ label: c, insert: c, hint: 'configuration' })));
    if (attr === 'name' && qname === 'flow-ref') return pick(from, typed, data.flows.map((f) => ({ label: f, insert: f, hint: 'flow' })));
    const vals = data.attrValues?.(qname, attr);
    if (vals?.length) return pick(from, typed, vals.map((v) => ({ label: v, insert: v, hint: 'value' })));
    return null;
  }
  // an attribute's name, after a space and outside any value
  const quotes = (tag.match(/"/g) || []).length;
  const attr = /\s([\w:.-]*)$/.exec(tag);
  // after a bare space only when asked (Ctrl+Space): else Enter there would take the first attribute
  if (attr && quotes % 2 === 0 && (attr[1] || force)) {
    const present = new Set([...tag.matchAll(/([\w:.-]+)\s*=/g)].map((m) => m[1]));
    const names = [...new Set([...data.attributes(qname), ...ATTRS])].filter((a) => !present.has(a));
    return pick(before.length - attr[1].length, attr[1], names.map((a) => {
      const hint = data.attrHint?.(qname, a) || '';
      return { label: a, insert: `${a}="|"`, ...(hint ? { hint } : {}) };
    }));
  }
  return null;
}

function pick(from, typed, items) {
  const q = typed.toLowerCase();
  const hits = items.filter((i) => i.label.toLowerCase().includes(q) && i.label !== typed);
  // nothing typed: in the order given (an element's own attributes first); else names that start with it first
  if (q) hits.sort((a, b) => (b.label.toLowerCase().startsWith(q) - a.label.toLowerCase().startsWith(q)) || a.label.length - b.label.length || a.label.localeCompare(b.label));
  return hits.length ? { from, items: hits.slice(0, 50) } : null;
}

/** The element names for a file: the core ones, those the project uses, and the catalog's for each namespace it declares. */
const nsIndexCache = new WeakMap();   // catalog object -> Map(namespace -> entry)
const elemCache = new Map();          // `${root}|${used.length}` -> sorted element names
export function elementNames(text, catalog, used = []) {
  const root = /<(?:[\w.-]+:)?mule\b[^>]*>/.exec(text)?.[0] || '';
  const cacheKey = `${root}\0${used.length}\0${used[0] || ''}\0${used[used.length - 1] || ''}`;
  let byNs = catalog && typeof catalog === 'object' ? nsIndexCache.get(catalog) : null;
  if (!byNs && catalog && typeof catalog === 'object') {
    byNs = new Map(Object.values(catalog).map((e) => [e.namespace, e]));
    nsIndexCache.set(catalog, byNs);
  }
  if (byNs && elemCache.has(cacheKey)) return elemCache.get(cacheKey);
  const out = new Set([...CORE, ...used]);
  if (byNs) {
    for (const [, prefix, ns] of root.matchAll(/xmlns:([\w.-]+)\s*=\s*"([^"]*)"/g)) {
      const entry = byNs.get(ns);
      if (!entry) continue;
      for (const n of [...(entry.operations || []), ...(entry.sources || []), ...(entry.configs || [])]) out.add(`${prefix}:${n}`);
    }
  }
  const sorted = [...out].sort();
  if (byNs) {
    if (elemCache.size >= 40) elemCache.delete(elemCache.keys().next().value);
    elemCache.set(cacheKey, sorted);
  }
  return sorted;
}

/**
 * opts: {text, data (suggestFor's), onInput(text), ai?: {on() -> bool, toggle(on), suggest(before, after, signal) -> Promise<text>},
 *   onDone(), state (the line under the bar: where changes go)}
 * -> {el, focus(), setError(message | null), setState(text), value()}
 */
export function xmlEditor(opts) {
  const input = h('textarea.xml-edit-input.mono', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'XML' });
  input.value = opts.text;
  const back = h('pre.xml-edit-back.mono', { 'aria-hidden': 'true' });
  const pop = h('div.xml-suggest', { hidden: true, role: 'listbox' });
  const state = h('span.muted.xml-edit-state', opts.state || '');
  const error = h('span.xml-edit-error', { hidden: true });
  const undoBtn = h('button.xml-edit-undo', { type: 'button', title: 'Undo (⌘Z / Ctrl+Z)', disabled: true, onclick: () => undo() }, 'Undo');
  const redoBtn = h('button.xml-edit-undo', { type: 'button', title: 'Redo (⌘⇧Z / Ctrl+Y)', disabled: true, onclick: () => redo() }, 'Redo');
  const thinking = h('span.muted.xml-edit-thinking', { hidden: true }, 'Thinking…');
  const aiNote = h('span.xml-edit-error', { hidden: true });
  const aiBox = opts.ai && h('input', { type: 'checkbox', checked: opts.ai.on() });
  const hintsPicker = opts.ai?.fillPicker && h('select.dw-model-pick.fh-active-pick', {
    'aria-label': 'Active Fast Ghost Hints key',
    title: 'Choose which saved API key powers fast inline XML hints (Cerebras, Groq, Gemini, Vertex…)',
    onchange: (e) => opts.ai.selectProvider?.(e.target.value, e.target),
  });
  const hintsGear = opts.ai?.configure && h('button.fh-gear-btn', {
    type: 'button',
    title: 'Add or manage Fast Ghost Hints API keys (Cerebras, Groq, Gemini, Vertex…)',
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); opts.ai.configure(e.currentTarget); },
  }, '⚙');
  const hintsSetupBtn = opts.ai?.configure && h('button.fh-setup-btn', {
    type: 'button',
    title: 'Optional: set up a free Cerebras, Groq, or Gemini key for ~200 ms XML hints (built-in 0 ms XML autocomplete already works)',
    onclick: (e) => opts.ai.configure(e.currentTarget),
  }, '⚡ Fast hints');
  const aiLabel = opts.ai && h('label.xml-edit-ai', { title: 'Fast ~200–650 ms inline AI ghost hints (Alt+\\ triggers now, Tab accepts)' },
    aiBox, 'Hints');
  const hintsWrap = opts.ai && h('span.fh-ctrl', hintsSetupBtn, aiLabel, hintsPicker, hintsGear);
  const done = h('button', { onclick: () => opts.onDone() }, 'Done');
  const bar = h('div.xml-edit-bar', state, undoBtn, redoBtn, error, aiNote, h('span.spacer'), thinking, hintsWrap, done);
  const box = h('div.xml-edit-box', back, input, pop);
  const el = h('div.xml-edit', bar, box);
  const unit = /\n\t+</.test(opts.text) ? '\t' : (/\n( {4})</.test(opts.text) && !/\n {2}<[^/]/.test(opts.text) ? '    ' : '  ');

  function refreshHints() {
    if (!opts.ai) return;
    const ready = opts.ai.configured ? opts.ai.configured() : true;
    if (hintsSetupBtn) hintsSetupBtn.hidden = ready;
    if (aiLabel) aiLabel.hidden = !ready;
    if (hintsPicker) hintsPicker.hidden = !ready;
    if (hintsGear) hintsGear.hidden = !ready;
    if (ready) {
      aiBox.checked = opts.ai.on();
      opts.ai.fillPicker?.(hintsPicker);
    }
  }
  refreshHints();

  // Explicit Undo/Redo stack (survives external connector drops / setText updates too)
  const history = [{ text: opts.text, caret: 0 }];
  let histIdx = 0;
  let lastSnapAt = 0;
  const syncUndoBtns = () => {
    undoBtn.disabled = histIdx <= 0;
    redoBtn.disabled = histIdx >= history.length - 1;
  };
  function recordHistory(force = false) {
    const text = input.value;
    const caret = input.selectionStart;
    if (history[histIdx]?.text === text) return;
    const now = Date.now();
    if (histIdx < history.length - 1) history.splice(histIdx + 1);
    if (!force && history.length > 1 && now - lastSnapAt < 500 && Math.abs(text.length - history[histIdx].text.length) <= 2 && !text.slice(Math.max(0, caret - 1), caret).includes('\n')) {
      history[histIdx] = { text, caret };
    } else {
      history.push({ text, caret });
      if (history.length > 120) history.shift();
      histIdx = history.length - 1;
    }
    lastSnapAt = now;
    syncUndoBtns();
  }
  function applyHistory(idx) {
    const snap = history[idx];
    if (!snap) return;
    histIdx = idx;
    syncUndoBtns();
    ghost = '';
    ghostAt = -1;
    list = null;
    showList();
    input.value = snap.text;
    const at = Math.min(snap.caret, snap.text.length);
    input.setSelectionRange(at, at);
    input.focus();
    paint();
    opts.onInput(input.value);
  }
  const undo = () => { if (histIdx > 0) applyHistory(histIdx - 1); };
  const redo = () => { if (histIdx < history.length - 1) applyHistory(histIdx + 1); };

  let ghost = '';          // the AI's suggestion, shown at the caret
  let ghostAt = -1;
  let askingAt = -1;
  let list = null;         // {from, items, active}
  let timer = 0;
  let asking = null;       // AbortController of the AI request in flight

  function paint() {
    const v = input.value;
    const html = ghost && ghostAt === input.selectionStart
      ? `${highlightXml(v.slice(0, ghostAt))}<span class="xml-ghost">${esc(ghost)}</span>${highlightXml(v.slice(ghostAt))}`
      : highlightXml(v);
    back.innerHTML = `${html}\n `;
    sync();
  }
  function sync() {
    // the textarea's own scrollbars (classic ones take room): the layer behind leaves the same room, or the caret drifts
    const gutterX = input.offsetWidth - input.clientWidth;
    const gutterY = input.offsetHeight - input.clientHeight;
    if (gutterX !== sync.x || gutterY !== sync.y) {
      sync.x = gutterX;
      sync.y = gutterY;
      back.style.paddingRight = `calc(14px + ${gutterX}px)`;
      back.style.paddingBottom = `calc(8px + ${gutterY}px)`;
    }
    back.scrollTop = input.scrollTop;
    back.scrollLeft = input.scrollLeft;
  }
  // typing paints once a frame: a 5,000-line file is highlighted whole, so not on every key of a fast burst
  let frame = 0;
  const paintSoon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); };

  // where the caret is drawn, in the box: lines and columns of a fixed-width font
  let cell = null;
  function caretXY(at) {
    if (!cell) {
      const probe = h('span.mono', { style: 'position:absolute; visibility:hidden; white-space:pre' }, 'M'.repeat(40));
      box.append(probe);
      const r = probe.getBoundingClientRect();
      cell = { w: r.width / 40, h: parseFloat(getComputedStyle(input).lineHeight) || r.height };
      probe.remove();
    }
    const before = input.value.slice(0, at);
    const line = before.split('\n').length - 1;
    // columns with tab stops every 4
    let col = 0;
    for (const ch of before.slice(before.lastIndexOf('\n') + 1)) col = ch === '\t' ? col + 4 - (col % 4) : col + 1;
    const cs = getComputedStyle(input);
    return { x: parseFloat(cs.paddingLeft) + col * cell.w - input.scrollLeft, y: parseFloat(cs.paddingTop) + (line + 1) * cell.h - input.scrollTop };
  }

  function showList() {
    if (!list) { pop.hidden = true; return; }
    pop.replaceChildren(...list.items.map((it, i) => h(`div.xml-suggest-item${i === list.active ? '.active' : ''}`, {
      role: 'option',
      onmousedown: (e) => { e.preventDefault(); list.active = i; take(); },
    }, h('span', it.label), it.hint ? h('span.muted', it.hint) : null)));
    const { x, y } = caretXY(list.from);
    pop.hidden = false;
    pop.style.left = `${Math.max(0, Math.min(x, box.clientWidth - pop.offsetWidth - 4))}px`;
    pop.style.top = `${y + 2}px`;
    pop.children[list.active]?.scrollIntoView({ block: 'nearest' });
  }
  function suggest(force = false) {
    const at = input.selectionStart;
    if (at !== input.selectionEnd) { list = null; return showList(); }
    const r = suggestFor(input.value.slice(0, at), opts.data(), { after: input.value.slice(at, at + 200), force });
    list = r ? { ...r, active: 0 } : null;
    showList();
  }
  // insert at the caret, undoable (execCommand keeps the textarea's own undo history)
  // caret: where the caret goes in text (a list item's '|'), else after it
  function insert(text, from = input.selectionStart, to = input.selectionEnd, caret = -1) {
    input.focus();
    input.setSelectionRange(from, to);
    const plain = text;
    inserting = true;
    const native = document.execCommand('insertText', false, plain);
    inserting = false;
    if (!native) input.setRangeText(plain, from, to, 'end');
    if (caret >= 0) input.setSelectionRange(from + caret, from + caret);
    if (!native) changed();
    // inside the quotes of an attribute just added, its values: config-ref="|"
    if (caret >= 0) suggest();
  }
  let inserting = false;
  function take() {
    const it = list.items[list.active];
    const { from } = list;
    list = null;
    showList();
    const at = input.selectionStart;
    if (at < from) return;   // the caret left the word (Home, a click): nothing taken
    const caret = it.insert.indexOf('|');
    insert(it.insert.replace('|', ''), from, at, caret);
  }

  function changed(forceHistory = false) {
    ghost = '';
    aiNote.hidden = true;
    recordHistory(forceHistory);
    paintSoon();
    opts.onInput(input.value);
    askLater();
  }

  async function requestAi(force = false) {
    clearTimeout(timer);
    asking?.abort();
    asking = null;
    thinking.hidden = true;
    if (!opts.ai) return;
    if (opts.ai.configured && !opts.ai.configured()) {
      if (force) opts.ai.configure?.(hintsSetupBtn || bar);
      return;
    }
    if (!force && !opts.ai.on()) return;
    const at = input.selectionStart;
    const v = input.value;
    const lineEnd = v.indexOf('\n', at);
    const lineStart = v.lastIndexOf('\n', at - 1) + 1;
    const lineText = v.slice(lineStart, at).trim();
    if (at !== input.selectionEnd || v.length < 20 || (!force && (v.slice(at, lineEnd < 0 ? v.length : lineEnd).trim() || list || document.activeElement !== input || /^<\/(mule|flow|sub-flow)>$/.test(lineText)))) return;
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort('timeout'), 6000);
    asking = ctrl;
    askingAt = at;
    thinking.hidden = false;
    aiNote.hidden = true;
    let res = '';
    try { res = await opts.ai.suggest(v.slice(0, at), v.slice(at), ctrl.signal); } catch { res = ''; }
    clearTimeout(timeout);
    if (asking !== ctrl) return;
    asking = null;
    askingAt = -1;
    thinking.hidden = true;
    if (ctrl.signal.aborted && ctrl.signal.reason === 'timeout') {
      aiNote.hidden = false;
      aiNote.textContent = 'Hints timed out (Alt+\\ to retry)';
      aiNote.title = 'Hint request took longer than 6s';
      return;
    }
    if (res && typeof res === 'object' && res.error) {
      aiNote.hidden = false;
      aiNote.textContent = `Hints: ${res.error.slice(0, 80)}`;
      aiNote.title = res.error;
      return;
    }
    const text = typeof res === 'string' ? res : (res?.text || '');
    if (!text || input.value !== v || input.selectionStart !== at) return;
    ghost = text;
    ghostAt = at;
    paint();
  }

  function askLater() {
    clearTimeout(timer);
    asking?.abort();
    asking = null;
    thinking.hidden = true;
    if (!opts.ai?.on()) return;
    timer = setTimeout(() => requestAi(false), 250);
  }

  input.addEventListener('input', () => { changed(); if (!inserting) suggest(); });
  input.addEventListener('scroll', () => { sync(); if (list) showList(); }, { passive: true });
  input.addEventListener('click', () => { list = null; showList(); if (ghost) { ghost = ''; paint(); } });
  input.addEventListener('blur', () => { list = null; showList(); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;   // an input method's own Enter and arrows
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      return redo();
    }
    if ((e.altKey || e.ctrlKey) && (e.key === '\\' || e.code === 'Backslash')) { e.preventDefault(); return requestAi(true); }
    if (list) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        list.active = (list.active + (e.key === 'ArrowDown' ? 1 : -1) + list.items.length) % list.items.length;
        return showList();
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return take(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); list = null; return showList(); }
    }
    if (e.key === 'Tab' && !e.shiftKey && ghost && ghostAt === input.selectionStart) {
      e.preventDefault();
      const g = ghost;
      ghost = '';
      return insert(g);
    }
    if (e.key === 'Escape' && ghost) { e.preventDefault(); e.stopPropagation(); ghost = ''; return paint(); }
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); return indent(e.shiftKey); }
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      // the line's indentation, one more after an opening tag
      e.preventDefault();
      const at = input.selectionStart;
      const v = input.value;
      const line = v.slice(v.lastIndexOf('\n', at - 1) + 1, at);
      let ind = /^[ \t]*/.exec(line)[0];
      if (/<[\w:.-][^>]*[^/]>\s*$/.test(line) && !/<\/[^>]+>\s*$/.test(line)) ind += unit;
      return insert(`\n${ind}`);
    }
    if ((e.key === ' ' || e.code === 'Space') && (e.ctrlKey || e.altKey)) { e.preventDefault(); suggest(true); }   // Alt+Space too: Ctrl+Space is macOS's input switch
  });
  // the caret moved by keys or the mouse: a list or a ghost for where it was goes
  const moved = () => {
    if (document.activeElement !== input) return;
    const at = input.selectionStart;
    if (list && (at < list.from || at !== input.selectionEnd || /[\s<>"]/.test(input.value.slice(list.from, at)))) { list = null; showList(); }
    if (asking && at !== askingAt) { asking.abort(); asking = null; askingAt = -1; thinking.hidden = true; }
    if (ghost && at !== ghostAt) { ghost = ''; ghostAt = -1; paint(); }
  };
  document.addEventListener('selectionchange', moved);

  /** Tab on a selection of lines: each indented one more; Shift+Tab: one less. Without one, Tab is an indent. */
  function indent(out) {
    const v = input.value;
    const s0 = input.selectionStart;
    const s1 = input.selectionEnd;
    if (s0 === s1 && !out) return insert(unit);
    const from = v.lastIndexOf('\n', s0 - 1) + 1;
    const to = s1 > s0 && v[s1 - 1] === '\n' ? s1 - 1 : (v.indexOf('\n', s1) < 0 ? v.length : v.indexOf('\n', s1));
    const lines = v.slice(from, to).split('\n');
    const next = lines.map((l) => (out ? l.replace(new RegExp(`^(${unit === '\t' ? '\\t' : ` {1,${unit.length}}`}|\\t)`), '') : (l ? unit + l : l))).join('\n');
    insert(next, from, to);
    input.setSelectionRange(from, from + next.length);
  }
  aiBox?.addEventListener('change', () => { opts.ai.toggle(aiBox.checked); if (!aiBox.checked) { ghost = ''; paint(); asking?.abort(); thinking.hidden = true; } });
  paint();

  return {
    el,
    refreshHints,
    focus: () => input.focus(),
    value: () => input.value,
    setError(message) { error.hidden = !message; error.textContent = message || ''; },
    setState(text) { state.textContent = text; },
    /** The text as the store has it now (another feature changed the file): the caret stays where it can. */
    setText(text) {
      if (text === input.value) return;
      const at = Math.min(input.selectionStart, text.length);
      input.value = text;
      input.setSelectionRange(at, at);
      recordHistory(true);
      ghost = '';
      paint();
    },
    /** Gone: no request left running, no timer, no listener. */
    destroy() {
      clearTimeout(timer);
      asking?.abort();
      document.removeEventListener('selectionchange', moved);
    },
  };
}
