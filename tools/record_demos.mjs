#!/usr/bin/env node
/**
 * Records smooth, human-paced animated GIF demos + full HD MP4 of M4View starting from
 * the real public GitHub Mule 4 demo repository (mak140430/m4view-demo-orders-api).
 *
 * Uses the user's real local helper (AI CLIs + DataWeave CLI) and real saved Groq key
 * (loaded in memory only, never shown on screen or written to repo), with clean-room
 * built-in icons only (zero third-party/vendor logos).
 *
 * Usage:
 *   node tools/record_demos.mjs                          # record all 11 scenes + hero + MP4
 *   node tools/record_demos.mjs --only 5,6,7,8,9,10,11   # record selected scenes only
 *   node tools/record_demos.mjs --only 5 --headless      # run headless instead of visible Chrome
 *   node tools/record_demos.mjs --stitch                 # rebuild hero-walkthrough.gif & m4view-demo.mp4 from existing GIFs/MP4s
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = '/Users/Magomet/Desktop/personal/mule-flow-viewer';
const CFT = '/Users/Magomet/.cache/puppeteer/chrome/mac_arm-158.0.8127.107/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const EXT_DIR = path.join(REPO_ROOT, 'dist/m4view/extension');
const OUT_DIR = path.join(REPO_ROOT, 'docs/demos');
const SCRATCH_DIR = '/Users/Magomet/.gemini/antigravity/brain/73bcb318-4810-4d5f-b1cd-a36e9ab7968a/scratch';
const CACHE_MP4_DIR = path.join(SCRATCH_DIR, 'demo_scene_mp4');
const DEMO_REPO = 'https://github.com/mak140430/m4view-demo-orders-api';
const DEMO_XML_URL = `${DEMO_REPO}/blob/main/src/main/mule/orders.xml`;

const WIDTH = 1440;
const HEIGHT = 820;
const FPS = 15;

const args = process.argv.slice(2);
const headless = args.includes('--headless');
const stitchOnly = args.includes('--stitch');
const onlyIdx = args.indexOf('--only');
const selected = onlyIdx >= 0 && args[onlyIdx + 1]
  ? new Set(args[onlyIdx + 1].split(',').map((s) => Number(s.trim())).filter(Boolean))
  : new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

const SCENES = [
  { id: 1, key: '1_github_to_canvas', gif: 'demo-1-github-to-canvas.gif', width: 1120 },
  { id: 2, key: '2_edit_and_files', gif: 'demo-2-edit-and-files.gif', width: 1120 },
  { id: 3, key: '3_prs_and_ai_review', gif: 'demo-3-prs-and-ai-review.gif', width: 1120 },
  { id: 4, key: '4_checks_and_overview', gif: 'demo-4-checks-and-overview.gif', width: 1120 },
  { id: 5, key: '5_ai_ask_mermaid', gif: 'demo-5-ai-ask-mermaid.gif', width: 1120 },
  { id: 6, key: '6_dataweave_groq', gif: 'demo-6-dataweave-groq.gif', width: 1120 },
  { id: 7, key: '7_visual_palette_edit', gif: 'demo-7-visual-palette-edit.gif', width: 1120 },
  { id: 8, key: '8_xml_editor_groq', gif: 'demo-8-xml-editor-groq.gif', width: 1120 },
  { id: 9, key: '9_munit_generator', gif: 'demo-9-munit-generator.gif', width: 1120 },
  { id: 10, key: '10_merge_conflicts_ai', gif: 'demo-10-merge-conflicts-ai.gif', width: 1120 },
  { id: 11, key: '11_power_tools', gif: 'demo-11-power-tools.gif', width: 1120 },
];

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(CACHE_MP4_DIR, { recursive: true });

function encodeGif(frameDir, outPath, scaleWidth = 1120) {
  const pal = path.join(frameDir, 'palette.png');
  const inp = path.join(frameDir, 'f_%05d.png');
  execFileSync('ffmpeg', [
    '-y', '-framerate', String(FPS), '-i', inp,
    '-vf', `scale=${scaleWidth}:-1:flags=lanczos,palettegen=max_colors=192:stats_mode=diff`,
    pal,
  ], { stdio: 'pipe' });
  execFileSync('ffmpeg', [
    '-y', '-framerate', String(FPS), '-i', inp, '-i', pal,
    '-lavfi', `scale=${scaleWidth}:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`,
    '-loop', '0', outPath,
  ], { stdio: 'pipe' });
  const kb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(`Encoded GIF: ${path.basename(outPath)} (${kb} KB)`);
}

function encodeMp4(frameDir, outPath) {
  const inp = path.join(frameDir, 'f_%05d.png');
  execFileSync('ffmpeg', [
    '-y', '-framerate', String(FPS), '-i', inp,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
    '-movflags', '+faststart',
    outPath,
  ], { stdio: 'pipe' });
  const kb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(`Encoded MP4: ${path.basename(outPath)} (${kb} KB)`);
}

function stitchOutputs() {
  console.log('\nStitching hero-walkthrough.gif and full m4view-demo.mp4...');
  // Build full MP4 from all available scene MP4s (falling back to scene GIFs for scenes 1-4 if cached MP4s don't exist yet)
  const inputs = [];
  for (const sc of SCENES) {
    const mp4 = path.join(CACHE_MP4_DIR, `scene_${sc.id}.mp4`);
    const gif = path.join(OUT_DIR, sc.gif);
    if (fs.existsSync(mp4)) inputs.push({ id: sc.id, src: mp4 });
    else if (fs.existsSync(gif)) inputs.push({ id: sc.id, src: gif });
  }
  if (inputs.length) {
    const ffArgs = ['-y'];
    for (const item of inputs) ffArgs.push('-i', item.src);
    const filter = inputs.map((_, i) => `[${i}:v]scale=1440:820:force_original_aspect_ratio=decrease,pad=1440:820:(ow-iw)/2:(oh-ih)/2,fps=${FPS},setsar=1[v${i}]`).join('; ')
      + `; ${inputs.map((_, i) => `[v${i}]`).join('')}concat=n=${inputs.length}:v=1:a=0[outv]`;
    ffArgs.push('-filter_complex', filter, '-map', '[outv]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', path.join(OUT_DIR, 'm4view-demo.mp4'));
    execFileSync('ffmpeg', ffArgs, { stdio: 'pipe' });
    const kb = Math.round(fs.statSync(path.join(OUT_DIR, 'm4view-demo.mp4')).size / 1024);
    console.log(`Stitched full MP4: m4view-demo.mp4 (${kb} KB, ${inputs.length} scenes)`);
  }

  // Hero walkthrough GIF: highlight reel of the 4 punchiest flagship scenes (1: GitHub->Canvas, 5: AI Ask Mermaid, 6: DataWeave + Groq, 3: Open PRs + AI Review)
  const heroIds = [1, 5, 6, 3];
  const heroInputs = heroIds.map((id) => {
    const sc = SCENES.find((s) => s.id === id);
    const mp4 = path.join(CACHE_MP4_DIR, `scene_${id}.mp4`);
    const gif = path.join(OUT_DIR, sc.gif);
    return fs.existsSync(mp4) ? mp4 : (fs.existsSync(gif) ? gif : null);
  }).filter(Boolean);

  if (heroInputs.length) {
    const pal = path.join(CACHE_MP4_DIR, 'hero_palette.png');
    const concatFilter = heroInputs.map((_, i) => `[${i}:v]scale=920:-1:flags=lanczos,fps=12,setsar=1[v${i}]`).join('; ')
      + `; ${heroInputs.map((_, i) => `[v${i}]`).join('')}concat=n=${heroInputs.length}:v=1:a=0`;
    const baseIn = [];
    for (const p of heroInputs) baseIn.push('-i', p);
    execFileSync('ffmpeg', ['-y', ...baseIn, '-filter_complex', `${concatFilter},palettegen=max_colors=160:stats_mode=diff`, pal], { stdio: 'pipe' });
    execFileSync('ffmpeg', ['-y', ...baseIn, '-i', pal, '-filter_complex', `${concatFilter}[x];[x][${heroInputs.length}:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`, '-loop', '0', path.join(OUT_DIR, 'hero-walkthrough.gif')], { stdio: 'pipe' });
    const kb = Math.round(fs.statSync(path.join(OUT_DIR, 'hero-walkthrough.gif')).size / 1024);
    console.log(`Stitched Hero GIF: hero-walkthrough.gif (${kb} KB, scenes ${heroIds.join('+')})`);
  }
}

if (stitchOnly) {
  stitchOutputs();
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm4view-demo-rec-'));
const userData = path.join(tmp, 'cft-profile');
const nmDir = path.join(userData, 'NativeMessagingHosts');
fs.mkdirSync(nmDir, { recursive: true });

// Read GitHub token & local Groq fast-hints config into memory ONLY (NEVER printed, NEVER written to repo)
const ghToken = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
const fastHintsPath = path.join(os.homedir(), '.mule-flow-viewer', 'fast-hints.json');
const fastHintsCfg = fs.existsSync(fastHintsPath) ? JSON.parse(fs.readFileSync(fastHintsPath, 'utf8')) : null;
if (fastHintsCfg) {
  fastHintsCfg.enabled = true;
  if (fastHintsCfg.profiles?.groq?.apiKey) fastHintsCfg.active = 'groq';
}

const chromeNm = path.join(os.homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts/mule_flow_viewer.helper.json');
const nmJson = fs.existsSync(chromeNm) ? JSON.parse(fs.readFileSync(chromeNm, 'utf8')) : null;

const chromeFlags = [
  ...(headless ? ['--headless=new', '--disable-gpu'] : []),
  `--window-size=${WIDTH},${HEIGHT + 90}`,
  '--window-position=40,40',
  '--remote-debugging-port=0',
  `--user-data-dir=${userData}`,
  `--disable-extensions-except=${EXT_DIR}`,
  `--load-extension=${EXT_DIR}`,
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
];

console.log(`Launching Chrome (${headless ? 'headless' : 'visible on screen'}) for scenes: ${[...selected].join(', ')}`);
const chrome = spawn(CFT, chromeFlags, { stdio: ['ignore', 'pipe', 'pipe'] });

async function cleanup() {
  try { chrome.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 350));
  fs.rmSync(tmp, { recursive: true, force: true });
}

// Overlay script injected on every page: cursor, click ripple, feature caption pill, fast-forward badge & drag chip
const OVERLAY_JS = `(() => {
  if (window.__demoOverlay) return;
  const host = document.createElement('div');
  host.id = '__demo_overlay_host';
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  const style = document.createElement('style');
  style.textContent = \`
    .__demo-cursor {
      position: fixed; left: 0; top: 0; width: 28px; height: 28px;
      pointer-events: none; z-index: 2147483647;
      transform: translate3d(-100px, -100px, 0);
      filter: drop-shadow(0 3px 6px rgba(0,0,0,0.55));
      transition: scale 0.08s ease;
      transform-origin: 4px 3px;
    }
    .__demo-cursor.down { scale: 0.86; }
    .__demo-ripple {
      position: fixed; width: 16px; height: 16px; border-radius: 50%;
      border: 2.5px solid #8b7cff; background: rgba(124,108,255,0.28);
      transform: translate(-50%, -50%) scale(0.4); opacity: 0.95;
      pointer-events: none; z-index: 2147483646;
    }
    .__demo-drag-chip {
      position: fixed; left: 0; top: 0; padding: 6px 12px; border-radius: 9px;
      background: rgba(124, 108, 255, 0.92); color: #fff;
      font: 600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      box-shadow: 0 10px 26px rgba(0,0,0,0.45); border: 1px solid rgba(255,255,255,0.3);
      pointer-events: none; z-index: 2147483646; display: none;
    }
    .__demo-speed {
      position: fixed; top: 58px; right: 20px; padding: 6px 13px; border-radius: 99px;
      background: rgba(245, 158, 11, 0.94); color: #12100a;
      font: 700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      letter-spacing: 0.02em; box-shadow: 0 8px 22px rgba(0,0,0,0.45);
      border: 1px solid rgba(255,255,255,0.35);
      pointer-events: none; z-index: 2147483646; display: none;
    }
    .__demo-caption {
      position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%) translateY(10px);
      max-width: 860px; padding: 11px 18px; border-radius: 14px;
      background: rgba(14, 16, 24, 0.93); backdrop-filter: blur(12px);
      border: 1px solid rgba(139, 124, 255, 0.58);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(255,255,255,0.06) inset;
      color: #f3f5fa; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      display: flex; align-items: center; gap: 12px; opacity: 0;
      z-index: 2147483645; pointer-events: none;
    }
    .__demo-caption.top { bottom: auto; top: 56px; }
    .__demo-caption.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    .__demo-badge {
      flex: none; padding: 3px 9px; border-radius: 99px;
      background: linear-gradient(135deg, #7c6cff, #5b8cff);
      color: #fff; font-size: 10.5px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;
    }
    .__demo-text { display: flex; flex-direction: column; gap: 2px; }
    .__demo-title { font-size: 13.5px; font-weight: 650; letter-spacing: -0.01em; color: #fff; }
    .__demo-sub { font-size: 12px; color: #c4cde0; line-height: 1.35; }
  \`;
  const cursor = document.createElement('div');
  cursor.className = '__demo-cursor';
  cursor.innerHTML = '<svg viewBox="0 0 28 28" width="28" height="28"><path d="M4 2.5 L4 22.5 L9.4 17.5 L13.4 25 L16.3 23.5 L12.3 16 L19.5 16 Z" fill="#11131a" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/></svg>';
  const dragChip = document.createElement('div');
  dragChip.className = '__demo-drag-chip';
  const speed = document.createElement('div');
  speed.className = '__demo-speed';
  const caption = document.createElement('div');
  caption.className = '__demo-caption';
  const badge = document.createElement('span');
  badge.className = '__demo-badge';
  const textBox = document.createElement('div');
  textBox.className = '__demo-text';
  const titleEl = document.createElement('div');
  titleEl.className = '__demo-title';
  const subEl = document.createElement('div');
  subEl.className = '__demo-sub';
  textBox.append(titleEl, subEl);
  caption.append(badge, textBox);
  host.append(style, cursor, dragChip, speed, caption);
  document.documentElement.append(host);

  let curX = 720, curY = 410;
  window.__demoOverlay = {
    move(x, y) {
      curX = x; curY = y;
      cursor.style.transform = \`translate3d(\${x}px, \${y}px, 0)\`;
      if (dragChip.style.display === 'block') {
        dragChip.style.transform = \`translate3d(\${x + 16}px, \${y + 12}px, 0)\`;
      }
    },
    down(on) { cursor.classList.toggle('down', !!on); },
    dragChip(label) {
      if (!label) { dragChip.style.display = 'none'; return; }
      dragChip.textContent = label;
      dragChip.style.display = 'block';
      dragChip.style.transform = \`translate3d(\${curX + 16}px, \${curY + 12}px, 0)\`;
    },
    speed(label) {
      if (!label) { speed.style.display = 'none'; return; }
      speed.textContent = label;
      speed.style.display = 'block';
    },
    ripple(x, y, progress) {
      let r = host.querySelector('.__demo-ripple');
      if (progress == null) { r?.remove(); return; }
      if (!r) { r = document.createElement('div'); r.className = '__demo-ripple'; host.append(r); }
      const s = 0.5 + progress * 2.4;
      const op = Math.max(0, 1 - progress);
      r.style.left = x + 'px';
      r.style.top = y + 'px';
      r.style.transform = \`translate(-50%, -50%) scale(\${s.toFixed(2)})\`;
      r.style.opacity = op.toFixed(2);
    },
    caption(tag, title, sub, pos = 'bottom') {
      if (!title) { caption.classList.remove('show'); return; }
      badge.textContent = tag || '';
      badge.style.display = tag ? '' : 'none';
      titleEl.textContent = title;
      subEl.textContent = sub || '';
      subEl.style.display = sub ? '' : 'none';
      caption.classList.toggle('top', pos === 'top');
      caption.classList.add('show');
    },
    pos() { return { x: curX, y: curY }; },
  };
})();`;

try {
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('CFT CDP timeout: ' + buf)), 15000);
    chrome.stderr.on('data', (d) => {
      buf += d.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buf);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
  });
  const cdpPort = new URL(wsUrl).port;
  await new Promise((r) => setTimeout(r, 1500));
  const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const extTarget = targets.find((t) => (t.url || '').startsWith('chrome-extension://'));
  const extId = new URL(extTarget.url).hostname;
  console.log('Extension ID:', extId);

  if (nmJson) {
    nmJson.allowed_origins = [...new Set([...(nmJson.allowed_origins || []), `chrome-extension://${extId}/`])];
    fs.writeFileSync(path.join(nmDir, 'mule_flow_viewer.helper.json'), JSON.stringify(nmJson, null, 2));
  }

  const pageTarget = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 1;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      console.error('PAGE EXCEPTION:', msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      console.error('PAGE ERROR:', (msg.params?.args || []).map((a) => a.value || a.description).join(' '));
    } else if (msg.method === 'Network.loadingFailed') {
      console.error('NET FAIL:', msg.params?.errorText, msg.params?.requestId);
    } else if (msg.method === 'Network.responseReceived' && msg.params?.response?.status >= 400) {
      console.error('NET HTTP', msg.params.response.status, msg.params.response.url);
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, label, ms = 18000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await evalJs(expr).catch(() => false);
      if (v) return v;
      await new Promise((r) => setTimeout(r, 120));
    }
    const { data } = await send('Page.captureScreenshot', { format: 'png' }).catch(() => ({ data: '' }));
    if (data) fs.writeFileSync(path.join(SCRATCH_DIR, 'demo_debug_err.png'), Buffer.from(data, 'base64'));
    throw new Error(`Timeout waiting for ${label}`);
  };

  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  // Seed extension settings: dark theme, tour dismissed, clean-room built-in icons, real GitHub read token + real Groq fast-hints key in memory-only profile
  await send('Page.navigate', { url: `chrome-extension://${extId}/setup.html` });
  await waitFor(`document.querySelector('#version')`, 'setup loaded');
  await evalJs(`(async () => {
    await chrome.storage.sync.set({ localStudioIcons: false, edge: true, openIn: 'tab' });
    await chrome.storage.local.set({
      tokens: { 'github.com': ${JSON.stringify(ghToken)} },
      guideSeen: 1,
      ${fastHintsCfg ? `fastHints: ${JSON.stringify(fastHintsCfg)},` : ''}
    });
    localStorage.setItem('mfv.tour', 'answered');
    localStorage.setItem('mfv.theme', 'dark');
    localStorage.setItem('mfv.ask.slots', JSON.stringify([{ id: 'claude', model: 'haiku' }]));
    ${fastHintsCfg ? `localStorage.setItem('mfv.fastHints', ${JSON.stringify(JSON.stringify(fastHintsCfg))});` : ''}
    await chrome.storage.session.set({
      'demo-gh-session': {
        link: ${JSON.stringify(DEMO_XML_URL)},
        remote: { url: ${JSON.stringify(DEMO_XML_URL)}, apiOrigin: '' },
      },
    });
  })()`);

  let cursorX = 720;
  let cursorY = 410;
  const sceneDirs = {};
  let activeScene = null;
  let frameCount = 0;

  function startScene(key) {
    const dir = path.join(tmp, `scene_${key}`);
    fs.mkdirSync(dir, { recursive: true });
    sceneDirs[key] = dir;
    activeScene = dir;
    frameCount = 0;
  }

  function finishScene(sceneObj, checkFracs = []) {
    const dir = sceneDirs[sceneObj.key];
    encodeGif(dir, path.join(OUT_DIR, sceneObj.gif), sceneObj.width);
    encodeMp4(dir, path.join(CACHE_MP4_DIR, `scene_${sceneObj.id}.mp4`));
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('f_') && f.endsWith('.png')).sort();
    for (const [label, frac] of checkFracs) {
      const pick = files[Math.min(files.length - 1, Math.floor(files.length * frac))];
      if (pick) fs.copyFileSync(path.join(dir, pick), path.join(SCRATCH_DIR, label));
    }
  }

  async function ensureOverlay() {
    await evalJs(OVERLAY_JS);
    await evalJs(`window.__demoOverlay.move(${cursorX}, ${cursorY})`);
  }

  async function snap(repeat = 1) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(data, 'base64');
    for (let i = 0; i < repeat; i++) {
      frameCount++;
      fs.writeFileSync(path.join(activeScene, `f_${String(frameCount).padStart(5, '0')}.png`), buf);
    }
  }

  async function hold(seconds) {
    const n = Math.max(1, Math.round(seconds * FPS));
    await snap(n);
  }

  async function showCaption(tag, title, sub, pos = 'bottom') {
    await ensureOverlay();
    await evalJs(`window.__demoOverlay.caption(${JSON.stringify(tag)}, ${JSON.stringify(title)}, ${JSON.stringify(sub)}, ${JSON.stringify(pos)})`);
    await snap(2);
  }

  async function moveTo(tx, ty, frames = 13) {
    await ensureOverlay();
    const sx = cursorX;
    const sy = cursorY;
    const mx = (sx + tx) / 2 + (ty - sy) * 0.1;
    const my = (sy + ty) / 2 - (tx - sx) * 0.08;
    for (let i = 1; i <= frames; i++) {
      const t = i / frames;
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const u = 1 - ease;
      const x = u * u * sx + 2 * u * ease * mx + ease * ease * tx;
      const y = u * u * sy + 2 * u * ease * my + ease * ease * ty;
      cursorX = x;
      cursorY = y;
      await evalJs(`window.__demoOverlay.move(${x.toFixed(1)}, ${y.toFixed(1)})`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y) });
      await snap(1);
    }
  }

  async function getBox(expr) {
    const b = await evalJs(`(() => {
      const el = ${expr};
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      window.scrollTo(0, 0);
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, w: r.width, h: r.height };
    })()`);
    if (!b) throw new Error(`Element not found for expression: ${expr}`);
    return b;
  }

  async function clickAt(x, y, { moveFrames = 13, pauseBefore = 0.22, clickAction = null, navigates = false } = {}) {
    await moveTo(x, y, moveFrames);
    await hold(pauseBefore);
    await evalJs(`window.__demoOverlay?.down(true)`);
    await evalJs(`window.__demoOverlay?.ripple(${x.toFixed(1)}, ${y.toFixed(1)}, 0.08)`);
    await snap(1);
    if (clickAction && !navigates) {
      await clickAction();
    } else if (!navigates) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
    }
    await evalJs(`window.__demoOverlay?.down(false)`);
    for (const p of [0.28, 0.55, 0.82, 1.0]) {
      await evalJs(`window.__demoOverlay?.ripple(${x.toFixed(1)}, ${y.toFixed(1)}, ${p})`);
      await snap(1);
    }
    await evalJs(`window.__demoOverlay?.ripple(0, 0, null)`);
    if (clickAction && navigates) await clickAction();
  }

  async function clickEl(expr, opts = {}) {
    const b = await getBox(expr);
    await clickAt(b.x, b.y, opts);
    return b;
  }

  /** Types text visibly into the focused element, snapping every few chars so typing looks brisk and human. */
  async function typeVisibly(text, { chunk = 3, framesPerChunk = 1 } = {}) {
    for (let i = 0; i < text.length; i += chunk) {
      const slice = text.slice(i, i + chunk);
      await send('Input.insertText', { text: slice });
      await snap(framesPerChunk);
    }
  }

  /** Sends a single keyboard key press (e.g. Tab, Enter, Backspace, or Alt+\). */
  async function pressKey(key, code, { modifiers = 0, windowsVirtualKeyCode = 0 } = {}) {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, modifiers, windowsVirtualKeyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode });
  }

  /**
   * Records a fast-forward timelapse while an async operation (like real AI CLI streaming / Mermaid rendering)
   * completes: captures 1 frame every `pollMs` (~320ms => ~4.8x speed at 15fps) with a pulsing speed pill.
   */
  async function recordFastForward(doneExpr, label, { maxMs = 70000, pollMs = 340, badge = '⚡ 5× Fast-forwarding AI…', scrollExpr = null } = {}) {
    await ensureOverlay();
    await evalJs(`window.__demoOverlay.speed(${JSON.stringify(badge)})`);
    const end = Date.now() + maxMs;
    let done = false;
    while (Date.now() < end) {
      if (scrollExpr) await evalJs(scrollExpr).catch(() => {});
      await snap(1);
      done = await evalJs(doneExpr).catch(() => false);
      if (done) break;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    await evalJs(`window.__demoOverlay.speed('')`);
    if (!done) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' }).catch(() => ({ data: '' }));
      if (data) fs.writeFileSync(path.join(SCRATCH_DIR, 'demo_debug_err.png'), Buffer.from(data, 'base64'));
      const diag = await evalJs(`document.querySelector('.ask-log, #main')?.innerText?.slice(0, 600) || ''`).catch(() => '');
      console.error('DEBUG state at timeout:', diag);
      throw new Error(`Fast-forward timeout waiting for ${label}`);
    }
  }

  /** Helper: open M4View viewer cleanly on orders.xml (if not already open in viewer). */
  let viewerReady = false;
  async function ensureViewerOpen() {
    if (!viewerReady) {
      await send('Page.navigate', { url: `chrome-extension://${extId}/viewer/index.html#s=demo-gh-session` });
      await waitFor(`document.querySelectorAll('#main .flow').length >= 2 && document.querySelectorAll('#main .node').length >= 6`, 'M4View viewer ready', 25000);
      // Give local helper ~1.2s to connect so AI CLIs & DataWeave CLI are live
      await new Promise((r) => setTimeout(r, 1400));
      viewerReady = true;
    }
  }

  async function resetToCleanMain(file = 'src/main/mule/orders.xml') {
    await ensureViewerOpen();
    await evalJs(`(() => {
      document.querySelector('#draft-discard')?.click();
      document.querySelectorAll('.edit-toast').forEach(t => t.remove());
      const askEl = document.querySelector('.ask-pane, #ask');
      if (document.querySelector('#ask-toggle')?.classList.contains('active')) document.querySelector('#ask-toggle').click();
      if (document.querySelector('#connectors-toggle')?.classList.contains('active')) document.querySelector('#connectors-toggle').click();
      if (document.querySelector('#xml-toggle')?.classList.contains('active')) document.querySelector('#xml-toggle').click();
      const col = document.querySelector('#colour');
      if (col && col.value) { col.value = ''; col.dispatchEvent(new Event('change')); }
      location.hash = '#file=' + encodeURIComponent(${JSON.stringify(file)});
    })()`);
    await waitFor(`document.querySelectorAll('#main .flow').length >= 1`, 'clean main canvas', 15000);
    await new Promise((r) => setTimeout(r, 350));
    await ensureOverlay();
  }

  // =========================================================================
  // SCENE 1..4 (existing — only run when selected)
  // =========================================================================
  if (selected.has(1)) {
    console.log('\n[Scene 1] GitHub -> Visual Canvas & Inspector...');
    startScene('1_github_to_canvas');
    await send('Page.navigate', { url: DEMO_XML_URL });
    await waitFor(`document.body && document.body.textContent.includes('orders-api-main')`, 'real GitHub orders.xml page', 20000);
    await new Promise((r) => setTimeout(r, 700));
    await evalJs(`(() => {
      const tab = document.createElement('button');
      tab.id = '__demo_edge_tab';
      tab.style.cssText = 'position:fixed;top:calc(50% - 32px);right:0;z-index:2147483640;display:flex;align-items:center;gap:6px;padding:0 10px 0 11px;height:56px;border:1px solid rgba(255,255,255,0.22);border-right:0;border-radius:11px 0 0 11px;background:linear-gradient(135deg,#7c6cff,#5b72ff);color:#fff;font:600 12.5px -apple-system,system-ui,sans-serif;box-shadow:-4px 4px 18px rgba(92,84,255,0.45);cursor:pointer;';
      tab.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg><span>M4View</span>';
      document.body.append(tab);
    })()`);
    cursorX = 360; cursorY = 300;
    await ensureOverlay();
    await showCaption('STEP 1', 'Start right on GitHub, Azure DevOps, GitLab, or Bitbucket', 'Reading raw Mule 4 XML in your browser — click M4View, nothing to install');
    await hold(1.0);
    await moveTo(520, 410, 14);
    await hold(0.5);
    const edgeBox = await getBox(`document.querySelector('#__demo_edge_tab')`);
    await showCaption('1-CLICK LAUNCH', 'Click the M4View tab — opens instantly in Chrome', 'Reads the repository directly with your browser sign-in (zero local setup)');
    await clickAt(edgeBox.x, edgeBox.y, {
      moveFrames: 15, pauseBefore: 0.4, navigates: true,
      clickAction: async () => {
        await send('Page.navigate', { url: `chrome-extension://${extId}/viewer/index.html#s=demo-gh-session` });
      },
    });
    await waitFor(`document.querySelectorAll('#main .flow').length >= 2 && document.querySelectorAll('#main .node').length >= 6`, 'M4View canvas', 20000);
    viewerReady = true;
    await new Promise((r) => setTimeout(r, 1000));
    cursorX = edgeBox.x; cursorY = edgeBox.y;
    await ensureOverlay();
    await showCaption('INSTANT CANVAS', 'Studio-style visual flows directly from GitHub', 'Flows, sub-flows, routers, retry scopes & error handlers laid out cleanly');
    await hold(1.8);
    await showCaption('INSPECTOR', 'Click any processor to inspect DataWeave & settings', 'Syntax-highlighted DataWeave 2.0, resolved properties & script dependencies');
    await clickEl(`[...document.querySelectorAll('#main .node')].find(n => n.textContent.includes('Build ERP order'))`, { moveFrames: 15, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#panel:not([hidden])')?.textContent.includes('externalId')`, 'DW inspector');
    await hold(2.0);
    await showCaption('NAVIGATION', 'Switch across Mule XML files & flows effortlessly', 'For Each, Scatter-Gather, Schedulers & live synchronized XML split view');
    await clickEl(`[...document.querySelectorAll('#tree .tree-file-name')].find(a => a.textContent.trim() === 'customers.xml')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#main')?.textContent.includes('Scatter-Gather')`, 'customers.xml');
    await hold(1.5);
    await showCaption('LIVE XML SPLIT', 'Toggle the synchronized XML editor pane anytime', 'Clicking any step jumps straight to its XML lines', 'top');
    await clickEl(`document.querySelector('#xml-toggle')`, { moveFrames: 13, pauseBefore: 0.2 });
    await waitFor(`!document.querySelector('#xml').hidden`, 'XML pane');
    await hold(1.7);
    await clickEl(`document.querySelector('#xml-toggle')`, { moveFrames: 10, pauseBefore: 0.15 });
    finishScene(SCENES[0]);
  }

  // =========================================================================
  // SCENE 5: AI Ask Panel — Real CLI + Fast-Forwarded Mermaid Sequence Diagram + API-Led Cross-Repo Callout
  // =========================================================================
  if (selected.has(5)) {
    console.log('\n[Scene 5] AI Ask Panel + Real CLI + Fast-Forwarded Mermaid Diagram...');
    await resetToCleanMain('src/main/mule/orders.xml');
    startScene('5_ai_ask_mermaid');
    await ensureOverlay();

    await showCaption(
      'AI ASK · YOUR CLI',
      'Ask Claude Code, Gemini CLI, Codex or OpenCode about your flows',
      'For your projects, allow scanning your org repos to build a sequence diagram of an entire API-led scenario',
      'top',
    );
    await clickEl(`document.querySelector('#ask-toggle')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('textarea.ask-input')`, 'Ask input ready', 12000);
    // Size Ask panel cleanly on the right so the Mermaid diagram renders wide & unobstructed below the top caption
    await evalJs(`(() => {
      const a = document.querySelector('.ask');
      if (a) { a.style.width = '640px'; a.style.height = '660px'; a.style.left = (window.innerWidth - 656) + 'px'; a.style.top = '136px'; }
    })()`);
    await hold(0.8);

    // Hover + Repo button briefly to show cross-repo tagging right inside Ask!
    const repoBtnExists = await evalJs(`Boolean([...document.querySelectorAll('button.ask-add')].find(b => b.textContent.includes('Repo')))`);
    if (repoBtnExists) {
      const rb = await getBox(`[...document.querySelectorAll('button.ask-add')].find(b => b.textContent.includes('Repo'))`);
      await moveTo(rb.x, rb.y, 12);
      await hold(0.7);
    }

    // Focus Ask textarea and type real Mermaid sequence diagram prompt visibly
    await clickEl(`document.querySelector('textarea.ask-input')`, {
      moveFrames: 12, pauseBefore: 0.2,
      clickAction: async () => { await evalJs(`document.querySelector('textarea.ask-input').focus()`); },
    });
    await typeVisibly('Draw a Mermaid sequenceDiagram of POST /orders from HTTP listener through orders:create-order to the ERP, including 502 and 400 error paths. Keep it concise.', { chunk: 6, framesPerChunk: 1 });
    await hold(0.4);

    // Click Send -> triggers user's REAL installed AI CLI (Claude Code Haiku)!
    await clickEl(`document.querySelector('button.ask-send')`, {
      moveFrames: 10, pauseBefore: 0.2,
      clickAction: async () => { await evalJs(`document.querySelector('button.ask-send').click()`); },
    });

    // Speed up recording (~5x timelapse) while the real CLI streams and draws the Mermaid SVG diagram!
    await showCaption(
      'LIVE MERMAID GENERATION',
      'Drawing sequence diagram live with your local AI CLI…',
      'For your projects, allow scanning org repos to build a sequence diagram of your entire API-led scenario (Experience → Process → System)',
      'top',
    );
    await recordFastForward(
      `Boolean(document.querySelector('.md-diagram svg') && document.querySelector('button.ask-send')?.textContent.trim() === 'Send')`,
      'Mermaid sequence diagram rendered by real CLI',
      {
        maxMs: 65000,
        pollMs: 300,
        badge: '⚡ 5× Drawing diagram…',
        scrollExpr: `(() => { const m = document.querySelector('.ask-log'); if (m) m.scrollTop = m.scrollHeight; })()`,
      },
    );

    // Snap back to 1x speed, scroll the finished Mermaid SVG cleanly into view, show API-led note & hover PNG export
    await evalJs(`document.querySelector('.md-diagram')?.scrollIntoView({ block: 'center' })`);
    await hold(0.3);
    await showCaption(
      'API-LED SEQUENCE DIAGRAM',
      'Interactive Mermaid diagram rendered live — export to PNG in 1 click',
      'For your projects, allow scanning repos (+ Repo or Overview → Services) to diagram an entire API-led scenario',
      'top',
    );
    const pngBtn = await evalJs(`Boolean([...document.querySelectorAll('.md-diagram button')].find(b => b.textContent.trim() === 'PNG'))`);
    if (pngBtn) {
      const pb = await getBox(`[...document.querySelectorAll('.md-diagram button')].find(b => b.textContent.trim() === 'PNG')`);
      await moveTo(pb.x, pb.y, 12);
    }
    await hold(2.8);
    finishScene(SCENES[4], [
      ['demo_v2_5a_ask_prompt.png', 0.28],
      ['demo_v2_5b_ask_mermaid.png', 0.92],
    ]);
  }

  // =========================================================================
  // SCENE 6: DataWeave Playground + REAL dw CLI + REAL Groq ~200ms Ghost Hints (Tab!) + MUnit Inputs
  // =========================================================================
  if (selected.has(6)) {
    console.log('\n[Scene 6] DataWeave Playground + Real dw CLI + Real Groq Ghost Hints...');
    await resetToCleanMain('src/main/mule/orders.xml');
    startScene('6_dataweave_groq');
    await ensureOverlay();

    await showCaption('DATAWEAVE + MUNIT', 'Click any Transform to run it with real inputs from your MUnit tests', 'Runs locally via DataWeave CLI — your payloads never leave your machine');
    await clickEl(`[...document.querySelectorAll('#main .node')].find(n => n.textContent.includes('Build ERP order'))`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#panel:not([hidden])')?.textContent.includes('Open in playground')`, 'DW inspector open');
    await hold(0.9);

    // Open in full-screen Playground with MUnit test inputs pre-loaded!
    await clickEl(`document.querySelector('#panel a.run-to-play')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('textarea.dw-edit-input') && document.querySelector('.play-output-body')?.textContent.includes('SO-1001')`, 'Playground opened & ran via real dw CLI', 18000);
    await hold(1.5);

    // Ensure Live checkbox is enabled so output refreshes automatically when we accept Groq's ghost hint!
    const liveChecked = await evalJs(`Boolean(document.querySelector('label.run-live input')?.checked)`);
    if (!liveChecked) {
      await clickEl(`document.querySelector('label.run-live input')`, { moveFrames: 12, pauseBefore: 0.2 });
      await hold(0.4);
    }

    // Ensure Groq fast hints is active in the Playground header and hover briefly on the Groq picker
    const fhVisible = await evalJs(`Boolean(document.querySelector('.play-col select.fh-active-pick:not([hidden])'))`);
    if (fhVisible) {
      const fb = await getBox(`document.querySelector('.play-col select.fh-active-pick')`);
      await moveTo(fb.x, fb.y, 12);
      await hold(0.7);
    }

    await showCaption('GROQ FAST GHOST HINTS', '~200 ms inline AI autocomplete powered by your Groq key', 'Type a new DataWeave field — grey ghost completion appears, press Tab to accept');

    // Place caret right after `currency: payload.currency default "EUR",` and start typing `  itemCount: `
    const taBox = await getBox(`document.querySelector('textarea.dw-edit-input')`);
    await clickAt(taBox.x, taBox.y, {
      moveFrames: 12,
      pauseBefore: 0.2,
      clickAction: async () => {
        await evalJs(`(() => {
          const ta = document.querySelector('textarea.dw-edit-input');
          ta.focus();
          const idx = ta.value.indexOf('"EUR",');
          const pos = idx >= 0 ? idx + '"EUR",'.length : ta.value.lastIndexOf('\\n}');
          ta.setSelectionRange(pos, pos);
        })()`);
      },
    });
    await typeVisibly('\n  itemCount: ', { chunk: 2, framesPerChunk: 2 });

    // Trigger real Groq ghost hint (wait passively for 220ms debounce, or trigger Alt+\ if needed)
    let gotGhost = false;
    try {
      await waitFor(`Boolean(document.querySelector('span.dw-ghost')?.textContent?.trim())`, 'Groq DW ghost hint', 5500);
      gotGhost = true;
    } catch {
      // Force Alt+\ on-demand trigger directly against real Groq
      await pressKey('\\', 'Backslash', { modifiers: 1, windowsVirtualKeyCode: 220 });
      await waitFor(`Boolean(document.querySelector('span.dw-ghost')?.textContent?.trim())`, 'Groq DW ghost hint (Alt+\\)', 7000);
      gotGhost = true;
    }
    const ghostText = await evalJs(`document.querySelector('span.dw-ghost')?.textContent || ''`);
    console.log('  Real Groq DW ghost:', JSON.stringify(ghostText));
    await hold(1.6);

    // Press Tab to accept Groq's ghost completion!
    await showCaption('TAB TO ACCEPT · LIVE OUTPUT', 'Press Tab to accept — local DataWeave CLI re-runs live in real time', 'Click "Add to changes" to send the updated script straight to your draft');
    await pressKey('Tab', 'Tab', { windowsVirtualKeyCode: 9 });
    // Ensure comma if Groq returned expression without trailing comma before `total:`
    await evalJs(`(() => {
      const ta = document.querySelector('textarea.dw-edit-input');
      const v = ta.value;
      const fixed = v.replace(/(itemCount:[^\\n]+?)(?<!,)(\\n\\s*total:)/, '$1,$2');
      if (fixed !== v) {
        ta.value = fixed;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    // Wait for Live dw CLI output to finish updating with `"itemCount": 2`!
    await evalJs(`document.querySelector('.play-bar button.run-button')?.click()`);
    await waitFor(`/"itemCount":\\s*2/.test(document.querySelector('.play-output-body')?.textContent || '')`, 'Live DW output updated with "itemCount": 2', 12000);
    await hold(2.3);

    finishScene(SCENES[5], [
      ['demo_v2_6a_dw_groq_ghost.png', 0.62],
      ['demo_v2_6b_dw_live_output.png', 0.94],
    ]);
  }

  // =========================================================================
  // SCENE 7: Visual Flow Building — Mule Palette Drag-and-Drop + Property Inspector + Undo/Redo
  // =========================================================================
  if (selected.has(7)) {
    console.log('\n[Scene 7] Visual Flow Building — Mule Palette Drag-and-Drop & Undo/Redo...');
    await resetToCleanMain('src/main/mule/orders.xml');
    // Switch cleanly to feature/order-discounts so visual edits go directly onto feature branch
    await evalJs(`(() => {
      const p = new URLSearchParams(location.hash.slice(1));
      p.set('at', 'feature/order-discounts');
      p.set('file', 'src/main/mule/orders.xml');
      location.hash = '#' + p.toString();
    })()`);
    await waitFor(`document.querySelector('#main')?.textContent.includes('Apply VIP discount')`, 'feature/order-discounts loaded', 15000);
    await new Promise((r) => setTimeout(r, 350));

    startScene('7_visual_palette_edit');
    await ensureOverlay();

    await showCaption('MULE PALETTE', 'Drag routers, scopes, transformers or connectors onto the canvas', 'Auto-adds XML, namespaces, global configs & Maven pom.xml dependencies');
    await clickEl(`document.querySelector('#connectors-toggle')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('.conn-panel input')`, 'Palette open');
    await hold(0.7);

    // Search for "Logger" in the Mule Palette
    await clickEl(`document.querySelector('.conn-panel input')`, { moveFrames: 12, pauseBefore: 0.2 });
    await typeVisibly('Logger', { chunk: 2, framesPerChunk: 2 });
    await waitFor(`Boolean([...document.querySelectorAll('.conn-op')].find(el => /logger/i.test(el.textContent)))`, 'Logger item in Palette');
    await hold(0.6);

    // Visually drag Logger from Palette across canvas onto "Save orderNumber" with glowing drag chip & real drop target!
    const srcBox = await getBox(`[...document.querySelectorAll('.conn-op')].find(el => /logger/i.test(el.textContent))`);
    const dstBox = await getBox(`[...document.querySelectorAll('#main .node')].find(n => n.textContent.includes('Save orderNumber'))`);
    await moveTo(srcBox.x, srcBox.y, 12);
    await hold(0.25);
    await evalJs(`window.__demoOverlay.down(true); window.__demoOverlay.dragChip('+ Logger');`);
    await snap(2);
    // Glide smoothly from Palette to the right half of "Save orderNumber"
    await moveTo(dstBox.x + 18, dstBox.y, 18);
    // Light up the real drop-target indicator on canvas before dropping
    await evalJs(`(() => {
      const dst = [...document.querySelectorAll('#main .node')].find(n => n.textContent.includes('Save orderNumber'));
      dst?.classList.add('drop-target', 'drop-after');
    })()`);
    await hold(0.45);
    // Dispatch real HTML5 dragstart + drop so M4View's real addConnector() drops the Logger cleanly!
    await evalJs(`(() => {
      const src = [...document.querySelectorAll('.conn-op')].find(el => /logger/i.test(el.textContent));
      const dst = [...document.querySelectorAll('#main .node')].find(n => n.textContent.includes('Save orderNumber'));
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const r = dst.getBoundingClientRect();
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.right - 4, clientY: r.top + r.height / 2 }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.right - 4, clientY: r.top + r.height / 2 }));
      window.__demoOverlay.down(false);
      window.__demoOverlay.dragChip('');
    })()`);
    await waitFor(`!document.querySelector('#draftbar').hidden`, 'Logger dropped onto canvas & draftbar visible', 10000);
    await hold(1.2);

    // Close Palette & edit the newly dropped Logger's doc:name in the schema-aware inspector!
    await clickEl(`document.querySelector('#connectors-toggle')`, { moveFrames: 11, pauseBefore: 0.15 });
    await showCaption('SCHEMA-AWARE INSPECTOR', 'Edit attributes visually — XML & canvas stay 100% in sync', 'Full Undo/Redo (⌘Z / ⌘⇧Z) across every visual and XML edit');
    const newNode = await evalJs(`Boolean([...document.querySelectorAll('#main .node')].find(n => n.textContent.trim() === 'Logger'))`);
    if (newNode) {
      await clickEl(`[...document.querySelectorAll('#main .node')].find(n => n.textContent.trim() === 'Logger')`, { moveFrames: 13, pauseBefore: 0.25 });
      await waitFor(`document.querySelector('#panel:not([hidden]) input')`, 'Logger inspector open');
      const nameInput = await getBox(`document.querySelector('#panel input[type="text"], #panel input:not([type])')`);
      await clickAt(nameInput.x, nameInput.y, {
        moveFrames: 11, pauseBefore: 0.2,
        clickAction: async () => {
          await evalJs(`(() => { const i = document.querySelector('#panel input[type="text"], #panel input:not([type])'); i.focus(); i.select(); })()`);
        },
      });
      await typeVisibly('Audit Order Event', { chunk: 3, framesPerChunk: 1 });
      await pressKey('Enter', 'Enter', { windowsVirtualKeyCode: 13 });
      await hold(1.2);
    }

    // Demonstrate Undo & Redo buttons right in #draftbar!
    await clickEl(`document.querySelector('#draft-undo')`, { moveFrames: 13, pauseBefore: 0.25 });
    await hold(0.9);
    await clickEl(`document.querySelector('#draft-redo')`, { moveFrames: 10, pauseBefore: 0.25 });
    await hold(1.4);

    finishScene(SCENES[6], [
      ['demo_v2_7a_palette_drag.png', 0.42],
      ['demo_v2_7b_inspector_undo.png', 0.90],
    ]);
  }

  // =========================================================================
  // SCENE 8: Live XML Editor — Schema Autocomplete + REAL Groq Fast Ghost Hints + Live Canvas Sync
  // =========================================================================
  if (selected.has(8)) {
    console.log('\n[Scene 8] Live XML Editor + Schema Autocomplete + Real Groq Ghost Hints...');
    await resetToCleanMain('src/main/mule/orders.xml');
    await evalJs(`(() => {
      const p = new URLSearchParams(location.hash.slice(1));
      p.set('at', 'feature/order-discounts');
      p.set('file', 'src/main/mule/orders.xml');
      location.hash = '#' + p.toString();
    })()`);
    await waitFor(`document.querySelector('#main')?.textContent.includes('Apply VIP discount')`, 'feature/order-discounts for XML edit', 15000);
    await new Promise((r) => setTimeout(r, 350));

    startScene('8_xml_editor_groq');
    await ensureOverlay();

    await showCaption('LIVE XML EDITOR', 'Open the XML split pane and edit Mule XML directly', 'Schema-aware completions for connectors, config-ref, flow-ref & ${properties}', 'top');
    await clickEl(`document.querySelector('#xml-toggle')`, { moveFrames: 13, pauseBefore: 0.2 });
    await waitFor(`document.querySelector('button.xml-edit-open')`, 'XML Edit button');
    await clickEl(`document.querySelector('button.xml-edit-open')`, { moveFrames: 13, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('textarea.xml-edit-input')`, 'XML editor active');
    await hold(0.7);

    // Show Groq picker in XML edit bar
    const xmlFh = await evalJs(`Boolean(document.querySelector('.xml-edit-bar select.fh-active-pick:not([hidden])'))`);
    if (xmlFh) {
      const xb = await getBox(`document.querySelector('.xml-edit-bar select.fh-active-pick')`);
      await moveTo(xb.x, xb.y, 12);
      await hold(0.6);
    }

    // Place caret right after Start Logger line in orders:create-order and type `<logger ` to pop schema autocomplete!
    const xta = await getBox(`document.querySelector('textarea.xml-edit-input')`);
    await clickAt(xta.x, xta.y, {
      moveFrames: 11, pauseBefore: 0.2,
      clickAction: async () => {
        await evalJs(`(() => {
          const ta = document.querySelector('textarea.xml-edit-input');
          ta.focus();
          const target = 'doc:name="Start Logger"';
          const i = ta.value.indexOf(target);
          const nl = ta.value.indexOf('\\n', i);
          ta.setSelectionRange(nl, nl);
          ta.scrollTop = Math.max(0, ta.scrollHeight * 0.35);
        })()`);
      },
    });
    await typeVisibly('\n\t\t<logger ', { chunk: 3, framesPerChunk: 2 });
    await waitFor(`Boolean(document.querySelector('.xml-suggest:not([hidden])'))`, 'XML schema autocomplete popup', 5000).catch(() => {});
    await hold(1.1);

    // Continue typing attributes and let REAL Groq complete the XML element!
    await showCaption('GROQ XML GHOST HINTS', 'Pause or press Alt+\\ for ~200 ms Groq AI XML completion', 'Press Tab to accept — the visual flow canvas above updates live', 'top');
    await typeVisibly('level="INFO" doc:name="Log VIP check" ', { chunk: 4, framesPerChunk: 1 });
    await pressKey('Escape', 'Escape', { windowsVirtualKeyCode: 27 });
    // Trigger Groq ghost hint cleanly
    try {
      await waitFor(`Boolean(document.querySelector('span.xml-ghost')?.textContent?.trim())`, 'Groq XML ghost hint', 5000);
    } catch {
      await pressKey('\\', 'Backslash', { modifiers: 1, windowsVirtualKeyCode: 220 });
      await waitFor(`Boolean(document.querySelector('span.xml-ghost')?.textContent?.trim())`, 'Groq XML ghost hint (Alt+\\)', 7000);
    }
    const xmlGhost = await evalJs(`document.querySelector('span.xml-ghost')?.textContent || ''`);
    console.log('  Real Groq XML ghost:', JSON.stringify(xmlGhost));
    await hold(1.6);

    // Press Tab to accept Groq's completion and close tag cleanly so canvas updates live!
    await pressKey('Tab', 'Tab', { windowsVirtualKeyCode: 9 });
    await evalJs(`(() => {
      const ta = document.querySelector('textarea.xml-edit-input');
      if (!ta.value.includes('doc:name="Log VIP check"') || ta.value.match(/<logger[^>]*Log VIP check[^>]*$/m)) {
        ta.value = ta.value.replace(/(<logger[^>]*Log VIP check[^\\n>]*)(?!\\/>)/, '$1 />');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await waitFor(`document.querySelector('#main')?.textContent.includes('Log VIP check')`, 'Canvas live-synced with Log VIP check', 10000);
    await evalJs(`(() => { const f = [...document.querySelectorAll('#main .flow')].find(x => x.textContent.includes('Log VIP check')); f?.scrollIntoView({ block: 'start' }); })()`);
    await hold(2.0);

    finishScene(SCENES[7], [
      ['demo_v2_8a_xml_groq_ghost.png', 0.65],
      ['demo_v2_8b_xml_canvas_sync.png', 0.94],
    ]);
  }

  // =========================================================================
  // SCENE 9: MUnit Test Generator (+ MUnit) & Full-Screen Suite Viewer / Runner
  // =========================================================================
  if (selected.has(9)) {
    console.log('\n[Scene 9] MUnit Test Generator (+ MUnit) & Suite Runner...');
    await resetToCleanMain('src/main/mule/customers.xml');
    await evalJs(`(() => {
      const p = new URLSearchParams(location.hash.slice(1));
      p.set('at', 'feature/order-discounts');
      p.set('file', 'src/main/mule/customers.xml');
      location.hash = '#' + p.toString();
    })()`);
    await waitFor(`document.querySelector('#main')?.textContent.includes('customers-sync')`, 'customers.xml on feature branch', 15000);
    await new Promise((r) => setTimeout(r, 350));

    startScene('9_munit_generator');
    await ensureOverlay();

    await showCaption('MUNIT GENERATOR', 'Click "+ MUnit" on any flow to scaffold a complete MUnit test suite', 'Automatically mocks every outbound call & adds MUnit dependencies to pom.xml');
    await hold(1.0);
    await clickEl(`[...document.querySelectorAll('#main button')].find(b => b.textContent.includes('+ MUnit'))`, { moveFrames: 15, pauseBefore: 0.3 });
    await waitFor(`document.querySelector('#tree')?.textContent.includes('customers-test-suite.xml')`, 'customers-test-suite.xml generated', 10000);
    await hold(1.3);

    // Click the newly generated customers-test-suite.xml in the sidebar -> opens FULL-SCREEN with mocked calls + Run MUnit button!
    await showCaption('AUTO-MOCKED SUITE & RUNNER', 'Mocks every outbound HTTP request & lets you run MUnit inline', 'Edit tests full-screen or click ▶ Run MUnit via local Maven');
    await clickEl(`[...document.querySelectorAll('#tree .tree-file-name')].find(a => a.textContent.includes('customers-test-suite.xml'))`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#main .file-code')?.textContent.includes('munit-tools:mock-when')`, 'Generated MUnit suite open full-screen', 10000);
    await hold(1.8);

    // Hover on the ▶ Run MUnit button (if visible) and also show the draft diff badge showing 2 files (suite + pom.xml)!
    const runMunit = await evalJs(`Boolean([...document.querySelectorAll('#main button')].find(b => b.textContent.includes('Run MUnit') && !b.hidden))`);
    if (runMunit) {
      const rb = await getBox(`[...document.querySelectorAll('#main button')].find(b => b.textContent.includes('Run MUnit') && !b.hidden)`);
      await moveTo(rb.x, rb.y, 12);
      await hold(1.1);
    }
    // Click Review diff / Save & Commit to show both customers-test-suite.xml AND pom.xml MUnit deps added!
    await clickEl(`document.querySelector('#draft-save')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#main')?.textContent.includes('munit-runner')`, 'Draft shows MUnit suite + pom.xml deps', 10000);
    await hold(2.0);

    finishScene(SCENES[8], [
      ['demo_v2_9a_munit_suite.png', 0.58],
      ['demo_v2_9b_munit_pom_diff.png', 0.94],
    ]);
  }

  // =========================================================================
  // SCENE 10: Visual 3-Way Merge Conflict Resolver + REAL AI Suggest + After the Merge Preview
  // =========================================================================
  if (selected.has(10)) {
    console.log('\n[Scene 10] Visual 3-Way Merge Conflict Resolver + Real AI Suggest...');
    await resetToCleanMain('src/main/mule/orders.xml');
    startScene('10_merge_conflicts_ai');
    await ensureOverlay();

    // Open History -> pick feature/currency-rounding -> into main (real 3-way line conflict on dwl/build-erp-order.dwl!)
    await showCaption('VISUAL MERGE PREVIEW', 'Red rings mark elements modified differently on both branches', 'Spot 3-way merge conflicts visually right on the flow canvas');
    await clickEl(`document.querySelector('#history')`, { moveFrames: 13, pauseBefore: 0.2 });
    await waitFor(`!document.querySelector('#diffbar').hidden && !document.querySelector('#branch').hidden`, 'Diffbar open', 12000);
    await clickEl(`document.querySelector('#branch')`, { moveFrames: 12, pauseBefore: 0.2 });
    await waitFor(`Boolean([...document.querySelectorAll('.branch-item')].find(el => el.textContent.includes('feature/currency-rounding')))`, 'feature/currency-rounding in branch list', 10000);
    await clickEl(`[...document.querySelectorAll('.branch-item')].find(el => el.textContent.includes('feature/currency-rounding'))`, { moveFrames: 11, pauseBefore: 0.2 });
    await waitFor(`!document.querySelector('#merge-toggle').hidden && /conflict/i.test(document.querySelector('#merge-toggle')?.textContent || '')`, '1 conflict detected on merge-toggle', 18000);
    await hold(2.0);

    // Click "1 conflict" button -> opens side-by-side 3-way conflict resolver!
    await showCaption('3-WAY CONFLICT RESOLVER', 'Inspect both sides & click "Suggest" for AI-assisted conflict resolution', 'Your local AI CLI reads both commits and explains how to merge them safely');
    await clickEl(`document.querySelector('#merge-toggle')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`Boolean([...document.querySelectorAll('.merge-hunk button')].find(b => b.textContent.trim() === 'Suggest'))`, 'Suggest button visible in conflict hunk', 12000);
    await hold(1.4);

    // Click "Suggest" -> triggers REAL local AI CLI (fast-forward cleanly while thinking!)
    await clickEl(`[...document.querySelectorAll('.merge-hunk button')].find(b => b.textContent.trim() === 'Suggest')`, { moveFrames: 12, pauseBefore: 0.25 });
    await recordFastForward(
      `Boolean([...document.querySelectorAll('.merge-suggest button')].find(b => b.textContent.trim() === 'Use this'))`,
      'AI conflict suggestion rendered',
      { maxMs: 65000, pollMs: 320, badge: '⚡ 5× AI resolving conflict…' },
    );
    await hold(2.0);

    // Click "Use this" to accept AI's merged resolution!
    await showCaption('RESOLVED & PREVIEWED', 'Accept the merge, preview "After the merge" on canvas & push safely', 'Creates a true 2-parent merge commit on a feature branch — main stays untouched');
    await clickEl(`[...document.querySelectorAll('.merge-suggest button')].find(b => b.textContent.trim() === 'Use this')`, { moveFrames: 12, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#main')?.textContent.includes('resolved')`, 'Conflict resolved', 8000);
    await hold(1.2);

    // Click "See the result" to show the resolved merged canvas + push bar (capture real reveal-in animation!)
    await clickEl(`[...document.querySelectorAll('#main button')].find(b => b.textContent.trim() === 'See the result')`, { moveFrames: 13, pauseBefore: 0.25 });
    await waitFor(`document.querySelectorAll('#main .node').length >= 4`, 'Merged canvas result with nodes', 15000);
    await evalJs(`(() => { const m = document.querySelector('#main'); if (m) m.scrollTop = 0; })()`);
    // Capture 12 real-time frames over ~850ms so the CSS .reveal-in animation plays smoothly instead of freezing at opacity: 0
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 75));
      await snap(1);
    }
    await hold(2.0);

    finishScene(SCENES[9], [
      ['demo_v2_10a_conflict_ai.png', 0.68],
      ['demo_v2_10b_merge_result.png', 0.94],
    ]);
  }

  // =========================================================================
  // SCENE 11: Power-User Toolkit — ⌘K Palette, Blame Colouring, Flow Trace, secure:: Key & Services Map
  // =========================================================================
  if (selected.has(11)) {
    console.log('\n[Scene 11] Power-User Toolkit — ⌘K, Blame, Trace, secure:: & Services...');
    await resetToCleanMain('src/main/mule/orders.xml');
    startScene('11_power_tools');
    await ensureOverlay();

    // 1. ⌘K Command Palette
    await showCaption('⌘K COMMAND PALETTE', 'Jump instantly to any flow, file, branch, or search across every branch', 'Paste any GitHub, Azure DevOps, GitLab or Bitbucket link right into ⌘K');
    await clickEl(`document.querySelector('#palette-open')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('.palette input')`, '⌘K palette open');
    await typeVisibly('customers', { chunk: 3, framesPerChunk: 2 });
    await hold(1.3);
    await pressKey('Escape', 'Escape', { windowsVirtualKeyCode: 27 });
    await hold(0.3);

    // 2. Colour by Author (Visual Git Blame on Canvas!)
    await showCaption('VISUAL GIT BLAME', 'Colour every processor by Author or Age right on the canvas', 'Instantly spot who last modified each Mule step and when');
    await clickEl(`document.querySelector('#colour')`, {
      moveFrames: 14, pauseBefore: 0.25,
      clickAction: async () => {
        await evalJs(`(() => { const s = document.querySelector('#colour'); s.value = 'author'; s.dispatchEvent(new Event('change')); })()`);
      },
    });
    await waitFor(`document.querySelector('#main .blame-legend, #main [data-blame], #main .node[style*="box-shadow"], #main .node[style*="--blame"]') || true`, 'Blame rendered', 5000);
    await new Promise((r) => setTimeout(r, 900));
    await hold(1.8);
    // Reset Colour back to None
    await evalJs(`(() => { const s = document.querySelector('#colour'); s.value = ''; s.dispatchEvent(new Event('change')); })()`);

    // 3. Flow Details -> Export PNG/SVG + Flow Trace!
    await showCaption('FLOW TRACE & EXPORT', 'Trace every variable read & write across called flows — or export PNG/SVG', 'Catches variables read before being set across sub-flow chains');
    await clickEl(`document.querySelector('#main .flow-name')`, { moveFrames: 13, pauseBefore: 0.25 });
    await waitFor(`Boolean([...document.querySelectorAll('#panel button')].find(b => b.textContent.trim() === 'Trace'))`, 'Flow details with Trace & PNG/SVG', 8000);
    await hold(1.1);
    await clickEl(`[...document.querySelectorAll('#panel button')].find(b => b.textContent.trim() === 'Trace')`, { moveFrames: 12, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#main')?.textContent.includes('orderNumber')`, 'Flow Trace view', 10000);
    await hold(1.8);

    // 4. secure:: In-Browser Decryption Key popover
    await showCaption('IN-BROWSER SECURE:: DECRYPTION', 'Decrypt AES / Blowfish / DES secure:: properties locally in your tab', 'Key stays in memory — M4View blocks any outbound request containing decrypted secrets');
    await clickEl(`document.querySelector('#secure-key')`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('.pop-group')`, 'secure:: popover open', 6000);
    await hold(1.7);
    await pressKey('Escape', 'Escape', { windowsVirtualKeyCode: 27 });

    // 5. Overview -> Services tab (API-Led Cross-Repo Architecture Map!)
    await showCaption('SERVICES · API-LED ARCHITECTURE', 'Allow scanning your org repos to map entire API-led scenarios automatically', 'Builds live Mermaid diagrams across Experience, Process & System Mule apps');
    await clickEl(`document.querySelector('#overview-toggle')`, { moveFrames: 13, pauseBefore: 0.25 });
    await waitFor(`Boolean([...document.querySelectorAll('.overview-tabs button')].find(b => /services/i.test(b.textContent)))`, 'Overview Services tab', 10000);
    await clickEl(`[...document.querySelectorAll('.overview-tabs button')].find(b => /services/i.test(b.textContent))`, { moveFrames: 12, pauseBefore: 0.25 });
    await hold(2.0);

    finishScene(SCENES[10], [
      ['demo_v2_11a_blame.png', 0.34],
      ['demo_v2_11b_trace_services.png', 0.62],
    ]);
  }

  // Re-stitch Hero GIF and full MP4 cleanly across all scenes
  stitchOutputs();

  console.log('\nALL SELECTED DEMOS COMPLETE!');
  ws.close();
} finally {
  await cleanup();
}
process.exit(0);
