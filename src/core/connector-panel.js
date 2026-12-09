// The Mule Palette panel: Core Mule components (Routers, Scopes & Flows, Components & Transformers, Error Handling,
// Batch) plus every Exchange connector in the catalog, to drag onto the canvas (app.js takes the drop:
// src/core/connectors.js makes the edits). Closed until opened from the toolbar.

import { h } from './dom.js';
import { CORE_PALETTE, TEST_ONLY } from './connectors.js';

export const DRAG_TYPE = 'application/x-mfv-connector';

/**
 * catalog: {prefix: entry}; icons: {url(key), active, meta?, hasPackIcon?}; onClose();
 * getIconStatus?: () => { mode: 'local'|'default', hasHelper: boolean, studioCount?: number, m2Count?: number, error?: string };
 * onConfigureIcons?: (action: 'enable'|'default'|'setup') => void;
 * -> {el, refresh(used)}
 */
export function createConnectorPanel({ catalog, icons, onClose, getIconStatus, onConfigureIcons }) {
  // MUnit's modules are for tests (src/test), not for a flow
  const entries = Object.values(catalog).filter((e) => e.prefix && (e.operations?.length || e.sources?.length) && !TEST_ONLY.test(e.prefix))
    .sort((a, b) => a.name.localeCompare(b.name));
  let used = new Set();
  const open = new Set(['core-routers', 'core-components']);      // core essentials expanded by default
  const shut = new Set();      // collapsed while a search would show them open
  const search = h('input.mono', { type: 'text', placeholder: 'Find router, component, or connector', spellcheck: 'false', 'aria-label': 'Find router, component, or connector' });
  const iconBar = h('div.conn-icon-bar', { hidden: true });
  const list = h('div.conn-list');
  const wide = h('button.icon-btn', { title: 'Wider', 'aria-label': 'Wider', onclick: () => {
    el.classList.toggle('wide');
    el.parentElement?.classList.toggle('conn-wide', el.classList.contains('wide'));
    wide.title = el.classList.contains('wide') ? 'Narrower' : 'Wider';
  } }, '⇔');
  const el = h('aside.conn-panel', { 'aria-label': 'Mule Palette' },
    h('div.conn-head', h('strong', 'Mule Palette'), h('span.spacer'), wide,
      h('button.icon-btn', { title: 'Close', 'aria-label': 'Close', onclick: () => onClose() }, '×')),
    search,
    h('p.muted.conn-hint', 'Drag routers, components, or operations onto a step or flow; sources & flows onto the canvas.'),
    iconBar,
    list);

  function renderIconBar() {
    if (!getIconStatus) { iconBar.hidden = true; return; }
    const st = getIconStatus();
    iconBar.hidden = false;
    if (st.mode === 'local') {
      const parts = [];
      if (st.m2Count) parts.push(`${st.m2Count} from ~/.m2`);
      if (st.studioCount) parts.push(`${st.studioCount} Studio`);
      const summary = parts.length ? parts.join(' · ') : 'loaded';
      iconBar.replaceChildren(
        h('span.conn-icon-text',
          h('strong', 'Local icons: '), `${summary}. Connectors not in `, h('code', '~/.m2'), ' use default icons.'),
        onConfigureIcons ? h('button.link.conn-icon-btn', { type: 'button', onclick: () => onConfigureIcons('default') }, 'Use defaults') : null,
      );
    } else if (st.hasHelper) {
      iconBar.replaceChildren(
        h('span.conn-icon-text',
          st.error || 'Showing default icons. Connect to your local ',
          ...(st.error ? [] : [h('code', '~/.m2'), ' for real connector icons (missing ones keep defaults).'])),
        onConfigureIcons ? h('button.link.conn-icon-btn', { type: 'button', onclick: () => onConfigureIcons('enable') }, 'Load from ~/.m2') : null,
      );
    } else {
      iconBar.replaceChildren(
        h('span.conn-icon-text',
          'Showing default icons. Connect the local helper to read real connector icons from your ',
          h('code', '~/.m2'), ' (missing ones keep defaults).'),
        onConfigureIcons ? h('button.link.conn-icon-btn', { type: 'button', onclick: () => onConfigureIcons('setup') }, 'Setup helper →') : null,
      );
    }
  }

  const coreOp = (group, item) => {
    const canvasDrop = item.kind === 'source' || item.kind === 'top';
    const badge = item.kind === 'source' ? 'source' : item.kind === 'top' ? 'canvas' : item.kind === 'error' ? 'error' : null;
    const tip = item.kind === 'top' ? `<${item.tag}>: drop on the canvas to add at file root`
      : item.kind === 'source' ? `<${item.tag}>: drop on the canvas for a new flow`
      : item.kind === 'error' ? `<${item.tag}>: drop into an error handler or flow`
      : `<${item.tag}>: drop after a step, or on a flow`;
    return h('div.conn-op', {
      draggable: 'true',
      title: tip,
      ondragstart: (e) => {
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ core: true, group: group.id, op: item.id, kind: item.kind }));
        e.dataTransfer.setData('text/plain', `<${item.tag}/>`);
        e.dataTransfer.effectAllowed = 'copy';
        document.body.classList.add(canvasDrop ? 'dragging-source' : item.kind === 'error' ? 'dragging-error' : 'dragging-op');
      },
      ondragend: () => document.body.classList.remove('dragging-source', 'dragging-op', 'dragging-error'),
    }, h('img', { src: icons.url(item.icon), alt: '' }), h('span', item.label), badge ? h('span.chip', badge) : null);
  };

  const op = (entry, name, kind) => h('div.conn-op', {
    draggable: 'true',
    title: kind === 'source' ? `${entry.prefix}:${name}: drop on the canvas for a new flow` : `${entry.prefix}:${name}: drop after a step, or on a flow`,
    ondragstart: (e) => {
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ prefix: entry.prefix, op: name, kind }));
      e.dataTransfer.setData('text/plain', `<${entry.prefix}:${name}/>`);
      e.dataTransfer.effectAllowed = 'copy';
      document.body.classList.add(kind === 'source' ? 'dragging-source' : 'dragging-op');
    },
    ondragend: () => document.body.classList.remove('dragging-source', 'dragging-op'),
  }, h('img', { src: icons.url(`${entry.prefix}:${name}`), alt: '' }), h('span', name), kind === 'source' ? h('span.chip', 'source') : null);

  function render() {
    renderIconBar();
    // "http:request" as the drag text shows it: the connector, then its operation
    let q = search.value.trim().toLowerCase();
    let only = null;
    const colon = /^([\w.-]+):(.*)$/.exec(q);
    if (colon) { only = colon[1]; q = colon[2]; }
    const rows = [];
    // Core Mule Palette groups pinned at top
    for (const g of CORE_PALETTE) {
      const groupHit = !only && (!q || g.name.toLowerCase().includes(q) || 'core'.includes(q));
      const items = g.items.filter((it) => {
        if (only) {
          const p = it.prefix || 'core';
          return p === only && (!q || it.id.includes(q) || it.tag.toLowerCase().includes(q) || it.label.toLowerCase().includes(q));
        }
        return groupHit || it.label.toLowerCase().includes(q) || it.tag.toLowerCase().includes(q) || it.id.includes(q);
      });
      if (!items.length) continue;
      const expanded = open.has(g.id) || (!!(q || only) && !shut.has(g.id));
      rows.push(h(`div.conn-item${expanded ? '.open' : ''}`,
        h('button.conn-name', { 'aria-expanded': String(!!expanded), onclick: () => {
          if (expanded) { open.delete(g.id); shut.add(g.id); } else { open.add(g.id); shut.delete(g.id); }
          render();
        } },
          h('img', { src: icons.url(g.icon), alt: '' }), h('span', g.name), h('span.chip', 'core')),
        expanded ? h('div.conn-ops', items.map((it) => coreOp(g, it))) : null));
    }
    const shown = entries
      .map((e) => {
        if (only && e.prefix.toLowerCase() !== only) return { show: false };
        const hit = !q || (!only && (e.name.toLowerCase().includes(q) || e.prefix.toLowerCase().includes(q)));
        const ops = (e.operations || []).filter((o) => hit || o.includes(q));
        const srcs = (e.sources || []).filter((o) => hit || o.includes(q));
        return { e, ops, srcs, show: hit || ops.length || srcs.length };
      })
      .filter((x) => x.show)
      .sort((a, b) => (used.has(b.e.prefix) - used.has(a.e.prefix)) || a.e.name.localeCompare(b.e.name));
    const localActive = icons.active && icons.active !== 'builtin';
    for (const { e, ops, srcs } of shown.slice(0, 300)) {
      const expanded = open.has(e.prefix) || ((q || only) && (ops.length + srcs.length) <= 12 && !shut.has(e.prefix));
      const hasLocal = !localActive || !icons.hasPackIcon || icons.hasPackIcon(`${e.prefix}:config`);
      rows.push(h(`div.conn-item${expanded ? '.open' : ''}`,
        h('button.conn-name', {
          'aria-expanded': String(!!expanded),
          title: hasLocal ? `${e.name} (${e.prefix})` : `${e.name} (${e.prefix}) — not in your local ~/.m2, using default icon`,
          onclick: () => {
            if (expanded) { open.delete(e.prefix); shut.add(e.prefix); } else { open.add(e.prefix); shut.delete(e.prefix); }
            render();
          },
        },
          h('img', { src: icons.url(`${e.prefix}:config`), alt: '' }),
          h('span', e.name),
          used.has(e.prefix) ? h('span.chip', 'in use') : null,
          !hasLocal ? h('span.chip.chip-muted', 'default') : null),
        expanded ? h('div.conn-ops', srcs.map((s) => op(e, s, 'source')), ops.map((o) => op(e, o, 'operation'))) : null));
    }
    list.replaceChildren(...(rows.length ? rows : [h('p.muted.conn-empty', 'No palette item or connector matches.')]));
  }
  search.addEventListener('input', () => { shut.clear(); render(); });
  render();
  return {
    el,
    refresh(u) { used = u || new Set(); render(); },
    focus: () => search.focus(),
  };
}
