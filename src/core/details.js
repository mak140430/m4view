// Side panel: properties of a selected element, its DataWeave, and DataWeave modules
// with their dependency graph (imports, importers, transforms that use them).

import { h } from './dom.js';
import { scriptsOf, walkFlow } from './model.js';
import { sourceOf } from './xml.js';
import { dwImports, modulePath, dwPropertyRefs, dwLookups, highlightDataWeave, highlightXml } from './dataweave.js';
import { placeholderKeys } from './properties.js';
import { renderRunner } from './runner.js';
import { scriptSource } from './script-history.js';

const TRASH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

export const HIDDEN_ATTRS = /^(xmlns(:.*)?|xsi:schemaLocation|doc:id|doc:name)$/;

export const DELETABLE_KINDS = new Set(['processor', 'router', 'scope', 'flow-ref', 'source', 'error', 'flow', 'sub-flow', 'error-handler']);
export const MOVABLE_KINDS = new Set(['processor', 'router', 'scope', 'flow-ref']);

/**
 * ctx: {project, icons, env, onNavigate(flowName, selectId?), onSelect(item), openDwl(path), close(), scriptView?(code), engine?}
 * engine: a local DataWeave engine (see runner.js); scripts get a Run block when it is there.
 */
export function renderDetails(item, ctx) {
  const config = ctx.project.configFor(item.file);
  const isFlow = ['flow', 'sub-flow', 'error-handler'].includes(item.kind) && item.name !== undefined;
  const headCtx = {
    ...ctx,
    deleteThis: ctx.onDelete && DELETABLE_KINDS.has(item.kind) ? (e) => ctx.onDelete(item, e.currentTarget) : null,
    duplicateThis: ctx.onDuplicate && MOVABLE_KINDS.has(item.kind) ? (e) => ctx.onDuplicate(item, e.currentTarget) : null,
  };
  return h('div.details',
    header(ctx.icons.url(item.key), isFlow ? item.name : item.label, item.key, headCtx),
    item.kind === 'flow-ref' ? flowRefTarget(item, ctx) : null,
    attributes(item, ctx),
    item.routes ? routes(item, ctx) : null,
    item.key === 'apikit:router' ? apikitRoutes(item, ctx) : null,
    isFlow ? flowLinks(item, ctx) : null,
    !isFlow ? scriptSections(item, ctx) : null,
    item.name && !isFlow ? configUsers(item, ctx) : null,
    config ? xmlSource(item.node, config.source) : null);
}

export function renderDwlDetails(path, ctx) {
  const d = ctx.project.dwl.get(path);
  const users = ctx.project.dwlUsers.get(path) || [];
  const importers = ctx.project.dwlImporters.get(path) || [];
  const fullPath = `src/main/resources/${path}`;
  return h('div.details',
    header(dwIcon(), path.split('/').pop(), path, ctx),
    d ? null : h('p.notice', 'This module is not in the project. It most likely comes from a dependency.'),
    d && ctx.onEditFile ? h('div.details-actions',
      h('button', { type: 'button', onclick: (e) => ctx.onEditFile(fullPath, e.currentTarget) }, 'Edit module')) : null,
    users.length ? section('Used in', h('ul.links', users.map((u) =>
      h('li', h('a', { onclick: () => ctx.onNavigate(u.flow.name, u.processor.id) }, u.processor.label),
        h('span.muted', ` ${u.label} · ${u.flow.name}`))))) : null,
    importers.length ? section('Imported by', h('ul.links', importers.map((p) =>
      h('li', h('a', { onclick: () => ctx.openDwl(p) }, p))))) : null,
    d && dependencies(d.code, ctx) ? section('Depends on', dependencies(d.code, ctx)) : null,
    d ? section('Script', ctx.scriptView ? ctx.scriptView(d.code) : [code(d.code), runnable(d.code) ? runner(d.code, `dwl:${path}`, ctx, users, { source: { path: fullPath } }) : null]) : null);
}

export function header(icon, title, subtitle, ctx) {
  return h('header.details-head',
    h('img', { src: icon, alt: '' }),
    h('div', h('h2', title), h('div.muted.mono', subtitle)),
    ctx.onAsk ? h('button.ask-step', { title: 'Ask Claude Code or Codex about this', onclick: ctx.onAsk }, 'Ask') : null,
    ctx.duplicateThis ? h('button.close.dup-step', { title: 'Duplicate step (⌘D / Ctrl+D)', 'aria-label': 'Duplicate', onclick: ctx.duplicateThis, html: COPY_ICON }) : null,
    ctx.deleteThis ? h('button.close.delete-step', { title: 'Delete: kept with your changes, pushed only when you push', 'aria-label': 'Delete', onclick: ctx.deleteThis, html: TRASH }) : null,
    ctx.toggleWide ? h('button.close.wide-toggle', { title: 'Full window (Esc to leave)', onclick: ctx.toggleWide }) : null,
    h('button.close', { title: 'Close', onclick: ctx.close }, '×'));
}

export const section = (title, ...body) => h('section.details-section', h('h3', title), body);
export const scriptSection = (label, ...body) => h('section.details-section', h('h3.script-label', label), body);

export function code(text, html = highlightDataWeave(text)) {
  return h('pre.code', h('code', { html }));
}

export function dwIcon() {
  return `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#00A1E0"/><text x="24" y="24" dy=".35em" text-anchor="middle" font-family="system-ui" font-weight="700" font-size="15" fill="#fff">DW</text></svg>')}`;
}

/**
 * A resolved property's value: secure:: ones are masked until clicked, and encrypted ones (no key given yet)
 * offer the key dialog.
 */
export function propertyValue(r, ctx, tag = 'span.mono.value') {
  if (r.locked) return h('a.secure-locked', { title: 'Encrypted: enter the key to see it', onclick: (e) => { e.stopPropagation(); ctx.askKey?.(); } }, '🔒 encrypted');
  if (!r.secure) return h(tag, r.value);
  const el = h(`${tag}.secure-masked`, { title: 'Decrypted with your key: click to show', onclick: (e) => {
    e.stopPropagation();
    const shown = el.classList.toggle('shown');
    el.textContent = shown ? r.value : '••••••••';
  } }, '••••••••');
  return el;
}

function resolved(value, ctx) {
  const keys = placeholderKeys(value);
  if (!keys.length) return null;
  return h('div.resolved', keys.map((k) => {
    const r = ctx.project.resolveProperty(k, ctx.env);
    return h('div', { title: r ? `${r.file}:${r.line}` : 'Not found in the project (set at deploy time?)' },
      h('span.mono', k), ' = ', r ? propertyValue(r, ctx) : h('span.muted', 'not set in the project'));
  }));
}

const LOG_LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR'];
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function elementSchema(item, ctx) {
  const map = ctx.schemas;
  if (!map || !item) return null;
  if (item.key && map[item.key]) return map[item.key];
  const local = item.node?.local;
  const prefix = item.node?.prefix;
  if (prefix && local && map[`${prefix}:${local}`]) return map[`${prefix}:${local}`];
  if (local && map[`core:${local}`]) return map[`core:${local}`];
  return null;
}

const isDynamicExpr = (v) => typeof v === 'string' && (/^\s*#\[/.test(v) || /\$\{/.test(v));

function attrInput(item, k, v, meta, ctx) {
  const commit = (nextVal) => {
    if (nextVal === (v ?? '')) return;
    ctx.onEditAttrs(item, { [k]: nextVal });
  };
  const enumVals = meta?.enum?.length
    ? meta.enum
    : (k === 'level' && item.node?.local === 'logger' ? LOG_LEVELS : null);
  const isBool = meta?.type === 'bool' && !enumVals;

  // Render clean <select> for schema enums & booleans (unless current value is a DataWeave/property expression)
  if ((enumVals || isBool) && !isDynamicExpr(v)) {
    const opts = isBool ? ['true', 'false'] : enumVals;
    const cur = v ?? '';
    const hasCur = !cur || opts.includes(cur);
    if (hasCur) {
      const sel = h('select.prop-input.mono', { 'aria-label': k, onchange: () => commit(sel.value || null) },
        !meta?.req ? h('option', { value: '', selected: !cur }, meta?.def ? `(default: ${meta.def})` : '—') : null,
        opts.map((opt) => h('option', { value: opt, selected: opt === cur }, opt)));
      return sel;
    }
  }

  let choices = null;
  if (k === 'name' && item.kind === 'flow-ref') choices = [...ctx.project.flows.keys()].sort();
  else if (k === 'config-ref') choices = [...ctx.project.globals.keys()].sort();
  else if (k === 'method' && /http/i.test(item.key || '')) choices = HTTP_METHODS;
  else if (enumVals) choices = enumVals;
  else if (isBool) choices = ['true', 'false'];

  const listId = choices?.length ? `prop-dl-${Math.random().toString(36).slice(2, 8)}` : null;
  const placeholder = meta?.req && !v ? 'required' : (meta?.def ? `default: ${meta.def}` : '');
  const inp = h(`input.prop-input.mono${meta?.req && !v ? '.prop-missing' : ''}`, {
    type: 'text',
    value: v ?? '',
    placeholder,
    list: listId || undefined,
    'aria-label': k,
    spellcheck: 'false',
    autocomplete: 'off',
    onchange: () => commit(inp.value),
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } },
  });
  return listId ? [inp, h('datalist', { id: listId }, choices.map((c) => h('option', { value: c })))] : inp;
}

function attributes(item, ctx) {
  const node = item.node;
  const isFlow = ['flow', 'sub-flow', 'error-handler'].includes(item.kind) && item.name !== undefined;
  const editable = Boolean(ctx.onEditAttrs && node && item.file);
  const schema = elementSchema(item, ctx);
  const schemaAttrs = schema?.attrs || null;
  const rows = Object.entries(node.attrs).filter(([k]) => !HIDDEN_ATTRS.test(k));
  if (!rows.length && !editable) return null;
  if (!editable) {
    return section('Properties', h('table.props', rows.map(([k, v]) => {
      let value = h('span.mono', v);
      if (k === 'config-ref' && ctx.project.globals.has(v)) {
        value = h('a.mono', { onclick: () => ctx.onSelect(ctx.project.globals.get(v)) }, v);
      }
      const desc = schemaAttrs?.[k]?.desc || '';
      return h('tr', h('th', { title: desc || undefined }, k), h('td', value, resolved(v, ctx)));
    })));
  }

  // Build ordered display rows: doc:name first, then any missing REQUIRED schema attrs, then existing attrs
  const presentKeys = new Set(rows.map(([k]) => k));
  const displayRows = [];
  if (!isFlow) displayRows.push(['doc:name', node.attrs['doc:name'] ?? '', { desc: 'Display name on the Mule canvas' }, true]);
  if (schemaAttrs) {
    for (const [sk, sm] of Object.entries(schemaAttrs)) {
      if (sm.req && !presentKeys.has(sk) && !HIDDEN_ATTRS.test(sk)) {
        displayRows.push([sk, '', sm, false]);
      }
    }
  }
  for (const [k, v] of rows) {
    displayRows.push([k, v, schemaAttrs?.[k] || null, true]);
  }

  // Remaining valid schema attributes not yet present on this element (for "+ Add" picker & quick chips)
  const remainingAttrs = schemaAttrs
    ? Object.entries(schemaAttrs).filter(([sk]) => !presentKeys.has(sk) && !schemaAttrs[sk].req && !HIDDEN_ATTRS.test(sk))
    : [];

  const addListId = remainingAttrs.length ? `prop-add-dl-${Math.random().toString(36).slice(2, 8)}` : null;
  const addKey = h('input.prop-input.mono.prop-add-key', {
    type: 'text',
    list: addListId || undefined,
    placeholder: remainingAttrs.length ? `attr (${remainingAttrs.length} available)` : 'attr name',
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': 'New attribute name',
  });
  const addVal = h('input.prop-input.mono.prop-add-val', { type: 'text', placeholder: 'value', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'New attribute value' });
  const doAdd = () => {
    const k = addKey.value.trim();
    if (!k) { addKey.focus(); return; }
    const defVal = addVal.value || schemaAttrs?.[k]?.def || '';
    ctx.onEditAttrs(item, { [k]: defVal });
  };
  addKey.onchange = () => {
    const sm = schemaAttrs?.[addKey.value.trim()];
    if (sm?.def && !addVal.value) addVal.placeholder = `default: ${sm.def}`;
  };
  addVal.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } };

  const quickChips = remainingAttrs.length
    ? h('div.prop-quick-chips',
      h('span.muted', 'Schema attrs: '),
      ...remainingAttrs.slice(0, 8).map(([sk, sm]) => h('button.prop-chip.mono', {
        type: 'button',
        title: sm.desc || `Add ${sk}`,
        onclick: () => ctx.onEditAttrs(item, { [sk]: sm.def ?? (sm.type === 'bool' ? 'false' : (sm.enum?.[0] || '')) }),
      }, `+ ${sk}`)))
    : null;

  return section('Properties',
    h('table.props.props-edit', displayRows.map(([k, v, meta, isPresent]) => {
      const jump = k === 'config-ref' && ctx.project.globals.has(v)
        ? h('a.prop-jump', { title: `Open ${v}`, onclick: () => ctx.onSelect(ctx.project.globals.get(v)) }, '↗')
        : null;
      const canRemove = isPresent && k !== 'name' && k !== 'doc:name' && !meta?.req;
      const del = canRemove
        ? h('button.prop-del', { type: 'button', title: `Remove ${k}`, 'aria-label': `Remove ${k}`, onclick: () => ctx.onEditAttrs(item, { [k]: null }) }, '×')
        : null;
      const unknown = Boolean(schemaAttrs && isPresent && !meta && k !== 'doc:name' && !k.startsWith('doc:') && !k.startsWith('xsi:'));
      const thTitle = unknown
        ? `Not in Mule 4 schema for ${item.key}`
        : (meta?.desc || '');
      return h('tr',
        h('th', { title: thTitle || undefined },
          k,
          meta?.req ? h('span.prop-req', { title: 'Required by Mule 4 schema' }, '*') : null,
          unknown ? h('span.prop-warn', { title: thTitle }, ' ⚠') : null),
        h('td', h('div.prop-edit-row', attrInput(item, k, v, meta, ctx), jump, del), resolved(v, ctx)));
    })),
    quickChips,
    h('div.prop-add-row',
      addKey,
      addListId ? h('datalist', { id: addListId }, remainingAttrs.map(([sk, sm]) => h('option', { value: sk }, sm.desc ? `${sk} — ${sm.desc}` : sk))) : null,
      addVal,
      h('button.prop-add-btn', { type: 'button', onclick: doAdd }, '+ Add')));
}

function flowRefTarget(p, ctx) {
  if (p.dynamic) return h('p.notice', 'The target is computed at runtime.');
  if (!ctx.project.flows.has(p.target)) return h('p.notice', `${p.target} is defined outside this project (a dependency).`);
  return h('p', h('a.button', { onclick: () => ctx.onNavigate(p.target) }, `Go to ${p.target}`));
}

function routes(p, ctx) {
  return section('Routes', h('table.props', p.routes.map((r) => {
    if (ctx.onEditAttrs && r.node && r.node.local === 'when') {
      const inp = h('input.prop-input.mono', {
        type: 'text',
        value: r.expr ?? '',
        'aria-label': `${r.label} expression`,
        spellcheck: 'false',
        onchange: () => { if (inp.value !== (r.expr ?? '')) ctx.onEditAttrs({ ...p, node: r.node, label: r.label }, { expression: inp.value }); },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } },
      });
      return h('tr', h('th', r.label), h('td', inp));
    }
    return h('tr', h('th', r.label), h('td', r.expr ? h('span.mono', r.expr) : h('span.muted', '—')));
  })));
}

function apikitRoutes(p, ctx) {
  const targets = ctx.project.apikitTargets(p.node.attrs['config-ref']);
  if (!targets.length) return null;
  return section('Routes to', h('table.props', targets.map((t) => h('tr',
    h('th.mono', t.label),
    h('td', ctx.project.flows.has(t.flow) ? h('a', { onclick: () => ctx.onNavigate(t.flow) }, t.flow) : h('span.muted', t.flow))))));
}

function flowLinks(flow, ctx) {
  const callers = ctx.project.callers.get(flow.name) || [];
  const calls = [];
  walkFlow(flow, (p) => { if (p.kind === 'flow-ref') calls.push(p); });
  return [
    ctx.onTrace || ctx.onImage || ctx.onTest ? h('div.details-actions',
      ctx.onTrace && flow.kind !== 'error-handler' ? h('button', { title: 'Every step as it runs, into the flows it calls, with the variables each sets and reads', onclick: () => ctx.onTrace(flow.name) }, 'Trace') : null,
      ctx.onTest && flow.kind !== 'error-handler' ? h('button.write-test', { title: 'A starting MUnit test: its calls to other systems mocked, kept with your changes', onclick: (e) => ctx.onTest(flow, e.currentTarget) }, 'MUnit test') : null,
      ctx.onImage ? h('div.seg.image-actions', { title: 'The flow as drawn here, as an image' },
        h('button', { onclick: (e) => ctx.onImage(flow, 'copy', e.currentTarget) }, 'Copy image'),
        h('button', { onclick: (e) => ctx.onImage(flow, 'png', e.currentTarget) }, 'PNG'),
        h('button', { onclick: (e) => ctx.onImage(flow, 'svg', e.currentTarget) }, 'SVG')) : null) : null,
    ctx.usedBy ? ctx.usedBy(flow.name) : null,
    callers.length ? section('Called by', h('ul.links', callers.map((c) =>
      h('li', h('a', { onclick: () => ctx.onNavigate(c.flow.name, c.processor?.id) }, c.flow.name),
        c.dynamic ? h('span.muted', ' via lookup()') : null)))) : null,
    calls.length ? section('Calls', h('ul.links', calls.map((c) => {
      const known = ctx.project.flows.has(c.target);
      return h('li', known && !c.dynamic
        ? h('a', { onclick: () => ctx.onNavigate(c.target) }, c.target)
        : h('span.muted', c.target, c.dynamic ? ' (dynamic)' : ' (external)'));
    }))) : null,
  ];
}

function scriptSections(p, ctx) {
  const sections = scriptsOf(p).map((s) => {
    const text = ctx.project.scriptCode(s);
    const path = s.resource?.replace(/^classpath:\/*/, '');
    const src = scriptSource(p, s);
    let inlineEdit = null;
    if (ctx.onSaveScript && text != null && src && !path) {
      const wrap = h('div.inline-dw-wrap');
      const openBtn = h('button.inline-dw-btn', { type: 'button' }, 'Edit inline');
      openBtn.onclick = () => {
        const ta = h('textarea.inline-dw-ta.mono', { rows: Math.min(16, Math.max(4, text.split('\n').length + 1)), spellcheck: 'false', 'aria-label': `Edit ${s.label}` }, text);
        const save = () => ctx.onSaveScript(p, src, ta.value);
        ta.onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } };
        wrap.replaceChildren(
          ta,
          h('div.inline-dw-actions',
            h('button.fh-btn-primary', { type: 'button', onclick: save }, 'Save script (⌘S)'),
            h('button.fh-btn-secondary', { type: 'button', onclick: () => wrap.replaceChildren(openBtn) }, 'Cancel')));
        ta.focus();
      };
      wrap.append(openBtn);
      inlineEdit = wrap;
    }
    return scriptSection(s.label,
      path ? h('p', h('a.mono', { onclick: () => ctx.openDwl(path) }, path)) : null,
      text == null
        ? h('p.notice', 'File not found in the project.')
        : [dependencies(text, ctx), inlineEdit, code(text), runner(text, `${p.file}:${p.id}:${s.label}`, ctx, [{ processor: p, flow: ctx.project.byId.get(p.id)?.flow }], { source: src })]);
  });
  if (p.key === 'ee:transform' && ctx.onAddTransformVar) {
    const nameInput = h('input.prop-input.mono', { type: 'text', placeholder: 'variableName', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'New transform variable name' });
    const doAdd = () => {
      const v = nameInput.value.trim();
      if (!v) { nameInput.focus(); return; }
      ctx.onAddTransformVar(p, v);
    };
    nameInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } };
    sections.push(section('Add Transform Target',
      h('div.prop-add-row', nameInput, h('button.prop-add-btn', { type: 'button', onclick: doAdd }, '+ Add variable'))));
  }
  return sections;
}

/** A module that only declares functions has no body to run. */
const runnable = (text) => /^\s*---\s*$/m.test(text) || !/^\s*%dw/m.test(text);
const runner = (text, key, ctx, sites, opts) => (ctx.engine || ctx.openPlayground ? renderRunner(text, key, ctx, sites.filter((s) => s.flow), opts) : null);

function dependencies(text, ctx) {
  const imports = dwImports(text);
  const props = dwPropertyRefs(text);
  const lookups = dwLookups(text);
  if (!imports.length && !props.length && !lookups.length) return null;
  return h('div.deps',
    imports.map((m) => {
      const path = modulePath(m);
      return path
        ? h('a.chip', { title: path, onclick: () => ctx.openDwl(path) }, `import ${m}`)
        : h('span.chip.muted', `import ${m}`);
    }),
    lookups.map((f) => ctx.project.flows.has(f)
      ? h('a.chip', { onclick: () => ctx.onNavigate(f) }, `lookup ${f}`)
      : h('span.chip.muted', `lookup ${f}`)),
    props.map((k) => {
      const r = ctx.project.resolveProperty(k, ctx.env);
      return h('span.chip', { title: r ? `${r.file}:${r.line}` : 'Not set in the project' },
        k, ' = ', r ? propertyValue(r, ctx, 'b') : h('i', 'unset'));
    }));
}

function configUsers(g, ctx) {
  const users = [];
  for (const { item, flow } of ctx.project.byId.values()) {
    if (item.node?.attrs?.['config-ref'] === g.name && item !== flow) users.push({ item, flow });
  }
  if (!users.length) return null;
  return section('Used by', h('ul.links', users.map((u) =>
    h('li', h('a', { onclick: () => ctx.onNavigate(u.flow.name, u.item.id) }, u.item.label), h('span.muted', ` · ${u.flow.name}`)))));
}

function xmlSource(node, src) {
  const text = sourceOf(node, src);
  const lines = text.split('\n');
  const gutter = lines.map((_, i) => node.line + i).join('\n');
  return h('details.details-section.source-view',
    h('summary', h('h3', `XML · line ${node.line}`)),
    h('div.code-with-gutter', h('pre.gutter', gutter), h('pre.code', h('code', { html: highlightXml(text) }))));
}
