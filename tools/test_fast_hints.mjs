// node tools/test_fast_hints.mjs: tests for multi-key Fast Ghost Hints storage & provider selection (src/core/fast-hints.js).
import fs from 'node:fs';
import {
  HINT_PROVIDERS,
  normalizeFastHints,
  configuredProfiles,
  activeFastHint,
  isFastHintsConfigured,
} from '../src/core/fast-hints.js';
import { proxiedFetch } from '../src/core/host-fetch.js';

let fails = 0;
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fails++;
    console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
  }
};
const ok = (name, cond) => { if (!cond) { fails++; console.log(`FAIL ${name}`); } };

// 1. Groq and Gemini AI Studio are first two free no-card presets, followed by Cerebras
eq('Groq, Gemini, Cerebras listed first', HINT_PROVIDERS.slice(0, 3).map((p) => p.id), ['groq', 'gemini', 'cerebras']);
ok('Groq, Gemini, Cerebras have signup URLs and CORS-friendly direct browser fetch', HINT_PROVIDERS.slice(0, 3).every((p) => p.signupUrl.startsWith('https://') && p.corsFriendly));

// 2. Empty state is unconfigured
const empty = normalizeFastHints(null);
eq('empty state not configured', isFastHintsConfigured(empty), false);
eq('empty active is null', activeFastHint(empty), null);

// 3. Multi-profile: save Cerebras + Groq + local Vertex side-by-side and switch active between them
const multi = normalizeFastHints({
  enabled: true,
  active: 'groq',
  profiles: {
    cerebras: { apiKey: 'csk-test-1', model: 'qwen-3.8-27b' },
    groq: { apiKey: 'gsk-test-2', model: 'qwen/qwen3.8-27b' },
    vertex: { useLocalVertex: true, model: 'gemini-3.5-flash-lite' },
  },
});
eq('3 configured profiles in order', configuredProfiles(multi).map((p) => p.id), ['groq', 'cerebras', 'vertex']);
eq('active resolves to Groq', activeFastHint(multi)?.provider, 'groq');
eq('active Groq preserves key & model', [activeFastHint(multi)?.apiKey, activeFastHint(multi)?.model], ['gsk-test-2', 'qwen/qwen3.8-27b']);

// Switching active to Cerebras preserves Groq
const switched = normalizeFastHints({ ...multi, active: 'cerebras' });
eq('switched active resolves to Cerebras', activeFastHint(switched)?.provider, 'cerebras');
eq('Groq key still preserved', configuredProfiles(switched).map((p) => p.id), ['groq', 'cerebras', 'vertex']);

// 4. Legacy single-provider shape migrates cleanly
const legacy = normalizeFastHints({ enabled: true, provider: 'groq', apiKey: 'gsk-old', model: 'qwen/qwen3.8-27b' });
eq('legacy migrates to profiles map', configuredProfiles(legacy).map((p) => p.id), ['groq']);
eq('legacy active resolves cleanly', activeFastHint(legacy)?.apiKey, 'gsk-old');

// 5. Regression guard: manifest CSP connect-src must allow every HTTPS corsFriendly fast-hints provider
const manifest = JSON.parse(fs.readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const csp = manifest?.content_security_policy?.extension_pages || '';
for (const p of HINT_PROVIDERS) {
  if (!p.corsFriendly || !p.url.startsWith('https://')) continue;
  const origin = new URL(p.url.replace('{model}', 'm')).origin;
  ok(`manifest CSP connect-src allows ${p.id} (${origin})`, csp.includes(origin));
}

// 6. Regression guard: embedded-drawer proxiedFetch must NOT intercept credentials:'omit' AI calls
let sawReal = false;
let sawSend = false;
const pf = proxiedFetch(
  async () => { sawReal = true; return new Response('ok'); },
  async () => { sawSend = true; return { error: 'should not be called' }; },
);
await pf('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', credentials: 'omit', body: '{}' });
ok('proxiedFetch bypasses service worker for credentials:omit AI calls', sawReal && !sawSend);

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exitCode = fails ? 1 : 0;
