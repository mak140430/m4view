// Direct low-latency Ghost Hints engine (~150–650 ms) — completely separate from Ask / Refactor ⌘K CLIs.
// Stores per-provider API keys locally (chrome.storage.local / localStorage) so you can save Cerebras, Groq,
// Gemini AI Studio, Mistral Codestral, and Google Vertex AI keys side-by-side and switch between them in 1 click.

import { h } from './dom.js';

export const FAST_HINTS_STORAGE_KEY = 'mfv.fastHints';

export const HINT_PROVIDERS = [
  {
    id: 'groq',
    name: 'Groq',
    badge: 'Free · ~250 ms',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    signupUrl: 'https://console.groq.com/keys',
    signupSteps: '1. Sign in free with Google/GitHub (no credit card). 2. Click Create API Key. 3. Paste below and click Test.',
    defaultModel: 'qwen/qwen3.8-27b',
    models: ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
    kind: 'openai',
    corsFriendly: true,
  },
  {
    id: 'gemini',
    name: 'Gemini AI Studio',
    badge: 'Free · ~400 ms',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    signupUrl: 'https://aistudio.google.com/apikey',
    signupSteps: '1. Sign in with Google (free tier, no credit card). 2. Click Create API key. 3. Paste below and click Test.',
    defaultModel: 'gemini-2.5-flash-lite',
    models: ['gemini-2.5-flash-lite', 'gemini-2.5-flash'],
    kind: 'gemini',
    corsFriendly: true,
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    badge: '$5 credits · ~200 ms',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    signupUrl: 'https://cloud.cerebras.ai/',
    signupSteps: '1. Sign in with Google/GitHub. 2. Add a payment method to activate API access & claim $5 free credits. 3. Copy API key & paste below.',
    defaultModel: 'qwen-3.8-27b',
    models: ['qwen-3.8-27b', 'gpt-oss-120b'],
    kind: 'openai',
    corsFriendly: true,
  },
  {
    id: 'codestral',
    name: 'Mistral Codestral FIM',
    badge: 'Free · ~350 ms',
    url: 'https://codestral.mistral.ai/v1/fim/completions',
    signupUrl: 'https://console.mistral.ai/api-keys',
    signupSteps: '1. Sign in at Mistral Console (free tier). 2. Create a Codestral API key. 3. Paste below (uses local helper for CORS).',
    defaultModel: 'codestral-latest',
    models: ['codestral-latest'],
    kind: 'fim',
    corsFriendly: false,
  },
  {
    id: 'vertex',
    name: 'Google Vertex AI',
    badge: 'Direct · ~650 ms',
    url: '',
    signupUrl: 'https://console.cloud.google.com/vertex-ai',
    signupSteps: 'Use your Vertex AI baseURL + API key, or click "Use local Vertex config" if configured on this machine.',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'],
    kind: 'vertex',
    needsBaseUrl: true,
    corsFriendly: false,
  },
  {
    id: 'custom',
    name: 'Custom / Local (OpenAI API)',
    badge: 'Local · BYOK',
    url: 'http://127.0.0.1:11434/v1/chat/completions',
    signupUrl: '',
    signupSteps: 'Point at any OpenAI-compatible server (Ollama, LM Studio, llama.cpp, OpenRouter, Fireworks).',
    defaultModel: 'qwen2.5-coder:7b',
    models: ['qwen2.5-coder:7b', 'qwen2.5-coder:3b'],
    kind: 'openai',
    needsBaseUrl: true,
    optionalKey: true,
    corsFriendly: true,
  },
];

export const providerById = (id) => HINT_PROVIDERS.find((p) => p.id === id) || HINT_PROVIDERS[0];

/** Normalizes legacy single-provider shape into multi-profile `{ enabled, active, profiles }`. */
export function normalizeFastHints(raw) {
  const base = { enabled: false, active: 'groq', profiles: {} };
  if (!raw || typeof raw !== 'object') return base;
  const profiles = {};
  if (raw.profiles && typeof raw.profiles === 'object') {
    for (const [id, prof] of Object.entries(raw.profiles)) {
      if (!prof || typeof prof !== 'object') continue;
      const p = providerById(id);
      profiles[id] = {
        apiKey: String(prof.apiKey || '').trim(),
        model: String(prof.model || p.defaultModel).trim(),
        baseUrl: String(prof.baseUrl || '').trim(),
        useLocalVertex: Boolean(prof.useLocalVertex),
      };
    }
  } else if (raw.provider) {
    const p = providerById(raw.provider);
    if (raw.apiKey || raw.useLocalVertex || (p.optionalKey && raw.baseUrl)) {
      profiles[raw.provider] = {
        apiKey: String(raw.apiKey || '').trim(),
        model: String(raw.model || p.defaultModel).trim(),
        baseUrl: String(raw.baseUrl || '').trim(),
        useLocalVertex: Boolean(raw.useLocalVertex),
      };
    }
  }
  const active = raw.active || raw.provider || Object.keys(profiles)[0] || 'groq';
  return { enabled: Boolean(raw.enabled), active, profiles };
}

export function isProfileReady(providerId, prof) {
  if (!prof || !providerId) return false;
  const p = providerById(providerId);
  if (providerId === 'vertex' && prof.useLocalVertex) return true;
  if (p.optionalKey) return Boolean((prof.baseUrl || p.url) && (prof.model || p.defaultModel));
  if (p.needsBaseUrl && !prof.baseUrl) return false;
  return Boolean(prof.apiKey && prof.apiKey.trim());
}

/** Returns all configured provider profiles in display order: [{ id, name, model, prof }]. */
export function configuredProfiles(state) {
  const s = normalizeFastHints(state);
  return HINT_PROVIDERS
    .filter((p) => isProfileReady(p.id, s.profiles[p.id]))
    .map((p) => ({
      id: p.id,
      name: p.name,
      model: s.profiles[p.id].model || p.defaultModel,
      prof: s.profiles[p.id],
    }));
}

/** Resolves the currently active provider profile as a flat `{ provider, apiKey, model, baseUrl, useLocalVertex }`, or null. */
export function activeFastHint(state) {
  const s = normalizeFastHints(state);
  const ready = configuredProfiles(s);
  if (!ready.length) return null;
  const hit = ready.find((x) => x.id === s.active) || ready[0];
  return { provider: hit.id, ...hit.prof };
}

export function isFastHintsConfigured(state) {
  if (state && typeof state === 'object' && 'provider' in state && !('profiles' in state)) {
    return isProfileReady(state.provider, state);
  }
  return configuredProfiles(state).length > 0;
}

/** Synchronous read from localStorage (fast startup), followed by async chrome.storage.local sync. */
export function readFastHintsSync() {
  try {
    const raw = localStorage.getItem(FAST_HINTS_STORAGE_KEY);
    return normalizeFastHints(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeFastHints(null);
  }
}

export async function loadFastHints(server = null) {
  let cfg = readFastHintsSync();
  try {
    const got = await globalThis.chrome?.storage?.local?.get('fastHints');
    if (got?.fastHints) {
      cfg = normalizeFastHints(got.fastHints);
      try { localStorage.setItem(FAST_HINTS_STORAGE_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
    }
  } catch { /* non-extension context */ }
  // Also hydrate from the local helper (~/.mule-flow-viewer/fast-hints.json, 0600) when browser storage has no saved keys yet
  // (e.g. standalone helper restarted on a new port, or fresh extension profile).
  if (server && !isFastHintsConfigured(cfg)) {
    try {
      const s = typeof server === 'function' ? await server() : server;
      if (s && typeof s.base === 'string') {
        const r = await fetch(`${s.base}/api/ai/fast-hints`, {
          headers: s.token ? { 'X-MFV-Token': s.token } : {},
        });
        if (r.ok) {
          const disk = normalizeFastHints(await r.json());
          if (isFastHintsConfigured(disk)) {
            cfg = disk;
            try { localStorage.setItem(FAST_HINTS_STORAGE_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
            try { await globalThis.chrome?.storage?.local?.set({ fastHints: cfg }); } catch { /* ignore */ }
          }
        }
      }
    } catch { /* helper not running */ }
  }
  return cfg;
}

export async function saveFastHints(state, server = null) {
  const clean = normalizeFastHints(state);
  try { localStorage.setItem(FAST_HINTS_STORAGE_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  try { await globalThis.chrome?.storage?.local?.set({ fastHints: clean }); } catch { /* ignore */ }
  if (server) {
    try {
      const s = typeof server === 'function' ? await server() : server;
      if (s && typeof s.base === 'string') {
        await fetch(`${s.base}/api/ai/fast-hints`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(s.token ? { 'X-MFV-Token': s.token } : {}) },
          body: JSON.stringify(clean),
        });
      }
    } catch { /* helper not running */ }
  }
  return clean;
}

/** Subscribes to Fast Hints changes from Setup or other tabs so all open editors stay synced. Returns unsubscribe(). */
export function onFastHintsChanged(fn) {
  const onChrome = (changes, area) => {
    if (area === 'local' && changes.fastHints) {
      const next = normalizeFastHints(changes.fastHints.newValue);
      try { localStorage.setItem(FAST_HINTS_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      fn(next);
    }
  };
  const onStorage = (e) => {
    if (e.key === FAST_HINTS_STORAGE_KEY && e.newValue) {
      try { fn(normalizeFastHints(JSON.parse(e.newValue))); } catch { /* ignore */ }
    }
  };
  globalThis.chrome?.storage?.onChanged?.addListener(onChrome);
  globalThis.addEventListener?.('storage', onStorage);
  return () => {
    globalThis.chrome?.storage?.onChanged?.removeListener(onChrome);
    globalThis.removeEventListener?.('storage', onStorage);
  };
}

const SYSTEM_MSG = 'You are an ultra-fast inline code autocomplete engine for Mule 4 DataWeave 2.0 and XML. Reply ONLY with the exact code to insert at ⟨CURSOR⟩: no prose, no explanation, no markdown fences, and never repeat text already before or after ⟨CURSOR⟩. Complete 1–3 concise lines matching indentation.';

async function callDirect({ cfg, prompt, suffix = '', signal }) {
  const p = providerById(cfg.provider);
  const model = cfg.model || p.defaultModel;
  const headers = { 'Content-Type': 'application/json' };
  let url = cfg.baseUrl || p.url;
  let body;

  if (p.kind === 'gemini' || p.kind === 'vertex') {
    if (p.kind === 'gemini') url = p.url.replace('{model}', encodeURIComponent(model)) + `?key=${encodeURIComponent(cfg.apiKey)}`;
    else url = `${url.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    body = {
      systemInstruction: { parts: [{ text: SYSTEM_MSG }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 72, thinkingConfig: { thinkingBudget: 0 } },
    };
  } else if (p.kind === 'fim') {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
    body = { model, prompt, suffix, temperature: 0, max_tokens: 72, stop: ['\n\n'] };
  } else {
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    body = {
      model,
      temperature: 0,
      messages: [
        { role: 'system', content: SYSTEM_MSG },
        { role: 'user', content: prompt },
      ],
    };
    if ((cfg.provider === 'groq' || cfg.provider === 'cerebras') && /qwen/i.test(model)) {
      body.reasoning_effort = 'none';
      body.max_completion_tokens = 72;
    } else if ((cfg.provider === 'groq' || cfg.provider === 'cerebras') && /gpt-oss/i.test(model)) {
      body.reasoning_effort = 'low';
      body.max_completion_tokens = 200;
    } else {
      body.max_tokens = 72;
    }
  }

  const r = await fetch(url, { method: 'POST', credentials: 'omit', headers, body: JSON.stringify(body), signal });
  const raw = await r.text();
  let json = null;
  try { json = JSON.parse(raw); } catch { /* non-json */ }
  if (!r.ok) {
    const msg = json?.error?.message || json?.message || `HTTP ${r.status}`;
    throw new Error(`${p.name}: ${msg}`);
  }
  if (p.kind === 'gemini' || p.kind === 'vertex') {
    const parts = json?.candidates?.[0]?.content?.parts || [];
    return parts.map((x) => x.text || '').join('');
  }
  return json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? '';
}

async function callViaHelper({ cfg, prompt, suffix = '', signal, server }) {
  const s = typeof server === 'function' ? await server() : server;
  if (!s) throw new Error('Start the local helper to proxy this provider.');
  const r = await fetch(`${s.base}/api/ai/fast-hint`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(s.token ? { 'X-MFV-Token': s.token } : {}) },
    body: JSON.stringify({
      provider: cfg.provider,
      model: cfg.model || providerById(cfg.provider).defaultModel,
      apiKey: cfg.useLocalVertex ? '' : cfg.apiKey,
      baseUrl: cfg.baseUrl || '',
      useLocalVertex: Boolean(cfg.useLocalVertex),
      prompt,
      suffix,
    }),
    signal,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok || json.error) throw new Error(json.error || `Helper answered ${r.status}`);
  return json.text || '';
}

/**
 * Runs a single low-latency inline ghost completion (~150–650 ms).
 * `cfg` may be either the multi-profile state or a flat single-provider config object.
 */
export async function runFastHint({ cfg, prompt, suffix = '', signal, server = null }) {
  const flat = cfg && 'profiles' in cfg ? activeFastHint(cfg) : cfg;
  if (!flat || !isProfileReady(flat.provider, flat)) return { error: 'Fast hints not configured.' };
  const p = providerById(flat.provider);
  const t0 = performance.now();
  const preferHelper = Boolean(server && (flat.useLocalVertex || !p.corsFriendly));
  try {
    const text = preferHelper
      ? await callViaHelper({ cfg: flat, prompt, suffix, signal, server })
      : await callDirect({ cfg: flat, prompt, suffix, signal }).catch(async (err) => {
        if (!signal?.aborted && server && /failed to fetch|networkerror|cors/i.test(String(err?.message || ''))) {
          return callViaHelper({ cfg: flat, prompt, suffix, signal, server });
        }
        throw err;
      });
    return { text: String(text || ''), ms: Math.round(performance.now() - t0) };
  } catch (e) {
    if (signal?.aborted) return { text: '', ms: Math.round(performance.now() - t0) };
    return { error: e.message || String(e), ms: Math.round(performance.now() - t0) };
  }
}

export async function detectLocalVertex(server) {
  try {
    const s = typeof server === 'function' ? await server() : server;
    if (!s) return null;
    const r = await fetch(`${s.base}/api/ai/vertex-local`, {
      headers: s.token ? { 'X-MFV-Token': s.token } : {},
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.found ? j : null;
  } catch {
    return null;
  }
}

export const ADD_HINT_KEY_VALUE = '__ADD_HINT_KEY__';

/** Populates a compact 1-click key switcher dropdown listing all saved Fast Hints providers. */
export function fillHintsSwitcher(sel, state) {
  const s = normalizeFastHints(state);
  const saved = configuredProfiles(s);
  sel.replaceChildren(
    ...saved.map((x) => h('option', { value: x.id, selected: x.id === (activeFastHint(s)?.provider || '') }, `${x.name} · ${x.model}`)),
    h('option', { value: ADD_HINT_KEY_VALUE }, '+ Add / manage keys…'),
  );
  const act = activeFastHint(s);
  if (act) sel.value = act.provider;
}

/**
 * Builds the reusable multi-key Fast Ghost Hints form (used in both Setup page and inline editor popover).
 * Lets you save Cerebras, Groq, Gemini AI Studio, Codestral, Vertex, and Custom keys side-by-side and choose which is active.
 */
export function buildFastHintsForm({ initial, server = null, onSaved, onClose = null, compact = false }) {
  let state = normalizeFastHints(initial || readFastHintsSync());
  let editingId = state.active || 'groq';
  let draftLocalVertex = Boolean(state.profiles.vertex?.useLocalVertex);
  let localVertexInfo = null;

  const pSel = h('select.fh-select', { 'aria-label': 'Fast hints provider' });
  const guide = h('p.muted.fh-guide');
  const keyInput = h('input.mono.fh-input', { type: 'password', placeholder: 'Paste API key (stored only in this browser)', autocomplete: 'off', spellcheck: 'false' });
  const keyRow = h('label.fh-field', h('span', 'API key'), keyInput);
  const baseInput = h('input.mono.fh-input', { type: 'text', placeholder: 'https://...', autocomplete: 'off', spellcheck: 'false' });
  const baseRow = h('label.fh-field', h('span', 'Base URL'), baseInput);
  const listId = `fh-models-${Math.random().toString(36).slice(2, 8)}`;
  const datalist = h('datalist', { id: listId });
  const modelInput = h('input.mono.fh-input', { type: 'text', list: listId, placeholder: 'Model ID', autocomplete: 'off', spellcheck: 'false' });
  const modelRow = h('label.fh-field', h('span', 'Model'), modelInput, datalist);
  const localVertexBtn = h('button.fh-btn-secondary', { type: 'button', hidden: true }, 'Use local Vertex config');
  const localVertexBadge = h('span.muted.fh-local-badge', { hidden: true });
  const savedPills = h('div.fh-saved-pills', { hidden: true });
  const status = h('div.fh-status', { hidden: true });
  const testBtn = h('button.fh-btn-secondary', { type: 'button' }, 'Test speed');
  const saveBtn = h('button.fh-btn-primary', { type: 'button' }, 'Save & use');
  const clearBtn = h('button.fh-btn-secondary', { type: 'button', hidden: true }, 'Remove key');

  function rebuildProviderOptions() {
    pSel.replaceChildren(...HINT_PROVIDERS.map((p) => {
      const has = isProfileReady(p.id, state.profiles[p.id]);
      const act = has && state.active === p.id && state.enabled;
      const prefix = act ? '● ' : has ? '✓ ' : '';
      return h('option', { value: p.id, selected: p.id === editingId }, `${prefix}${p.name} (${p.badge})`);
    }));
    pSel.value = editingId;
  }

  function renderSavedPills() {
    const list = configuredProfiles(state);
    savedPills.hidden = !list.length;
    if (!list.length) return;
    savedPills.replaceChildren(
      h('span.muted', 'Saved keys: '),
      ...list.map((x) => h(`button.fh-pill${state.active === x.id && state.enabled ? '.active' : ''}`, {
        type: 'button',
        title: `Switch active Fast Hints key to ${x.name} (${x.model})`,
        onclick: async () => {
          editingId = x.id;
          state = await saveFastHints({ ...state, enabled: true, active: x.id }, server);
          loadProviderFields(x.id);
          status.className = 'fh-status ok';
          status.textContent = `Active key: ${x.name} · ${x.model}`;
          status.hidden = false;
          onSaved?.(state);
        },
      }, x.name)),
    );
  }

  function currentDraftProfile() {
    const p = providerById(editingId);
    return {
      provider: p.id,
      apiKey: keyInput.value.trim(),
      model: modelInput.value.trim() || p.defaultModel,
      baseUrl: baseInput.value.trim(),
      useLocalVertex: p.id === 'vertex' && draftLocalVertex && !keyInput.value.trim(),
    };
  }

  function syncVisibility() {
    const p = providerById(editingId);
    const hasSaved = isProfileReady(p.id, state.profiles[p.id]);
    guide.replaceChildren(
      p.signupSteps,
      p.signupUrl ? ' ' : null,
      p.signupUrl ? h('a', { href: p.signupUrl, target: '_blank', rel: 'noreferrer' }, 'Get key →') : null,
    );
    datalist.replaceChildren(...p.models.map((m) => h('option', { value: m })));
    baseRow.hidden = !p.needsBaseUrl || (p.id === 'vertex' && draftLocalVertex && !keyInput.value.trim());
    keyRow.hidden = p.id === 'vertex' && draftLocalVertex && !keyInput.value.trim();
    keyInput.placeholder = p.optionalKey ? 'Optional API key' : 'Paste API key (stored locally)';
    localVertexBtn.hidden = !(p.id === 'vertex' && localVertexInfo && !draftLocalVertex);
    localVertexBadge.hidden = !(p.id === 'vertex' && draftLocalVertex);
    clearBtn.hidden = !hasSaved;
    if (draftLocalVertex && p.id === 'vertex') {
      localVertexBadge.replaceChildren(
        'Using local Vertex config on disk (key never leaves your machine). ',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); draftLocalVertex = false; syncVisibility(); } }, 'Enter manually'),
      );
    }
    rebuildProviderOptions();
    renderSavedPills();
  }

  function loadProviderFields(id) {
    editingId = id;
    const p = providerById(id);
    const prof = state.profiles[id] || {};
    draftLocalVertex = id === 'vertex' && Boolean(prof.useLocalVertex);
    keyInput.value = prof.apiKey || '';
    modelInput.value = prof.model || p.defaultModel;
    baseInput.value = prof.baseUrl || (p.id === 'custom' ? p.url : '');
    syncVisibility();
  }

  pSel.addEventListener('change', () => {
    status.hidden = true;
    loadProviderFields(pSel.value);
  });

  localVertexBtn.onclick = () => {
    draftLocalVertex = true;
    keyInput.value = '';
    if (localVertexInfo?.model) modelInput.value = localVertexInfo.model;
    syncVisibility();
  };

  testBtn.onclick = async () => {
    const draft = currentDraftProfile();
    if (!isProfileReady(draft.provider, draft)) {
      status.className = 'fh-status err';
      status.textContent = 'Enter an API key first (or click Use local Vertex config).';
      status.hidden = false;
      return;
    }
    testBtn.disabled = true;
    status.className = 'fh-status muted';
    status.textContent = 'Testing speed…';
    status.hidden = false;
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 10000);
    const r = await runFastHint({
      cfg: draft,
      prompt: 'Input: {"items":[1,2,3]}\n%dw 2.0\noutput application/json\n---\n{\n  count: ⟨CURSOR⟩\n}',
      suffix: '\n}',
      signal: ctrl.signal,
      server,
    });
    clearTimeout(to);
    testBtn.disabled = false;
    if (r.error) {
      status.className = 'fh-status err';
      status.textContent = `Failed (${r.ms} ms): ${r.error}`;
    } else {
      status.className = 'fh-status ok';
      status.textContent = `✓ ${r.ms} ms · ${r.text.trim().slice(0, 60) || '(empty reply)'}`;
    }
  };

  saveBtn.onclick = async () => {
    const draft = currentDraftProfile();
    if (!isProfileReady(draft.provider, draft)) {
      status.className = 'fh-status err';
      status.textContent = 'Paste an API key first to save this provider.';
      status.hidden = false;
      return;
    }
    const nextProfiles = {
      ...state.profiles,
      [draft.provider]: {
        apiKey: draft.apiKey,
        model: draft.model,
        baseUrl: draft.baseUrl,
        useLocalVertex: draft.useLocalVertex,
      },
    };
    state = await saveFastHints({ enabled: true, active: draft.provider, profiles: nextProfiles }, server);
    syncVisibility();
    status.className = 'fh-status ok';
    status.textContent = `Saved & active: ${providerById(draft.provider).name} · ${draft.model}`;
    status.hidden = false;
    onSaved?.(state);
    if (compact) setTimeout(() => onClose?.(), 350);
  };

  clearBtn.onclick = async () => {
    const nextProfiles = { ...state.profiles };
    delete nextProfiles[editingId];
    const remaining = configuredProfiles({ ...state, profiles: nextProfiles });
    const nextActive = remaining[0]?.id || editingId;
    state = await saveFastHints({
      enabled: remaining.length > 0 ? state.enabled : false,
      active: nextActive,
      profiles: nextProfiles,
    }, server);
    loadProviderFields(editingId);
    status.className = 'fh-status muted';
    status.textContent = remaining.length
      ? `Removed ${providerById(editingId).name} key. Switched to ${remaining[0].name}.`
      : 'Key removed. Built-in 0 ms local completions remain active.';
    status.hidden = false;
    onSaved?.(state);
  };

  loadProviderFields(editingId);
  if (server) {
    detectLocalVertex(server).then((info) => {
      localVertexInfo = info;
      syncVisibility();
    });
  }

  const quickLinks = h('div.fh-links',
    h('span.muted', 'Get a key: '),
    ...HINT_PROVIDERS.filter((p) => p.signupUrl).map((p) => h('a.fh-link-chip', {
      href: p.signupUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: `${p.name} (${p.badge}) — ${p.signupSteps}`,
      onclick: () => {
        if (editingId !== p.id) {
          status.hidden = true;
          loadProviderFields(p.id);
        }
      },
    }, `${p.name} (${p.badge.split('·')[0].trim()}) ↗`)),
  );

  return h(`div.fh-form${compact ? '.compact' : ''}`,
    compact ? h('div.fh-head',
      h('strong', 'Fast Tab Ghost Hints (~200–650 ms)'),
      h('span.spacer'),
      onClose ? h('button.icon-btn', { type: 'button', title: 'Close', onclick: () => onClose() }, '×') : null) : null,
    h('p.muted.fh-note', 'Optional: add any fast API key (Groq free, Gemini AI Studio free tier, Cerebras, Codestral, or Vertex) for instant Tab autocomplete in DataWeave & XML. Keys stay saved in this browser across restarts; built-in 0 ms schema & DataWeave completions always work without a key.'),
    quickLinks,
    savedPills,
    h('label.fh-field', h('span', 'Provider'), pSel),
    guide,
    localVertexBtn,
    localVertexBadge,
    baseRow,
    keyRow,
    modelRow,
    status,
    h('div.fh-actions', testBtn, saveBtn, clearBtn));
}

/** Opens the Fast Ghost Hints config popover anchored beneath `anchor`. */
export function openFastHintsPopover(anchor, { initial, server = null, onSaved }) {
  document.querySelector('.fh-popover')?.remove();
  const close = () => { pop.remove(); document.removeEventListener('mousedown', away, true); };
  const form = buildFastHintsForm({ initial, server, onSaved, onClose: close, compact: true });
  const pop = h('div.popover.fh-popover', form);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 390)}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left - 180, window.innerWidth - 380))}px`;
  document.body.append(pop);
  const away = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', away, true));
  return { close };
}
