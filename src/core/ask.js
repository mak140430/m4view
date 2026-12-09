// The Ask window: questions about the open project, answered by Claude Code or Codex (or both side by side) on this
// computer, through the local helper's server (tools/ai_runner.py). Nothing is cloned: the files that matter go with
// each question as the viewer already has them, at the version shown. A floating window: drag its title bar, pull
// any edge, maximize it to read, minimize it to a bar; in the side panel it is a sheet over the canvas.

import { h } from './dom.js';
import { renderMarkdown } from './markdown.js';
import { renderDiagram } from './diagram.js';
import { parseEdit, applyEdit, unifiedDiff, countChanges } from './edits.js';
import { pickFile, pickRepo } from './branch-picker.js';

/** True when a question asks about cross-repo/cross-app interactions, callers/callees, or multi-app architecture diagrams. */
export function wantsCrossRepoContext(question) {
  const q = String(question || '').trim();
  if (!q) return false;
  if (/\b(other|connected|related|sibling|neighbor|upstream|downstream|calling|caller|callers|across)\s+(apps?|applications?|repos?|repositories|services?|apis?|systems?)\b/i.test(q)) return true;
  if (/\b(which|what|how\s+do|find)\s+(apps?|applications?|repos?|repositories|services?|apis?)\s+(?:[\w-]+\s+)?(call|calls|talk|connect|depend|communicate|interact|reach|consume|invoke|trigger)\b/i.test(q)) return true;
  if (/\b(talk|talks|connect|connects|call|calls|communicate)\s+(to|with)\s+each\s+other\b/i.test(q)) return true;
  if (/\bwho\s+(calls|consumes|invokes|triggers)\b/i.test(q)) return true;
  if (/\b(service\s+map|architecture\s+diagram|system\s+diagram|integration\s+diagram|landscape\s+diagram|end-to-end|e2e)\b/i.test(q)) return true;
  if (/\b(mermaid|sequence\s+diagram|diagram|flowchart)\b/i.test(q)
      && /\b(apps?|applications?|repos?|repositories|services?|apis?|systems?|architecture|integration|upstream|downstream|callers?|callees?)\b/i.test(q)) return true;
  return false;
}

export const INSTALL = {
  gemini: {
    name: 'Gemini CLI',
    account: 'Google / Gemini',
    steps: [['Node.js', 'npm install -g @google/gemini-cli'], ['macOS (Homebrew)', 'brew install gemini-cli']],
    signIn: 'gemini',
    docs: 'https://github.com/google-gemini/gemini-cli',
  },
  agy: {
    name: 'Antigravity',
    account: 'Google / Antigravity',
    steps: [['Antigravity CLI', 'agy install']],
    signIn: 'agy',
    docs: 'https://antigravity.google/docs/getting-started',
  },
  claude: {
    name: 'Claude Code',
    account: 'Claude',
    steps: [['macOS, Linux', 'curl -fsSL https://claude.ai/install.sh | bash'], ['Windows (PowerShell)', 'irm https://claude.ai/install.ps1 | iex']],
    signIn: 'claude',
    docs: 'https://code.claude.com/docs/en/setup',
  },
  codex: {
    name: 'Codex',
    account: 'ChatGPT',
    steps: [['Node.js', 'npm install -g @openai/codex'], ['macOS', 'brew install --cask codex']],
    signIn: 'codex',
    docs: 'https://github.com/openai/codex',
    note: 'The ChatGPT desktop app and the Codex extension for VS Code already include it.',
  },
  copilot: {
    name: 'GitHub Copilot',
    account: 'GitHub Copilot',
    steps: [['Node.js', 'npm install -g @github/copilot'], ['macOS (Homebrew)', 'brew install copilot-cli']],
    signIn: 'copilot',
    docs: 'https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli',
  },
  opencode: {
    name: 'OpenCode',
    account: 'configured LLM',
    steps: [['macOS (Homebrew)', 'brew install opencode'], ['Node.js', 'npm install -g opencode-ai']],
    signIn: 'opencode auth login',
    docs: 'https://opencode.ai/docs',
  },
};

export const MAX_CONCURRENT_MODELS = 2;

const AUTO_BUDGET = 200_000;   // characters of files picked automatically (about 50k tokens)
const FILE_MAX = 300_000;      // one attached file
const MIN_W = 320;
const MIN_H = 260;
const LOCAL = '\u0000local';

/** A short fingerprint of a text (FNV-1a), to tell whether files changed. */
function hashOf(text) {
  let x = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), 0x01000193);
  return (x >>> 0).toString(36);
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
const prettyModel = (m = '') => {
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(m);
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ''}`;
  const g = /^gemini-([\d.]+)-([a-z]+)(?:-(lite|preview))?/i.exec(m);
  if (g) return `Gemini ${g[1]} ${g[2][0].toUpperCase()}${g[2].slice(1)}${g[3] === 'lite' ? ' Lite' : ''}`;
  return m.replace(/\[.*\]$/, '').replace(/^gpt/i, 'GPT');
};
const ICON = (d) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
};
const ICONS = {
  clean: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  min: 'M5 12h14',
  max: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  restore: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  close: 'M6 6l12 12M18 6 6 18',
};

/**
 * ctx: {
 *   server(refresh): Promise<{base, token} | null>   the helper's server (refresh: it stopped, ask the helper again)
 *   context(): {label, paths} | null                   what the screen shows, and the files that explain it, nearest first
 *   changes(): edits.js createChanges() store | null    where "Add to changes" puts an answer's edit (null: the branch
 *                                                       shown is a stable one and no feature branch is picked yet)
 *   chooseBranch(anchor): Promise<store | null>         asks which feature branch takes changes (an existing or new one)
 *   baseText(store, path), viewText(path): Promise<text | null>   the file on that store's branch / the branch shown
 *   viewBranch(): name of the branch shown
 *   openChanges()                                       shows the changes kept so far
 *   read(path): Promise<string | null>                 a file at the version shown
 *   paths(): string[]                                  every file of the project
 *   project(): {key, name, branch}
 *   resolveRef(text): {path, line} | null              orders.xml:12 -> the file it names
 *   openRef({path, line})
 *   setupUrl: string | null                            where the helper is installed from
 *   prefs: {get, set}
 *   onToggle(open)
 * }
 */
export function createAsk(ctx) {
  const { prefs } = ctx;
  let status = null;          // {providers} once the server answered; {problem: 'helper' | 'old' | message}
  let chat = null;            // {id, turns: [{q, label, answers: {provider: {text, model, ms, error, stopped}}}]}
  let chatKey = null;
  let extras = [];            // [{path, text?}] added by hand
  let tagged = [];            // the owner's other repositories tagged (@name): their files go too
  let includeConnected = false; // + Connected repos toggled on: sends cross-repo service-map.md + neighbor flows
  let repoNames = null;       // Promise<[name]> of the owner's repositories, listed once
  let autoOff = false;
  const running = new Map();  // provider -> AbortController
  const views = new WeakMap(); // answer -> {md, foot}
  let mode = prefs.get('ask.mode') || 'normal';
  if (mode === 'min') mode = 'normal';
  let geo = null;
  try { geo = JSON.parse(prefs.get('ask.geo') || 'null'); } catch { /* none */ }
  const narrow = window.matchMedia('(max-width: 700px)');

  // ---------------------------------------------------------------- the window

  // who answers: each assistant ticked, with its own model (both ticked: answers side by side)
  const picks = h('div.ask-picks');
  let installFor = '';   // an assistant not installed, whose setup is shown
  const effortSel = h('select.ask-effort', { title: 'How much it thinks before answering: higher is slower, for harder questions' },
    [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']].map(([v, t]) => h('option', { value: v }, t)));
  effortSel.value = prefs.get('ask.effort') || 'low';
  const effort = () => effortSel.value;
  const dot = h('span.ask-dot', { hidden: true });
  const btn = (icon, title, onclick) => h('button.icon-btn.ask-btn', { title, onclick: (e) => { e.stopPropagation(); onclick(); } }, ICON(ICONS[icon]));
  const maxBtn = btn('max', 'Maximize', () => setMode(mode === 'max' ? 'normal' : 'max'));
  const head = h('div.ask-head',
    h('strong.ask-title', 'Ask'), dot, picks, effortSel, h('span.spacer'),
    btn('clean', 'Clean session: forget this conversation and start over', newChat), btn('min', 'Minimize', () => setMode('min')), maxBtn, btn('close', 'Close', close));
  const log = h('div.ask-log');
  const chips = h('div.ask-chips');
  const taskHint = h('div.ask-task-hint', { hidden: true });
  const input = h('textarea.ask-input', { rows: 1, placeholder: 'Ask a question, or describe a change', spellcheck: 'true' });
  const sendBtn = h('button.ask-send', { type: 'submit', title: 'Send (Enter)' }, 'Send');
  const form = h('form.ask-form', { onsubmit: (e) => { e.preventDefault(); if (running.size) stop(); else send(input.value); } }, input, sendBtn);
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { attach([...fileInput.files]); fileInput.value = ''; } });
  const edges = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => h(`div.ask-edge.ask-edge-${d}`, { onpointerdown: (e) => resize(e, d) }));
  const el = h('div.ask', { hidden: true, role: 'dialog', 'aria-label': 'Ask' }, head, log, h('div.ask-foot', chips, taskHint, form), fileInput, edges);
  document.body.append(el);

  head.addEventListener('pointerdown', drag);
  head.addEventListener('dblclick', (e) => { if (!e.target.closest('button, select, label')) setMode(mode === 'max' ? 'normal' : 'max'); });
  head.addEventListener('click', (e) => { if (mode === 'min' && !e.target.closest('button, select, label')) setMode('normal'); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!running.size) send(input.value); }
    if (e.key === 'Escape') { e.stopPropagation(); if (running.size) stop(); else close(); }
  });
  input.addEventListener('input', (e) => {
    grow();
    paintTaskHint();
    if (input.value.trim().length >= 8) prime();
    // "@" at the start or after a space: pick one of the owner's repositories to tag
    const at = input.selectionStart;
    if (ctx.repos && e.inputType === 'insertText' && e.data === '@' && (at === 1 || /\s/.test(input.value[at - 2]))) tagRepo(at);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });
  el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); el.classList.add('dropping'); } });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('dropping'); });
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('dropping'); attach([...e.dataTransfer.files]); });
  effortSel.onchange = () => { prefs.set('ask.effort', effort()); warm(); render(); };
  window.addEventListener('resize', place);
  narrow.addEventListener('change', place);

  function grow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }

  // ---------------------------------------------------------------- size and place

  const bars = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bars')) || 48;

  function clampGeo(g) {
    const top = bars() + 8;
    const w = Math.max(MIN_W, Math.min(g.w, window.innerWidth - 16));
    const hgt = Math.max(MIN_H, Math.min(g.h, window.innerHeight - top - 8));
    return { w, h: hgt, x: Math.max(8, Math.min(g.x, window.innerWidth - w - 8)), y: Math.max(top, Math.min(g.y, window.innerHeight - hgt - 8)) };
  }

  function defaultGeo() {
    const w = Math.min(460, window.innerWidth - 32);
    const hgt = Math.min(640, window.innerHeight - bars() - 32);
    return { w, h: hgt, x: window.innerWidth - w - 16, y: window.innerHeight - hgt - 16 };
  }

  function place() {
    el.dataset.mode = mode;
    el.classList.toggle('sheet', narrow.matches);
    maxBtn.replaceChildren(ICON(ICONS[mode === 'max' ? 'restore' : 'max']));
    maxBtn.title = mode === 'max' ? 'Restore' : 'Maximize';
    if (mode !== 'normal' || narrow.matches) {
      el.style.left = el.style.top = el.style.width = el.style.height = '';
      return;
    }
    geo = clampGeo(geo || defaultGeo());
    Object.assign(el.style, { left: `${geo.x}px`, top: `${geo.y}px`, width: `${geo.w}px`, height: `${geo.h}px` });
  }

  function setMode(m) {
    mode = m;
    if (m === 'min') clearTimeout(primeTimer);
    prefs.set('ask.mode', m === 'min' ? 'normal' : m);
    place();
    if (m !== 'min') { scrollDown(true); input.focus(); }
  }

  function drag(e) {
    if (e.button !== 0 || mode !== 'normal' || narrow.matches || e.target.closest('button, select, label, input, .ask-menu')) return;
    e.preventDefault();
    const start = { ...geo };
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev) => {
      geo = clampGeo({ ...start, x: start.x + ev.clientX - sx, y: start.y + ev.clientY - sy });
      place();
    };
    track(move);
  }

  function resize(e, dir) {
    if (e.button !== 0 || mode !== 'normal' || narrow.matches) return;
    e.preventDefault();
    e.stopPropagation();
    const start = { ...geo };
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      let { x, y, w, h: hgt } = start;
      if (dir.includes('e')) w = start.w + dx;
      if (dir.includes('s')) hgt = start.h + dy;
      if (dir.includes('w')) { w = Math.max(MIN_W, start.w - dx); x = start.x + start.w - w; }
      if (dir.includes('n')) { hgt = Math.max(MIN_H, start.h - dy); y = start.y + start.h - hgt; }
      geo = clampGeo({ x, y, w, h: hgt });
      place();
    };
    track(move);
  }

  function track(move) {
    document.body.classList.add('ask-moving');
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', () => {
      document.removeEventListener('pointermove', move);
      document.body.classList.remove('ask-moving');
      prefs.set('ask.geo', JSON.stringify(geo));
    }, { once: true });
  }

  // ---------------------------------------------------------------- the helper's server

  async function call(path, body, signal, retry = true) {
    const s = await ctx.server(!retry);
    if (!s) throw Object.assign(new Error('helper'), { problem: 'helper' });
    try {
      return await fetch(s.base + path, {
        method: body ? 'POST' : 'GET',
        headers: { ...(s.token ? { 'X-MFV-Token': s.token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (e) {
      // the server stopped (it does after 30 idle minutes): the helper starts another
      if (e.name === 'AbortError' || !retry) throw e;
      return call(path, body, signal, false);
    }
  }

  async function check() {
    try {
      const r = await call('/api/ai');
      status = r.status === 404 ? { problem: 'old' } : r.ok ? await r.json() : { problem: `The helper answered ${r.status}.` };
      if (Array.isArray(status?.defaults) && status.defaults.length) {
        prefs.set('ask.slots', JSON.stringify(status.defaults.slice(0, MAX_CONCURRENT_MODELS)));
      }
    } catch (e) {
      status = { problem: e.problem || 'helper' };
    }
    fillProviders();
  }

  const installed = () => (status?.providers || []).filter((p) => p.installed);

  const modelOf = (id) => prefs.get(`ask.model.${id}`) || '';

  // An alias (opus, or Default) is whichever model is latest: the exact one it answered with last, to name it by
  const isAlias = (model) => !/^(claude-|gpt-|o\d|gemini-)/i.test(model || '');
  function resolved(provider, model, exact) {
    if (!exact || !isAlias(model) || exact === model || exact === 'default') return;
    const key = `ask.resolved.${provider}.${model || 'default'}`;
    if (prefs.get(key) !== exact) { prefs.set(key, exact); fillProviders(); }
  }
  const modelName = (p, m) => {
    const exact = isAlias(m.id) && prefs.get(`ask.resolved.${p.id}.${m.id || 'default'}`);
    if (!exact) return m.name;
    return m.id ? `${prettyModel(exact)} (latest)` : `${m.name} (${prettyModel(exact)})`;
  };
  // custom model IDs added by the user, persisted per provider
  const extraOf = (id) => { try { return JSON.parse(prefs.get(`ask.models.${id}`) || '[]'); } catch { return []; } };
  const modelsOf = (p) => [...(p.models?.length ? p.models : [{ id: '', name: 'Default' }]),
    ...extraOf(p.id).filter((id) => !(p.models || []).some((m) => m.id === id)).map((id) => ({ id, name: prettyModel(id) }))];

  /** Reads and validates the active 1-or-2 model slots against currently installed CLIs (hard max: 2 concurrent). */
  function chosen() {
    const ready = installed();
    if (!ready.length) return [];
    const byId = new Map(ready.map((p) => [p.id, p]));
    let raw = null;
    try { raw = JSON.parse(prefs.get('ask.slots') || 'null'); } catch { raw = null; }
    const out = [];
    const seen = new Set();
    const pushSlot = (id, model) => {
      const p = byId.get(id);
      if (!p || out.length >= MAX_CONCURRENT_MODELS) return;
      const validModels = modelsOf(p);
      const resolvedModel = validModels.some((m) => m.id === (model ?? '')) ? (model ?? '') : (validModels[0]?.id || '');
      const key = `${id}::${resolvedModel}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ id, model: resolvedModel });
    };
    if (Array.isArray(raw) && raw.length) {
      for (const s of raw) if (s && typeof s.id === 'string') pushSlot(s.id, s.model || '');
    } else {
      // Migrate legacy per-provider ask.on.<id> / ask.model.<id> flags (capped at 2)
      for (const p of ready) {
        const v = prefs.get(`ask.on.${p.id}`);
        const legacyOn = v ? v === '1' : (prefs.get('ask.both') === '1' || prefs.get('ask.provider') === p.id);
        if (legacyOn) pushSlot(p.id, modelOf(p.id));
      }
    }
    if (!out.length) pushSlot(ready[0].id, modelOf(ready[0].id));
    return out;
  }

  function saveSlots(next) {
    const clean = [];
    const seen = new Set();
    for (const s of next) {
      const key = `${s.id}::${s.model || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push({ id: s.id, model: s.model || '' });
      prefs.set(`ask.model.${s.id}`, s.model || '');
      if (clean.length >= MAX_CONCURRENT_MODELS) break;
    }
    prefs.set('ask.slots', JSON.stringify(clean));
    call('/api/ai/defaults', { defaults: clean }).catch(() => {});
  }

  /**
   * Dropdown of every discovered AI CLI and its models, with a strict 2-model concurrency cap (Slot 1 = Primary,
   * Slot 2 = optional side-by-side comparison). Synced with the Setup page's Default AI Models card.
   */
  const pickBtn = h('button.ask-provider', { type: 'button', title: 'Who answers (up to 2 models at once): Slot 1 is primary; add a 2nd model to compare side by side' });
  const menu = h('div.ask-menu', { hidden: true, role: 'listbox', 'aria-multiselectable': 'true' });
  picks.append(pickBtn, menu);
  pickBtn.onclick = (e) => {
    e.stopPropagation();
    if (!menu.hidden) return closeMenu();
    const activeIds = new Set(chosen().map((s) => s.id));
    warm(installed().filter((p) => (p.models?.length || 0) < 2 && !activeIds.has(p.id)).map((p) => ({ id: p.id, model: '' })));
    menu.hidden = false;
    menu.querySelector('.ask-menu-row.on')?.scrollIntoView({ block: 'nearest' });
    setTimeout(() => document.addEventListener('pointerdown', away, true));
  };
  const away = (e) => { if (!picks.contains(e.target)) closeMenu(); };
  function closeMenu() { menu.hidden = true; document.removeEventListener('pointerdown', away, true); }
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); pickBtn.focus(); } });

  function toggle(p, model) {
    const cur = chosen();
    const exactIdx = cur.findIndex((s) => s.id === p.id && s.model === model);
    let next;
    if (exactIdx >= 0) {
      if (cur.length <= 1) return;   // keep at least 1 active model
      next = cur.filter((_, i) => i !== exactIdx);
    } else {
      const sameProviderCount = cur.filter((s) => s.id === p.id).length;
      const sameIdx = cur.findIndex((s) => s.id === p.id);
      if (sameProviderCount === 1 && sameIdx >= 0) {
        // Switch this CLI's selected model in place
        next = cur.map((s, i) => (i === sameIdx ? { id: p.id, model } : s));
      } else if (cur.length < MAX_CONCURRENT_MODELS) {
        next = [...cur, { id: p.id, model }];
      } else {
        // Hard 2-model cap: keep Primary (Slot 1) and replace Slot 2
        next = [cur[0], { id: p.id, model }];
      }
    }
    saveSlots(next);
    fillProviders();
    warm();
    render();
  }

  function fillProviders() {
    const list = status?.providers || [];
    const active = chosen();
    const slotIndex = (pid, mid) => active.findIndex((s) => s.id === pid && s.model === mid);
    const rows = [];
    if (list.length) {
      rows.push(h('div.ask-menu-cap',
        h('span', `Max ${MAX_CONCURRENT_MODELS} models at once`),
        ctx.setupUrl ? h('a', { href: ctx.setupUrl, target: '_blank', rel: 'noopener', onclick: () => closeMenu() }, 'Defaults') : null));
    }
    const installedList = list.filter((p) => p.installed);
    const missingList = list.filter((p) => !p.installed && INSTALL[p.id]);
    for (const p of installedList) {
      rows.push(h('div.ask-menu-group', `${p.name}${p.version && p.version !== 'running' ? ` · ${p.version}` : ''}`));
      for (const m of modelsOf(p)) {
        const idx = slotIndex(p.id, m.id);
        const on = idx >= 0;
        rows.push(h(`button.ask-menu-row${on ? '.on' : ''}`, { type: 'button', role: 'option', 'aria-selected': String(on), title: m.id || undefined, onclick: () => toggle(p, m.id) },
          h('input', { type: 'checkbox', checked: on, tabindex: -1, 'aria-hidden': 'true' }),
          h('span.ask-menu-label', `${p.name} · ${modelName(p, m)}`),
          on ? h('span.ask-slot-badge', `${idx + 1}`) : null));
      }
      if (p.id !== 'local') rows.push(otherModel(p));
    }
    if (missingList.length && !installedList.length) {
      for (const p of missingList) {
        rows.push(h('div.ask-menu-group', p.name));
        rows.push(h('button.ask-menu-row.ask-menu-add', { type: 'button', onclick: () => { closeMenu(); installFor = p.id; render(); } }, 'Not installed: how to add it'));
      }
    }
    menu.replaceChildren(...rows);
    const who = active.map(({ id, model }) => {
      const p = list.find((x) => x.id === id);
      const m = p ? (modelsOf(p).find((x) => x.id === model) || { id: model, name: prettyModel(model) || 'Default' }) : { id: model, name: 'Default' };
      return { p, name: p ? modelName(p, m) : m.name };
    });
    pickBtn.textContent = who.length > 1
      ? who.map((w) => (w.name === 'Default' ? w.p?.name : w.name)).join(' + ')
      : who.length ? `${who[0].p?.name || ''} · ${who[0].name}` : 'Choose who answers';
    pickBtn.setAttribute('aria-label', who.map((w) => `${w.p?.name || ''} ${w.name}`).join(' and ') || 'Choose who answers');
    picks.hidden = !list.length;
  }

  /** "Other model…": a custom model ID (e.g. gemini-3.5-flash, claude-opus-4-6), kept in the list and picked. */
  function otherModel(p) {
    const placeholder = p.id === 'gemini' ? 'Model ID, e.g. gemini-3.5-flash' : p.id === 'opencode' ? 'provider/model, e.g. google/gemini-3.5-flash' : 'Model ID, e.g. claude-sonnet-4-5';
    const row = h('button.ask-menu-row.ask-menu-add', { type: 'button' }, 'Other model…');
    row.onclick = () => {
      const input = h('input.ask-model-input.mono', { placeholder, spellcheck: 'false', 'aria-label': 'Model name' });
      input.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') return fillProviders();
        if (e.key !== 'Enter') return;
        const id = input.value.trim();
        if (!/^(?![-])[\w./:@\[\]-]{1,100}$/.test(id)) { input.setCustomValidity('Not a valid model ID'); input.reportValidity(); return; }
        prefs.set(`ask.models.${p.id}`, JSON.stringify([...new Set([...extraOf(p.id), id])]));
        toggle(p, id);
      };
      row.replaceWith(input);
      input.focus();
    };
    return row;
  }

  function warm(which = chosen()) {
    for (const { id, model } of which) {
      call('/api/ai/warm', { provider: id, chat: chat.id, model, effort: effort() }).then((r) => r.json()).then((r) => {
        const p = status?.providers?.find((x) => x.id === id);
        if (p && r.models && JSON.stringify(r.models) !== JSON.stringify(p.models)) { p.models = r.models; fillProviders(); }
      }).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- the conversation

  function load() {
    const { key } = ctx.project();
    if (chat && chatKey === key) return;
    chatKey = key;
    extras = [];
    tagged = [];
    includeConnected = false;
    repoNames = null;   // another project: another owner, maybe
    try { chat = JSON.parse(localStorage.getItem(`mfv.ask.${key}`) || 'null'); } catch { chat = null; }
    if (!chat?.id) chat = { id: randomId(), turns: [] };
  }

  function save() {
    const turns = chat.turns.slice(-30).map((t) => ({
      q: t.q, label: t.label, task: t.task,
      answers: Object.fromEntries(Object.entries(t.answers).map(([p, a]) => [p, { text: a.text, model: a.model, ms: a.ms, error: a.error, stopped: a.stopped, ...(a.collapsed ? { collapsed: true } : {}) }])),
    }));
    // kept in this browser until Clean session: the conversation goes on across flows, reloads and panels
    try { localStorage.setItem(`mfv.ask.${chatKey}`, JSON.stringify({ id: chat.id, turns })); } catch { /* full */ }
  }

  function newChat() {
    clearTimeout(primeTimer);
    stop();
    for (const p of installed()) call('/api/ai/stop', { provider: p.id, chat: chat.id, end: true }).catch(() => {});
    chat = { id: randomId(), turns: [] };
    save();
    render();
    warm();
    input.focus();
  }

  /** What the model sees: the files of what is open (nearest first, within a budget), then the ones added by hand and connected/tagged repos. */
  async function gather(crossFiles = []) {
    const files = [];
    let budget = AUTO_BUDGET;
    for (const path of autoOff ? [] : ctx.context()?.paths || []) {
      const text = await ctx.read(path);
      if (text == null || text.length > budget) continue;
      budget -= text.length;
      files.push({ path, text });
    }
    for (const x of [...crossFiles, ...extras]) {
      const text = x.text ?? await ctx.read(x.path);
      if (text != null && !files.some((f) => f.path === x.path)) files.push({ path: x.path, text: text.slice(0, FILE_MAX) });
    }
    if (tagged.length) {
      for (const f of await (ctx.repos?.files(tagged) ?? Promise.resolve([])).catch(() => [])) if (!files.some((x) => x.path === f.path)) files.push(f);
    }
    return files;
  }

  function contextLabel(extraLabel = '') {
    const parts = [];
    const auto = !autoOff && ctx.context();
    if (auto) parts.push(auto.label);
    if (extraLabel) parts.push(extraLabel);
    parts.push(...extras.map((x) => x.path.split('/').pop()), ...tagged.map((n) => `@${n}`));
    return parts.join(', ');
  }

  /** The conversation so far as one assistant answered it (a new chat process is told it). */
  function historyFor(id) {
    return chat.turns.filter((t) => !t.task).flatMap((t) => {
      const a = (t.answers[id] || Object.values(t.answers)[0]);
      return [{ role: 'user', text: t.q }, ...(a?.text ? [{ role: 'assistant', text: a.text }] : [])];
    });
  }

  // Only prime once the developer is actively composing a question (never while minimized or browsing): keeps first-token
  // latency low without burning billable turns on passive clicks and navigation.
  let primeTimer = 0;
  const primed = new Map();   // `${chat}|${provider}|${model}` -> the files last handed over
  function prime() {
    clearTimeout(primeTimer);
    if (el.hidden || mode === 'min' || running.size || !status?.providers || !chat) return;
    primeTimer = setTimeout(async () => {
      if (el.hidden || mode === 'min' || running.size || !status?.providers || !chat || input.value.trim().length < 8) return;
      const files = await gather();
      if (!files.length) return;
      const sig = files.map((f) => `${f.path}:${f.text.length}:${hashOf(f.text)}`).join('|');
      const { name, branch } = ctx.project();
      for (const { id, model } of chosen()) {
        const key = `${chat.id}|${id}|${model}|${effort()}`;
        if (primed.get(key) === sig) continue;
        primed.set(key, sig);
        call('/api/ai/prime', { provider: id, chat: chat.id, model, effort: effort(), files, history: historyFor(id), project: { name, branch } })
          .then((r) => r.json()).then((r) => { if (!r.ok) primed.delete(key); })
          .catch(() => primed.delete(key));
      }
    }, 600);
  }

  /** Under the question: it runs as a branch task, or it reads like one but will not, with words that do. */
  function paintTaskHint() {
    const r = ctx.branchTask?.hint(input.value);
    taskHint.hidden = !r;
    if (!r) return taskHint.replaceChildren();
    if (r.task) return taskHint.replaceChildren(h('span', r.label || 'Runs as a branch task'));
    const use = () => { input.value = r.example; grow(); paintTaskHint(); input.focus(); };
    taskHint.replaceChildren(h('span.muted', 'Goes to the assistant as a question. As a branch task: '),
      h('button.link.mono', { title: r.ready ? 'Use these words' : 'Use these words, then name the branch', onclick: use }, r.example));
  }

  let sending = false;   // from Enter to the answers starting: a second Enter meanwhile is not a second question

  /** fromInput: the text is the box's (cleared once sent). -> whether it was taken (a task, or a question sent). */
  async function send(raw, { asQuestion = false, fromInput = true } = {}) {
    const text = raw.trim();
    const who = chosen();
    if (!text || running.size || sending) return false;
    clearTimeout(primeTimer);
    const clear = () => { if (fromInput) { input.value = ''; grow(); paintTaskHint(); } };
    // a branch task ("create a branch from X, pull Y, ..."): run by the viewer, not answered by a model
    const task = !asQuestion && ctx.branchTask?.parse(text);
    if (task) {
      chat.turns.push({ q: text, task, answers: {} });
      clear();
      render();
      scrollDown(true);
      save();
      return true;
    }
    if (!who.length || status?.problem) {
      taskHint.hidden = false;
      taskHint.replaceChildren(h('span.muted', 'Questions need the local helper with an AI CLI (Gemini, Claude Code, Codex…). Branch tasks and chores work here without a model.'));
      return false;
    }
    sending = true;
    let turn;
    let body;
    const sameCli = who.length === 2 && who[0].id === who[1].id;
    const slotEntries = who.slice(0, MAX_CONCURRENT_MODELS).map((p, idx) => ({
      ...p,
      ansKey: sameCli ? `${p.id}:${p.model || 'default'}` : p.id,
      slotChatId: sameCli ? `${chat.id}-${idx}` : chat.id,
    }));
    try {
      await tagTyped(text);
      const wantCross = !extras.some((x) => x.path === 'service-map.md') && !!ctx.connectedRepos && (includeConnected || wantsCrossRepoContext(text));
      turn = {
        q: text,
        label: contextLabel(wantCross ? 'Inspecting connected repos…' : ''),
        answers: Object.fromEntries(slotEntries.map((s) => [s.ansKey, { text: '', streaming: true }])),
      };
      const history = historyFor(who[0].id);
      chat.turns.push(turn);
      clear();
      render();
      scrollDown(true);

      let crossFiles = [];
      let crossLabel = '';
      if (wantCross) {
        try {
          const cross = await ctx.connectedRepos((done, total) => {
            turn.label = contextLabel(`Inspecting repositories (${done}/${total})…`);
            const ctxNode = log.lastElementChild?.querySelector('.ask-q-ctx');
            if (ctxNode) ctxNode.textContent = turn.label;
          });
          if (cross?.files?.length) {
            crossFiles = cross.files;
            crossLabel = cross.label || 'Connected repos';
          }
        } catch { /* fall back gracefully to local repo files */ }
        turn.label = contextLabel(crossLabel);
        render();
      }

      const files = await gather(crossFiles);
      const { name, branch } = ctx.project();
      // where the developer is (the step selected): said to the model, not shown
      const note = !autoOff && ctx.context()?.note;
      body = { text: note ? `${note}\n\n${text}` : text, files, history, project: { name, branch } };
    } finally {
      sending = false;
    }
    await Promise.all(slotEntries.map((s) => answer(s.id, s.ansKey, s.slotChatId, turn.answers[s.ansKey], { ...body, model: s.model, effort: effort() })));
    save();
    return true;
  }

  async function answer(provider, runKey, slotChatId, a, body) {
    const ctrl = new AbortController();
    running.set(runKey, { ctrl, provider, chatId: slotChatId });
    busy();
    try {
      const r = await call('/api/ai/ask', { ...body, provider, chat: slotChatId }, ctrl.signal);
      if (r.status === 404) throw Object.assign(new Error('old'), { problem: 'old' });
      if (!r.ok) throw new Error(`The helper answered ${r.status}.`);
      await readEvents(r, (ev) => { event(a, ev); if (ev.type === 'start') resolved(provider, body.model, ev.model); });
      if (a.ms == null && !a.error) a.error = 'The answer stopped before it was complete.';
    } catch (e) {
      if (e.name === 'AbortError') a.stopped = true;
      else if (e.problem) { status = { problem: e.problem }; render(); }
      else a.error = e.message;
    } finally {
      a.streaming = false;
      running.delete(runKey);
      paint(a);
      busy();
    }
  }

  /** The helper's answer events, one JSON object a line, as they arrive. */
  async function readEvents(r, onEvent) {
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.trim()) onEvent(JSON.parse(line));
      }
    }
  }

  function fastModelFor(who) {
    if (who.id === 'claude') return 'haiku';
    if (who.id === 'gemini') return 'gemini-3.5-flash-lite';
    const p = status?.providers?.find((x) => x.id === who.id);
    const models = (p?.models || []).map((m) => m.id).filter(Boolean);
    const fast = models.find((id) => /flash-lite|codex.*mini|mini.*codex/i.test(id))
      || models.find((id) => /\b(flash|mini|haiku)\b|-mini|-flash/i.test(id));
    return fast || who.model;
  }

  /**
   * One question outside the conversation (a merge conflict, say), to the primary assistant (Slot 1),
   * with its model and effort. chatId: a chat of the caller's own. -> {text, model, provider, error}
   */
  /** fast: the quickest model of the assistant, least effort (inline suggestions); signal: to stop it. */
  async function run({ chat: chatId, text, files = [], fast = false, provider, model: modelOverride, signal }) {
    if (!status || status.problem) await check();
    const problems = { helper: 'Ask needs the helper (setup page).', old: 'Ask needs a newer helper (setup page).' };
    if (status?.problem) return { error: problems[status.problem] || status.problem };
    const picked = provider && installed().some((p) => p.id === provider)
      ? { id: provider, model: modelOverride ?? '' }
      : chosen()[0];
    if (!picked) return { error: 'Install an AI CLI (Gemini, Claude Code, Codex…) to get suggestions (see Setup).' };
    const out = { text: '', model: '', provider: providerName(picked.id) };
    try {
      const { name, branch } = ctx.project();
      const model = fast ? fastModelFor(picked) : picked.model;
      const r = await call('/api/ai/ask', { provider: picked.id, model, effort: fast ? 'low' : effort(), chat: chatId, text, files, history: [], project: { name, branch } }, signal);
      if (!r.ok) return { error: `The helper answered ${r.status}.` };
      await readEvents(r, (ev) => {
        if (ev.type === 'text') out.text += ev.text;
        else if (ev.type === 'start') out.model = prettyModel(ev.model) || out.model;
        else if (ev.type === 'error') out.error = ev.message;
      });
    } catch (e) {
      out.error = e.message;
    }
    return out;
  }

  function event(a, ev) {
    if (ev.type === 'start') a.model = ev.model;
    else if (ev.type === 'text') a.text += ev.text;
    else if (ev.type === 'done') a.ms = ev.ms;
    else if (ev.type === 'error') a.error = ev.message;
    schedule(a);
  }

  function stop() {
    for (const [, item] of running) {
      item.ctrl.abort();
      call('/api/ai/stop', { provider: item.provider, chat: item.chatId }).catch(() => {});
    }
  }

  function busy() {
    const on = running.size > 0;
    sendBtn.textContent = on ? 'Stop' : 'Send';
    sendBtn.title = on ? 'Stop (Esc)' : 'Send (Enter)';
    sendBtn.classList.toggle('stop', on);
    dot.hidden = !on;
  }

  // ---------------------------------------------------------------- drawing

  const pending = new Set();
  let frame = 0;
  function schedule(a) {
    pending.add(a);
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const stick = nearBottom();
      for (const x of pending) paint(x);
      pending.clear();
      if (stick) scrollDown();
    });
  }

  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  function scrollDown(force) {
    if (force || nearBottom()) log.scrollTop = log.scrollHeight;
  }

  const copy = (text) => navigator.clipboard?.writeText(text);
  const mdOpts = {
    ref: ctx.resolveRef,
    onRef: (r) => { if (mode === 'max') setMode('normal'); ctx.openRef(r); },
    copy,
    edit: (path, body, closed) => editCard(path, body, closed),
    diagram: renderDiagram,
  };

  // ---------------------------------------------------------------- an answer's change to a file

  /** An edit block: the change it makes to the branch's file (with the changes kept so far), and Add to changes. */
  function editCard(path, body, closed) {
    const head = h('div.ask-edit-head', h('span.ask-edit-path', { title: path }, path.split('/').pop()));
    const card = h('div.ask-edit', head);
    if (!closed) { head.append(h('span.muted', 'writing…')); return card; }
    if (!ctx.changes) { card.append(h('pre.code', h('code', body))); return card; }
    fillEdit(card, head, path, body);
    return card;
  }

  const editDiffCache = new Map();   // `${id}|${baseHash}` -> {r, add, del, lines}

  async function fillEdit(card, head, path, body) {
    const store = ctx.changes();   // null: a stable branch with no feature branch picked yet
    const id = hashOf(`${path}\n${body}`);
    const pairs = parseEdit(body);
    const away = store && store.branch !== ctx.viewBranch?.();
    // where the change goes, when that is not the branch on screen: click to pick another
    const target = () => (away ? h('button.ask-edit-branch', {
      title: `Changes go to ${store.branch}, not to ${ctx.viewBranch()}. Click to pick another branch.`,
      onclick: async (e) => { if (await ctx.chooseBranch(e.currentTarget)) paint(null); },
    }, `→ ${store.branch}`) : null);
    if (store?.applied(id)) {
      head.append(...[h('span.ask-edit-state', 'Added'), target(), h('span.spacer'), h('button', { onclick: () => ctx.openChanges() }, 'Changes')].filter(Boolean));
      return;
    }
    const kept = store?.textOf(path);
    const base = kept !== undefined ? kept : await (store ? ctx.baseText(store, path) : ctx.viewText(path));
    const cacheKey = `${id}|${base == null ? 'null' : `${base.length}:${hashOf(base)}`}`;
    let computed = editDiffCache.get(cacheKey);
    if (!computed) {
      const r = applyEdit(base, pairs);
      if (r.error) {
        computed = { r };
      } else {
        const lines = unifiedDiff(path, base, r.text, 2).split('\n').filter((l) => l && !/^(diff |--- |\+\+\+ |new file|deleted file|\\ )/.test(l));
        let add = 0;
        let del = 0;
        for (const l of lines) { if (l[0] === '+') add++; else if (l[0] === '-') del++; }
        computed = { r, add, del, lines };
      }
      if (editDiffCache.size >= 60) editDiffCache.delete(editDiffCache.keys().next().value);
      editDiffCache.set(cacheKey, computed);
    }
    const { r, add, del, lines } = computed;
    if (r.error) {
      head.append(...[h('span.ask-edit-error', r.error), target()].filter(Boolean));
      card.append(h('details', h('summary.muted', 'The change as written'), h('pre.code', h('code', body))));
      return;
    }
    const problem = h('span.ask-edit-error');
    const add_ = h('button.ask-edit-add', {
      title: store ? `Keep this change for ${store.branch} in this browser: see it on the canvas, then push it`
        : `${ctx.viewBranch?.() || 'This'} is a stable branch: pick or create the feature branch that takes changes`,
      onclick: async () => {
        const into = store || await ctx.chooseBranch(add_);
        if (!into) return;
        // the feature branch's own file, which may differ from the one on screen
        const own = into.textOf(path);
        const from = own !== undefined ? own : await ctx.baseText(into, path);
        const done = from === base ? r : applyEdit(from, pairs);
        if (done.error) { problem.textContent = `On ${into.branch}: ${done.error}`; return; }
        into.set(path, from, done.text, id);
        paint(null);
      },
    }, 'Add to changes');
    head.append(...[h('span.ask-edit-count', h('span.add', `+${add}`), ' ', h('span.del', `−${del}`)), target(), problem, h('span.spacer'), add_].filter(Boolean));
    card.append(h('pre.ask-edit-diff', lines.map((l) => h(`div${l[0] === '+' ? '.add' : l[0] === '-' ? '.del' : l[0] === '@' ? '.at' : ''}`, l[0] === '@' ? '⋯' : l))));
  }

  function paint(a) {
    if (a === null) return render();   // every answer: what was added changes how the edit cards read
    const v = views.get(a);
    if (!v) return;
    v.md.replaceChildren(...(a.text ? renderMarkdown(a.text, mdOpts) : a.streaming ? [h('span.ask-typing', h('i'), h('i'), h('i'))] : []));
    const notes = [];
    if (a.error) notes.push(h('div.ask-error', a.error));
    if (a.stopped) notes.push(h('span.muted', 'Stopped'));
    const meta = [prettyModel(a.model), a.ms != null ? `${(a.ms / 1000).toFixed(1)} s` : ''].filter(Boolean).join(' · ');
    v.foot.replaceChildren(...notes, h('span.muted', meta),
      ...(a.text && !a.streaming ? [h('button.ask-copy', { title: 'Copy the answer as Markdown', onclick: () => copy(a.text) }, 'Copy')] : []));
  }

  const providerName = (id) => (status?.providers || []).find((p) => p.id === id)?.name || INSTALL[id]?.name || id;

  function turnView(t) {
    if (t.task) {
      // asked as a question after all: the turn goes, and the model answers it
      const asQuestion = async () => {
        const i = chat.turns.indexOf(t);
        if (i < 0 || running.size || sending || !chosen().length) return;
        chat.turns.splice(i, 1);
        if (!await send(t.q, { asQuestion: true, fromInput: false })) { chat.turns.splice(i, 0, t); render(); }
      };
      return h('div.ask-turn',
        h('div.ask-q', h('div.ask-q-text', t.q)),
        ctx.branchTask?.view(t.task, asQuestion) || h('p.muted', 'Branch tasks need a branch view.'));
    }
    const ids = Object.keys(t.answers);
    const two = ids.length > 1;
    const anyCollapsed = two && ids.some((k) => t.answers[k]?.collapsed);
    return h('div.ask-turn',
      h('div.ask-q', h('div.ask-q-text', t.q), t.label ? h('div.ask-q-ctx', t.label) : null),
      h(`div.ask-answers${two ? '.two' : ''}${anyCollapsed ? '.has-collapsed' : ''}`, ids.map((key) => {
        const pid = key.split(':')[0];
        const sub = key.includes(':') ? key.slice(pid.length + 1) : '';
        const a = t.answers[key];
        const v = { md: h('div.md'), foot: h('div.ask-a-foot') };
        views.set(a, v);
        paint(a);
        const heading = sub ? `${providerName(pid)} · ${prettyModel(sub)}` : providerName(pid);
        const summary = a.collapsed
          ? (a.error ? `Error: ${a.error.slice(0, 72)}` : a.streaming ? 'Generating…' : `${prettyModel(a.model) || 'Collapsed'}`)
          : '';
        const rollBtn = two && h('button.ask-a-act', {
          type: 'button',
          title: a.collapsed ? 'Expand this answer' : 'Roll in this answer so the other uses full width',
          onclick: () => { a.collapsed = !a.collapsed; save(); render(); },
        }, a.collapsed ? '+' : '−');
        const closeBtn = two && h('button.ask-a-act', {
          type: 'button',
          title: 'Close this answer pane so the other uses full width',
          onclick: () => {
            const r = running.get(key);
            if (r) { r.ctrl.abort(); call('/api/ai/stop', { provider: r.provider, chat: r.chatId }).catch(() => {}); }
            delete t.answers[key];
            save();
            render();
          },
        }, '×');
        return h(`div.ask-a${a.collapsed ? '.collapsed' : ''}`,
          h('div.ask-a-who',
            h('span.ask-a-name', heading),
            summary ? h('span.ask-a-summary.muted', summary) : null,
            h('span.spacer'),
            rollBtn,
            closeBtn),
          v.md,
          v.foot);
      })));
  }

  function installView(id) {
    const x = INSTALL[id] || INSTALL.gemini;
    return h('div.ask-install',
      h('p', `${x.name} answers from this computer, with your own ${x.account || 'AI'} account. Install it:`),
      x.steps.map(([os, cmd]) => h('div.ask-cmd', h('span.muted', os), h('pre.code', h('code', cmd)))),
      h('p', 'Then run ', h('code', x.signIn), ' once in a terminal and sign in. ', x.note || '', ' ',
        h('a', { href: x.docs, target: '_blank', rel: 'noopener noreferrer' }, 'Instructions')),
      h('p.muted', 'Ask finds installed AI CLIs automatically the next time it opens.'));
  }

  function problemView() {
    const link = ctx.setupUrl && h('a', { href: ctx.setupUrl, target: '_blank', rel: 'noopener' }, 'Set up the helper');
    if (status.problem === 'helper') return h('div.ask-empty', h('p', 'Ask runs your local AI CLIs (Gemini, Claude Code, Codex, Antigravity…) through the local helper.'), link);
    if (status.problem === 'old') return h('div.ask-empty', h('p', 'Update the local helper to ask questions here.'), link);
    return h('div.ask-empty', h('p.ask-error', status.problem));
  }

  function emptyView() {
    const c = ctx.context();
    const flow = /^This flow: (.+)$/.exec(c?.label || '')?.[1];
    const step = /^This (step|configuration|script|file): /.exec(c?.label || '')?.[1];
    // a question or two, and a change: answers can be edits, added to changes and pushed from here
    const ideas = flow ? [`Explain ${flow} and how it works`, `What can fail in ${flow}, and where do the errors go?`, `Log the errors ${flow} can raise`]
      : step ? [`Explain this ${step} and what depends on it`, `Improve this ${step}`]
        : [
          'Explain what this application does',
          ...(ctx.connectedRepos ? ['Draw a Mermaid diagram of which repositories call each other around this app'] : ['Which systems does it call, and how?']),
        ];
    return h('div.ask-empty', ideas.map((q) => h('button.ask-idea', { onclick: () => send(q) }, q)));
  }

  function renderChips() {
    const c = ctx.context();
    const auto = c && h(`button.ask-chip.auto${autoOff ? '.off' : ''}`, {
      title: `${autoOff ? 'Not sent. Click to send' : 'Sent with each question. Click to leave out'}:\n${c.paths.join('\n')}`,
      onclick: () => { autoOff = !autoOff; renderChips(); },
    }, c.label, h('span.muted', ` · ${c.paths.length} ${c.paths.length === 1 ? 'file' : 'files'}`));
    const added = extras.map((x, i) => h('span.ask-chip', { title: x.path }, x.path.split('/').pop(),
      h('button.ask-chip-x', { title: 'Remove', onclick: () => { extras.splice(i, 1); renderChips(); } }, '×')));
    const add = h('button.ask-add', { title: 'Add a file to what is sent' }, '+ File');
    add.onclick = async () => {
      const picked = await pickFile(add, { paths: ctx.paths(), extra: [{ value: LOCAL, label: 'A file from this computer…' }] });
      if (picked === LOCAL) fileInput.click();
      else if (picked && !extras.some((x) => x.path === picked)) { extras.push({ path: picked }); renderChips(); }
    };
    const hasMapExtra = extras.some((x) => x.path === 'service-map.md');
    const connectedChip = ctx.connectedRepos && includeConnected && !hasMapExtra
      ? h('span.ask-chip.repo', { title: 'Scans sibling repositories and attaches the verified cross-repo service map + connected upstream/downstream flows' }, 'Connected repos',
        h('button.ask-chip-x', { title: 'Remove', onclick: () => { includeConnected = false; renderChips(); } }, '×'))
      : null;
    const repos = tagged.map((n, i) => h('span.ask-chip.repo', { title: `${n}: its flows, properties and pom go with each question, with how it and this app call each other` }, `@${n}`,
      h('button.ask-chip-x', { title: 'Remove', onclick: () => { tagged.splice(i, 1); renderChips(); } }, '×')));
    const addRepo = ctx.repos && h('button.ask-add', { title: 'Add another repository of this owner: its files go with each question', onclick: () => tagRepo(0) }, '+ Repo');
    const addConnected = ctx.connectedRepos && !includeConnected && !hasMapExtra
      ? h('button.ask-add', {
        title: 'Scan sibling repositories to discover upstream/downstream repo-to-repo calls and include their connected flows',
        onclick: () => { includeConnected = true; renderChips(); },
      }, '+ Connected repos')
      : null;
    chips.replaceChildren(...[auto, ...added, connectedChip, ...repos, add, addRepo, addConnected].filter(Boolean));
  }

  /**
   * Tag one of the owner's repositories. at: where the "@" just typed ends in the input (0: from the + Repo button);
   * the name picked takes its place there.
   */
  async function tagRepo(at) {
    repoNames ??= ctx.repos.names().catch((e) => { repoNames = null; throw e; });
    let names;
    try { names = await repoNames; } catch { return; }
    const self = ctx.project().name.toLowerCase();
    const picked = await pickRepo(at ? input : chips.querySelector('.ask-add:last-child') || input, { names: names.filter((n) => n.toLowerCase() !== self && !tagged.includes(n)) });
    if (at) {
      const text = picked ? `@${picked} ` : '@';
      input.value = input.value.slice(0, at - 1) + text + input.value.slice(at);
      input.setSelectionRange(at - 1 + text.length, at - 1 + text.length);
      grow();
    }
    input.focus();
    if (picked && !tagged.includes(picked)) { tagged.push(picked); renderChips(); }
  }
  /** @names typed in full (without the picker) that are the owner's repositories: tagged too. */
  async function tagTyped(text) {
    if (!ctx.repos || !/@[\w.-]/.test(text)) return;
    repoNames ??= ctx.repos.names().catch((e) => { repoNames = null; throw e; });
    const names = await repoNames.catch(() => []);
    const byName = new Map(names.map((n) => [n.toLowerCase(), n]));
    for (const m of text.matchAll(/(?:^|\s)@([\w.-]+)/g)) {
      const n = byName.get(m[1].toLowerCase().replace(/[.]+$/, ''));
      if (n && !tagged.includes(n) && n.toLowerCase() !== ctx.project().name.toLowerCase()) tagged.push(n);
    }
  }

  async function attach(files) {
    for (const f of files) {
      if (f.size > FILE_MAX * 2) continue;
      const text = await f.text();
      if (text.includes('\u0000')) continue;   // not text
      const path = `attached/${f.name}`;
      extras = extras.filter((x) => x.path !== path);
      extras.push({ path, text });
    }
    renderChips();
  }

  function render() {
    const want = chosen();
    const canAsk = !status?.problem && want.length > 0;
    const canTask = !!ctx.branchTask;
    const missing = !status?.problem && (installFor || (!want.length && (status?.providers?.[0]?.id || '')));
    installFor = '';
    log.replaceChildren(...(!status ? [h('div.ask-empty.muted', 'Starting…')]
      : [...chat.turns.map(turnView), ...(status.problem ? [problemView()]
        : missing ? [installView(missing)]
          : chat.turns.length ? [] : [emptyView()])]));
    // Keep Ask input enabled for model-free branch tasks and chores even when the helper or an AI CLI is unavailable.
    input.disabled = sendBtn.disabled = !canAsk && !canTask;
    input.placeholder = canAsk
      ? 'Ask a question, or describe a change'
      : 'Run a branch task or chore (e.g. create a branch from main named feature/…)';
    renderChips();
  }

  // ---------------------------------------------------------------- open, close

  async function open() {
    load();
    el.hidden = false;
    if (mode === 'min') mode = 'normal';
    place();
    ctx.onToggle?.(true);
    sessionStorage.setItem('mfv.ask.open', '1');
    render();
    input.focus();
    if (!status || status.problem) await check();
    render();
    scrollDown(true);
    warm();
  }

  function close() {
    clearTimeout(primeTimer);
    el.hidden = true;
    ctx.onToggle?.(false);
    sessionStorage.removeItem('mfv.ask.open');
  }

  return {
    /** Pre-warms a caller-owned ephemeral fast-model process (e.g. dwsuggest / xmlsuggest) so the first Tab completion is warm. */
    warmFast(chatId) {
      const w = chosen()[0];
      if (!w || !chatId) return;
      call('/api/ai/warm', { provider: w.id, chat: chatId, model: fastModelFor(w), effort: 'low' }).catch(() => {});
    },
    /** A chat of a caller's own (run()'s) is done with: its process on the helper ends now, not ten minutes later. */
    endChat(chatId, providerId = '') {
      const targets = providerId ? installed().filter((p) => p.id === providerId) : installed();
      for (const p of targets) call('/api/ai/stop', { provider: p.id, chat: chatId, end: true }).catch(() => {});
    },
    toggle: () => (el.hidden || mode === 'min' ? open() : close()),
    open,
    /** Ask about what is selected: the window opens (or comes back from a bar) ready to type. */
    about() {
      if (el.hidden) open();
      else { if (mode === 'min') setMode('normal'); this.refresh(); input.focus(); }
    },
    /** What is open changed (another flow, file or project). */
    refresh() {
      if (el.hidden) return;
      const before = chatKey;
      load();
      if (chatKey !== before) render();
      else if (!chat.turns.length && !status?.problem) render();
      else renderChips();
    },
    wasOpen: () => sessionStorage.getItem('mfv.ask.open') === '1',
    /** Ask about files from elsewhere (the service map's scenario): they replace the last such set, the question waits to be sent. */
    async withFiles(files, question) {
      if (el.hidden) await open();
      else if (mode === 'min') setMode('normal');
      extras = extras.filter((x) => !x.given).concat(files.map((f) => ({ ...f, given: true })));
      input.value = question;
      grow();
      renderChips();
      input.focus();
    },
    run,
    /** Installed providers & their models plus the active primary (Slot 1) selection, for inline model pickers (Playground, XML editor). */
    async listModels() {
      if (!status || status.problem) await check();
      return {
        providers: installed().map((p) => ({
          id: p.id,
          name: p.name,
          models: modelsOf(p).map((m) => ({ id: m.id, name: modelName(p, m) })),
        })),
        current: chosen()[0] || null,
        error: status?.problem || '',
      };
    },
    /** Updates Slot 1 (primary model) and syncs Ask, Playground, XML editor, and Setup defaults. */
    setPrimary(providerId, modelId = '') {
      if (!providerId) return;
      const cur = chosen();
      const second = cur.find((s) => !(s.id === providerId && (s.model || '') === (modelId || '')) && s !== cur[0]);
      saveSlots([{ id: providerId, model: modelId || '' }, ...(second ? [second] : [])]);
      fillProviders();
    },
    /** Who would answer run(): "Claude Code" or "Codex", or '' when neither can. */
    who: () => { const w = chosen()[0]; return w ? providerName(w.id) : ''; },
    providerId: () => chosen()[0]?.id || '',
    /** Asks the helper which assistants are installed, when not known yet (then who() can say). */
    async ready() { if (!status || status.problem) await check(); },
  };
}
