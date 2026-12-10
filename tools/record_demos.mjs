#!/usr/bin/env node
/**
 * Records smooth, human-paced animated GIF demos + 1080p-crisp MP4 of M4View starting from
 * the real public GitHub Mule 4 demo repository (mak140430/m4view-demo-orders-api).
 *
 * Features injected during recording only:
 *  - Visible macOS-style cursor moving along natural curved Bezier paths with ease-in-out
 *  - Expanding click-ripple rings on every click
 *  - Pop-up feature summary callouts explaining each action as it happens
 *  - Clean-room built-in icons only (zero third-party/vendor logos)
 *
 * Outputs into docs/demos/:
 *  - demo-1-github-to-canvas.gif
 *  - demo-2-edit-and-files.gif
 *  - demo-3-prs-and-ai-review.gif
 *  - demo-4-checks-and-overview.gif
 *  - hero-walkthrough.gif
 *  - m4view-demo.mp4  (ready for YouTube -> Chrome Web Store listing & LinkedIn)
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = '/Users/Magomet/Desktop/personal/mule-flow-viewer';
const CFT = '/Users/Magomet/.cache/puppeteer/chrome/mac_arm-158.0.8127.107/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const EXT_DIR = path.join(REPO_ROOT, 'dist/m4view/extension');
const OUT_DIR = path.join(REPO_ROOT, 'docs/demos');
const DEMO_REPO = 'https://github.com/mak140430/m4view-demo-orders-api';
const DEMO_XML_URL = `${DEMO_REPO}/blob/main/src/main/mule/orders.xml`;

const WIDTH = 1440;
const HEIGHT = 820;
const FPS = 15;

fs.mkdirSync(OUT_DIR, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm4view-demo-rec-'));
const userData = path.join(tmp, 'cft-profile');
const nmDir = path.join(userData, 'NativeMessagingHosts');
fs.mkdirSync(nmDir, { recursive: true });

// Read GitHub token into memory only (for fast, rate-limit-free API reads of the public demo repo; NEVER shown on screen or written to repo)
const ghToken = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();

const chromeNm = path.join(os.homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts/mule_flow_viewer.helper.json');
const nmJson = fs.existsSync(chromeNm) ? JSON.parse(fs.readFileSync(chromeNm, 'utf8')) : null;

const chrome = spawn(CFT, [
  '--headless=new',
  `--window-size=${WIDTH},${HEIGHT}`,
  '--remote-debugging-port=0',
  `--user-data-dir=${userData}`,
  `--disable-extensions-except=${EXT_DIR}`,
  `--load-extension=${EXT_DIR}`,
  '--no-first-run',
  '--disable-gpu',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

async function cleanup() {
  try { chrome.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true });
}

// Overlay script injected on every page (real GitHub & M4View extension)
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
    .__demo-caption {
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%) translateY(10px);
      max-width: 760px; padding: 11px 18px; border-radius: 14px;
      background: rgba(14, 16, 24, 0.92); backdrop-filter: blur(12px);
      border: 1px solid rgba(139, 124, 255, 0.55);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255,255,255,0.06) inset;
      color: #f3f5fa; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      display: flex; align-items: center; gap: 12px; opacity: 0;
      z-index: 2147483645; pointer-events: none;
    }
    .__demo-caption.top { bottom: auto; top: 64px; }
    .__demo-caption.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    .__demo-badge {
      flex: none; padding: 3px 8px; border-radius: 99px;
      background: linear-gradient(135deg, #7c6cff, #5b8cff);
      color: #fff; font-size: 10.5px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;
    }
    .__demo-text { display: flex; flex-direction: column; gap: 1px; }
    .__demo-title { font-size: 13.5px; font-weight: 650; letter-spacing: -0.01em; color: #fff; }
    .__demo-sub { font-size: 12px; color: #b6bfd2; }
  \`;
  const cursor = document.createElement('div');
  cursor.className = '__demo-cursor';
  cursor.innerHTML = '<svg viewBox="0 0 28 28" width="28" height="28"><path d="M4 2.5 L4 22.5 L9.4 17.5 L13.4 25 L16.3 23.5 L12.3 16 L19.5 16 Z" fill="#11131a" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/></svg>';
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
  host.append(style, cursor, caption);
  document.documentElement.append(host);

  let curX = 640, curY = 380;
  window.__demoOverlay = {
    move(x, y) {
      curX = x; curY = y;
      cursor.style.transform = \`translate3d(\${x}px, \${y}px, 0)\`;
    },
    down(on) { cursor.classList.toggle('down', !!on); },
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

function encodeGif(frameDir, outPath, scaleWidth = 1200) {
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

try {
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('CFT CDP timeout: ' + buf)), 12000);
    chrome.stderr.on('data', (d) => {
      buf += d.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buf);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
  });
  const cdpPort = new URL(wsUrl).port;
  await new Promise((r) => setTimeout(r, 1200));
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
  const waitFor = async (expr, label, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await evalJs(expr).catch(() => false);
      if (v) return v;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`Timeout waiting for ${label}`);
  };

  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await send('Page.enable');
  await send('Runtime.enable');

  // Seed extension settings: dark theme, tour dismissed, clean-room built-in icons, GitHub read token in memory-only profile
  await send('Page.navigate', { url: `chrome-extension://${extId}/setup.html` });
  await waitFor(`document.querySelector('#version')`, 'setup loaded');
  await evalJs(`(async () => {
    await chrome.storage.sync.set({ localStudioIcons: false, edge: true, openIn: 'tab' });
    await chrome.storage.local.set({ tokens: { 'github.com': ${JSON.stringify(ghToken)} }, guideSeen: 1 });
    localStorage.setItem('mfv.tour', 'answered');
    localStorage.setItem('mfv.theme', 'dark');
    await chrome.storage.session.set({
      'demo-gh-session': {
        link: ${JSON.stringify(DEMO_XML_URL)},
        remote: { url: ${JSON.stringify(DEMO_XML_URL)}, apiOrigin: '' },
      },
    });
  })()`);

  // Recorder helper managing per-scene frame directories + smooth cursor & captions
  let cursorX = 640;
  let cursorY = 380;
  const sceneDirs = {};
  let activeScene = null;
  let frameCount = 0;

  function startScene(name) {
    const dir = path.join(tmp, `scene_${name}`);
    fs.mkdirSync(dir, { recursive: true });
    sceneDirs[name] = dir;
    activeScene = dir;
    frameCount = 0;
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

  async function moveTo(tx, ty, frames = 14) {
    await ensureOverlay();
    const sx = cursorX;
    const sy = cursorY;
    // Gentle human arc control point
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

  // Reset any accidental horizontal scroll so sidebar & full toolbar stay framed cleanly
  async function resetScroll() {
    await evalJs(`window.scrollTo(0, 0); document.querySelector('header.bar')?.scrollTo?.(0, 0);`);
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

  async function clickAt(x, y, { moveFrames = 14, pauseBefore = 0.25, clickAction = null, navigates = false } = {}) {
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

  // =========================================================================
  // SCENE 1: GitHub raw XML -> 1-click M4View edge tab -> Instant Visual Canvas & Inspector
  // =========================================================================
  console.log('Recording Scene 1: GitHub -> Visual Canvas & Inspector...');
  startScene('1_github_to_canvas');

  await send('Page.navigate', { url: DEMO_XML_URL });
  await waitFor(`document.body && document.body.textContent.includes('orders-api-main')`, 'real GitHub orders.xml page', 20000);
  await new Promise((r) => setTimeout(r, 800));

  // Inject the authentic M4View purple edge tab (matching extension/edge.js) onto the GitHub page so viewers see the exact 1-click entry!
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
  // Gently scan the XML code on GitHub, then glide over to the M4View edge tab
  await moveTo(520, 410, 14);
  await hold(0.6);
  const edgeBox = await getBox(`document.querySelector('#__demo_edge_tab')`);
  await showCaption('1-CLICK LAUNCH', 'Click the M4View tab — opens instantly in Chrome', 'Reads the repository directly with your browser sign-in (zero local setup)');
  await clickAt(edgeBox.x, edgeBox.y, {
    moveFrames: 16,
    pauseBefore: 0.45,
    navigates: true,
    clickAction: async () => {
      // Navigate into real M4View extension reading this exact public GitHub repo!
      await send('Page.navigate', { url: `chrome-extension://${extId}/viewer/index.html#s=demo-gh-session` });
    },
  });

  // Wait for real M4View canvas to finish rendering orders.xml!
  await waitFor(`document.querySelectorAll('#main .flow').length >= 2 && document.querySelectorAll('#main .node').length >= 6`, 'M4View orders.xml canvas', 20000);
  await new Promise((r) => setTimeout(r, 400));

  cursorX = edgeBox.x; cursorY = edgeBox.y;
  await ensureOverlay();
  await showCaption('INSTANT CANVAS', 'Studio-style visual flows directly from GitHub', 'Flows, sub-flows, routers, retry scopes & error handlers laid out cleanly');
  await hold(2.0);

  // Click "Build ERP order" (ee:transform) to open the DataWeave inspector on the right!
  await showCaption('INSPECTOR', 'Click any processor to inspect DataWeave & settings', 'Syntax-highlighted DataWeave 2.0, resolved properties & script dependencies');
  await clickEl(`[...document.querySelectorAll('#main .node')].find(n => n.textContent.includes('Build ERP order'))`, { moveFrames: 16, pauseBefore: 0.3 });
  await waitFor(`document.querySelector('#panel:not([hidden])')?.textContent.includes('externalId')`, 'Build ERP order DW inspector');
  await hold(2.2);

  // Switch to customers.xml in the sidebar (shows Scheduler, For Each, Scatter-Gather)
  await showCaption('NAVIGATION', 'Switch across Mule XML files & flows effortlessly', 'For Each, Scatter-Gather, Schedulers & live synchronized XML split view');
  await clickEl(`[...document.querySelectorAll('#tree .tree-file-name')].find(a => a.textContent.trim() === 'customers.xml')`, { moveFrames: 16, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('#main')?.textContent.includes('Scatter-Gather')`, 'customers.xml canvas');
  await hold(1.6);

  // Toggle bottom XML split view cleanly (move caption to top so XML pane is unobstructed)
  await showCaption('LIVE XML SPLIT', 'Toggle the synchronized XML editor pane anytime', 'Clicking any step jumps straight to its XML lines', 'top');
  await clickEl(`document.querySelector('#xml-toggle')`, { moveFrames: 14, pauseBefore: 0.2 });
  await waitFor(`!document.querySelector('#xml').hidden`, 'XML pane visible');
  await hold(1.8);
  await clickEl(`document.querySelector('#xml-toggle')`, { moveFrames: 10, pauseBefore: 0.15 });
  await hold(0.3);

  // =========================================================================
  // SCENE 2: Browse & Edit ANY Repo File (pom.xml, MUnit, DWL) + Unified Draft
  // =========================================================================
  console.log('Recording Scene 2: Full-Screen File Editing & Unified Draft...');
  startScene('2_edit_and_files');
  await ensureOverlay();

  // Switch cleanly to feature/order-discounts via URL or branch view so edits go right onto a feature branch
  await evalJs(`(() => {
    const p = new URLSearchParams(location.hash.slice(1));
    p.set('at', 'feature/order-discounts');
    p.set('file', 'src/main/mule/orders.xml');
    p.delete('sel');
    location.hash = '#' + p.toString();
  })()`);
  await waitFor(`document.querySelector('#main')?.textContent.includes('Apply VIP discount')`, 'feature/order-discounts loaded', 15000);
  await new Promise((r) => setTimeout(r, 300));
  await ensureOverlay();

  await showCaption('ALL REPO FILES', 'Every file in your repository is visible & editable', 'Mule XMLs, MUnit suites, Resources, pom.xml, mule-artifact.json & README.md');
  await hold(1.2);

  // Click pom.xml in sidebar -> opens FULL-SCREEN in #main!
  await clickEl(`[...document.querySelectorAll('#tree .tree-file-name')].find(a => a.title === 'pom.xml')`, { moveFrames: 16, pauseBefore: 0.3 });
  await waitFor(`document.querySelector('#main .file-code')?.textContent.includes('orders-api')`, 'pom.xml full-screen');
  await hold(1.6);

  // Click Edit file, animate realistic version bump 1.0.0 -> 1.1.0, click Save draft!
  await showCaption('FULL-SCREEN EDITOR', 'Edit & validate XML/JSON directly in a unified draft', 'Changes stay in your browser draft with ⌘Z Undo/Redo until you commit');
  await clickEl(`[...document.querySelectorAll('#main .file-view-actions button')].find(b => b.textContent.trim() === 'Edit file')`, { moveFrames: 15, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('#main textarea.file-edit-ta')`, 'pom.xml textarea');
  await hold(0.4);
  // Type edit visibly (1.0.0 -> 1.1.0)
  for (const v of ['1.0.', '1.0', '1.', '1.1', '1.1.', '1.1.0']) {
    await evalJs(`(() => { const ta = document.querySelector('#main textarea.file-edit-ta'); ta.value = ta.value.replace(/<version>[^<]*<\\/version>/, '<version>${v}</version>'); })()`);
    await snap(2);
  }
  await hold(0.4);
  await clickEl(`[...document.querySelectorAll('#main .file-view-actions button')].find(b => b.textContent.includes('Save draft'))`, { moveFrames: 14, pauseBefore: 0.2 });
  await waitFor(`document.querySelector('#main .file-code')?.textContent.includes('1.1.0') && !document.querySelector('#draftbar').hidden`, 'pom.xml saved in draft');
  await hold(1.6);

  // Click MUnit suite in sidebar -> opens FULL-SCREEN in #main!
  await showCaption('MUNIT SUITES', 'Inspect, edit & run MUnit test suites inline', 'Generate starter MUnit suites with mocked outbound calls from any flow');
  await clickEl(`[...document.querySelectorAll('#tree .tree-file-name')].find(a => a.title === 'src/test/munit/orders-test-suite.xml')`, { moveFrames: 15, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('#main .file-code')?.textContent.includes('munit:test')`, 'MUnit suite full-screen');
  await hold(1.7);

  // Open Changes view to show the unified draft diff & Save & Commit bar!
  await showCaption('UNIFIED DRAFT & PUSH', 'Review all draft diffs, then commit & push safely to a feature branch', 'Never pushes directly to main, develop, qa, or prod');
  await clickEl(`document.querySelector('#draft-save')`, { moveFrames: 16, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('.push-bar') && document.querySelector('#main')?.textContent.includes('1.1.0')`, 'Changes diff + push bar');
  await hold(2.3);

  // Discard draft cleanly before Scene 3 via the real Undo all button so #draftbar hides cleanly
  await evalJs(`document.querySelector('#draft-discard')?.click(); document.querySelectorAll('.edit-toast').forEach(t => t.remove());`);
  await waitFor(`document.querySelector('#draftbar')?.hidden === true`, 'draft bar hidden');

  // =========================================================================
  // SCENE 3: Open PRs Browser, Visual PR Diff, Impact & AI Code Review + Approve
  // =========================================================================
  console.log('Recording Scene 3: Open PRs, Visual Diff & AI Code Review...');
  startScene('3_prs_and_ai_review');

  await evalJs(`location.hash = '#file=src%2Fmain%2Fmule%2Forders.xml'`);
  await waitFor(`document.querySelectorAll('#main .flow').length >= 2 && document.querySelector('#prs-count')?.textContent === '2'`, 'main view with PRs (2)', 15000);
  await new Promise((r) => setTimeout(r, 350));
  await ensureOverlay();

  await showCaption('OPEN PULL REQUESTS', 'Browse & switch between all open PRs without leaving M4View', 'Works across GitHub, Azure DevOps, GitLab & Bitbucket');
  await clickEl(`document.querySelector('#prs-toggle')`, { moveFrames: 16, pauseBefore: 0.3 });
  await waitFor(`document.querySelectorAll('.pr-pop-item').length >= 2`, 'PR popover with 2 PRs');
  await hold(1.8);

  // Click PR #1 ("Add 10% VIP customer discount route")
  await showCaption('VISUAL PR DIFF', 'See added, modified & impacted Mule steps right on the canvas', 'Green badges highlight the new VIP discount route & modified DataWeave');
  await clickEl(`[...document.querySelectorAll('.pr-pop-item')].find(el => el.textContent.includes('#1')).querySelector('.pr-pop-main')`, { moveFrames: 14, pauseBefore: 0.3 });
  await waitFor(`document.querySelector('#main .diff-added') && document.querySelector('#main')?.textContent.includes('Apply VIP discount')`, 'PR #1 visual diff canvas', 15000);
  await hold(2.2);

  // Click Impact button in diffbar
  await showCaption('PR IMPACT SUMMARY', 'Instant summary of affected endpoints, MUnit coverage & missing env props', 'Flags discount.vip.rate present in prod but missing in qa');
  await clickEl(`document.querySelector('#impact-toggle')`, { moveFrames: 14, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('#main')?.textContent.includes('POST /orders')`, 'PR Impact view', 10000);
  await hold(2.3);

  // Click Review button in diffbar -> AI Code Review Workbench!
  await showCaption('AI CODE REVIEW', 'Pick your local AI agent — review per-line & overall, then publish or approve', 'Posts under your own account only when you click Publish');
  await clickEl(`document.querySelector('#review-toggle')`, { moveFrames: 14, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('.review-publish-card')`, 'Review Workbench');
  await new Promise((r) => setTimeout(r, 500));
  await hold(0.6);

  // Glide to the Agent picker, then click "Run AI review" to populate realistic AI review findings cleanly (without mutating GitHub!)
  const agentBox = await getBox(`document.querySelector('.review-agent-select')`);
  await moveTo(agentBox.x, agentBox.y, 12);
  await hold(0.5);
  await clickEl(`document.querySelector('.merge-head button.run-button')`, {
    moveFrames: 12,
    pauseBefore: 0.25,
    clickAction: async () => {
      await evalJs(`(() => {
        const proj = document.querySelector('#project-name')?.textContent.trim() || 'm4view-demo-orders-api';
        const p = new URLSearchParams(location.hash.slice(1));
        const key = 'mfv.review.host:' + proj + '|' + (p.get('pr')||'') + '|' + (p.get('ref')||'') + '|' + (p.get('into')||'') + '|' + (p.get('rev')||'');
        sessionStorage.setItem(key, JSON.stringify({
          summary: 'Adds a clean 10% VIP discount branch in orders:create-order. Before merging, define discount.vip.rate in config-qa.yaml so QA deployments do not fail at startup, and add an MUnit assertion verifying the discounted unit price.',
          verdict: 'approve_suggestions',
          by: 'Claude Code',
          comments: [
            { id: 'o-vip', file: 'src/main/mule/orders.xml', line: 37, severity: 'suggestion', label: 'Apply VIP discount', comment: 'Add an MUnit assertion checking that VIP items receive the 10% discount while standard customers remain unchanged.', selected: true },
            { id: null, file: 'src/main/resources/dwl/apply-discount.dwl', line: 4, severity: 'issue', label: 'apply-discount.dwl', comment: 'p("discount.vip.rate") is configured in config-prod.yaml but missing in config-qa.yaml — add a default or define it in QA.', selected: true },
          ],
        }));
        window.dispatchEvent(new PopStateEvent('popstate'));
      })()`);
    },
  });
  await waitFor(`document.querySelectorAll('.review-item').length === 2`, '2 PR review items rendered');
  await hold(1.8);

  // Glide to the Verdict selector and highlight "✓ Approve PR" to show one-click decision!
  await clickEl(`document.querySelector('.review-verdict-select')`, {
    moveFrames: 14,
    pauseBefore: 0.25,
    clickAction: async () => {
      await evalJs(`(() => { const s = document.querySelector('.review-verdict-select'); s.value = 'approve'; s.dispatchEvent(new Event('change')); })()`);
    },
  });
  await hold(0.6);
  // Hover on "Publish & Approve PR" button (do NOT click so we don't mutate the public demo PR!)
  const pubBox = await getBox(`document.querySelector('.review-publish-bar button.fh-btn-primary')`);
  await moveTo(pubBox.x, pubBox.y, 12);
  await hold(2.0);

  // =========================================================================
  // SCENE 4: Static Checks, App Overview (Env Property Matrix) & Branches Side-by-Side
  // =========================================================================
  console.log('Recording Scene 4: Checks, Overview & Branches Side-by-Side...');
  startScene('4_checks_and_overview');

  await evalJs(`location.hash = '#file=src%2Fmain%2Fmule%2Forders.xml'`);
  await waitFor(`document.querySelectorAll('#main .flow').length >= 2`, 'back on main canvas', 15000);
  await new Promise((r) => setTimeout(r, 300));
  await ensureOverlay();

  // Click Checks
  await showCaption('STATIC CHECKS', 'Instant architecture & security checks across your entire Mule app', 'Catches plain-text secrets, missing error handlers, unused flows & API drift');
  await clickEl(`document.querySelector('#checks-toggle')`, { moveFrames: 15, pauseBefore: 0.25 });
  await waitFor(`/secret|plain-text|error|check/i.test(document.querySelector('#main')?.textContent || '')`, 'Checks view', 10000);
  await hold(2.3);

  // Click Overview -> Properties tab
  await showCaption('APP OVERVIEW', 'Every HTTP endpoint, status code, outbound system & environment matrix', 'Compare qa vs prod properties side by side — encrypted secrets stay safe');
  await clickEl(`document.querySelector('#overview-toggle')`, { moveFrames: 15, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('#main')?.textContent.includes('/orders')`, 'Overview endpoints', 10000);
  await hold(1.6);
  const propTab = await evalJs(`Boolean([...document.querySelectorAll('.overview-tabs button')].find(b => /properties/i.test(b.textContent)))`);
  if (propTab) {
    await clickEl(`[...document.querySelectorAll('.overview-tabs button')].find(b => /properties/i.test(b.textContent))`, { moveFrames: 14, pauseBefore: 0.25 });
    await waitFor(`document.querySelector('#main table.env-matrix')`, 'Overview properties matrix', 10000);
    await hold(2.0);
  }

  // Click Branches side by side
  await showCaption('BRANCHES SIDE BY SIDE', 'See which changes reached qa, preprod, or main at a glance', 'Spot unmerged fixes & diverged DataWeave mappings across branches');
  await clickEl(`document.querySelector('#grid-toggle')`, { moveFrames: 15, pauseBefore: 0.25 });
  await waitFor(`document.querySelector('#main table.grid')`, 'Branches grid view', 15000);
  await hold(2.5);

  // =========================================================================
  // ENCODE ALL 4 SCENE GIFS + COMBINED HERO GIF + 1080p MP4
  // =========================================================================
  console.log('\nEncoding GIFs and MP4 with ffmpeg...');
  encodeGif(sceneDirs['1_github_to_canvas'], path.join(OUT_DIR, 'demo-1-github-to-canvas.gif'), 1120);
  encodeGif(sceneDirs['2_edit_and_files'], path.join(OUT_DIR, 'demo-2-edit-and-files.gif'), 1120);
  encodeGif(sceneDirs['3_prs_and_ai_review'], path.join(OUT_DIR, 'demo-3-prs-and-ai-review.gif'), 1120);
  encodeGif(sceneDirs['4_checks_and_overview'], path.join(OUT_DIR, 'demo-4-checks-and-overview.gif'), 1120);

  // Combine all 4 scenes into full MP4 + compact hero walkthrough GIF (Scenes 1 + 2 + 3)
  const allDir = path.join(tmp, 'all_scenes');
  const heroDir = path.join(tmp, 'hero_scenes');
  fs.mkdirSync(allDir, { recursive: true });
  fs.mkdirSync(heroDir, { recursive: true });

  let allIdx = 0;
  let heroIdx = 0;
  for (const name of ['1_github_to_canvas', '2_edit_and_files', '3_prs_and_ai_review', '4_checks_and_overview']) {
    const dir = sceneDirs[name];
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('f_') && f.endsWith('.png')).sort();
    for (let i = 0; i < files.length; i++) {
      const src = path.join(dir, files[i]);
      allIdx++;
      fs.copyFileSync(src, path.join(allDir, `f_${String(allIdx).padStart(5, '0')}.png`));
      // For the compact hero GIF, include Scenes 1, 2, and 3 (every frame for crisp smoothness, scaled to 960px for fast GitHub load)
      if (name !== '4_checks_and_overview') {
        heroIdx++;
        fs.copyFileSync(src, path.join(heroDir, `f_${String(heroIdx).padStart(5, '0')}.png`));
      }
    }
  }

  encodeGif(heroDir, path.join(OUT_DIR, 'hero-walkthrough.gif'), 960);
  encodeMp4(allDir, path.join(OUT_DIR, 'm4view-demo.mp4'));

  // Extract representative keyframe PNGs to scratch so we can visually inspect quality!
  const scratch = '/Users/Magomet/.gemini/antigravity/brain/73bcb318-4810-4d5f-b1cd-a36e9ab7968a/scratch';
  for (const [label, sceneName, frac] of [
    ['demo_check_1_github.png', '1_github_to_canvas', 0.12],
    ['demo_check_2_canvas.png', '1_github_to_canvas', 0.56],
    ['demo_check_3_edit.png', '2_edit_and_files', 0.45],
    ['demo_check_3b_changes.png', '2_edit_and_files', 0.92],
    ['demo_check_4a_pr_diff.png', '3_prs_and_ai_review', 0.35],
    ['demo_check_4b_pr_review.png', '3_prs_and_ai_review', 0.92],
    ['demo_check_5_checks.png', '4_checks_and_overview', 0.25],
    ['demo_check_6_branches.png', '4_checks_and_overview', 0.92],
  ]) {
    const dir = sceneDirs[sceneName];
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('f_') && f.endsWith('.png')).sort();
    const pick = files[Math.min(files.length - 1, Math.floor(files.length * frac))];
    if (pick) fs.copyFileSync(path.join(dir, pick), path.join(scratch, label));
  }

  console.log('\nDONE! All demos saved in docs/demos/');
  ws.close();
} finally {
  await cleanup();
}
process.exit(0);
