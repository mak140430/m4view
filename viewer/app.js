import { loadProject, Project } from '../src/core/project.js';
import { renderDiagram } from '../src/core/diagram.js';
import { surfaceOf, buildServiceMap, connectedScenario, flowsReached, describeMap } from '../src/core/service-map.js';
import { Icons } from '../src/core/icons.js';
import { renderConfig, MOVE_DRAG_TYPE } from '../src/core/render.js';
import { renderDetails, renderDwlDetails, DELETABLE_KINDS, MOVABLE_KINDS } from '../src/core/details.js';
import { diffProjects, resourcePath, sameElement, elementIdent, isChange, sidesOf, sideText } from '../src/core/diff.js';
import { highlightXml } from '../src/core/dataweave.js';
import { renderDiffDetails, renderDwlDiff, renderPropertiesDiff, diffView } from '../src/core/diff-details.js';
import { h, installTooltips } from '../src/core/dom.js';
import { xmlPane } from '../src/core/xml-pane.js';
import { FileVersions } from '../src/core/element-history.js';
import { defaultColumns, gridRows, renderGrid } from '../src/core/branch-grid.js';
import { locate } from '../src/core/locate.js';
import { openPalette } from '../src/core/palette.js';
import { pickBranch, pickCommit, pickWorkBranch, NEW_BRANCH } from '../src/core/branch-picker.js';
import { renderPushBar } from '../src/core/push.js';
import { renderTextDiff } from '../src/core/text-diff.js';
import { scriptHistory, replaceScript, scriptIn } from '../src/core/script-history.js';
import { paintBlame, clearBlame } from '../src/core/blame.js';
import { secureConfigs, decryptAll, guardSecrets } from '../src/core/secure.js';
import { testSamples, testedProcessorIds } from '../src/core/chain.js';
import { Libraries } from '../src/core/libraries.js';
import { releaseNotes, openNotes } from '../src/core/notes.js';
import { walkFlow, scriptsOf } from '../src/core/model.js';
import { modulePath } from '../src/core/dataweave.js';
import { createAsk } from '../src/core/ask.js';
import { mergeRevisions, mergedAdapter, overlayAdapter, resultOf, markedText } from '../src/core/merge.js';
import {
  createChanges, unifiedDiff, countChanges, isStableBranch, validBranchName, rebaseChanges, mergeEdit,
  removeElement, updateElementAttrs, insertElementMarkup, moveElement, addTransformVariable, newMuleConfigXml, newDwlModule,
} from '../src/core/edits.js';
import { renderMergeView } from '../src/core/merge-view.js';
import { parseBranchTask, taskBranchName, describeTask, branchTaskHint } from '../src/core/branch-task.js';
import { conflictPrompt, conflictsPrompt, parseSuggestion, parseBatchSuggestions } from '../src/core/merge-ai.js';
import { header, section, dwIcon } from '../src/core/details.js';
import { renderPlaygroundView, addPlayground } from '../src/core/playground.js';
import { devServerAdapter, serverEngine } from '../src/adapters/dev-server.js';
import { remoteAdapter, readsDirectly } from '../src/adapters/remote.js';
import { parsePom, isSha } from '../src/adapters/git-host.js';
import { checks, isLibrary, plainPropertyFileTest } from '../src/core/lint.js';
import { trace } from '../src/core/trace.js';
import { renderChecksView, markChecks, attention, renderTraceView, usedBySection, renderImpactView } from '../src/core/insights.js';
import { impact } from '../src/core/impact.js';
import { renderOverview } from '../src/core/overview.js';
import { elementSvg, elementPng, saveBlob } from '../src/core/export-image.js';
import { localFolderAdapter } from '../src/adapters/local-folder.js';
import { createConnectorPanel, DRAG_TYPE } from '../src/core/connector-panel.js';
import { runTour, offerTour } from '../src/core/tour.js';
import { xmlEditor, elementNames } from '../src/core/xml-editor.js';
import { loadFastHints, readFastHintsSync, saveFastHints, onFastHintsChanged, isFastHintsConfigured, activeFastHint, runFastHint, providerById, openFastHintsPopover, fillHintsSwitcher, ADD_HINT_KEY_VALUE } from '../src/core/fast-hints.js';
import { parseXml } from '../src/core/xml.js';
import { dropConnector, withDependency, dependencyOf, corePaletteItem } from '../src/core/connectors.js';
import { SETUPS, configMarkup, fillConfig, withProperties, keyPrefix } from '../src/core/connector-setup.js';
import { parseYaml, parseProperties } from '../src/core/properties.js';
import { deployProblems, newProblems } from '../src/core/readiness.js';
import { reviewRequest, parseReview, postBody, formatOverallReview } from '../src/core/pr-review.js';
import { parseChore, describeChore, choreBranch, choreEdits } from '../src/core/chores.js';
import { embeddedInPage, proxiedFetch } from '../src/core/host-fetch.js';
import { suitePath, testName, testMarkup, newSuite, addToSuite, testNamesIn, withMunit } from '../src/core/munit-gen.js';

// in the edge tab, code hosts are asked through the service worker: Chrome may leave their sign-in cookies out of this
// frame's own requests (host-fetch.js). Before the guard, so it still checks every request.
if (embeddedInPage()) globalThis.fetch = proxiedFetch(globalThis.fetch.bind(globalThis), (m) => chrome.runtime.sendMessage(m));
// before anything takes fetch: secure:: keys and values never leave this computer (secure.js)
guardSecrets();

const $ = (id) => document.getElementById(id);
const MULE_DIR = 'src/main/mule/';
const WORKTREE = 'WORKTREE';
const MERGED = 'MERGED';     // the target as it would be after a merge (from: the source's tip), in memory
const CHANGES = 'CHANGES';   // the branch with the changes kept in this browser (edits.js), not pushed

const prefs = {
  get(k) { try { return localStorage.getItem(`mfv.${k}`); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`mfv.${k}`, v); } catch { /* storage unavailable */ } },
};

const icons = new Icons();
let catalog = { connectors: {} };
let baseSchemas = {};
let activeSchemas = {};
let adapter = null;
let live = null;        // the project as it is on disk
let project = null;     // what is shown: `live`, or the newer side of the diff
let diff = null;        // diffProjects() result while a commit is open
let env = null;
let rendered = { file: null, flow: null, rev: null };
let routeSeq = 0;
let engine = null;      // local DataWeave engine, when the adapter has one
let xml = null;         // XML pane of the open file, while it is shown
let xmlIds = [];        // canvas ids of the elements marked in it
let libraries = null;   // shared library flows (Libraries), when the adapter can read them
let libFlows = null;    // flow name -> {lib, project, flow}, for the live project
let ask = null;         // the Ask window (createAsk)
const versions = new Map();   // file -> Promise<FileVersions>, for element history

// history: commits of the whole project, or of one file (+ the DataWeave it uses)
const log = { ref: null, all: null, file: null, filePath: null, fileOnly: false, branches: null };
const RANGE = 'RANGE';
const COMPARE = 'COMPARE';     // a merge preview or a comparison of two branches (not a commit of the list)
const projectsAt = new Map();

// ------------------------------------------------------------------ routing (hash = shareable state)

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  return {
    file: p.get('file'), flow: p.get('flow'), sel: p.get('sel'), dwl: p.get('dwl'), props: p.get('props'),
    rev: p.get('rev'), base: p.get('base'), ref: p.get('ref'), L: p.get('L'),
    // merge preview: vs is the other side's tip, into its branch; with: the branch name of base in a comparison
    vs: p.get('vs'), into: p.get('into'), with: p.get('with'), grid: p.get('grid'), search: p.get('search'),
    lib: p.get('lib'), libv: p.get('libv'), src: p.get('src'), play: p.get('play') || p.get('playground'),
    checks: p.get('checks'), trace: p.get('trace'), impact: p.get('impact'), text: p.get('text'), app: p.get('app'), review: p.get('review'),
    // a branch or commit shown on its own, read-only (not compared with anything)
    at: p.get('at'),
    // canonical remote repository URL so copied viewer URLs reopen the same repo in a fresh tab
    repo: p.get('repo'),
    // merging: from is the source's tip when rev is MERGED; merge shows its files and conflicts; pr is the open PR id
    from: p.get('from'), merge: p.get('merge'), changes: p.get('changes'), pr: p.get('pr'),
  };
}

const REV_KEYS = ['rev', 'base', 'ref', 'vs', 'into', 'with', 'at', 'from', 'pr'];
let shareableRepo = null;   // canonical remote repo URL (no tokens), kept in hash for fresh-tab sharing

/** Keeps the open commit (rev, base, ref, ...) unless rev is given; rev: null closes it. */
function writeHash(state, push) {
  const current = readHash();
  const opens = 'rev' in state;   // a new comparison: its other keys are what state says, or none
  for (const k of REV_KEYS) if (!(k in state)) state[k] = opens ? null : current[k];
  if (!('repo' in state) && (shareableRepo || current.repo)) state.repo = shareableRepo || current.repo;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) if (v) p.set(k, v);
  window.history[push ? 'pushState' : 'replaceState'](null, '', `#${p}`);
  route();
}

function findFlow(name) {
  if (!diff) return project.flows.get(name);
  for (const c of diff.configs.values()) {
    const f = c.flows.find((x) => x.name === name);
    if (f) return f;
  }
  return null;
}

function navigate(flowName, selId) {
  const flow = findFlow(flowName);
  if (flow) writeHash({ file: flow.file, flow: flowName, sel: selId }, true);
}

const multiSelected = new Set();
let lastSelectedId = null;

function itemById(id) {
  if (!id) return null;
  return (diff ? diff.byId.get(id) : project?.byId?.get(id)) || null;
}

function clearMultiSelect() {
  if (!multiSelected.size) return;
  multiSelected.clear();
  document.querySelectorAll('#main .multi-selected').forEach((el) => el.classList.remove('multi-selected'));
  document.querySelector('.multi-bar')?.remove();
}

function renderMultiBar() {
  document.querySelector('.multi-bar')?.remove();
  if (multiSelected.size < 2) return;
  const items = [...multiSelected].map((id) => itemById(id)?.item).filter((it) => it && it.diff !== 'removed');
  if (items.length < 2) { clearMultiSelect(); return; }
  const deletable = items.filter((it) => DELETABLE_KINDS.has(it.kind));
  const movable = items.filter((it) => MOVABLE_KINDS.has(it.kind));
  const allowDel = canDeleteOnCurrentBranch() && deletable.length > 0;
  const bar = h('div.multi-bar',
    h('span.multi-bar-count', `${items.length} selected`),
    canEdit() && movable.length > 0
      ? h('button.multi-bar-clear', {
        type: 'button',
        title: 'Duplicate selected components (⌘D / Ctrl+D)',
        onclick: (e) => duplicateElements(movable, e.currentTarget),
      }, `Duplicate`)
      : null,
    allowDel
      ? h('button.multi-bar-del', {
        type: 'button',
        title: 'Delete selected components (Delete / Backspace)',
        onclick: (e) => deleteElements(deletable, e.currentTarget),
      }, `Delete ${deletable.length}`)
      : h('span.muted.multi-bar-note', 'Switch to a feature branch to delete'),
    h('button.multi-bar-clear', { type: 'button', onclick: () => clearMultiSelect() }, 'Clear'));
  document.querySelector('.center')?.append(bar);
}

function select(item, e = null) {
  const s = readHash();
  const isToggle = !!(e && (e.metaKey || e.ctrlKey) && !e.shiftKey);
  const isRange = !!(e && e.shiftKey && lastSelectedId);
  if (isToggle || isRange) {
    // Keep multi-select within the same file so bulk delete is clean and predictable
    const sameFile = (id) => itemById(id)?.item?.file === item.file;
    if (s.sel && sameFile(s.sel) && !multiSelected.size) multiSelected.add(s.sel);
    for (const id of [...multiSelected]) if (!sameFile(id)) multiSelected.delete(id);
    if (isToggle) {
      if (multiSelected.has(item.id)) multiSelected.delete(item.id);
      else multiSelected.add(item.id);
    } else if (isRange) {
      const ids = [...document.querySelectorAll('#main [data-id]')].map((el) => el.dataset.id).filter(sameFile);
      const a = ids.indexOf(lastSelectedId);
      const b = ids.indexOf(item.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i++) multiSelected.add(ids[i]);
      } else {
        multiSelected.add(item.id);
      }
    }
    lastSelectedId = item.id;
    markSelection(s.sel);
    renderMultiBar();
    return;
  }
  clearMultiSelect();
  lastSelectedId = item.id;
  // a comparison draws every changed file: the element's own is the one its XML and tree show
  writeHash({ file: diff && item.file ? item.file : s.file, flow: s.flow, sel: item.id }, false);
}

function openDwl(path) {
  const s = readHash();
  writeHash({ file: s.file, flow: s.flow, dwl: path }, true);
}

function openProps(path) {
  const s = readHash();
  writeHash({ file: s.file, flow: s.flow, props: path }, true);
}

const OS_JUNK = /(^|\/)(\.DS_Store|Thumbs\.db)$/i;
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|pdf|jar|zip|gz|tgz|tar|7z|rar|jks|p12|pfx|keystore|truststore|der|class|exe|dll|so|dylib|woff2?|ttf|otf|eot|mp3|mp4|mov|avi|wav|ogg|bin|wasm)$/i;
const extraTexts = new WeakMap();   // Project -> Map<path, string> for files loaded lazily on click

const isBinaryPath = (p) => BINARY_EXT.test(p || '');
const isBinaryText = (t) => typeof t === 'string' && t.slice(0, 8192).includes('\0');

/** Every file path in the project (eagerly loaded + lazy repo files), excluding OS metadata junk. */
function allProjectPaths(p = project) {
  if (!p) return [];
  const seen = new Set();
  for (const path of p.allPaths || []) if (path && !OS_JUNK.test(path)) seen.add(path);
  for (const path of p.texts?.keys() || []) if (path && !OS_JUNK.test(path)) seen.add(path);
  return [...seen].sort();
}

function hasProjectFile(path, p = project) {
  return Boolean(path && !OS_JUNK.test(path) && (p?.texts?.has(path) || p?.allPaths?.includes(path)));
}

function cachedProjectFile(path, p = project) {
  if (p?.texts?.has(path)) return p.texts.get(path);
  return extraTexts.get(p)?.get(path);
}

async function readProjectFile(path, p = project) {
  if (!p) return null;
  if (p.texts?.has(path)) return p.texts.get(path);
  const map = extraTexts.get(p);
  if (map?.has(path)) return map.get(path);
  if (!p.read) return null;
  const text = await p.read(path);
  if (!extraTexts.has(p)) extraTexts.set(p, new Map());
  extraTexts.get(p).set(path, text);
  return text;
}

const escapeHtml = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const highlightFor = (path) => (/\.(xml|xsd|wsdl|svg)$/i.test(path) ? highlightXml : escapeHtml);

/** Full-screen file viewer & editor in #main for ANY non-flow file (pom.xml, MUnit suites, YAML, JSON, DWL, README, CI, etc.). */
function renderSourceRoute(s) {
  const path = s.src;
  const line = +s.L || 0;
  const autoEdit = autoEditSourcePath === path;
  autoEditSourcePath = null;

  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  $('panel-resize').hidden = true;
  document.body.classList.remove('panel-wide');
  if (diff) renderDiffTree(null, null);
  else renderTree(null, null);

  const main = $('main');
  const fileName = path.split('/').pop();
  const isXml = /\.xml$/i.test(path);
  const isMunit = path.startsWith('src/test/munit/') && isXml;
  const isDwl = path.startsWith(RES_DIR) && path.endsWith('.dwl');
  const dwlRel = isDwl ? path.slice(RES_DIR.length) : null;
  const highlight = highlightFor(path);

  const backTarget = hasFile(s.file) ? s.file : defaultFile();
  const isMuleConfig = Boolean(path.startsWith(MULE_DIR) && isXml && (project.configFor(path) || diff?.configs?.has(path)));
  const backBtn = backTarget
    ? h('button.file-view-back', {
      type: 'button',
      title: `Back to ${backTarget.replace(MULE_DIR, '')}`,
      onclick: () => writeHash({ file: backTarget, flow: s.flow || null }, true),
    }, '← Flows')
    : null;
  const splitBtn = isMuleConfig
    ? h('button.file-view-back', {
      type: 'button',
      title: 'Show flows on top and XML underneath in parallel',
      onclick: () => {
        prefs.set('xml', '1');
        if (diff) prefs.set('xmlDiff', '1');
        writeHash({ file: path, flow: s.flow || null }, true);
      },
    }, 'Split view')
    : null;

  const actions = h('div.file-view-actions');
  const munitOut = h('div.munit-run-out', { hidden: true });
  const bodyWrap = h('div.file-view-body');

  // Diff mode: show full-width line-by-line / split diff for this file in #main
  if (diff) {
    const before = diff.base?.texts?.get(path) ?? null;
    const after = diff.head?.texts?.get(path) ?? null;
    const state = before == null ? 'added' : after == null ? 'removed' : before !== after ? 'changed' : null;
    if (s.rev === CHANGES && canEdit() && after != null && !isBinaryPath(path)) {
      actions.append(h('button.fh-btn-primary', {
        type: 'button',
        onclick: () => {
          autoEditSourcePath = path;
          const targetAt = s.ref && s.ref !== log.branches?.current ? s.ref : null;
          writeHash({ file: backTarget, flow: s.flow, rev: null, at: targetAt, src: path }, true);
        },
      }, 'Edit file'));
    }
    const diffBody = before === after
      ? h('div.empty-state', 'No changes to this file in this comparison.')
      : diffView(before ?? '', after ?? '', highlight, 1, 1, path);
    bodyWrap.replaceChildren(
      state ? h(`div.diff-status.${state}`, h('b', state === 'added' ? 'Added' : state === 'removed' ? 'Removed' : 'Changed')) : null,
      diffBody);
    main.replaceChildren(h('div.file-view',
      h('div.file-view-head',
        backBtn,
        splitBtn,
        h('div.file-view-title',
          h('strong', fileName),
          h('span.muted.mono', path)),
        h('span.spacer'),
        actions),
      bodyWrap));
    main.scrollTop = 0;
    return;
  }

  // Live / branch mode: full-screen code viewer & editor in #main
  const curProject = project;
  const editable = canEdit();
  const draft = activeEditStore();
  const draftEntry = draft?.has(path) ? draft.list().find((f) => f.path === path) : null;
  let loadedText = cachedProjectFile(path, curProject);
  let binary = isBinaryPath(path);

  const editBtn = editable ? h('button.fh-btn-primary', { type: 'button', hidden: true }, 'Edit file') : null;
  const saveBtn = editable ? h('button.fh-btn-primary', { type: 'button', hidden: true }, 'Save draft (⌘S)') : null;
  const cancelBtn = editable ? h('button.fh-btn-secondary', { type: 'button', hidden: true }, 'Cancel') : null;
  const playBtn = isDwl
    ? h('button', {
      type: 'button',
      onclick: () => openPlayground(cachedProjectFile(path, project) ?? loadedText ?? '', { name: fileName, source: { path } }),
    }, 'Playground')
    : null;
  const askBtn = h('button', { type: 'button', onclick: () => ask?.about() }, 'Ask');
  const delBtn = editable && canDeleteOnCurrentBranch(s)
    ? h('button.btn-danger', { type: 'button', hidden: true, onclick: () => deleteSourceFile(path, delBtn) }, 'Delete file')
    : null;

  if (saveBtn) actions.append(saveBtn);
  if (cancelBtn) actions.append(cancelBtn);
  if (editBtn) actions.append(editBtn);
  if (playBtn) actions.append(playBtn);
  if (isMunit && helperServer) {
    const runBtn = h('button', { type: 'button', hidden: true }, '▶ Run MUnit');
    runBtn.onclick = async () => {
      runBtn.disabled = true;
      munitOut.hidden = false;
      munitOut.replaceChildren(h('p.muted', `Running mvn test -Dmunit.test=${fileName}…`));
      try {
        const srv = typeof helperServer === 'function' ? await helperServer() : helperServer;
        if (!srv) throw new Error('Local helper not running.');
        const r = await fetch(`${srv.base}/api/munit/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(srv.token ? { 'X-MFV-Token': srv.token } : {}) },
          body: JSON.stringify({ suite: fileName }),
        });
        const j = await r.json();
        munitOut.replaceChildren(
          h(`div.munit-run-status${j.ok ? '.ok' : '.err'}`, `${j.ok ? '✓' : '✕'} ${j.summary || j.error} (${((j.ms || 0) / 1000).toFixed(1)}s)`),
          j.output ? h('details', h('summary', 'Maven output'), h('pre.code.mono', j.output)) : null);
      } catch (e) {
        munitOut.replaceChildren(h('div.munit-run-status.err', `✕ ${e.message}`));
      } finally {
        runBtn.disabled = false;
      }
    };
    actions.append(runBtn);
    (async () => {
      try {
        const srv = typeof helperServer === 'function' ? await helperServer() : helperServer;
        if (!srv) return;
        const r = await fetch(`${srv.base}/api/munit/info`, { headers: srv.token ? { 'X-MFV-Token': srv.token } : {} });
        const j = await r.json();
        if (j?.available) runBtn.hidden = false;
      } catch { /* helper/mvn absent */ }
    })();
  }
  actions.append(askBtn);
  if (delBtn) actions.append(delBtn);

  const dwlUsers = dwlRel ? (curProject.dwlUsers?.get(dwlRel) || []) : [];
  const dwlBar = dwlUsers.length
    ? h('div.file-view-meta',
      h('span.muted', 'Used by: '),
      ...dwlUsers.slice(0, 12).map((u) => h('a.chip', {
        onclick: () => navigate(u.flow.name, u.processor.id),
      }, `${u.flow.name} · ${u.processor.label || u.label}`)))
    : null;

  const setEditingUi = (on) => {
    if (editBtn) editBtn.hidden = on || binary || loadedText == null;
    if (saveBtn) saveBtn.hidden = !on;
    if (cancelBtn) cancelBtn.hidden = !on;
    if (delBtn) delBtn.hidden = on || binary || loadedText == null;
  };

  const MAX_RENDER_LINES = 3000;
  const showReadOnly = (cur) => {
    setEditingUi(false);
    const allLines = cur.split('\n');
    const makeRow = (l, i) => h(`div.src-line${i + 1 === line ? '.hl' : ''}`, { dataset: { n: i + 1 } }, h('code', { html: highlight(l) || ' ' }));
    const truncated = allLines.length > MAX_RENDER_LINES && !(line > MAX_RENDER_LINES);
    const shown = truncated ? allLines.slice(0, MAX_RENDER_LINES) : allLines;
    const codeView = h('div.src-view.file-code.mono', {
      title: editable ? 'Double-click to edit' : '',
      ondblclick: () => { if (editable && !binary) openEditor(); },
    }, shown.map(makeRow));
    if (truncated) {
      const more = h('button.text-diff-more', {
        type: 'button',
        onclick: () => { more.replaceWith(...allLines.slice(MAX_RENDER_LINES).map((l, idx) => makeRow(l, MAX_RENDER_LINES + idx))); },
      }, `Show remaining ${allLines.length - MAX_RENDER_LINES} lines`);
      codeView.append(more);
    }
    setTimeout(() => codeView.querySelector('.hl')?.scrollIntoView({ block: 'center' }));
    bodyWrap.replaceChildren(codeView);
  };

  const openEditor = () => {
    if (binary || loadedText == null) return;
    setEditingUi(true);
    const cur = cachedProjectFile(path, project) ?? loadedText;
    const crlf = /\r\n/.test(cur);
    const ta = h('textarea.src-edit-ta.file-edit-ta.mono', { spellcheck: 'false', 'aria-label': `Edit ${path}` }, lf(cur));
    const errEl = h('p.notice', { hidden: true });
    const save = async () => {
      const next = crlf ? ta.value.replace(/\r?\n/g, '\r\n') : ta.value;
      if (isXml) {
        const bad = parseError(next);
        if (bad) { errEl.textContent = `XML error: ${bad}`; errEl.hidden = false; return; }
      } else if (/\.json$/i.test(path)) {
        try { JSON.parse(next); } catch (e) { errEl.textContent = `JSON error: ${e.message}`; errEl.hidden = false; return; }
      }
      errEl.hidden = true;
      await saveSourceFile(path, next, saveBtn);
    };
    if (saveBtn) saveBtn.onclick = save;
    if (cancelBtn) cancelBtn.onclick = () => showReadOnly(cur);
    ta.onkeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.value = `${ta.value.slice(0, start)}  ${ta.value.slice(end)}`;
        ta.selectionStart = ta.selectionEnd = start + 2;
      }
    };
    bodyWrap.replaceChildren(errEl, ta);
    ta.focus();
  };

  if (editBtn) editBtn.onclick = openEditor;

  const readyText = (cur) => {
    if (isBinaryText(cur)) {
      binary = true;
      setEditingUi(false);
      bodyWrap.replaceChildren(h('div.empty-state', 'Binary file — text preview and editing aren’t available.'));
      return;
    }
    loadedText = cur;
    showReadOnly(cur);
    if (autoEdit) setTimeout(openEditor, 0);
  };

  if (binary) {
    bodyWrap.replaceChildren(h('div.empty-state', 'Binary file — text preview and editing aren’t available.'));
  } else if (loadedText !== undefined) {
    readyText(loadedText);
  } else {
    bodyWrap.replaceChildren(h('div.empty-state', `Loading ${fileName}…`));
    readProjectFile(path, curProject).then((text) => {
      if (project !== curProject || readHash().src !== path) return;
      readyText(text ?? '');
    }).catch((e) => {
      if (project !== curProject || readHash().src !== path) return;
      bodyWrap.replaceChildren(h('p.notice', `Could not read ${path}: ${e.message}`));
    });
  }

  main.replaceChildren(h('div.file-view',
    h('div.file-view-head',
      backBtn,
      splitBtn,
      h('div.file-view-title',
        h('strong', fileName),
        draftEntry ? h(`span.st.${draftEntry.before == null ? 'added' : 'changed'}`, draftEntry.before == null ? 'NEW' : 'MODIFIED') : null,
        h('span.muted.mono', path)),
      h('span.spacer'),
      actions),
    dwlBar,
    munitOut,
    bodyWrap));
  main.scrollTop = 0;
}

/** The details panel over the whole window and back (for DataWeave work, side by side). */
function toggleWide() {
  document.body.classList.toggle('panel-wide');
}

function closePanel() {
  if (document.body.classList.contains('panel-wide')) return document.body.classList.remove('panel-wide');
  const s = readHash();
  writeHash({ file: s.file, flow: s.flow }, false);
}

/** Draws what the address says; the Ask window follows it. */
async function route() {
  document.body.classList.remove('text-view');   // a text view has its own index of files in place of the sidebar
  await drawRoute();
  ask?.refresh();
  paintChangesButton();
  paintDraftBar();
  if (live && !prefs.get('tour') && !document.querySelector('.tour-offer, .tour')) offerTour({ onStart: startTour, onAnswer: () => prefs.set('tour', 'answered') });
}

// ------------------------------------------------------------------ tour

const TOUR = [
  ['.sidebar', 'Files and flows', 'Every Mule file and flow of the project. Click one to draw it on the canvas.'],
  ['#main', 'The canvas', 'Each flow as a card: its source, its steps left to right, its error handling below. Click a step for its settings, the errors it can raise and its history.'],
  ['#palette-open', 'Go anywhere', 'Jump to a flow, file or branch, or paste a link to a file or pull request. ⌘K from anywhere.'],
  ['#xml-toggle', 'XML', 'The file’s XML under the canvas, with the selected step’s lines marked.'],
  ['#history', 'History', 'Commits and pull requests: what each one changed, drawn on the canvas.'],
  ['#grid-toggle', 'Branches', 'The elements that differ between branches, side by side, before a merge.'],
  ['#overview-toggle', 'Overview', 'The app at a glance: entry points and their errors, the systems it calls, properties per environment, library versions, and how it calls the owner’s other apps.'],
  ['#checks-toggle', 'Checks', 'What is worth a second look: missing flows or files, secrets in plain text, entry points without error handling, and more, marked on the canvas too.'],
  ['#play-toggle', 'Playground', 'Run your own DataWeave against inputs and variables you give it.'],
  ['#connectors-toggle', 'Mule Palette', 'Drag routers, scopes, transformers, error handlers, or connectors onto the canvas to add them.'],
  ['#ask-toggle', 'Ask', 'Ask Claude Code or Codex about what is open, or ask for a change. Uses the local helper.'],
  ['#changes-toggle', 'Changes', 'Your changes, kept in this browser until you push them to a feature branch. Nothing goes to main.'],
];

function startTour() {
  prefs.set('tour', 'answered');
  document.querySelector('.tour-offer')?.remove();
  return runTour(TOUR.map(([sel, title, text]) => ({ target: () => document.querySelector(sel), title, text })));
}

let pendingRouteKey = null;

async function drawRoute() {
  if (!live) return;
  const seq = ++routeSeq;
  const s = readHash();
  const rev = s.rev && adapter.history ? s.rev : null;
  if (!rev && s.at && adapter.branches) log.branches ??= await adapter.branches();
  const atStore = !rev && s.at && !isSha(s.at) ? changesFor(s.at) : null;
  const atRev = !rev && s.at
    ? (log.branches?.tips?.[s.at] || (isSha(s.at) ? s.at : (atStore?.meta?.fromSha || tipOf(atStore?.meta?.from) || null)))
    : null;
  const at = atRev ? s.at : null;
  const draftBranch = !rev ? (at && !isSha(at) ? at : (!at ? (workBranch() || log.branches?.current || '') : '')) : '';
  const draftStore = draftBranch && !isStable(draftBranch) ? changesFor(draftBranch) : null;
  const draftVer = draftStore && draftStore.size > 0 ? draftStore.version : 0;
  const key = rev
    ? `${s.ref || ''}|${rev}|${s.base || ''}|${s.vs || ''}${rev === MERGED ? `|${s.from}|${mergeOf(s)?.version}` : ''}${rev === CHANGES ? `|${changesFor(s.ref)?.version}` : ''}`
    : at
      ? `at:${at}|d:${draftVer}`
      : draftVer ? `live:${draftBranch}|d:${draftVer}` : null;
  pendingRouteKey = key;
  const stripDraft = (k) => String(k || '').replace(/\|d:\d+$/, '');
  const inPlaceDraft = !rev && rendered.rev !== null && stripDraft(key) === stripDraft(rendered.rev);
  const firstDraftOverlay = !rev && rendered.rev === null && draftVer > 0;
  const backToCleanLive = !rev && key === null && typeof rendered.rev === 'string' && rendered.rev.startsWith('live:');
  const inPlaceChanges = rev === CHANGES && typeof rendered.rev === 'string' && rendered.rev.startsWith(`${s.ref || ''}|${CHANGES}|`);
  const smoothEdit = inPlaceDraft || firstDraftOverlay || backToCleanLive
    || (rev === CHANGES && (inPlaceChanges || Boolean(editing && editing.file === (s.file || defaultFile()))));
  const savedScroll = smoothEdit ? { top: $('main').scrollTop, left: $('main').scrollLeft } : null;
  if (key !== rendered.rev) {
    clearMultiSelect();
    if (at) {
      // another branch or pinned commit: if it has draft edits, overlay them live on top of the branch
      const label = isSha(at) ? at.slice(0, 7) : at;
      if (!smoothEdit) $('main').replaceChildren(h('div.empty-state', `Loading ${label}…`));
      let p;
      try {
        p = await projectAt(atRev);
      } catch (e) {
        if (seq === routeSeq) $('main').replaceChildren(h('p.notice', `Could not load ${label}: ${e.message}`));
        return;
      }
      if (seq !== routeSeq) return;
      if (draftStore?.size > 0) {
        const texts = new Map(draftStore.list().map((f) => [f.path, f.after]));
        p = p.withUpdatedFiles(texts);
        await applySecrets(p, env);
        if (seq !== routeSeq) return;
      }
      diff = null;
      project = p;
    } else if (rev) {
      // Keep the current canvas visible during in-place live edits (avoids blank "Loading…" flicker)
      if (!smoothEdit) $('main').replaceChildren(h('div.empty-state', 'Loading…'));
      let d;
      try {
        d = await loadDiff(rev, s.base, s.vs, s);
      } catch (e) {
        if (seq === routeSeq) $('main').replaceChildren(h('p.notice', `Could not load ${rev}: ${e.message}`));
        return;
      }
      if (seq !== routeSeq) return;
      diff = d;
      project = d.head;
    } else {
      diff = null;
      if (draftStore?.size > 0) {
        const texts = new Map(draftStore.list().map((f) => [f.path, f.after]));
        const overlaid = live.withUpdatedFiles(texts);
        await applySecrets(overlaid, env);
        if (seq !== routeSeq) return;
        project = overlaid;
      } else {
        project = live;
      }
    }
    rendered = { file: null, flow: null, rev: key };
    showWhere();
    await renderDiffBar(s);
    if (seq !== routeSeq) return;
  }
  $('impact-toggle').classList.toggle('active', !!s.impact);
  $('review-toggle').hidden = !rev;
  $('review-toggle').classList.toggle('active', !!s.review);
  $('prs-toggle').classList.toggle('active', !!currentPr(s));
  $('text-toggle').classList.toggle('active', !!s.text);
  // every view's button shows whether it is the one open, whichever view returns below
  $('grid-toggle').classList.toggle('active', !!s.grid);
  $('merge-toggle').classList.toggle('active', !!s.merge);
  $('changes-toggle').classList.toggle('active', !!s.changes || rev === CHANGES);
  $('overview-toggle').classList.toggle('active', !!s.app);
  $('checks-toggle').classList.toggle('active', !!s.checks);
  $('play-toggle').classList.toggle('active', !!s.play);
  // the canvas takes connectors dropped on it: the working copy, or the branch with its kept changes
  const hasSrcRoute = Boolean(s.src && (diff ? (diff.base.texts.has(s.src) || diff.head.texts.has(s.src) || hasProjectFile(s.src)) : hasProjectFile(s.src)));
  const canvasView = !hasSrcRoute && !s.changes && !(s.merge && mergeOf(s)) && !s.grid && !s.search && !s.app && !s.checks && !s.play && !(s.trace && project.flows.has(s.trace));
  paintConnectors(canvasView && (!rev || rev === CHANGES) && (!at || !isSha(at)));
  if (s.impact && rev) return renderImpactRoute();
  if (s.review && rev) return renderReviewRoute(s);
  if (s.text && rev) return renderTextRoute(s);
  if (s.changes) return renderChangesRoute(s, seq);
  if (s.merge && mergeOf(s)) return renderMergeRoute(s, seq);
  // these views read the version shown: in a comparison, its newer side
  if (s.grid) return renderGridView(s, seq);
  if (s.search) return renderSearchView(s, seq);
  if (s.app) return renderOverviewRoute(s);
  if (s.checks) return renderChecksRoute();
  if (s.trace && project.flows.has(s.trace)) return renderTraceRoute(s);
  if (s.play) return renderPlayView();
  if (hasSrcRoute) return renderSourceRoute(s);
  const file = hasFile(s.file) ? s.file : defaultFile();
  // a diff draws every changed file on one page; otherwise the canvas is one file
  const fileChanged = (diff ? 'diff' : file) !== rendered.canvas;
  const otherFile = file !== rendered.file;
  if (fileChanged) renderCanvas(file, s.sel, { preserveScroll: savedScroll, animate: !smoothEdit });
  else markSelection(s.sel);
  rendered.file = file;
  if (fileChanged && s.L && !diff) prefs.set('xml', '1');
  if (fileChanged || (diff && otherFile)) renderXml(file, s);
  if (fileChanged && !diff) paintCanvas(file);
  if (fileChanged && !diff) markChecks($('main'), projectChecks());
  if (fileChanged && diff) { markUntested(diff); markSides(diff); markReview(s); }
  const behavior = fileChanged ? 'instant' : 'smooth';
  const lines = fileChanged && !smoothEdit && parseLines(s.L);
  if (lines) pointAt(...lines, true);
  else if (!smoothEdit && s.sel && (fileChanged || s.sel !== rendered.sel)) scrollToId(s.sel, behavior);
  else if (!smoothEdit && s.flow && s.flow !== rendered.flow) scrollToFlow(s.flow, behavior);
  // files can be thousands of pixels apart: jump (skip when preserving scroll during live edits)
  else if (!smoothEdit && diff && file && (fileChanged || otherFile)) scrollToFile(file, 'instant');
  if (!fileChanged && s.sel !== rendered.sel) showLines(s.sel, true);
  rendered.flow = s.flow;
  rendered.sel = s.sel;
  if (diff) renderDiffTree(file, s.flow);
  else renderTree(file, s.flow);
  renderPanel(s);
}

function hasFile(path) {
  return diff ? diff.configs.has(path) : !!project.configFor(path);
}

function defaultFile() {
  if (diff) {
    const changed = [...diff.configs.values()].filter((c) => c.status);
    return (changed.find((c) => c.textChanged) || changed[0])?.path ?? null;
  }
  const main = project.configs.find((c) => /\/main\.xml$/.test(c.path));
  return (main || project.configs[0])?.path;
}

// ------------------------------------------------------------------ versions

const MAX_PROJECTS_AT = 8;

function projectAt(rev) {
  if (projectsAt.has(rev)) {
    // LRU touch so actively compared revisions stay warm while old history scrub revisions evict cleanly.
    const hit = projectsAt.get(rev);
    projectsAt.delete(rev);
    projectsAt.set(rev, hit);
    return hit;
  }
  const p = rev
    ? adapter.at(rev).then((a) => loadProject(a || { list: async () => [], read: async () => '' }, catalog))
      .then(async (loaded) => { await applySecrets(loaded, env); return loaded; })
    : loadProject({ list: async () => [], read: async () => '' }, catalog);
  p.catch(() => projectsAt.delete(rev));
  if (projectsAt.size >= MAX_PROJECTS_AT) projectsAt.delete(projectsAt.keys().next().value);
  projectsAt.set(rev, p);
  return p;
}

/** The diff for the URL's comparison; d.revs = {base, head} (head null: the working tree). */
async function loadDiff(rev, base, vs, s = {}) {
  const { with: withName, ref } = s;
  let d;
  if (rev === MERGED) {
    // the target after the merge, compared with the target: what a pull request into it would change
    const m = mergeOf(s);
    if (!m) throw new Error('nothing to merge');
    const [older, files, target] = await Promise.all([projectAt(vs), m.files, adapter.at(vs)]);
    const newer = await loadProject(mergedAdapter(target, files, m.resolutions), catalog);
    await applySecrets(newer, env);
    d = diffProjects(older, newer);
    d.revs = { base: vs, head: MERGED };
    d.libraries = [];
    d.libFlows = libFlows;
    return d;
  }
  if (rev === CHANGES) {
    // the branch with the changes kept here, compared with the branch (incremental rebuild: re-parses only edited files)
    const branch = ref || log.branches?.current || '';
    const tip = startOf(branch);
    const list = changesFor(branch).list();
    const texts = new Map(list.map((f) => [f.path, f.after]));
    const baseProj = tip ? await projectAt(tip) : live;
    const beforeExtras = new Map();
    for (const f of list) {
      if (f.before != null && !baseProj.texts.has(f.path)) beforeExtras.set(f.path, f.before);
    }
    const older = beforeExtras.size ? baseProj.withUpdatedFiles(beforeExtras) : baseProj;
    const newer = older.withUpdatedFiles(texts);
    await applySecrets(newer, env);
    d = diffProjects(older, newer);
    d.revs = { base: tip || 'HEAD', head: CHANGES, branch };
    d.libraries = [];
    d.libFlows = libFlows;
    return d;
  }
  if (rev === WORKTREE) {
    d = diffProjects(await projectAt('HEAD'), live);
    d.revs = { base: 'HEAD', head: null };
  } else if (base && vs) {
    // merge preview: what rev changed since base, and which of those elements vs changed too
    const [older, newer, other] = await Promise.all([projectAt(base), projectAt(rev), projectAt(vs)]);
    d = markConflicts(diffProjects(older, newer), diffProjects(older, other));
    d.revs = { base, head: rev };
  } else if (base) {
    const [older, newer] = await Promise.all([projectAt(base), projectAt(rev)]);
    d = diffProjects(older, newer);
    d.revs = { base, head: rev };
    // two branches tip to tip: which of them made each difference, from where they split
    const split = withName && adapter.mergeBase ? await adapter.mergeBase(base, rev).catch(() => null) : null;
    if (split && split !== base && split !== rev) {
      const at = await projectAt(split).catch(() => null);
      if (at) d.sides = { ...sidesOf(d, diffProjects(at, newer), diffProjects(at, older)), names: { head: ref || 'this branch', base: withName } };
    }
  } else {
    const commit = [...(log.all?.commits || []), ...(log.file?.commits || [])].find((c) => c.sha === rev || c.short === rev);
    const parent = commit ? commit.parents[0] || '' : `${rev}^`;
    const [older, newer] = await Promise.all([projectAt(parent), projectAt(commit?.sha || rev)]);
    d = diffProjects(older, newer);
    d.revs = { base: parent, head: commit?.sha || rev, commit };
  }
  if (libraries) await libraryUpgrades(d);
  return d;
}

/** Library upgrades between the two sides, and the library flows the newer side calls. */
async function libraryUpgrades(d) {
  d.libraries = [];
  d.libFlows = libFlows;
  if (!d.revs.base) return;
  try {
    const [a, b] = await Promise.all([adapter.at(d.revs.base), d.revs.head ? adapter.at(d.revs.head) : adapter]);
    const called = new Set();
    for (const f of d.head.flows.values()) walkFlow(f, (p) => { if (p.kind === 'flow-ref' && !p.dynamic && !d.head.flows.has(p.target)) called.add(p.target); });
    [d.libraries, d.libFlows] = await Promise.all([libraries.upgrades(d.base, d.head, a, b, called), libraries.flows(b)]);
  } catch { /* no pom or no library: nothing to say */ }
}

/**
 * Marks the elements d changed that `other` (the other side, since the same base) changed differently:
 * d.conflicts = their ids in d. The same edit on both sides (a merged or cherry-picked commit) is not one.
 * Elements match by doc:id, else flows and globals by name.
 */
function markConflicts(d, other) {
  const theirs = new Map([...other.byId.values()].filter((e) => isChange(e.item)).map((e) => [elementIdent(e), e.item]));
  const result = (item) => (item.diff === 'removed' ? null : item);
  d.conflicts = new Set([...d.byId.values()]
    .filter((e) => isChange(e.item) && theirs.has(elementIdent(e))
      && !sameElement(result(e.item), d.head, result(theirs.get(elementIdent(e))), other.head))
    .map((e) => e.item.id));
  return d;
}

/** Paths whose history matters for one config: the file and the DataWeave its flows use. */
function filePaths(file) {
  const paths = new Set([file]);
  for (const [path, users] of live.dwlUsers) {
    if (users.some((u) => u.flow.file === file)) paths.add(`src/main/resources/${path}`);
  }
  return [...paths];
}

async function commitList(file, ref = '') {
  if (log.ref !== ref) Object.assign(log, { ref, all: null, file: null, filePath: null });
  if (!log.all) log.all = await adapter.history([], ref);
  if (!log.fileOnly || !file) return log.all;
  if (log.filePath !== file) {
    log.file = await adapter.history(filePaths(file), ref);
    log.filePath = file;
  }
  return log.file;
}

async function renderDiffBar(s) {
  const { rev, base, ref, file, vs, into, with: withName } = s;
  document.body.classList.toggle('diff-mode', !!rev);
  $('colour-wrap').hidden = !!rev || !adapter.versions;
  $('history').classList.toggle('active', !!rev);
  $('diffbar').hidden = !rev;
  if (!rev) return stopReplay();
  if (!log.branches) log.branches = await adapter.branches();
  const { current: currentBranch, default: defaultBranch, branches } = log.branches;
  const branch = ref || currentBranch;
  $('branch').textContent = branch === currentBranch ? `${branch} (${hereLabel()})` : branch;
  $('branch').dataset.value = branch;
  $('branch').hidden = branches.length < 2;

  // a new branch (changes kept here, not pushed) has the commits of the branch it starts from
  const fresh = rev === CHANGES && ref && !tipOf(ref) ? changesFor(ref).meta : null;
  const list = await commitList(file || defaultFile(), fresh ? (fresh.from === currentBranch ? '' : fresh.from || '') : ref || '');
  const options = [];
  // the branch's own changes since the default branch are "All changes since", not a comparison (unless merged elsewhere)
  const compare = base && !(base === list.mergeBase && rev === list.head && (!into || into === defaultBranch));
  if (compare) options.push(h('option', { value: COMPARE }, vs ? `Merge preview into ${into || 'HEAD'}` : `Compared with ${withName || base.slice(0, 7)}`));
  const merge = mergeOf(s);
  if (merge) options.push(h('option', { value: MERGED }, `${into || defaultBranch} after the merge`));
  if (list.mergeBase && list.mergeBase !== list.head) {
    options.push(h('option', { value: RANGE }, `All changes since ${defaultBranch}`));
  }
  if (list.dirty) options.push(h('option', { value: WORKTREE }, 'Uncommitted changes'));
  for (const c of list.commits) options.push(h('option', { value: c.sha }, `${c.short}  ${c.subject}`));
  const select = $('commit');
  select.replaceChildren(...options);
  const current = list.commits.find((c) => c.sha === rev || c.short === rev);
  if (rev === CHANGES) select.prepend(h('option', { value: CHANGES }, 'Your changes'));
  else if (!current && !base && rev !== WORKTREE) select.prepend(h('option', { value: rev }, rev));
  select.value = rev === MERGED ? MERGED : compare ? COMPARE : base ? RANGE : current?.sha || rev;
  // the list to type into: the comparisons, then the commits with their author and date
  const bySha = new Map(list.commits.map((c) => [c.sha, c]));
  commitItems = [...select.options].map((o) => {
    const c = bySha.get(o.value);
    return c ? { value: c.sha, label: c.subject, sha: c.sha, author: c.author, date: c.date } : { value: o.value, label: o.text };
  });
  $('commit-pick').replaceChildren(h('span', select.selectedOptions[0]?.text || ''));
  const values = [...select.options].map((o) => o.value);
  const i = values.indexOf(select.value);
  $('newer').disabled = i <= 0;
  $('older').disabled = i < 0 || i >= values.length - 1;
  $('file-only').checked = log.fileOnly;
  // replay: the commits of the list, oldest on the left
  const steps = list.commits.map((c) => c.sha).reverse();
  const at = steps.indexOf(current?.sha);
  $('replay-wrap').hidden = steps.length < 3 || at < 0;
  $('scrub').max = steps.length - 1;
  $('scrub').value = at;
  $('replay').textContent = replaying ? '❚❚' : '▶';
  replaySteps = steps;
  const ahead = log.all.ahead;
  const conflicts = diff?.conflicts
    ? (diff.conflicts.size ? `${plural(diff.conflicts.size, 'element')} also changed on ${into || defaultBranch}` : `nothing here was also changed on ${into || defaultBranch}`)
    : '';
  $('commit-meta').classList.toggle('conflict', !!diff?.conflicts?.size);
  $('notes').onclick = () => showNotes(select.selectedOptions[0]?.text || rev);
  const kept = rev === CHANGES ? changesFor(branch).size : 0;
  $('commit-meta').textContent = rev === CHANGES ? [`${plural(kept, 'file')} changed in this browser, not pushed`, fresh ? `new branch from ${fresh.from}` : null].filter(Boolean).join(' · ')
    : rev === MERGED ? `what merging ${ref || currentBranch} would change on ${into || defaultBranch}`
    : compare ? conflicts
    : base ? [ahead ? plural(ahead, 'commit') : null, 'compared with where it branched off', conflicts || null].filter(Boolean).join(' · ')
    : current
      ? `${current.author} · ${new Date(current.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}${current.parents.length > 1 ? ' · merge, compared with first parent' : ''}`
      : rev === WORKTREE ? 'compared with HEAD' : '';
  fullTitle($('commit-meta'));
  paintMergeButtons(s, merge);
  $('commit-pick').title = select.selectedOptions[0]?.text || '';
}

/** Hovering a line cut short with "…" shows all of it. */
function fullTitle(el) {
  el.title = el.textContent;
}

function openCommit(rev, ref = readHash().ref) {
  const s = readHash();
  if (rev === MERGED && s.vs) return writeHash({ file: s.file, flow: s.flow, rev: MERGED, base: s.base, vs: s.vs, from: s.rev === MERGED ? s.from : s.rev, ref: s.ref, into: s.into }, true);
  if (rev === COMPARE) {
    if (s.rev === MERGED) writeHash({ file: s.file, flow: s.flow, rev: s.from, base: s.base, vs: s.vs, ref: s.ref, into: s.into }, true);
    return;
  }
  if (rev === RANGE) {
    return writeHash({ file: s.file, flow: s.flow, rev: log.all.head, base: log.all.mergeBase, vs: log.all.defaultHead, into: log.branches.default, ref }, true);
  }
  writeHash({ file: s.file, flow: s.flow, rev, base: null, ref }, true);
}

/** First thing worth showing on a branch: what it changes, else its newest commit. */
function firstOf(list) {
  if (list.mergeBase && list.mergeBase !== list.head) return RANGE;
  return list.dirty ? WORKTREE : list.commits[0]?.sha;
}

let commitItems = [];     // the History bar's list, for its picker
let replaying = null;     // interval while a replay runs
let replaySteps = [];
const REPLAY_MS = 2200;

function stopReplay() {
  clearInterval(replaying);
  replaying = null;
  $('replay').textContent = '▶';
}

/** Plays the file's commits forward from the one shown (from the oldest when the newest is shown). */
async function toggleReplay() {
  if (replaying) return stopReplay();
  if (!log.fileOnly) {
    log.fileOnly = true;
    await renderDiffBar(readHash());
  }
  let i = replaySteps.indexOf(readHash().rev);
  if (i < 0 || i >= replaySteps.length - 1) i = -1;
  const next = () => {
    i++;
    if (i >= replaySteps.length) return stopReplay();
    openCommit(replaySteps[i]);
  };
  next();
  replaying = setInterval(next, REPLAY_MS);
  $('replay').textContent = '❚❚';
}

function step(delta) {
  const values = [...$('commit').options].map((o) => o.value);
  const next = values[values.indexOf($('commit').value) + delta];
  if (next) openCommit(next);
}

// ------------------------------------------------------------------ views

function canvasCtx(selectedId) {
  const flows = diff ? diff.libFlows : libFlows;
  return {
    project, icons, selectedId, diff,
    onSelect: select,
    onNavigate: navigate,
    onCallers: showCallers,
    onTest: canEdit() && !diff ? writeTest : null,
    canDragStep: canEdit() && !diff,
    libraryFlow: flows ? (name) => flows.get(name) : null,
    libraryChanged: diff ? new Set(diff.libraries?.flatMap((l) => l.flows) || []) : null,
    onLibrary: (name) => { const s = readHash(); writeHash({ file: s.file, flow: s.flow, lib: name }, true); },
  };
}

// the canvas last drawn, kept while another view (Overview, Checks, ...) is open: coming back shows it again at once
let keptCanvas = null;   // {key, nodes, scroll}
const canvasKey = (file) => `${rendered.rev}|${diff ? 'diff' : file}`;

/** Before a view replaces the canvas: keep it (once per canvas). */
function leaveCanvas() {
  const main = $('main');
  if (rendered.canvas != null) keptCanvas = { key: canvasKey(rendered.canvas), nodes: [...main.childNodes], scroll: main.scrollTop };
  rendered.canvas = null;
}

function renderCanvas(file, selectedId, { preserveScroll = null, animate = true } = {}) {
  const main = $('main');
  rendered.canvas = diff ? 'diff' : file;
  rendered.flow = null;
  if (keptCanvas?.key === canvasKey(file)) {
    main.replaceChildren(...keptCanvas.nodes);
    main.scrollTop = keptCanvas.scroll;
    keptCanvas = null;
    markSelection(selectedId);
    return;
  }
  keptCanvas = null;
  main.replaceChildren();
  rendered.flow = null;
  if (diff && !file) {
    if (diff.revs?.head === CHANGES && !diff.files.length) {
      const s = readHash();
      const targetAt = s.ref && tipOf(s.ref) ? s.ref : null;
      main.append(h('div.empty-state',
        h('p', `No edits yet${s.ref ? ` on ${s.ref}` : ''}. Open the flows view to edit XML or drag connectors.`),
        h('button.btn', { onclick: () => writeHash({ file: null, flow: null, rev: null, at: targetAt }, true) }, 'Open flows')));
      return;
    }
    main.append(h('div.empty-state', diff.files.length ? 'No flow changes. See the changed files on the left.' : 'No changes in this commit.'));
    return;
  }
  if (diff) {
    const ctx = canvasCtx(selectedId);
    main.append(...[...diff.configs.values()].filter((c) => c.status || c.textChanged).map((c) => h('section.diff-file', { dataset: { file: c.path } },
      h('div.diff-file-head', h(`span.st.${c.status || 'changed'}${c.textChanged ? '' : '.indirect'}`, STATUS_LETTER[c.status] || (c.textChanged ? 'M' : '•')),
        c.path.replace(MULE_DIR, ''),
        diff.sides?.files.get(c.path) ? h('span.muted.diff-side', sideText(c.status || 'changed', diff.sides.files.get(c.path), diff.sides.names)) : null,
        h('span.spacer'),
        c.textChanged
          ? h('button.diff-xml-btn', {
            type: 'button',
            title: `Show ${c.path.replace(MULE_DIR, '')} XML diff underneath in parallel`,
            onclick: () => {
              prefs.set('xml', '1');
              prefs.set('xmlDiff', '1');
              rendered.file = c.path;
              writeHash({ file: c.path }, false);
              renderXml(c.path, readHash());
            },
          }, 'Split XML')
          : null,
        c.textChanged
          ? h('button.diff-xml-btn', {
            type: 'button',
            title: `Switch to full-screen XML diff of ${c.path.replace(MULE_DIR, '')}`,
            onclick: () => writeHash({ file: c.path, src: c.path }, true),
          }, 'Full XML')
          : null),
      renderConfig(c, ctx))));
    if (preserveScroll) {
      main.scrollTop = preserveScroll.top;
      main.scrollLeft = preserveScroll.left;
    } else {
      main.scrollTop = 0;
    }
    // a branch as it would be (your changes, a merge's result): it fills in, step by step (skipped on live in-place edits)
    if (animate && (diff.revs?.head === CHANGES || diff.revs?.head === MERGED)) reveal(main);
    return;
  }
  const config = diff ? diff.configs.get(file) : project.configFor(file);
  const error = project.errors.find((e) => e.path === file);
  if (error) main.append(h('p.notice', `${file}: ${error.message}`));
  if (config) main.append(renderConfig(config, canvasCtx(selectedId)));
  if (preserveScroll) {
    main.scrollTop = preserveScroll.top;
    main.scrollLeft = preserveScroll.left;
  } else {
    main.scrollTop = 0;
  }
}

/**
 * The canvas fills in: each file's heading, then its flows, each flow's steps left to right; what changed lands last
 * in its flow, with a ring. About two seconds at most, however much there is; nothing moves for reduced motion.
 */
function reveal(main) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const STEP = 55;
  const MAX = 1900;
  let t = 0;
  const at = (el, ms, cls = 'reveal-in') => { el.style.setProperty('--reveal', `${Math.min(ms, MAX)}ms`); el.classList.add(cls); };
  for (const file of main.querySelectorAll('.diff-file')) {
    at(file.querySelector('.diff-file-head') || file, t);
    t += STEP * 2;
    for (const flow of file.querySelectorAll('.flow')) {
      at(flow, t);
      t += STEP * 2;
      const nodes = [...flow.querySelectorAll('.node')];
      const changed = (n) => /diff-(added|changed|removed)/.test(n.className);
      for (const n of nodes.filter((x) => !changed(x))) { at(n, t); t += STEP; }
      for (const n of nodes.filter(changed)) { at(n, t, 'reveal-mark'); t += STEP * 3; }
    }
  }
  // done: the classes go, or the steps would play again when the canvas is put back
  setTimeout(() => main.querySelectorAll('.reveal-in, .reveal-mark').forEach((el) => el.classList.remove('reveal-in', 'reveal-mark')), Math.min(t, MAX) + 1400);
}

function markSelection(id) {
  document.querySelectorAll('#main .selected, #main .multi-selected').forEach((el) => el.classList.remove('selected', 'multi-selected'));
  if (id) document.querySelector(`#main [data-id="${CSS.escape(id)}"]`)?.classList.add('selected');
  for (const mid of multiSelected) {
    document.querySelector(`#main [data-id="${CSS.escape(mid)}"]`)?.classList.add('selected', 'multi-selected');
  }
  renderMultiBar();
}

function scrollToFlow(name, behavior) {
  const el = document.querySelector(`#main [data-flow="${CSS.escape(name)}"]`);
  if (!el) return;
  el.classList.remove('collapsed');
  el.scrollIntoView({ block: 'start', behavior });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

function scrollToFile(path, behavior) {
  document.querySelector(`#main [data-file="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'start', behavior });
}

function scrollToId(id, behavior) {
  const el = document.querySelector(`#main [data-id="${CSS.escape(id)}"]`);
  el?.closest('.flow')?.classList.remove('collapsed');
  el?.scrollIntoView({ block: 'center', inline: 'center', behavior });
}

// ------------------------------------------------------------------ playground

function renderPlayView() {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  $('panel-resize').hidden = true;
  renderTree(null, null);
  $('main').replaceChildren(renderPlaygroundView({ engine, project, env, ask, prefs, server: helperServer,
    scriptHistory: adapter.versions ? (source) => adapter.versions(source.path).then((v) => scriptHistory(v, source)) : null,
    keep: adapter.branches ? keepScript : null,
    openChanges: () => writeHash({ file: readHash().file, changes: '1' }, true) }));
  $('main').scrollTop = 0;
}

/** A script and its inputs (from a Run block) as a new playground, opened. */
function openPlayground(data) {
  // the branch the script was read from: where an edit to it goes back (a merge result has none)
  const s = readHash();
  const branch = s.rev === MERGED ? null : s.rev === CHANGES ? s.ref || log.branches?.current : viewBranch();
  addPlayground({ ...data, source: data.source && branch ? { ...data.source, branch, project: projectKey() } : data.source });
  writeHash({ file: s.file, play: '1' }, true);
}

// ------------------------------------------------------------------ branch grid

async function renderGridView(s, seq) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, null);
  log.branches ??= await adapter.branches();
  const { tips, branches } = log.branches;
  const names = s.grid.split(',').filter((n) => tips[n]);
  if (names.length < 2) names.push(...defaultColumns(log.branches).filter((n) => !names.includes(n)).slice(0, 2 - names.length));
  const main = $('main');
  main.replaceChildren(h('div.empty-state', `Loading ${names.join(', ')}…`));
  let rows;
  let columns;
  try {
    columns = await Promise.all(names.map(async (name) => ({ name, project: await projectAt(tips[name]) })));
    rows = gridRows(columns);
  } catch (e) {
    if (seq === routeSeq) main.replaceChildren(h('p.notice', `Could not load the branches: ${e.message}`));
    return;
  }
  if (seq !== routeSeq) return;
  const onColumns = (list) => writeHash({ file: s.file, grid: list.join(',') }, false);
  main.replaceChildren(renderGrid({
    icons, rows, columns: names, all: branches, current: log.branches.current,
    onColumns,
    // the column compared with the reference, at that element
    onCompare: (row, name) => writeHash({ ...(row.property ? { file: s.file, props: row.file } : { file: row.file, flow: row.flow, sel: row.ids[name] }),
      rev: tips[name], base: tips[names[0]], ref: name, with: names[0] }, true),
    onOpen: (row) => {
      const live = row.isFlow ? project.flows.get(row.label) : null;
      const id = live?.id || Object.values(row.ids)[0];
      writeHash({ file: row.file, flow: row.flow || live?.name, sel: project.byId.has(id) ? id : null }, true);
    },
  }));
  main.scrollTop = 0;
}

// ------------------------------------------------------------------ search every branch

const BRANCHES_SHOWN = 6;

async function renderSearchView(s, seq) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, null);
  const main = $('main');
  main.replaceChildren(h('div.empty-state', `Searching every branch for “${s.search}”…`));
  let r;
  try {
    [r] = await Promise.all([adapter.search(s.search), log.branches ? null : adapter.branches().then((b) => { log.branches = b; })]);
  } catch (e) {
    if (seq === routeSeq) main.replaceChildren(h('p.notice', `Search failed: ${e.message}`));
    return;
  }
  if (seq !== routeSeq) return;
  const { current, tips, branches } = log.branches;
  const mark = (text) => {
    const i = text.toLowerCase().indexOf(s.search.toLowerCase());
    return i < 0 ? text : [text.slice(0, i), h('mark', text.slice(i, i + s.search.length)), text.slice(i + s.search.length)];
  };
  const chips = (refs) => {
    const chip = (b) => h(`a.chip${b === current ? '.current' : ''}`, {
      title: b === current ? 'Your branch' : `Compare ${b} with yours`,
      onclick: (e) => { e.stopPropagation(); if (b !== current) writeHash({ file: refs.path, rev: tips[b], base: tips[current] || 'HEAD', ref: b, with: current }, true); },
    }, b);
    const list = refs.list;
    if (!r.incomplete && list.length === branches.length) return [h('span.muted', 'every branch')];
    const shown = list.slice(0, BRANCHES_SHOWN).map(chip);
    if (list.length > BRANCHES_SHOWN) {
      const more = h('a.chip.more', { onclick: (e) => { e.stopPropagation(); more.replaceWith(...list.slice(BRANCHES_SHOWN).map(chip)); } }, `+${list.length - BRANCHES_SHOWN}`);
      shown.push(more);
    }
    return shown;
  };
  const files = new Map();
  for (const hit of r.hits) {
    if (!files.has(hit.path)) files.set(hit.path, []);
    files.get(hit.path).push(hit);
  }
  const inc = r.incomplete;
  const incParts = inc ? [inc.branches ? plural(inc.branches, 'branch', 'branches') : null, inc.files ? plural(inc.files, 'file') : null].filter(Boolean).join(' and ') : '';
  main.replaceChildren(h('div.search-view',
    h('div.search-head', h('h2', `“${s.search}”`), h('span.muted', `${plural(r.hits.length, 'line')} in ${plural(files.size, 'file')}${r.truncated ? ' (first 500)' : ''} across ${plural(branches.length, 'branch', 'branches')}`)),
    inc ? h('p.notice', `Incomplete search: ${incParts} could not be read (rate limit or network error). Search again to retry unread branches.`) : null,
    r.hits.length ? null : h('p.empty-state', inc ? 'No matches in the branches and files read so far.' : 'No branch has it.'),
    [...files].map(([path, hits]) => {
      // lines on the same branches say so once, in the file's header
      const shared = hits.every((x) => x.refs.join() === hits[0].refs.join());
      return h('section.search-file',
      h('div.search-file-head', h('span.mono', path), shared ? h('div.search-refs', chips({ list: hits[0].refs, path })) : null),
      hits.map((hit) => h('div.search-hit', {
        // open the line here when this branch has the file; otherwise the first branch that has it
        onclick: () => (live.configFor(hit.path) && hit.refs.includes(current)
          ? (rendered.canvas = null, writeHash({ file: hit.path, L: `${hit.line}` }, true))
          : writeHash({ file: hit.path, rev: tips[hit.refs[0]], base: tips[current] || 'HEAD', ref: hit.refs[0], with: current }, true)),
      },
      h('span.search-line.mono', hit.line), h('code.search-text', mark(hit.text)),
      shared ? null : h('div.search-refs', chips({ list: hit.refs, path: hit.path })))));
    })));
  main.scrollTop = 0;
}

// ------------------------------------------------------------------ XML pane

const xmlShown = () => prefs.get('xml') === '1';
const xmlDiffMode = () => prefs.get('xmlDiff') !== '0';
/** Where the XML pane's file is drawn: the canvas, or in a comparison that file's section (its newer side). */
const xmlRoot = () => (diff ? document.querySelector(`#main section.diff-file[data-file="${CSS.escape(rendered.file || '')}"]`) : $('main'));
// an element of the comparison's older side only (removed): its lines are not in the file shown
const shownSide = (el) => !el.closest('[data-id^="was:"]');

function renderXml(file, s) {
  xml = null;
  // In diff mode, if `file` isn't a changed Mule XML, fall back to the first changed Mule XML config so XML toggle always shows something useful.
  if (diff && (!file || (!diff.base?.texts?.has(file) && !diff.head?.texts?.has(file)))) {
    const firstChanged = [...diff.configs.values()].find((c) => c.textChanged || c.status);
    if (firstChanged) file = firstChanged.path;
  }
  const config = project.configFor(file);
  const hasDiffTexts = Boolean(diff && file && (diff.base?.texts?.has(file) || diff.head?.texts?.has(file)));
  const pane = $('xml');
  if (editing) {
    // the editor stays while its file and branch are drawn (each change kept redraws the canvas)
    if (editing.file === file && editing.branch === changesBranch()) {
      pane.hidden = false;
      if (!pane.contains(editing.editor.el)) { pane.querySelector('.xml-view')?.remove(); pane.querySelector('.xml-diff-split')?.remove(); pane.append(editing.editor.el); }
      return;
    }
    endEdit(false);
  }
  pane.querySelector('.xml-edit')?.remove();
  pane.hidden = !xmlShown() || (!config && !hasDiffTexts);
  $('xml-toggle').classList.toggle('active', xmlShown());
  const prevView = pane.querySelector('.xml-view, .xml-diff-split');
  const prevScroll = prevView && prevView.dataset.file === file ? { top: prevView.scrollTop, left: prevView.scrollLeft } : null;
  prevView?.remove();
  if (pane.hidden) return;

  // In comparison mode, default to red/green XML diff underneath the visual canvas, with a 1-click toggle to Full XML or Full screen!
  if (hasDiffTexts && (xmlDiffMode() || !config)) {
    const before = diff.base?.texts?.get(file) ?? '';
    const after = diff.head?.texts?.get(file) ?? '';
    const shortName = file.replace(MULE_DIR, '');
    const body = before === after
      ? h('div.empty-state', `No XML text changes in ${shortName} in this comparison.`)
      : diffView(before, after, highlightXml, 1, 1, file);
    const wrap = h('div.xml-diff-split', { dataset: { file } },
      h('div.xml-split-head',
        h('span.mono', shortName),
        h('div.seg.xml-split-seg',
          h('button.active', { type: 'button', onclick: () => { prefs.set('xmlDiff', '1'); renderXml(file, readHash()); } }, 'XML diff'),
          config ? h('button', { type: 'button', onclick: () => { prefs.set('xmlDiff', '0'); renderXml(file, readHash()); } }, 'Full XML') : null),
        h('span.spacer'),
        h('button.diff-xml-btn', { type: 'button', title: 'Open full-screen XML diff', onclick: () => writeHash({ file, src: file }, true) }, 'Full screen'),
        h('button.icon-btn', { type: 'button', title: 'Close XML pane', onclick: () => { prefs.set('xml', '0'); renderXml(file, readHash()); } }, '×')),
      h('div.xml-split-body', body));
    pane.append(wrap);
    if (prevScroll) { wrap.querySelector('.xml-split-body').scrollTop = prevScroll.top; }
    return;
  }

  xml = xmlPane(config.source, (from, to) => {
    const p = new URLSearchParams(location.hash.slice(1));
    p.set('L', from === to ? `${from}` : `${from}-${to}`);
    window.history.replaceState(null, '', `#${p}`);
    pointAt(from, to);
  }, adapter.versions && project === live ? elementHistory(file) : null, canEdit() ? (anchor) => startEdit(file, anchor) : null);
  xml.el.dataset.file = file;
  if (hasDiffTexts) {
    const shortName = file.replace(MULE_DIR, '');
    xml.el.prepend(h('div.xml-split-head',
      h('span.mono', shortName),
      h('div.seg.xml-split-seg',
        h('button', { type: 'button', onclick: () => { prefs.set('xmlDiff', '1'); renderXml(file, readHash()); } }, 'XML diff'),
        h('button.active', { type: 'button', onclick: () => { prefs.set('xmlDiff', '0'); renderXml(file, readHash()); } }, 'Full XML')),
      h('span.spacer'),
      h('button.diff-xml-btn', { type: 'button', title: 'Open full-screen XML diff', onclick: () => writeHash({ file, src: file }, true) }, 'Full screen'),
      h('button.icon-btn', { type: 'button', title: 'Close XML pane', onclick: () => { prefs.set('xml', '0'); renderXml(file, readHash()); } }, '×')));
  }
  pane.append(xml.el);
  if (prevScroll) { xml.el.scrollTop = prevScroll.top; xml.el.scrollLeft = prevScroll.left; }
  if (s.sel) showLines(s.sel, false);
}

// ------------------------------------------------------------------ editing the XML

let editing = null;   // {file, branch, editor, store, base, crlf, kept, off}
let keepTimer = 0;
let startingEdit = false;

/** A named branch opened via #at=<branch> is editable; a pinned commit SHA is read-only. */
const isEditableAt = (at = readHash().at) => !!(at && !isSha(at));

/** Deleting components is only allowed on a new or feature branch — never on a target/stable branch (main, qa, preprod, etc.). */
function canDeleteOnCurrentBranch(s = readHash()) {
  if (!canEdit()) return false;
  const activeBranch = s.rev === CHANGES
    ? (s.ref || log.branches?.current || '')
    : (s.at && !isSha(s.at) ? s.at : (workBranch() || log.branches?.current || ''));
  if (!activeBranch) return false;
  if (adapter?.pullRequest?.target && activeBranch === adapter.pullRequest.target && !s.rev) return false;
  return !isStable(activeBranch);
}

/** The file can be edited here: a code host with branches, the working copy (with or without draft edits), a named branch, or the branch with its changes. */
const canEdit = () => {
  const s = readHash();
  return !!(live && adapter?.branches && ((!s.rev && (!s.at || !isSha(s.at))) || s.rev === CHANGES));
};

// a textarea has \n lines only: a file written with \r\n gets them back when kept, or every line would be a change
const lf = (t) => t.replace(/\r\n/g, '\n');

async function startEdit(file, anchor) {
  if (startingEdit || editing) return;   // a second click while the first is still opening
  startingEdit = true;
  try {
    anchor.parentElement?.querySelectorAll('.xml-edit-error').forEach((x) => x.remove());
    const store = await editStore(anchor);
    if (!store) return;
    const base = await branchText(store.branch, file);
    if ((rendered.file || readHash().file) !== file) return;   // moved on to another file meanwhile
    const kept = store.textOf(file);
    const text = kept !== undefined ? kept : base;
    if (text == null) return anchor.after(h('span.xml-edit-error', ` ${file} is not on ${store.branch}.`));
    let leaving = false;
    let xmlFastCfg = readFastHintsSync();
    let editorRef = null;
    loadFastHints(helperServer).then((loaded) => { xmlFastCfg = loaded; editorRef?.refreshHints?.(); });
    const offFastHints = onFastHintsChanged((next) => { xmlFastCfg = next; suggestCache.clear(); editorRef?.refreshHints?.(); });
    const editor = xmlEditor({
      text: lf(text),
      state: `Changes go to ${store.branch}`,
      data: () => editData(file, editor.value()),
      onInput: (t) => { leaving = false; keepLater(t); },
      ai: {
        configured: () => isFastHintsConfigured(xmlFastCfg),
        on: () => Boolean(xmlFastCfg.enabled && isFastHintsConfigured(xmlFastCfg)),
        fillPicker: (sel) => fillHintsSwitcher(sel, xmlFastCfg),
        selectProvider: async (val, btn) => {
          if (val === ADD_HINT_KEY_VALUE) {
            editorRef?.refreshHints?.();
            return openFastHintsPopover(btn, {
              initial: xmlFastCfg,
              server: helperServer,
              onSaved: (saved) => { xmlFastCfg = saved; suggestCache.clear(); editorRef?.refreshHints?.(); },
            });
          }
          xmlFastCfg = await saveFastHints({ ...xmlFastCfg, enabled: true, active: val }, helperServer);
          suggestCache.clear();
          editorRef?.refreshHints?.();
        },
        toggle: async (on) => { xmlFastCfg = await saveFastHints({ ...xmlFastCfg, enabled: Boolean(on) }, helperServer); editorRef?.refreshHints?.(); },
        configure: (btn) => openFastHintsPopover(btn, {
          initial: xmlFastCfg,
          server: helperServer,
          onSaved: (saved) => { xmlFastCfg = saved; suggestCache.clear(); editorRef?.refreshHints?.(); },
        }),
        suggest: (b, a, sig) => aiSuggestFast(xmlFastCfg, b, a, sig),
      },
      onDone: () => {
        // XML that does not parse is not kept: said, and a second Done leaves without it
        const bad = parseError(editor.value());
        if (bad && !leaving) { leaving = true; editor.setError(`Not kept: ${bad}. Fix it, or press Done again to leave without it.`); return; }
        endEdit(true);
      },
    });
    editorRef = editor;
    const ed = { file, branch: store.branch, editor, store, base, crlf: /\r\n/.test(base ?? text), kept: lf(text), offHints: offFastHints };
    // another feature changed the file meanwhile (a connector dropped, an Ask edit, Discard): the editor shows it
    ed.off = store.onChange(() => {
      if (editing !== ed) return;
      const now = lf(store.textOf(file) ?? base ?? '');
      if (now !== ed.kept) { clearTimeout(keepTimer); ed.kept = now; editor.setText(now); }
    });
    editing = ed;
    prefs.set('xml', '1');
    const pane = $('xml');
    pane.hidden = false;
    pane.querySelector('.xml-view')?.remove();
    pane.append(editor.el);
    editor.focus();
  } finally {
    startingEdit = false;
  }
}

function parseError(text) {
  try { parseXml(text); return ''; } catch (e) { return e.message; }
}

/** Keeps the editor's text as the branch's change when it parses. -> whether it did. */
function keepText(ed, text, validated = false) {
  if (!validated && parseError(text)) return false;
  ed.kept = text;
  ed.store.set(ed.file, ed.base, ed.crlf ? text.replace(/\n/g, '\r\n') : text, undefined, { label: `Edit ${ed.file.split('/').pop()}` });
  return true;
}

/** Flushes any un-debounced valid XML edit in the open editor before a Flow UI mutation reads the file. */
function flushPendingXmlEdit(file) {
  if (!editing || editing.file !== file) return;
  clearTimeout(keepTimer);
  const text = editing.editor.value();
  if (text !== editing.kept) keepText(editing, text);
}

/** The text, when it parses, kept as the branch's change; then the canvas updates live in place (never hijacking to History diff). */
function keepLater(text) {
  clearTimeout(keepTimer);
  const ed = editing;
  keepTimer = setTimeout(() => {
    if (editing !== ed) return;
    const bad = parseError(text);
    if (bad) { ed.editor.setError(`Not kept: ${bad}`); return; }
    ed.editor.setError(null);
    keepText(ed, text, true);
    const s = readHash();
    const ref = ed.branch === log.branches?.current ? null : ed.branch;
    if (s.rev === CHANGES && (s.ref || null) === ref) {
      if (!ed.store.size) {
        const targetAt = ref && tipOf(ed.branch) ? ed.branch : (ed.store.meta?.from && ed.store.meta.from !== log.branches?.current ? ed.store.meta.from : null);
        writeHash({ file: ed.file, flow: s.flow, rev: null, at: targetAt }, true);
      } else {
        route();
      }
      return;
    }
    const targetAt = ref ? ed.branch : null;
    if (!s.rev && (s.at || null) === targetAt) route();
    else writeHash({ file: ed.file, flow: s.flow, rev: null, at: targetAt }, true);
  }, 150);
}

/** redraw: Done (the canvas drawn again); else leaving for another file or branch: what was typed is still kept. */
function endEdit(redraw) {
  clearTimeout(keepTimer);
  const ed = editing;
  if (ed) {
    const text = ed.editor.value();
    if (text !== ed.kept) keepText(ed, text);   // the last half second of typing, when it parses
    ed.off?.();
    ed.offHints?.();
    ed.editor.destroy?.();
    ed.editor.el.remove();
  }
  editing = null;
  if (redraw) { rendered.rev = null; route(); }
}

// what the editor suggests: the project's own words, read once per project from already-parsed ASTs
function schemaForQname(qname) {
  if (!qname) return null;
  if (activeSchemas[qname]) return activeSchemas[qname];
  if (!qname.includes(':') && activeSchemas[`core:${qname}`]) return activeSchemas[`core:${qname}`];
  return null;
}

const editWords = new WeakMap();
function editData(file, text) {
  if (!editWords.has(project)) {
    const attrs = new Map();
    const names = new Set();
    const walk = (n) => {
      if (!n) return;
      names.add(n.qname);
      if (!attrs.has(n.qname)) attrs.set(n.qname, new Set());
      for (const a of Object.keys(n.attrs)) if (!a.startsWith('xmlns')) attrs.get(n.qname).add(a);
      n.children.forEach(walk);
    };
    for (const c of project.configs) {
      for (const g of c.globals || []) walk(g.node);
      for (const f of c.flows || []) walk(f.node);
    }
    const properties = [...new Set(project.propertyFiles.flatMap((pf) => Object.keys(pf.values)))].sort();
    const configs = [...project.globals.keys()].sort();
    const flows = [...project.flows.keys()].filter((n) => n).sort();
    editWords.set(project, { attrs, names: [...names], properties, configs, flows });
  }
  const w = editWords.get(project);
  return {
    elements: elementNames(text, catalog.connectors, w.names),
    attributes: (q) => {
      const sch = schemaForQname(q)?.attrs;
      const schKeys = sch
        ? Object.keys(sch).sort((a, b) => (Boolean(sch[b].req) - Boolean(sch[a].req)) || a.localeCompare(b))
        : [];
      return [...new Set([...schKeys, ...(w.attrs.get(q) || [])])];
    },
    attrValues: (q, a) => {
      const m = schemaForQname(q)?.attrs?.[a];
      if (!m) return null;
      if (m.enum?.length) return m.enum;
      if (m.type === 'bool') return ['true', 'false'];
      return null;
    },
    attrHint: (q, a) => {
      const m = schemaForQname(q)?.attrs?.[a];
      if (!m) return '';
      if (m.req) return 'required';
      if (m.type === 'bool') return 'boolean';
      if (m.enum?.length) return 'enum';
      if (m.def) return `default: ${m.def}`;
      return '';
    },
    configs: w.configs,
    flows: w.flows,
    properties: w.properties,
  };
}

// Fast direct-API XML/CDATA ghost suggestions (~150–650 ms, never spawns slow local CLIs).
const suggestCache = new Map();
async function aiSuggestFast(state, before, after, signal) {
  const cfg = activeFastHint(state);
  if (!cfg) return { text: '' };
  const pre = before.slice(-1800);
  const post = after.slice(0, 500);
  const cacheKey = `${cfg.provider}|${cfg.model}\0${pre}\0${post}`;
  if (suggestCache.has(cacheKey)) return { text: suggestCache.get(cacheKey) };
  const inCdata = before.lastIndexOf('<![CDATA[') > before.lastIndexOf(']]>');
  const p = providerById(cfg.provider);
  const prompt = p.kind === 'fim'
    ? pre
    : `${inCdata ? 'Complete DataWeave 2.0 inside Mule 4 XML CDATA' : 'Complete Mule 4 XML'} at ⟨CURSOR⟩.\n\n${pre}⟨CURSOR⟩${post}`;
  const r = await runFastHint({ cfg, prompt, suffix: post, signal, server: helperServer });
  if (signal.aborted) return { text: '' };
  if (r.error) return { error: r.error };
  let s = (r.text || '').replace(/^\s*```[a-z]*\n?|\n?```\s*$/g, '');
  if (!s.trim() || s.length > 1200) return { text: '' };
  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (!line.trim()) s = s.replace(/^[ \t]+/, '').replace(/\s+$/, '');
  else {
    const typed = line.trimStart();
    const reply = s.trimStart();
    for (let n = Math.min(typed.length, reply.length); n >= 3; n--) {
      if (reply.startsWith(typed.slice(-n))) { s = reply.slice(n); break; }
    }
    s = s.replace(/\s+$/, '');
  }
  if (suggestCache.size >= 40) suggestCache.delete(suggestCache.keys().next().value);
  if (s) suggestCache.set(cacheKey, s);
  return { text: s };
}

/** "20" or "20-25" (also GitHub's "L20-L25") -> [20, 25] */
function parseLines(L) {
  const m = /^L?(\d+)(?:-L?(\d+))?$/.exec(L || '');
  return m && [+m[1], +(m[2] || m[1])].sort((a, b) => a - b);
}

/**
 * Pulses the canvas elements that XML lines from..to define: those wholly inside the lines
 * (outermost only), else the smallest element around them. From a link (scroll), the pane also shows the lines.
 */
function pointAt(from, to, scroll = false) {
  const els = [...(xmlRoot()?.querySelectorAll('[data-line]') || [])].filter(shownSide)
    .map((el) => ({ el, from: +el.dataset.line, to: +el.dataset.end }));
  const inside = els.filter((e) => e.from >= from && e.to <= to);
  let hits = inside.filter((e) => !inside.some((o) => o !== e && o.el.contains(e.el)));
  if (!hits.length) {
    const around = els.filter((e) => e.from <= from && e.to >= to);
    hits = around.length ? [around.reduce((a, b) => (b.to - b.from < a.to - a.from ? b : a))] : [];
  }
  document.querySelectorAll('#main .xml-hit').forEach((el) => el.classList.remove('xml-hit'));
  for (const { el } of hits) el.closest('.flow')?.classList.remove('collapsed');
  void document.body.offsetWidth;
  hits.forEach(({ el }) => el.classList.add('xml-hit'));
  xmlIds = hits.map(({ el }) => el.closest('[data-id]')?.dataset.id).filter(Boolean);
  // two smooth scrolls started together cancel each other, and a link opens the page anyway
  const behavior = scroll ? 'instant' : 'smooth';
  hits[0]?.el.scrollIntoView({ block: scroll ? 'center' : 'nearest', inline: 'nearest', behavior });
  const targets = hits.map((e) => [e.from, e.to]);
  xml?.show(scroll ? [[from, to]] : targets, { scroll: scroll && behavior, pulse: scroll, targets });
}

/** Marks the XML lines of the selected element. */
function showLines(id, pulse) {
  if (!xml) return;
  document.querySelectorAll('#main .xml-hit').forEach((el) => el.classList.remove('xml-hit'));
  const el = id && xmlRoot()?.querySelector(`[data-id="${CSS.escape(id)}"][data-line]`);
  xmlIds = el ? [id] : [];
  xml.show(el ? [[+el.dataset.line, +el.dataset.end]] : [], { scroll: pulse ? 'smooth' : 'instant', pulse });
}

// ------------------------------------------------------------------ element history

function fileVersions(file) {
  if (!versions.has(file)) {
    const p = adapter.versions(file).then((v) => new FileVersions(v, live.configFor(file).source));
    p.catch(() => versions.delete(file));
    versions.set(file, p);
  }
  return versions.get(file);
}

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const shortDate = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The XML pane's history button: what changed the marked elements, and where their copy differs. */
function elementHistory(file) {
  const of = async (ranges) => {
    const fv = await fileVersions(file);
    const keys = fv.keysAt(ranges);
    return keys.length ? { fv, ...fv.history(keys) } : null;
  };
  return {
    async label(ranges) {
      const r = await of(ranges);
      if (!r) return null;
      const changes = r.commits.length + (r.uncommitted ? 1 : 0);
      const changedThere = r.branches.filter((b) => b.state !== 'behind').length;
      return [changes ? plural(changes, 'change') : 'History', changedThere ? plural(changedThere, 'branch', 'branches') : null]
        .filter(Boolean).join(' · ');
    },
    async open(ranges, anchor) {
      const r = await of(ranges);
      if (!r) return;
      const sel = xmlIds[0];
      const s = readHash();
      const go = (state) => { pop.remove(); writeHash({ file: s.file, flow: s.flow, sel, ...state }, true); };
      const item = (onclick, title, meta) => h('li', h('a', { onclick, title }, title), meta ? h('div.muted', meta) : null);
      const current = (log.branches ??= await adapter.branches()).current || 'HEAD';
      const head = r.fv.v.head.sha;
      // a branch opens as a merge preview of the side that changed the element since they split
      const preview = (b) => (b.state === 'behind'
        ? { rev: head, base: b.base.sha, vs: b.sha, into: b.name, ref: null }
        : { rev: b.sha, base: b.base?.sha || head, vs: head, into: current, ref: b.name });
      const group = (state, title, absent) => {
        const list = r.branches.filter((b) => b.state === state);
        return list.length ? [h('div.pop-group', title(list.length)),
          h('ul.links', list.map((b) => item(() => go(preview(b)), b.name, b.absent ? absent : null)))] : [];
      };
      const pop = h('div.popover.history-pop',
        group('diverged', (n) => `Changed here and on ${plural(n, 'branch', 'branches')}`, 'removed there'),
        group('ahead', (n) => `Changed on ${plural(n, 'branch', 'branches')}`, 'removed there'),
        group('behind', (n) => `Older on ${plural(n, 'branch', 'branches')}`, 'not there yet'),
        h('div.pop-group', 'Changes'),
        h('ul.links',
          r.uncommitted ? item(() => go({ rev: WORKTREE, base: null, ref: null }), 'Uncommitted changes') : null,
          r.commits.map((c) => item(
            // a commit off this branch opens on a branch that has it
            () => go({ rev: c.sha, base: null, ref: c.onHead ? null : c.source || null }), c.subject,
            [c.short, c.author, shortDate(c.date), c.kind !== 'changed' ? c.kind : null].filter(Boolean).join(' · ')))),
        !r.commits.length && !r.uncommitted ? h('div.muted', 'No commits change it in the last 300 of this file.') : null);
      document.querySelector('.popover')?.remove();
      const box = anchor.getBoundingClientRect();
      document.body.append(pop);
      const height = pop.offsetHeight;
      pop.style.left = `${Math.max(8, box.right - pop.offsetWidth)}px`;
      pop.style.top = `${box.top - height - 4 > 8 ? box.top - height - 4 : box.bottom + 4}px`;
      setTimeout(() => document.addEventListener('click', (e) => { if (!pop.contains(e.target)) pop.remove(); }, { once: true }));
    },
  };
}

/**
 * A drag handle that sizes `el` along one axis. dir: +1 when dragging right/down makes it bigger, -1 when left/up does.
 * The size is kept in prefs under `pref`; double-clicking the handle goes back to the stylesheet's size.
 * collapse(): called (and nothing kept) when dragged below `collapseBelow`.
 */
function dragResize(handle, el, { axis = 'x', dir = 1, pref, min, max, collapseBelow = 0, collapse = null }) {
  const prop = axis === 'x' ? 'width' : 'height';
  const saved = +prefs.get(pref);
  if (saved) el.style[prop] = `${saved}px`;
  handle.ondblclick = () => { el.style[prop] = ''; prefs.set(pref, ''); };
  handle.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = axis === 'x' ? e.clientX : e.clientY;
    const size = axis === 'x' ? el.offsetWidth : el.offsetHeight;
    let want = size;
    document.body.classList.add(axis === 'x' ? 'resizing' : 'resizing-y');
    const move = (ev) => {
      want = size + dir * ((axis === 'x' ? ev.clientX : ev.clientY) - start);
      el.style[prop] = `${Math.max(min, Math.min(max(), want))}px`;
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing', 'resizing-y');
      // shown again at the size it had before this drag
      if (collapse && want < collapseBelow) { el.style[prop] = `${size}px`; collapse(); return; }
      prefs.set(pref, axis === 'x' ? el.offsetWidth : el.offsetHeight);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up, { once: true });
  };
}

/** The file list: drag its edge to size it, the button at the top left (or ⌘B) hides and shows it. */
function setupSidebar() {
  // narrow (the side panel, a small window): the list opens over the canvas until a flow is picked, and is not kept
  const narrow = window.matchMedia('(max-width: 900px)');
  const drawer = (on) => document.body.classList.toggle('sidebar-open', on);
  $('tree').addEventListener('click', (e) => { if (narrow.matches && e.target.closest('a')) drawer(false); });
  $('main').addEventListener('pointerdown', () => drawer(false));
  narrow.addEventListener('change', () => drawer(false));
  // what fixed panels sit below: the top bar and the comparison bar wrap when narrow
  const bars = () => document.documentElement.style.setProperty('--bars', `${document.querySelector('.layout').getBoundingClientRect().top}px`);
  new ResizeObserver(bars).observe(document.querySelector('.topbar'));
  new ResizeObserver(bars).observe($('diffbar'));
  const shown = (on) => {
    document.body.classList.toggle('sidebar-hidden', !on);
    prefs.set('sidebar', on ? '' : 'hidden');
    $('sidebar-toggle').title = `${on ? 'Hide' : 'Show'} the file list (⌘B)`;
  };
  shown(prefs.get('sidebar') !== 'hidden');
  $('sidebar-toggle').onclick = () => (narrow.matches ? drawer(!document.body.classList.contains('sidebar-open')) : shown(document.body.classList.contains('sidebar-hidden')));
  dragResize($('sidebar-resize'), document.querySelector('.sidebar'), {
    pref: 'sidebarWidth', min: 160, max: () => Math.min(560, window.innerWidth - 420), collapseBelow: 110, collapse: () => shown(false),
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); $('sidebar-toggle').click(); }
  });
}

function setupPanelResize() {
  dragResize($('panel-resize'), $('panel'), { dir: -1, pref: 'panelWidth', min: 320, max: () => window.innerWidth - 360 });
}

function setupXmlPane() {
  $('xml-toggle').onclick = () => {
    prefs.set('xml', xmlShown() ? '0' : '1');
    renderXml(rendered.file, readHash());
  };
  dragResize($('xml').querySelector('.xml-resize'), $('xml'), { axis: 'y', dir: -1, pref: 'xmlHeight', min: 80, max: () => window.innerHeight - 160 });
}

function renderPanel(s) {
  const panel = $('panel');
  const editable = canEdit();
  const deletable = canDeleteOnCurrentBranch(s);
  const canEditLive = editable && !diff;
  const ctx = { project, icons, env, diff, schemas: activeSchemas, engine, compareEngine: diff ? engine : null, onNavigate: navigate, onSelect: select, openDwl, close: closePanel, askKey, toggleWide, openPlayground,
    onAsk: () => ask.about(),
    onDelete: deletable ? deleteElement : null,
    onDuplicate: canEditLive ? (item, a) => duplicateElements([item], a) : null,
    onEditAttrs: canEditLive ? editElementAttrs : null,
    onSaveScript: canEditLive ? saveInlineScript : null,
    onAddTransformVar: canEditLive ? addTransformVar : null,
    onEditFile: canEditLive ? (path) => { autoEditSourcePath = path; writeHash({ file: s.file, flow: s.flow, src: path }, false); } : null,
    onTest: editable ? writeTest : null,
    onTrace: diff ? null : (name) => writeHash({ file: readHash().file, trace: name }, true), usedBy: diff ? null : usedByOwn(), onImage: exportFlow };
  if (diff?.conflicts && s.vs) {
    const current = log.branches?.current;
    // the same merge seen from the other side
    ctx.otherSide = {
      name: s.into,
      open: () => writeHash({ file: s.file, flow: s.flow, sel: s.sel, rev: s.vs, base: s.base, vs: s.rev,
        into: s.ref || current, ref: s.into === current ? null : s.into }, true),
    };
  }
  let content = null;
  if (s.lib) content = renderLibraryPanel(s, ctx);
  else if (s.dwl) content = diff ? renderDwlDiff(s.dwl, ctx) : renderDwlDetails(s.dwl, ctx);
  else if (s.props && diff) content = renderPropertiesDiff(s.props, ctx);
  else if (s.sel) {
    const hit = diff ? diff.byId.get(s.sel) : project.byId.get(s.sel) || [...project.globals.values()].find((g) => g.id === s.sel);
    const item = hit?.item || hit;
    if (item) content = diff ? renderDiffDetails(item, ctx) : renderDetails(item, ctx);
  }
  panel.hidden = !content;
  $('panel-resize').hidden = !content;
  if (!content) document.body.classList.remove('panel-wide');
  panel.replaceChildren(...(content ? [content] : []));
  panel.scrollTop = 0;
}

// ------------------------------------------------------------------ text search (this version's files)

const indexes = new WeakMap();   // project -> [{path, lines, lower}], built on the first search
const TEXT_HITS = 300;

function textIndex(p) {
  if (!indexes.has(p)) {
    indexes.set(p, [...p.texts].map(([path, text]) => {
      const lines = text.split('\n');
      return { path, lines, lower: lines.map((l) => l.toLowerCase()) };
    }));
  }
  return indexes.get(p);
}

/** Where a line of a file leads: the element it belongs to, the DataWeave file, or the file at that line. */
function openHit(path, line) {
  const s = readHash();
  if (project.configFor(path)) {
    let best = null;
    for (const { item, flow } of project.byId.values()) {
      const n = item.node;
      if (item.file !== path || !n || n.line > line || n.endLine < line) continue;
      if (!best || n.endLine - n.line < best.item.node.endLine - best.item.node.line) best = { item, flow };
    }
    if (best) return navigate(best.flow.name, best.item === best.flow ? null : best.item.id);
  }
  const res = resourcePath(path);
  if (res?.endsWith('.dwl')) return openDwl(res);
  writeHash({ file: s.file, flow: s.flow, src: path, L: `${line}` }, true);
}

/** Lines of this version's files containing the query (any case), grouped by file, under the flows. */
function textHits(q) {
  if (q.length < 2) return [];
  const files = [];
  let n = 0;
  for (const f of textIndex(project)) {
    const hits = [];
    for (let i = 0; i < f.lower.length && n < TEXT_HITS; i++) {
      if (f.lower[i].includes(q)) { hits.push(i); n++; }
    }
    if (hits.length) files.push({ f, hits });
    if (n >= TEXT_HITS) break;
  }
  const mark = (text) => {
    const i = text.toLowerCase().indexOf(q);
    return i < 0 ? text : [text.slice(0, i), h('mark', text.slice(i, i + q.length)), text.slice(i + q.length)];
  };
  return [
    h('div.tree-group', files.length ? `Text · ${n >= TEXT_HITS ? `first ${TEXT_HITS}` : plural(n, 'line')}` : 'Text · no matches in this version'),
    ...files.map(({ f, hits }) => h('div.text-file',
      h('div.text-file-name.mono', { title: f.path }, f.path.replace(/^src\/main\/(mule|resources)\//, '')),
      hits.map((i) => h('a.text-hit', { title: f.lines[i].trim(), onclick: () => openHit(f.path, i + 1) },
        h('span.text-line', i + 1), h('span.text-snippet.mono', mark(f.lines[i].trim().slice(0, 160))))))),
    adapter.search ? h('a.text-everywhere', { onclick: () => writeHash({ file: readHash().file, search: $('search').value.trim() }, true) },
      `Search every branch for “${$('search').value.trim()}”`) : null,
  ];
}

let autoEditSourcePath = null;

const collapsedTreeGroups = new Set();

function renderNewFileInline(kind, container) {
  container.querySelector('.tree-new-form')?.remove();
  const placeholder = kind === 'xml' ? 'new-config.xml' : kind === 'dwl' ? 'helper.dwl' : 'path/to/file.yaml';
  const inp = h('input.prop-input.mono', { type: 'text', placeholder, spellcheck: 'false', autocomplete: 'off', 'aria-label': `New ${kind} filename` });
  const err = h('div.tree-new-err', { hidden: true });
  const submit = async () => {
    const raw = inp.value.trim();
    if (!raw) { inp.focus(); return; }
    const res = await createNewProjectFile(kind, raw, form);
    if (res?.error) { err.textContent = res.error; err.hidden = false; return; }
    form.remove();
  };
  inp.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    if (e.key === 'Escape') { e.preventDefault(); form.remove(); }
  };
  const form = h('div.tree-new-form',
    h('div.prop-add-row', inp,
      h('button.prop-add-btn', { type: 'button', onclick: submit }, 'Create'),
      h('button.prop-del', { type: 'button', title: 'Cancel', onclick: () => form.remove() }, '×')),
    err);
  container.prepend(form);
  inp.focus();
}

function renderTree(currentFile, currentFlow) {
  const q = $('search').value.trim().toLowerCase();
  const tree = $('tree');
  const draft = activeEditStore();
  const draftStatus = new Map((draft?.list() || []).map((f) => [f.path, f.before == null ? 'added' : 'changed']));
  const badgeFor = (p) => {
    const st = draftStatus.get(p);
    if (!st) return null;
    return h(`span.st.${st}`, { title: st === 'added' ? 'Added in your unsaved draft' : 'Modified in your unsaved draft' }, st === 'added' ? 'A' : 'M');
  };
  const s = readHash();
  const all = allProjectPaths();
  const configPaths = new Set(project.configs.map((c) => c.path));
  const brokenMuleFiles = all.filter((p) => p.startsWith(MULE_DIR) && p.endsWith('.xml') && !configPaths.has(p) && (!q || p.toLowerCase().includes(q)));
  const munitFiles = all.filter((p) => p.startsWith('src/test/munit/') && (!q || p.toLowerCase().includes(q)));
  const resFiles = all.filter((p) => p.startsWith('src/main/resources/') && (!q || p.toLowerCase().includes(q)));
  const testResFiles = all.filter((p) => p.startsWith('src/test/resources/') && (!q || p.toLowerCase().includes(q)));
  const PINNED_PROJECT = ['pom.xml', 'mule-artifact.json'];
  const otherFiles = all
    .filter((p) =>
      !configPaths.has(p) &&
      !(p.startsWith(MULE_DIR) && p.endsWith('.xml')) &&
      !p.startsWith('src/test/munit/') &&
      !p.startsWith('src/main/resources/') &&
      !p.startsWith('src/test/resources/') &&
      (!q || p.toLowerCase().includes(q)))
    .sort((a, b) => {
      const ia = PINNED_PROJECT.indexOf(a);
      const ib = PINNED_PROJECT.indexOf(b);
      if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      return a.localeCompare(b);
    });

  const renderGroup = (id, title, items) => {
    if (!items.length) return [];
    const open = !!q || !collapsedTreeGroups.has(id);
    const head = h('button.tree-group.collapsible', {
      type: 'button',
      'aria-expanded': String(open),
      onclick: () => {
        if (collapsedTreeGroups.has(id)) collapsedTreeGroups.delete(id);
        else collapsedTreeGroups.add(id);
        renderTree(currentFile, currentFlow);
      },
    }, h('span.tree-caret', open ? '▾' : '▸'), title);
    return open ? [head, ...items] : [head];
  };

  const newBar = canEdit() && !diff
    ? h('div.tree-new-bar',
      h('button.tree-new-btn', { type: 'button', title: 'Create a new Mule 4 XML config file in src/main/mule/', onclick: () => renderNewFileInline('xml', tree) }, '+ XML'),
      h('button.tree-new-btn', { type: 'button', title: 'Create a new DataWeave module in src/main/resources/dwl/', onclick: () => renderNewFileInline('dwl', tree) }, '+ .dwl'),
      h('button.tree-new-btn', { type: 'button', title: 'Create any new file at any path in the repository', onclick: () => renderNewFileInline('file', tree) }, '+ File'))
    : null;

  tree.replaceChildren(
    ...(newBar ? [newBar] : []),
    ...project.configs.map((c) => {
      const flows = c.flows.filter((f) => f.name && (!q || f.name.toLowerCase().includes(q)));
      if (q && !flows.length && !c.path.toLowerCase().includes(q)) return null;
      const open = q || c.path === currentFile;
      return h('div.tree-file',
        h(`a.tree-file-name${c.path === currentFile ? '.active' : ''}`,
          { onclick: () => writeHash({ file: c.path }, true) },
          badgeFor(c.path),
          c.path.replace(MULE_DIR, '')),
        open ? h('ul', flows.map((f) =>
          h('li', h(`a${f.name === currentFlow ? '.active' : ''}`, { title: f.name, onclick: () => navigate(f.name) },
            h('img', { src: icons.url(f.key), alt: '' }), f.name)))) : null);
    }).filter(Boolean),
    ...brokenMuleFiles.map((p) =>
      h(`a.tree-file-name.other${s.src === p ? '.active' : ''}`, {
        title: `${p} (XML parse error — click to edit)`,
        onclick: () => writeHash({ file: currentFile || s.file, src: p }, true),
      }, badgeFor(p), h('span.st.removed', { title: 'XML parse error' }, '!'), p.replace(MULE_DIR, ''))),
    ...renderGroup('munit', `MUnit suites (${project.tests.length})`, munitFiles.map((p) =>
      h(`a.tree-file-name.other${s.src === p ? '.active' : ''}`, {
        title: p,
        onclick: () => writeHash({ file: currentFile || s.file, src: p }, true),
      }, badgeFor(p), p.replace(/^src\/test\/munit\//, '')))),
    ...renderGroup('resources', `Resources (${resFiles.length})`, resFiles.map((p) => {
      const resRel = p.replace(/^src\/main\/resources\//, '');
      const active = s.src === p || (p.endsWith('.dwl') && s.dwl === resRel);
      return h(`a.tree-file-name.other${active ? '.active' : ''}`, {
        title: p,
        onclick: () => writeHash({ file: currentFile || s.file, src: p }, true),
      }, badgeFor(p), resRel);
    })),
    ...renderGroup('test-resources', `Test resources (${testResFiles.length})`, testResFiles.map((p) =>
      h(`a.tree-file-name.other${s.src === p ? '.active' : ''}`, {
        title: p,
        onclick: () => writeHash({ file: currentFile || s.file, src: p }, true),
      }, badgeFor(p), p.replace(/^src\/test\/resources\//, '')))),
    ...renderGroup('project', `Project files (${otherFiles.length})`, otherFiles.map((p) =>
      h(`a.tree-file-name.other${s.src === p ? '.active' : ''}`, {
        title: p,
        onclick: () => writeHash({ file: currentFile || s.file, src: p }, true),
      }, badgeFor(p), p))),
    ...textHits(q));
}

const STATUS_LETTER = { added: 'A', removed: 'D', changed: 'M' };

function renderDiffTree(currentFile, currentFlow) {
  const q = $('search').value.trim().toLowerCase();
  const s = readHash();
  const configs = [...diff.configs.values()].filter((c) => c.status || c.textChanged);
  const others = diff.files.filter((f) => !f.path.startsWith(MULE_DIR) && (!q || f.path.toLowerCase().includes(q)));
  const mark = (status, indirect) => h(`span.st.${status || 'changed'}${indirect ? '.indirect' : ''}`,
    { title: indirect ? 'Affected by changed DataWeave or property values' : status }, indirect ? '•' : STATUS_LETTER[status] || 'M');

  $('tree').replaceChildren(...[
    ...configs.map((c) => {
      const flows = c.flows.filter((f) => f.diff && f.name && (!q || f.name.toLowerCase().includes(q)));
      if (q && !flows.length) return null;
      return h('div.tree-file',
        h(`a.tree-file-name${(c.path === currentFile && !s.src) || s.src === c.path ? '.active' : ''}`, { onclick: () => writeHash({ file: c.path }, true) },
          mark(c.status, !c.textChanged), c.path.replace(MULE_DIR, ''),
          c.textChanged
            ? h('button.tree-xml-diff', {
              type: 'button',
              title: `View XML diff of ${c.path.replace(MULE_DIR, '')}`,
              onclick: (e) => { e.stopPropagation(); writeHash({ file: c.path, src: c.path }, true); },
            }, 'XML')
            : null),
        h('ul', flows.map((f) => h('li', h(`a.diff-${f.diff}${f.name === currentFlow ? '.active' : ''}`, { title: f.name, onclick: () => navigate(f.name) },
          h('img', { src: icons.url(f.key), alt: '' }), f.name)))));
    }).filter(Boolean),
    others.length ? h('div.tree-group', 'Other files') : null,
    ...others.map((f) => {
      const res = resourcePath(f.path);
      const isResProp = res && /\.(ya?ml|properties)$/i.test(f.path);
      const onclick = res?.endsWith('.dwl') ? () => openDwl(res)
        : isResProp ? () => openProps(f.path)
          : () => writeHash({ file: currentFile, flow: currentFlow, src: f.path }, true);
      const active = (res && s.dwl === res) || s.props === f.path || s.src === f.path;
      return h(`a.tree-file-name.other${active ? '.active' : ''}`, { title: f.path, onclick },
        mark(f.status), (res || f.path).split('/').slice(-2).join('/'));
    }),
    ...textHits(q),
  ].filter(Boolean));
}

/**
 * Resolves the commit range for a pull request (active OR already completed/merged).
 * For completed/merged PRs — or whenever mergeBase(targetTip, head) === head because the PR is
 * already in target's history — diffs against the PR's pre-merge baseSha instead of today's target tip
 * (otherwise mergeBase(targetTip, head) === head would show "No changes in this commit.").
 */
async function resolvePrRange(pr, tips) {
  if (!pr) return null;
  const targetTip = (pr.target && tips[pr.target]) || '';
  const liveSrc = (pr.source && tips[pr.source]) || '';
  const isMerged = Boolean(pr.merged);
  let srcSha = isMerged ? (pr.headSha || liveSrc || pr.mergeSha || '') : (liveSrc || pr.headSha || '');
  if (!srcSha) return null;
  const srcRef = (!isMerged && liveSrc) ? pr.source : (pr.source || pr.sourceLabel || srcSha.slice(0, 7));

  const historicalRange = async () => {
    let rev = srcSha;
    let base = null;
    if (pr.baseSha && pr.baseSha !== rev) {
      const mb = adapter.mergeBase ? await adapter.mergeBase(pr.baseSha, rev).catch(() => null) : null;
      base = (mb && mb !== rev) ? mb : pr.baseSha;
    } else if (pr.baseSha && pr.mergeSha && pr.baseSha !== pr.mergeSha) {
      rev = pr.mergeSha;
      base = pr.baseSha;
    } else if (pr.mergeSha) {
      rev = pr.mergeSha;
      base = pr.baseSha || `${rev}~1`;
    }
    if (!base || base === rev) return null;
    return { rev, base, vs: null, ref: srcRef, into: null, with: pr.target || null };
  };

  if (isMerged) return historicalRange();

  const targetSha = targetTip || pr.baseSha || '';
  if (!targetSha) return null;
  const mb = adapter.mergeBase ? await adapter.mergeBase(targetSha, srcSha).catch(() => null) : null;
  // Already merged into target even if the host didn't flag `merged` (e.g., detected from page text).
  if (mb === srcSha && pr.baseSha && pr.baseSha !== srcSha) return historicalRange();
  const base = (mb && mb !== srcSha) ? mb : (pr.baseSha && pr.baseSha !== srcSha ? pr.baseSha : (mb || targetSha));
  return { rev: srcSha, base, vs: targetSha, ref: srcRef, into: pr.target || null, with: null };
}

/**
 * A link copied from any code host (file, lines, branch) opened here; selection: text selected on that page;
 * text: the page's text, where a pull request names its branches ("source into target"): then it opens as a
 * merge preview of the source into the target.
 */
/** pr: {source, target} when the code host has said which branches the page's pull request has (else its text tells). */
async function openLink(url, selection = '', text = '', pr = null) {
  log.branches ??= adapter.branches ? await adapter.branches() : { current: '', branches: [], tips: {} };
  const at = await locate({ url, selection, text }, { files: live.allPaths || [], branches: log.branches.branches, read: (p) => adapter.read(p) });
  if (pr) at.pr = pr;
  const { current, tips } = log.branches;
  if (at.pr && (tips[at.pr.target] || at.pr.baseSha)) {
    const range = await resolvePrRange(at.pr, tips);
    if (range) {
      if (at.pr.id) activePr = at.pr;
      const file = at.path && live.configFor(at.path) ? at.path : null;
      return writeHash({ file, ...range, pr: at.pr.id || null }, true);
    }
  }
  if (!at.path && !at.sha) return;
  const isMuleConfig = Boolean(at.path && live.configFor(at.path));
  const isKnownFile = Boolean(at.path && hasProjectFile(at.path, live));
  if (at.path && !at.sha && !at.branch && !isMuleConfig && !isKnownFile) return;
  $('search').value = '';
  const L = at.lines && (at.lines[0] === at.lines[1] ? `${at.lines[0]}` : at.lines.join('-'));
  const fileTarget = isMuleConfig
    ? { file: at.path }
    : (isKnownFile ? { file: readHash().file || defaultFile(), src: at.path } : { file: at.path });
  // A commit-pinned link opens that exact commit read-only so reviewers always see the linked revision.
  if (at.sha && at.sha !== tips[current] && adapter.at) {
    rendered.canvas = null;
    return writeHash({ ...fileTarget, at: at.sha, L }, true);
  }
  if (at.branch && at.branch !== current && tips[at.branch]) {
    return writeHash({ ...fileTarget, rev: tips[at.branch], base: tips[current] || 'HEAD', ref: at.branch, with: current }, true);
  }
  rendered.canvas = null;   // the lines apply when the file renders, even if it is open already
  writeHash({ ...fileTarget, L }, true);
}

// ------------------------------------------------------------------ changed but not tested

const untested = new WeakMap();   // diff -> Set of ids of changed elements no MUnit test reaches

/**
 * Marks the diff's added and changed elements that no MUnit test (in the newer version) runs through.
 * Done in slices so a large diff never blocks the page.
 */
/** A branch comparison: differences the other branch made are dimmed, and each says who made it. */
function markSides(d) {
  if (!d.sides) return;
  for (const [id, side] of d.sides.items) {
    const item = d.byId.get(id)?.item;
    for (const el of $('main').querySelectorAll(`[data-id="${CSS.escape(id)}"]`)) {
      el.classList.toggle('by-base', side === 'base');
      el.title = sideText(item?.diff, side, d.sides.names);
    }
  }
}

async function markUntested(d) {
  if (!untested.has(d)) {
    const head = d.head;
    const out = new Set();
    if (head.tests?.length) {
      // Single forward reachability pass from all MUnit tests (O(tests * graph) instead of O(changed * tests * graph)).
      const reached = testedProcessorIds(head);
      for (const { item, flow } of d.byId.values()) {
        if (item !== flow && flow && (item.diff === 'added' || item.diff === 'changed') && head.byId.has(item.id) && !reached.has(item.id)) {
          out.add(item.id);
        }
      }
    }
    out.noTests = !head.tests?.length;
    untested.set(d, out);
  }
  if (diff !== d) return;
  const ids = untested.get(d);
  for (const id of ids) {
    const el = document.querySelector(`#main .node[data-id="${CSS.escape(id)}"]`);
    if (el) { el.classList.add('untested'); el.title = `${el.title ? `${el.title} · ` : ''}No MUnit test runs this`; }
  }
  const meta = $('commit-meta');
  meta.querySelector('.untested-count')?.remove();
  const note = ids.noTests ? 'no MUnit tests in this version' : ids.size ? `${plural(ids.size, 'changed element')} no test runs` : null;
  if (note) meta.append(h('span.untested-count', ` · ${note}`));
  for (const l of d.libraries || []) {
    meta.append(h('span.untested-count', ` · ${l.artifactId} ${l.from} → ${l.to}${l.flows.length ? `, changes ${plural(l.flows.length, 'flow')} used here` : ''}`));
  }
  fullTitle(meta);
}

// ------------------------------------------------------------------ release notes

async function showNotes(label) {
  const s = readHash();
  const branch = s.ref || log.branches?.current || '';
  const title = s.vs ? `${branch}: ${label}` : s.with ? `${s.ref} compared with ${s.with}` : s.base ? `${branch}: ${label}` : label;
  let commits = [];
  if (s.rev !== WORKTREE && adapter.log) {
    commits = s.base ? (await adapter.log(s.base, s.rev).catch(() => ({ commits: [] }))).commits
      : diff.revs.commit ? [diff.revs.commit] : [];
  }
  openNotes(releaseNotes(diff, { title: title.replace(/\s+/g, ' ').trim(), commits, libraries: diff.libraries || [], reached: impactOf(diff).entries }));
}

// ------------------------------------------------------------------ impact of a comparison

const impacts = new WeakMap();   // diff -> impact()
function impactOf(d) {
  if (!impacts.has(d)) impacts.set(d, impact(d));
  return impacts.get(d);
}

/** Opens a project file: a Mule configuration on the canvas, a script in the panel, anything else as source. */
function openPath(path) {
  const s = readHash();
  if (/^src\/main\/mule\/.+\.xml$/.test(path)) writeHash({ file: path }, true);
  else if (/^src\/main\/resources\/.+\.dwl$/.test(path)) writeHash({ file: s.file, flow: s.flow, dwl: resourcePath(path) }, true);
  else writeHash({ file: s.file, flow: s.flow, src: path }, true);
}

/** The comparison on screen as text: every file whose text differs, as a unified diff. */
function renderTextRoute(s) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderDiffTree(null, null);
  const a = diff.base.texts;
  const b = diff.head.texts;
  const paths = [...new Set([...a.keys(), ...b.keys()])].filter((p) => (a.get(p) ?? null) !== (b.get(p) ?? null)).sort();
  const main = $('main');
  if (!paths.length) return main.replaceChildren(h('div.empty-state', 'No text differs.'));
  const patch = () => paths.map((p) => unifiedDiff(p, a.get(p) ?? null, b.get(p) ?? null)).join('');
  document.body.classList.add('text-view');
  main.replaceChildren(renderTextDiff({
    files: paths.map((p) => ({ path: p, before: a.get(p) ?? null, after: b.get(p) ?? null })),
    onOpen: openPath,
    head: [h('div.merge-head',
      h('span.spacer'),
      h('button', { title: 'Every change as one patch, for git apply', onclick: (e) => { navigator.clipboard?.writeText(patch()); e.target.textContent = 'Copied'; } }, 'Copy as patch'),
      h('button', { onclick: () => writeHash({ file: s.file, flow: s.flow }, true) }, 'Back to the canvas'))],
  }));
  main.scrollTop = 0;
}

function renderImpactRoute() {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderDiffTree(null, null);
  const s = readHash();
  const pinSha = isSha(s.rev) ? s.rev : isSha(diff?.revs?.head) ? diff.revs.head : (s.ref && isSha(log.branches?.tips?.[s.ref]) ? log.branches.tips[s.ref] : '');
  const href = (item) => {
    if (!item?.file) return null;
    const p = new URLSearchParams();
    if (shareableRepo) p.set('repo', shareableRepo);
    if (pinSha) p.set('at', pinSha);
    if (/^src\/main\/mule\/.+\.xml$/.test(item.file)) {
      p.set('file', item.file);
      if (item.line) p.set('L', `${item.line}`);
    } else {
      if (s.file) p.set('file', s.file);
      const res = resourcePath(item.file);
      if (res?.endsWith('.dwl')) p.set('dwl', res);
      else {
        p.set('src', item.file);
        if (item.line) p.set('L', `${item.line}`);
      }
    }
    return `#${p}`;
  };
  const open = (c) => {
    if (c.via) return writeHash({ file: readHash().file, lib: c.label }, true);
    if (c.global) return writeHash({ file: c.file, sel: c.id }, true);
    writeHash({ file: c.file, flow: c.flow, sel: c.whole ? null : c.id }, true);
  };
  const openProperty = (p) => writeHash({ file: readHash().file, props: p.file }, true);
  const openTransform = (t) => (t.path ? writeHash({ file: readHash().file, dwl: t.path }, true) : open(t));
  const openSource = (x) => writeHash({ file: readHash().file, src: x.file, L: x.line ? `${x.line}` : '1' }, true);
  $('main').replaceChildren(renderImpactView(impactOf(diff), { open, openProperty, openTransform, openSource, href }));
  $('main').scrollTop = 0;
}

// ------------------------------------------------------------------ pull requests & AI code review

let openPrs = [];
let openPrsLoaded = false;
let activePr = null;
let pendingReviewAgent = null;   // { provider, model } chosen from pushBar or PR review header
let autoStartReview = false;

function currentPr(s = readHash()) {
  if (s.pr) {
    const hit = openPrs.find((p) => p.id === s.pr)
      || (activePr?.id === s.pr ? activePr : null)
      || (adapter?.pullRequest?.id === s.pr ? adapter.pullRequest : null);
    if (hit) return hit;
    return { id: s.pr, title: `PR #${s.pr}`, source: s.ref || '', target: s.into || '' };
  }
  const pagePr = adapter?.pullRequest;
  if (pagePr && s.rev && s.vs && (s.ref === pagePr.source || (pagePr.fork && s.rev === pagePr.headSha)) && s.into === pagePr.target) {
    return pagePr;
  }
  return null;
}

/** True when the comparison on screen is a real PR (from the PR URL or picked via the PRs menu). */
const isPrView = (s = readHash()) => !!currentPr(s);
const reviewKey = (s) => `mfv.review.${projectKey()}|${s.pr || ''}|${s.ref || ''}|${s.into || ''}|${s.rev || ''}`;
let reviewRun = null;   // {key, ctrl}: the review being written

function reviewOf(s) {
  try { return JSON.parse(sessionStorage.getItem(reviewKey(s)) || 'null'); } catch { return null; }
}
const keepReview = (s, r) => sessionStorage.setItem(reviewKey(s), JSON.stringify(r));

async function reviewAgentOptions() {
  if (!ask?.listModels) return [];
  const { providers = [], current } = await ask.listModels().catch(() => ({ providers: [], current: null }));
  const out = [];
  for (const p of providers) {
    const models = p.models?.length ? p.models : [{ id: '', name: 'Default' }];
    for (const m of models) {
      out.push({
        key: `${p.id}::${m.id}`,
        label: m.id ? `${p.name} · ${m.name}` : p.name,
        provider: p.id,
        model: m.id,
        isCurrent: Boolean(current && current.id === p.id && (current.model || '') === (m.id || '')),
      });
    }
  }
  out.sort((a, b) => (b.isCurrent ? 1 : 0) - (a.isCurrent ? 1 : 0));
  return out;
}

async function refreshOpenPrs({ force = false } = {}) {
  if (!adapter?.pullRequests) {
    openPrs = [];
    openPrsLoaded = true;
    $('prs-toggle').hidden = true;
    $('prs-count').hidden = true;
    return [];
  }
  $('prs-toggle').hidden = false;
  if (openPrsLoaded && !force) return openPrs;
  try {
    openPrs = await adapter.pullRequests();
    openPrsLoaded = true;
    const count = $('prs-count');
    count.textContent = String(openPrs.length);
    count.hidden = openPrs.length === 0;
  } catch {
    openPrs = [];
    openPrsLoaded = true;
    $('prs-count').hidden = true;
  }
  return openPrs;
}

async function openPullRequest(pr, { openReview = false } = {}) {
  if (!pr) return;
  log.branches ??= adapter.branches ? await adapter.branches() : { current: '', branches: [], tips: {} };
  const tips = log.branches?.tips || {};
  const range = await resolvePrRange(pr, tips);
  if (!range) {
    showEditToast(`Could not resolve commits for PR #${pr.id}.`, { error: true });
    return;
  }
  activePr = pr;
  writeHash({
    file: null,
    ...range,
    pr: pr.id,
    ...(openReview ? { review: '1' } : {}),
  }, true);
}

async function openPrPicker(anchor) {
  document.querySelector('.pr-pop')?.remove();
  const rect = anchor.getBoundingClientRect();
  const pop = h('div.popover.branch-pop.pr-pop', { style: `top:${Math.round(rect.bottom + 6)}px;right:${Math.max(12, Math.round(window.innerWidth - rect.right))}px` });
  const close = () => { pop.remove(); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); };
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const filter = h('input', { type: 'search', placeholder: 'Filter pull requests…', spellcheck: 'false', 'aria-label': 'Filter pull requests' });
  const listEl = h('div.pr-pop-list');
  const statusEl = h('div.muted.pr-pop-empty', 'Loading open pull requests…');

  const drawList = (prs) => {
    const q = filter.value.trim().toLowerCase();
    const curId = currentPr()?.id || '';
    const hits = prs.filter((p) => !q || `#${p.id} ${p.title} ${p.author} ${p.source} ${p.target}`.toLowerCase().includes(q));
    if (!hits.length) {
      listEl.replaceChildren(h('div.muted.pr-pop-empty', prs.length ? 'No matching pull requests.' : 'No open pull requests in this repository.'));
      return;
    }
    listEl.replaceChildren(...hits.map((p) => h(`div.pr-pop-item${curId === p.id ? '.active' : ''}`,
      h('button.pr-pop-main', {
        type: 'button',
        onclick: () => { close(); openPullRequest(p); },
      },
      h('div.pr-pop-row',
        h('span.mono.muted', `#${p.id}`),
        h('strong.pr-pop-title', p.title),
        p.draft ? h('span.chip.chip-muted', 'Draft') : null),
      h('div.pr-pop-sub.muted',
        `${p.source || p.sourceLabel || 'fork'} → ${p.target}${p.author ? ` · ${p.author}` : ''}`)),
      h('button.pr-pop-rev', {
        type: 'button',
        title: `Open PR #${p.id} directly in AI Code Review`,
        onclick: (e) => { e.stopPropagation(); close(); openPullRequest(p, { openReview: true }); },
      }, 'Review'))));
  };

  const refreshBtn = h('button.icon-btn', {
    type: 'button',
    title: 'Refresh open pull requests',
    onclick: async () => {
      listEl.replaceChildren(statusEl);
      drawList(await refreshOpenPrs({ force: true }));
    },
  }, '↻');
  pop.append(
    h('div.pr-pop-head', h('strong', 'Open pull requests'), h('span.spacer'), refreshBtn),
    filter,
    listEl);
  listEl.replaceChildren(statusEl);
  document.body.append(pop);
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('keydown', onKey, true);
  filter.oninput = () => drawList(openPrs);
  filter.focus();
  const prs = await refreshOpenPrs({ force: !openPrsLoaded });
  if (pop.isConnected) drawList(prs);
}

/** The canvas elements the review comments on, marked (their comments as the tooltip). */
function markReview(s) {
  const r = reviewOf(s);
  document.querySelectorAll('#main .review-mark').forEach((el) => { el.classList.remove('review-mark'); delete el.dataset.review; });
  for (const c of r?.comments || []) {
    const el = c.id && !c.dismissed && $('main').querySelector(`[data-id="${CSS.escape(c.id)}"]`);
    if (!el) continue;
    el.classList.add('review-mark');
    el.dataset.review = el.dataset.review === 'issue' ? 'issue' : c.severity;
    el.title = [el.title, `${c.severity}: ${c.comment}`].filter(Boolean).join('\n');
  }
}

function verdictOptionsForHost() {
  if (adapter?.hostKind === 'azure') {
    return [
      ['comment', 'Comment only'],
      ['approve', '✓ Approve PR'],
      ['approve_suggestions', '✓ Approve with suggestions'],
      ['request_changes', 'Wait for author'],
      ['reject', '✕ Reject PR'],
      ['reset', 'Reset vote'],
    ];
  }
  if (adapter?.hostKind === 'gitlab') {
    return [
      ['comment', 'Comment only'],
      ['approve', '✓ Approve MR'],
      ['reset', 'Revoke approval'],
    ];
  }
  return [
    ['comment', 'Comment only'],
    ['approve', '✓ Approve PR'],
    ['request_changes', 'Request changes'],
  ];
}

const VERDICT_LABEL = {
  approve: 'Approve PR',
  approve_suggestions: 'Approve with suggestions',
  request_changes: 'Request changes',
  reject: 'Reject PR',
  reset: 'Reset vote',
  comment: 'Comment only',
};

/** Full PR & pre-PR AI code review workbench: pick agent, review per-line + overall, publish on user's behalf, and approve/vote. */
function renderReviewRoute(s) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  $('panel-resize').hidden = true;
  renderDiffTree(null, null);
  const key = reviewKey(s);
  const view = h('div.merge-view.review-view');
  const d = diff;
  const pr = currentPr(s);
  const canPublish = Boolean(pr?.id && (adapter?.prComment || adapter?.prReview));
  const titleText = pr
    ? `#${pr.id}${pr.title && pr.title !== `PR #${pr.id}` ? ` · ${pr.title}` : ''}`
    : (s.rev === CHANGES ? `Draft changes${s.ref ? ` (${s.ref})` : ''}` : `${s.ref || (s.rev || '').slice(0, 7)}${s.into ? ` into ${s.into}` : ''}`);

  let agents = [];
  let selectedAgentKey = pendingReviewAgent ? `${pendingReviewAgent.provider || ''}::${pendingReviewAgent.model || ''}` : '';
  let publishMode = 'both';   // 'both' | 'overall' | 'inline'
  let publishVerdict = 'comment';
  let publishing = false;
  let publishMsg = '';
  let publishErr = '';
  let publishTokenBox = null;

  const chosenAgent = () => {
    const hit = agents.find((a) => a.key === selectedAgentKey) || agents[0] || null;
    if (hit) return { provider: hit.provider, model: hit.model, label: hit.label };
    if (pendingReviewAgent?.provider) return { provider: pendingReviewAgent.provider, model: pendingReviewAgent.model || '', label: pendingReviewAgent.provider };
    return null;
  };

  const ensureReviewRecord = () => {
    let r = reviewOf(s);
    if (!r) { r = { comments: [], summary: '' }; keepReview(s, r); }
    return r;
  };

  const start = async () => {
    const agent = chosenAgent();
    const ctrl = new AbortController();
    reviewRun = { key, ctrl };
    publishMsg = '';
    publishErr = '';
    paint();
    const req = reviewRequest(d, { title: titleText, includeSummary: true });
    const chat = `review${Math.random().toString(36).slice(2, 10)}`;
    const r = await ask.run({
      chat,
      text: req.text,
      files: req.files,
      ...(agent?.provider ? { provider: agent.provider, model: agent.model } : {}),
      signal: ctrl.signal,
    });
    ask.endChat?.(chat, agent?.provider || '');
    if (reviewRun?.key === key) reviewRun = null;
    if (!ctrl.signal.aborted) {
      const parsed = r.error ? { comments: [], error: r.error } : parseReview(r.text, req.elements, d);
      const saved = {
        ...parsed,
        summary: parsed.summary || '',
        comments: (parsed.comments || []).map((c) => ({ ...c, selected: true })),
        by: agent?.label || r.provider || ask.who(),
      };
      keepReview(s, saved);
    }
    paint();
  };

  const open = (c) => {
    if (c.id && d.byId.has(c.id)) return writeHash({ file: c.file, flow: d.byId.get(c.id).flow?.name || null, sel: c.id }, true);
    if (c.file) return writeHash({ file: s.file, src: c.file }, true);
    writeHash({ file: s.file, text: '1' }, true);
  };

  const renderTokenPrompt = (e, retryFn) => {
    const input = h('input.mono', { type: 'password', placeholder: 'Token', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Token' });
    return h('div.review-token',
      h('div', e.message, e.need ? ` Publish with ${e.need}. ` : ' ', h('span.muted', `Kept for this browser session only, sent only to ${e.site.replace(/^\w+:/, '').replace(/^https?:\/\//, '')}.`), ' ',
        e.tokenUrl ? h('a', { href: e.tokenUrl, target: '_blank', rel: 'noopener' }, 'Create one') : null),
      h('form.push-token-row', {
        onsubmit: async (ev) => {
          ev.preventDefault();
          if (!input.value.trim()) return;
          await setWriteToken(e.site, input.value.trim());
          publishTokenBox = null;
          retryFn();
        },
      }, input, h('button.run-button', { type: 'submit' }, 'Publish with it')));
  };

  const publishReview = async () => {
    if (!canPublish || publishing) return;
    const r = ensureReviewRecord();
    const pendingInline = (r.comments || []).filter((c) => !c.dismissed && !c.posted && c.selected !== false && c.comment.trim());
    const wantInline = (publishMode === 'both' || publishMode === 'inline') && pendingInline.length > 0;
    const wantOverallBody = publishMode === 'both'
      ? (r.summary || '').trim()
      : publishMode === 'overall'
        ? formatOverallReview(r.summary || '', pendingInline)
        : '';
    if (!wantInline && !wantOverallBody && publishVerdict === 'comment') {
      publishErr = 'Write an overall comment, select at least one line comment, or choose a PR verdict (Approve / Request changes).';
      paint();
      return;
    }
    publishing = true;
    publishErr = '';
    publishMsg = '';
    publishTokenBox = null;
    paint();
    try {
      let postedCount = 0;
      if (wantInline && adapter.prComment) {
        for (let i = 0; i < pendingInline.length; i++) {
          const c = pendingInline[i];
          publishMsg = `Posting comment ${i + 1} of ${pendingInline.length}…`;
          paint();
          const res = await adapter.prComment({ prId: pr.id, path: c.file, line: c.line, body: postBody(c) });
          c.posted = res.inline ? 'inline' : 'general';
          postedCount++;
          keepReview(s, r);
        }
      }
      if (publishVerdict !== 'comment' && adapter.prReview) {
        publishMsg = `Submitting ${VERDICT_LABEL[publishVerdict] || publishVerdict}…`;
        paint();
        await adapter.prReview({ prId: pr.id, verdict: publishVerdict, body: wantOverallBody });
      } else if (wantOverallBody) {
        publishMsg = 'Posting overall review comment…';
        paint();
        if (adapter.prReview) await adapter.prReview({ prId: pr.id, verdict: 'comment', body: wantOverallBody });
        else if (adapter.prComment) await adapter.prComment({ prId: pr.id, path: '', line: null, body: wantOverallBody });
      }
      if (publishMode === 'overall' && pendingInline.length) {
        for (const c of pendingInline) c.posted = 'overall';
        keepReview(s, r);
      }
      const parts = [];
      if (postedCount) parts.push(`${plural(postedCount, 'inline comment')} posted`);
      if (wantOverallBody) parts.push('overall comment posted');
      if (publishVerdict !== 'comment') parts.push(`${VERDICT_LABEL[publishVerdict] || publishVerdict} submitted`);
      publishMsg = `✓ Published on PR #${pr.id}: ${parts.join(' · ')}`;
    } catch (e) {
      if (e.code === 'token') {
        publishTokenBox = renderTokenPrompt(e, publishReview);
      } else {
        publishErr = e.message || 'Could not publish review.';
      }
    } finally {
      publishing = false;
      paint();
    }
  };

  const commentView = (r, c) => {
    const text = h('textarea.review-text', { rows: Math.min(6, Math.max(2, Math.ceil(c.comment.length / 90))), spellcheck: 'true', 'aria-label': 'Comment' }, c.comment);
    text.value = c.comment;
    text.disabled = !!c.posted;
    text.oninput = () => { c.comment = text.value; keepReview(s, r); };
    const actions = h('div.review-actions');
    const status = h('span.review-status');
    const tokenBox = h('div.review-token');
    const post = async () => {
      if (!c.comment.trim() || !pr?.id) return;
      button.disabled = true;
      button.textContent = 'Posting…';
      status.textContent = '';
      try {
        const res = await adapter.prComment({ prId: pr.id, path: c.file, line: c.line, body: postBody(c) });
        c.posted = res.inline ? 'inline' : 'general';
        keepReview(s, r);
        paint();
      } catch (e) {
        button.disabled = false;
        button.textContent = 'Post';
        if (e.code !== 'token') { status.textContent = e.message; return; }
        tokenBox.replaceChildren(renderTokenPrompt(e, post));
      }
    };
    const button = h('button.run-button', { onclick: post }, 'Post');
    if (c.posted) {
      actions.append(h('span.muted', c.posted === 'inline' ? '✓ Posted inline' : c.posted === 'overall' ? '✓ Included in overall review' : '✓ Posted on the pull request'));
    } else {
      if (canPublish) actions.append(button);
      actions.append(h('button', { onclick: () => { c.dismissed = true; keepReview(s, r); paint(); } }, 'Dismiss'), status);
    }
    const check = canPublish && !c.posted
      ? h('input.review-pick', {
        type: 'checkbox',
        checked: c.selected !== false,
        title: 'Include in Publish review',
        onchange: (ev) => { c.selected = ev.target.checked; keepReview(s, r); paint(); },
      })
      : null;
    const where = `${c.file.split('/').pop()}${c.line ? `:${c.line}` : ''}`;
    const fileOnly = c.label === c.file.split('/').pop();
    return h(`li.review-item.sev-${c.severity}`,
      h('div.review-where', check, h('span.review-sev', c.severity), h('a', { onclick: () => open(c) }, fileOnly ? where : c.label), fileOnly ? null : h('span.muted.mono', where)),
      text, actions, tokenBox);
  };

  function paint() {
    if (!view.isConnected) return;
    const r = reviewOf(s);
    const agent = chosenAgent();
    const who = agent?.label || ask?.who?.() || '';
    const running = reviewRun?.key === key;
    const shown = (r?.comments || []).filter((c) => !c.dismissed);
    const selectedCount = shown.filter((c) => !c.posted && c.selected !== false).length;

    const agentSelect = h('select.review-agent-select', {
      title: 'Choose which local AI CLI runs the code review',
      'aria-label': 'AI agent for code review',
      disabled: running,
      onchange: (e) => { selectedAgentKey = e.target.value; paint(); },
    }, agents.length
      ? agents.map((a) => h('option', { value: a.key, selected: a.key === (selectedAgentKey || agents[0]?.key) }, a.label))
      : [h('option', { value: '' }, who || 'Default AI agent')]);
    if (agents.length) agentSelect.value = selectedAgentKey || agents[0].key;

    const modeSelect = canPublish ? h('select.review-mode-select', {
      title: 'Choose whether to post per-line comments, an overall summary, or both',
      'aria-label': 'Publish format',
      disabled: publishing,
      onchange: (e) => { publishMode = e.target.value; paint(); },
    },
    h('option', { value: 'both' }, `Per-line (${selectedCount}) + overall`),
    h('option', { value: 'overall' }, 'Overall summary only'),
    h('option', { value: 'inline' }, `Per-line only (${selectedCount})`)) : null;
    if (modeSelect) modeSelect.value = publishMode;

    const verdictSelect = canPublish ? h('select.review-verdict-select', {
      title: 'Pull request decision to submit on your behalf',
      'aria-label': 'Pull request verdict',
      disabled: publishing,
      onchange: (e) => { publishVerdict = e.target.value; paint(); },
    }, verdictOptionsForHost().map(([val, lbl]) => h('option', { value: val }, lbl))) : null;
    if (verdictSelect) verdictSelect.value = publishVerdict;

    const publishLabel = publishing
      ? (publishMsg || 'Publishing…')
      : publishVerdict === 'approve' ? 'Publish & Approve PR'
        : publishVerdict === 'approve_suggestions' ? 'Publish & Approve w/ suggestions'
          : publishVerdict === 'request_changes' ? (adapter?.hostKind === 'azure' ? 'Publish & Wait for author' : 'Publish & Request changes')
            : publishVerdict === 'reject' ? 'Publish & Reject PR'
              : publishVerdict === 'reset' ? 'Reset PR vote'
                : 'Publish review on my behalf';

    const summaryTa = h('textarea.review-summary-ta', {
      rows: 3,
      placeholder: canPublish
        ? 'Overall review summary (auto-filled by the AI agent, or write your own to publish with your PR decision)…'
        : 'Overall review summary (auto-filled by the AI agent)…',
      spellcheck: 'true',
      disabled: publishing,
    });
    summaryTa.value = r?.summary || '';
    summaryTa.oninput = () => {
      const rec = ensureReviewRecord();
      rec.summary = summaryTa.value;
      keepReview(s, rec);
    };

    const publishCard = (canPublish || r) ? h('section.review-publish-card',
      h('div.review-publish-head',
        h('strong', canPublish ? `Overall review & decision · PR #${pr.id}` : 'Pre-PR self-review summary'),
        r?.verdict ? h('span.chip', { title: 'Agent recommendation (you choose the final verdict before publishing)' }, `AI suggests: ${VERDICT_LABEL[r.verdict] || r.verdict}`) : null,
        pr?.url ? h('a.muted', { href: pr.url, target: '_blank', rel: 'noopener', style: 'margin-left:auto;font-size:12px' }, 'Open PR on host ↗') : null),
      summaryTa,
      canPublish
        ? h('div.review-publish-bar',
          modeSelect,
          verdictSelect,
          h('button.fh-btn-primary', { type: 'button', disabled: publishing, onclick: publishReview }, publishLabel),
          h('span.muted.review-behalf-note', 'Posts under your own signed-in account only when you click Publish.'))
        : h('div.review-publish-bar',
          h('button', {
            type: 'button',
            onclick: (e) => {
              const md = formatOverallReview(summaryTa.value, shown);
              navigator.clipboard?.writeText(md);
              e.target.textContent = 'Copied summary';
              setTimeout(() => { e.target.textContent = 'Copy summary for PR'; }, 2000);
            },
          }, 'Copy summary for PR'),
          h('span.muted', 'Pre-PR self-review — fix findings in your draft or push to open a PR.')),
      publishMsg && !publishing ? h('div.review-publish-ok', publishMsg) : null,
      publishErr ? h('p.notice', publishErr) : null,
      publishTokenBox) : null;

    view.replaceChildren(...[
      h('div.merge-head',
        h('strong', titleText),
        h('span.muted', running ? `${who || 'AI'} is reviewing…` : r && !r.error ? `${plural(shown.length, 'comment')}${r.by ? ` · ${r.by}` : ''}` : ''),
        h('span.spacer'),
        agentSelect,
        running ? h('button', { onclick: () => reviewRun?.ctrl.abort() }, 'Stop')
          : h('button.run-button', { onclick: start }, r ? 'Review again' : 'Run AI review')),
      r?.error ? h('p.notice', r.error) : null,
      publishCard,
      r && !r.error && !shown.length && !running ? h('p.muted', 'No line comments — looks clean.') : null,
      shown.length ? h('ul.review-list', shown.map((c) => commentView(r, c))) : null].filter(Boolean));
  }

  $('main').replaceChildren(view);
  $('main').scrollTop = 0;
  paint();
  reviewAgentOptions().then((list) => {
    agents = list;
    if (!selectedAgentKey && list[0]) selectedAgentKey = list[0].key;
    paint();
    if (autoStartReview) {
      autoStartReview = false;
      pendingReviewAgent = null;
      start();
    }
  });
}

// ------------------------------------------------------------------ shared library flows

/** A flow from a shared library: drawn, with the library versions that changed it; libv compares with another. */
function renderLibraryPanel(s, ctx) {
  const up = diff?.libraries?.find((l) => l.flows.includes(s.lib));
  const hit = (diff ? diff.libFlows : libFlows)?.get(s.lib);
  if (!hit && !up) return null;
  const { lib, flow } = hit || {};
  const body = h('div.lib-canvas');
  const versionsEl = h('div.lib-versions');
  const flowCtx = (p, d) => ({ project: p, icons, diff: d, onSelect: () => {}, onNavigate: () => {}, onCallers: () => {} });
  const only = (config) => ({ ...config, flows: config.flows.filter((f) => f.name === s.lib), globals: [] });
  const show = async (version) => {
    body.replaceChildren(h('p.muted', 'Loading…'));
    if (up && !version) {
      const config = [...up.diff.configs.values()].find((c) => c.flows.some((f) => f.name === s.lib));
      return body.replaceChildren(renderConfig(only(config), flowCtx(up.diff.head, up.diff)));
    }
    if (!version || version === lib.version) return body.replaceChildren(renderConfig(only(hit.project.configFor(flow.file)), flowCtx(hit.project, null)));
    const other = await libraries.project({ ...lib, version });
    const d = diffProjects(hit.project, other);
    const config = [...d.configs.values()].find((c) => c.flows.some((f) => f.name === s.lib));
    body.replaceChildren(config ? renderConfig(only(config), flowCtx(other, d)) : h('p.muted', `${version} has no ${s.lib}.`));
  };
  if (lib) {
    libraries.history(lib, s.lib).then((list) => versionsEl.replaceChildren(...list.map((v) => h(
      `a.chip${v.version === lib.version ? '.current' : ''}${v.changed ? '.changed' : ''}${v.has ? '' : '.absent'}${v.version === s.libv ? '.picked' : ''}`, {
        title: v.version === lib.version ? 'The version this project uses' : v.has ? `${v.changed ? 'Changes this flow' : 'Same as the version before'}: click to compare with ${lib.version}` : 'Not in this version',
        onclick: () => writeHash({ ...readHash(), libv: v.version === lib.version ? null : v.version }, false),
      }, v.version))));
  }
  show(s.libv);
  return h('div.details',
    header(icons.url(flow?.key || 'core:flow'), s.lib, up ? `${up.artifactId} ${up.from} → ${up.to}` : `${lib.artifactId} ${lib.version}`, ctx),
    lib ? section('Versions', versionsEl) : null,
    h('section.details-section', body),
    lib && adapter.usedBy ? usedBySection(adapter.usedBy(lib.artifactId), s.lib, lib.artifactId) : null);
}

// ------------------------------------------------------------------ checks, trace, used by

const checked = new WeakMap();   // project -> {libs, list}

/** The project's checks, knowing its libraries' flows once they have arrived. */
/** The library flows of the version shown: the working copy's, or a comparison's newer side's. */
const shownLibFlows = () => (diff && project === diff.head ? diff.libFlows : project === live ? libFlows : null);

function projectChecks() {
  const libs = shownLibFlows();
  const hit = checked.get(project);
  if (hit && hit.libs === libs) return hit.list;
  const libraryProjects = [...new Set([...(libs?.values() || [])].map((x) => x.project))];
  const list = checks(project, {
    libraryFlows: new Set(libs?.keys() || []),
    libraryTexts: libraryProjects.flatMap((p) => [...p.texts.values()]),
  });
  checked.set(project, { libs, list });
  return list;
}

function showChecksCount() {
  const n = attention(projectChecks());
  $('checks-toggle').hidden = false;
  $('checks-count').hidden = !n;
  $('checks-count').textContent = n;
}

function renderChecksRoute() {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, null);
  const open = (c) => {
    if (c.id && c.flow) return writeHash({ file: c.file, flow: c.flow, sel: c.id }, true);
    if (c.id && live.configFor(c.file)) return writeHash({ file: c.file, sel: c.id }, true);
    if (live.configFor(c.file)) return writeHash({ file: c.file, L: c.line ? `${c.line}` : null }, true);
    writeHash({ file: defaultFile(), src: c.file, L: c.line ? `${c.line}` : null }, true);
  };
  $('main').replaceChildren(renderChecksView(projectChecks(), { open }));
  $('main').scrollTop = 0;
}

function renderTraceRoute(s) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, s.trace);
  const t = trace(project, s.trace, { libraryFlows: shownLibFlows() || new Map() });
  const own = (step) => step.project === project && !!step.item;
  const open = (step) => { if (own(step)) writeHash({ file: step.flow.file, flow: step.flow.name, sel: step.item.id }, true); };
  $('main').replaceChildren(renderTraceView(t, { icons, own, open }));
  $('main').scrollTop = 0;
}

function renderOverviewRoute(s) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, null);
  const libs = shownLibFlows();
  const ctx = {
    project, env, tab: s.app,
    libraryFlows: libs || new Map(),
    libraryTexts: [...new Set([...(libs?.values() || [])].map((x) => x.project))].flatMap((p) => [...p.texts.values()]),
    libraryMap: adapter.libraryMap || null,
    services: adapter.ownerApps ? servicesFor : null,
    servicesSize: adapter.ownerRepos ? async () => (await adapter.ownerRepos()).length : null,
    servicesAllowed: () => sessionStorage.getItem(`mfv.services.${projectKey()}`) === '1',
    allowServices: () => sessionStorage.setItem(`mfv.services.${projectKey()}`, '1'),
    renderDiagram: (text) => h('div.md', renderDiagram(text, () => h('div.md-code', h('pre.code', h('code', text))), (t) => navigator.clipboard?.writeText(t))),
    askScenario: ask ? ({ files, question }) => ask.withFiles(files, question) : null,
    repoName: adapter.repo || adapter.name,
    askKey,
    hasKey: (e) => !!keyFor(e),
    commits: adapter.commitsOn && adapter.branches ? { branches: () => adapter.branches(), on: commitsOn } : null,
    onTab: (tab) => writeHash({ file: readHash().file, app: tab }, false),
    openFlow: (name) => navigate(name),
    openItem: (item, flow) => writeHash({ file: flow.file, flow: flow.name, sel: item.id }, true),
    openSource: (file, line) => writeHash({ file: defaultFile(), src: file, L: line ? `${line}` : null }, true),
  };
  $('main').replaceChildren(renderOverview(ctx));
  $('main').scrollTop = 0;
}

/**
 * The owner's apps as one system (service-map.js), for the Overview's Services tab: this app as it is on screen,
 * the others from their default branches, properties of the environment picked (or each app's first). Read once per
 * project and environment.
 */
let servicesCache = null;
function servicesFor(onProgress) {
  const key = `${projectKey()}|${env}`;
  if (servicesCache?.key === key) { adapter.ownerApps(onProgress); return servicesCache.p; }
  const shown = project;
  const p = (async () => {
    const apps = await adapter.ownerApps(onProgress);
    const self = String(adapter.repo || adapter.name || '').toLowerCase();
    const projects = new Map();
    const meta = new Map();
    const surfaces = [];
    const add = (name, proj, info) => {
      const e = proj.environments.includes(env) ? env : (proj.environments[0] || '');
      const s = surfaceOf(name, proj, e);
      projects.set(s, proj);
      meta.set(s, info);
      surfaces.push(s);
      return s;
    };
    for (const a of apps) add(a.name, a.name.toLowerCase() === self ? shown : new Project(a.texts, catalog), a);
    const here = surfaces.find((s) => s.name.toLowerCase() === self) || add(adapter.repo || adapter.name, shown, { url: '' });
    return {
      map: buildServiceMap(surfaces),
      incomplete: apps.incomplete || '',
      here,
      reaches: (app, flow) => flowsReached(projects.get(app), flow),
      // the files the flows are in, named with their app so the model tells the apps apart
      files: (app, names) => {
        const proj = projects.get(app);
        const paths = new Set([...names].map((n) => proj.flows.get(n)?.file).filter(Boolean));
        return [...paths].map((path) => ({ path: `${app.name}/${path}`, text: proj.texts.get(path) || '' }));
      },
      urlOf: (app) => meta.get(app)?.url || '#',
    };
  })();
  servicesCache = { key, p };
  p.then((r) => { if (r.incomplete && servicesCache?.p === p) servicesCache = null; }, () => { if (servicesCache?.p === p) servicesCache = null; });
  return p;
}

const CONNECTED_BUDGET = 140_000;

/** Cross-repository service map + connected upstream/downstream repo flow files, for Ask architecture & diagram questions. */
async function connectedReposFor(onProgress) {
  if (!adapter?.ownerApps) return null;
  const svc = await servicesFor(onProgress);
  if (!svc?.here) return null;
  const sc = connectedScenario(svc.map, svc.here, null, svc.reaches);
  const flows = new Map();
  const addFlow = (app, flow) => {
    if (!flow) return;
    if (!flows.has(app)) flows.set(app, new Set());
    for (const f of svc.reaches(app, flow)) flows.get(app).add(f);
  };
  for (const e of sc.edges) {
    addFlow(e.from, e.call.flow);
    addFlow(e.to, e.route.flow);
  }
  let left = CONNECTED_BUDGET;
  const neighborFiles = [];
  for (const [app, names] of flows) {
    if (app === svc.here) continue;
    for (const f of svc.files(app, names)) {
      if (!f.text || f.text.length > left) continue;
      left -= f.text.length;
      neighborFiles.push(f);
    }
  }
  const connectedNames = [...new Set(sc.edges.flatMap((e) => [e.from.name, e.to.name]))]
    .filter((n) => n.toLowerCase() !== svc.here.name.toLowerCase());
  return {
    label: connectedNames.length ? `Connected repos (${connectedNames.length})` : 'Service map',
    apps: connectedNames,
    files: [
      { path: 'service-map.md', text: describeMap({ ...sc, apps: svc.map.apps }) },
      ...neighborFiles,
    ],
  };
}

/**
 * Repositories tagged in Ask: each one's Mule XML, then its pom and property files, named with the app (orders-sapi/
 * src/main/mule/api.xml), within a budget per app; first a service-map.md of how they and this app call each other.
 */
const TAGGED_BUDGET = 120_000;   // characters of one tagged app's files
const askRepos = {
  names: async () => {
    const self = String(adapter.repo || adapter.name || '').toLowerCase();
    return (await adapter.ownerRepos()).filter((n) => n.toLowerCase() !== self).sort((a, b) => a.localeCompare(b));
  },
  files(names) {
    // asked again with each question (and each time what is sent is primed): the same tags give the same files
    const key = `${projectKey()}|${env}|${names.join('|')}`;
    if (askRepos.last?.key !== key) {
      const p = askRepos.read(names);
      askRepos.last = { key, p };
      p.catch(() => { if (askRepos.last?.p === p) askRepos.last = null; });
    }
    return askRepos.last.p;
  },
  async read(names) {
    const envOf = (proj) => (proj.environments.includes(env) ? env : (proj.environments[0] || ''));
    const read = await Promise.all(names.map((n) => adapter.ownerApp(n).catch(() => null)));
    const apps = read.filter(Boolean);
    const here = surfaceOf(adapter.repo || adapter.name, project, envOf(project));
    const surfaces = [here, ...apps.map((a) => { const p = new Project(a.texts, catalog); return surfaceOf(a.name, p, envOf(p)); })];
    const missing = names.filter((n, i) => !read[i]);
    const files = [{ path: 'tagged-repos-map.md', text: describeMap(buildServiceMap(surfaces))
      + (missing.length ? `\nNot read (not a Mule app, or not readable): ${missing.join(', ')}\n` : '') }];
    const order = (p) => (p.startsWith('src/main/mule/') ? 0 : p === 'pom.xml' ? 1 : 2);
    for (const a of apps) {
      let left = TAGGED_BUDGET;
      for (const path of [...a.texts.keys()].sort((x, y) => order(x) - order(y) || x.localeCompare(y))) {
        const text = a.texts.get(path) || '';
        if (!text || text.length > left) continue;
        left -= text.length;
        files.push({ path: `${a.name}/${path}`, text });
      }
    }
    return files;
  },
};

/** A branch's commits for the Commits overview, read once per repository. */
const commitLists = new WeakMap();
function commitsOn(branch) {
  if (!commitLists.has(adapter)) commitLists.set(adapter, new Map());
  const cache = commitLists.get(adapter);
  if (!cache.has(branch)) cache.set(branch, adapter.commitsOn(branch).catch((e) => { cache.delete(branch); throw e; }));
  return cache.get(branch);
}

/** A flow of the canvas as an image: copied to the clipboard, or saved as a PNG or an SVG. */
async function exportFlow(flow, format, button) {
  // as drawn on the canvas; a flow not drawn there is drawn for the image alone
  const card = [...document.querySelectorAll('#main section.flow')].find((el) => el.dataset.flow === flow.name)
    || renderConfig({ flows: [flow], globals: [] }, canvasCtx()).querySelector('section.flow');
  const label = button.textContent;
  const done = (text) => { button.textContent = text; setTimeout(() => { button.textContent = label; }, 1600); };
  const name = flow.name.replace(/[\\/:*?"<>|]+/g, '-');
  try {
    if (format === 'svg') {
      const { svg } = await elementSvg(card);
      saveBlob(new Blob([svg], { type: 'image/svg+xml' }), `${name}.svg`);
      done('Saved');
    } else if (format === 'png') {
      saveBlob(await elementPng(card), `${name}.png`);
      done('Saved');
    } else {
      // the clipboard takes a promise, so the click still counts as the user's when the image is ready
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': elementPng(card) })]);
      done('Copied');
    }
  } catch (e) {
    done('Could not');
    console.warn('image export:', e);
  }
}

/** For a library's own flows: which apps of the same owner call each one (null for an app). */
function usedByOwn() {
  if (!adapter.usedBy || !isLibrary(project)) return null;
  const artifactId = parsePom(project.texts.get('pom.xml') || '').artifactId;
  return artifactId ? (name) => usedBySection(adapter.usedBy(artifactId), name, artifactId) : null;
}

// ------------------------------------------------------------------ secure:: properties

/**
 * Keys for secure properties, per environment. They live in this tab only (sessionStorage: a reload keeps them,
 * closing the tab forgets them) and never leave the page: values are decrypted here (secure.js).
 */
const keyName = (e) => `mfv.securekey.${adapter?.name || ''}.${e}`;
const keyFor = (e) => { try { return sessionStorage.getItem(keyName(e)); } catch { return null; } };
const keepKey = (e, k) => { try { if (k) sessionStorage.setItem(keyName(e), k); else sessionStorage.removeItem(keyName(e)); } catch { /* unavailable */ } };

async function applySecrets(p, e, key = keyFor(e)) {
  if (!e || !secureConfigs(p).length) return null;
  p.secrets ??= new Map();
  if (!key) { p.secrets.delete(e); return null; }
  const r = await decryptAll(p, e, key);
  p.secrets.set(e, r.values);
  return r;
}

/**
 * Every environment's key given in this tab, applied to the live project and every version loaded so far (the
 * Properties table shows them all); the button lights up when the selected environment's values are decrypted.
 */
async function applySecretsEverywhere() {
  const envs = live.environments.length ? live.environments : [env];
  const results = await Promise.all(envs.map((e) => applySecrets(live, e)));
  const loaded = await Promise.all([...projectsAt.values()].map((p) => p.catch(() => null)));
  await Promise.all(loaded.filter(Boolean).flatMap((p) => envs.map((e) => applySecrets(p, e).catch(() => null))));
  const r = results[envs.indexOf(env)];
  $('secure-key').classList.toggle('active', !!r?.values.size);
  return r;
}

/** After a key is given or forgotten, or Env changes: what shows property values draws them again. */
function redrawValues() {
  const s = readHash();
  if (s.app) renderOverviewRoute(s);
  else renderPanel(s);
}

/**
 * The key for one environment's secure:: values (the selected one unless `forEnv` says), in a popover under `anchor`.
 * A key that works is also tried on the environments without one: projects often share a key.
 */
function askKey(forEnv = env, anchor = $('secure-key')) {
  document.querySelector('.popover')?.remove();
  const cfg = secureConfigs(live)[0];
  if (!cfg) return;
  const name = /\$\{([^}]+)\}/.exec(cfg.key)?.[1] || 'key';
  const input = h('input.mono', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: name });
  const note = h('div.muted.secure-note');
  const submit = async () => {
    const key = input.value;
    if (!key) return;
    const r = await applySecrets(live, forEnv, key).catch((e) => ({ values: new Map(), errors: [{ message: e.message }] }));
    const wrong = r.errors.filter((x) => x.message === 'wrong key');
    if (!r.values.size) {
      note.textContent = r.errors.length && !wrong.length ? r.errors[0].message : `That key does not decrypt the ${forEnv} values.`;
      note.classList.add('error');
      return;
    }
    keepKey(forEnv, key);
    for (const other of live.environments.filter((x) => x !== forEnv && !keyFor(x))) {
      const t = await decryptAll(live, other, key).catch(() => null);
      if (t?.values.size && !t.errors.some((x) => x.message === 'wrong key')) keepKey(other, key);
    }
    await applySecretsEverywhere();
    pop.remove();
    redrawValues();
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  const known = !!keyFor(forEnv);
  const pop = h('div.popover.secure-pop',
    h('div.pop-group', `secure:: properties · ${forEnv}`),
    h('div.secure-row', input, h('button.run-button', { onclick: submit }, 'Decrypt')),
    note,
    h('div.muted.secure-note', `${cfg.algorithm}/${cfg.mode}${cfg.randomIvs ? ', random IVs' : ''} (from ${cfg.name || 'the secure properties config'}). Kept in this tab only, never saved or sent.`),
    known ? h('a', { onclick: async () => { keepKey(forEnv, null); await applySecretsEverywhere(); pop.remove(); redrawValues(); } }, 'Forget the key') : null);
  const box = anchor.getBoundingClientRect();
  pop.style.top = `${box.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(box.left - 140, window.innerWidth - 340))}px`;
  document.body.append(pop);
  input.focus();
  setTimeout(() => document.addEventListener('mousedown', function away(e) {
    if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', away); }
  }));
}

// ------------------------------------------------------------------ colour by age / author

const dwlLast = new Map();      // resources-relative .dwl path -> Promise<last commit on this branch | null>
function lastDwlChange(path) {
  if (!dwlLast.has(path)) {
    const full = `src/main/resources/${path}`;
    const p = adapter.lastCommit ? adapter.lastCommit(full).catch(() => null)
      : adapter.history([full]).then((r) => r.commits[0] || null, () => null);
    dwlLast.set(path, p);
  }
  return dwlLast.get(path);
}

/** The .dwl file an element reads itself (not through an element nested in it). */
function resourceOf(node) {
  for (const c of node.children) {
    if (c.attrs['doc:id']) continue;
    if (/\.dwl$/.test(c.attrs.resource || '')) return c.attrs.resource.replace(/^classpath:\/*/, '');
    const r = resourceOf(c);
    if (r) return r;
  }
  return null;
}

async function paintCanvas(file) {
  const main = $('main');
  clearBlame(main);
  const mode = prefs.get('colour');
  if (!mode || diff || project !== live || !adapter.versions || !live.configFor(file)) return;
  const fv = await fileVersions(file);
  const blame = fv.blame();
  const byLines = new Map([...fv.live.byKey].map(([k, n]) => [`${n.line}:${n.endLine}`, [k, n]]));
  // a transform's DataWeave file is part of it: its newer change wins
  const dwl = new Map();
  for (const [, n] of byLines.values()) {
    const r = resourceOf(n);
    if (r && !dwl.has(r)) dwl.set(r, await lastDwlChange(r));
  }
  if (rendered.file !== file || diff || prefs.get('colour') !== mode) return;
  const entryAt = (from, to) => {
    const [k, n] = byLines.get(`${from}:${to}`) || [];
    if (!k) return null;
    const e = blame.get(k) || null;
    const d = dwl.get(resourceOf(n));
    return d && e !== 'uncommitted' && (!e || new Date(d.date) > new Date(e.date)) ? d : e;
  };
  clearBlame(main);
  main.append(paintBlame(main, entryAt, mode));
}

// ------------------------------------------------------------------ which branch is on screen

/** The checked-out branch next to the project name (a dot: uncommitted changes); picking another compares it with yours. */
async function showWhere() {
  const el = $('where');
  if (!adapter.branches) return;
  log.branches ??= await adapter.branches();
  // Remote adapters never have uncommitted working-tree edits and already know HEAD in tips[current]: skip eager history() (saves 43–95 API calls per open).
  if (!adapter.remote) log.all ??= await adapter.history([], '');
  const { current, tips, branches } = log.branches;
  const headSha = log.all?.head || tips[current] || '';
  const head = headSha.slice(0, 7);
  const dirty = !!log.all?.dirty;
  const viewing = !diff && project !== live ? readHash().at : null;
  const viewingSha = !!(viewing && isSha(viewing));
  const viewingLabel = viewingSha ? viewing.slice(0, 7) : viewing;
  el.hidden = false;
  el.classList.toggle('viewing', !!viewing);
  el.replaceChildren(...[h('span.where-icon'), h('span.where-name', viewingLabel || current || `detached at ${head}`),
    viewingSha ? h('span.where-tag', 'read-only') : null,
    !viewing && dirty ? h('span.where-dirty', { title: 'Uncommitted changes in your working copy' }) : null].filter(Boolean));
  el.title = viewing
    ? (viewingSha
      ? `Showing commit ${viewingLabel} (read-only). Click to open another branch or go back to yours.`
      : `Showing branch ${viewingLabel}. Click to open another branch or create a new feature branch.`)
    : adapter.remote ? `Showing ${current}, the branch the page is on. Click to open another branch or create a new feature branch.`
      : `${current ? `Checked out: ${current}` : `Detached HEAD at ${head}`}${dirty ? ', with uncommitted changes' : ''}. The canvas shows your working copy; click to open another branch.`;
  $('where-back').hidden = !viewing;
  const showBranchNotice = (text) => {
    document.querySelector('.branch-notice-pop')?.remove();
    const pop = h('div.popover.branch-notice-pop', text);
    const rect = el.getBoundingClientRect();
    pop.style.top = `${rect.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 360))}px`;
    document.body.append(pop);
    const hide = () => { pop.remove(); document.removeEventListener('mousedown', away, true); };
    const away = (e) => { if (!pop.contains(e.target)) hide(); };
    setTimeout(() => document.addEventListener('mousedown', away, true));
    setTimeout(hide, 6500);
  };
  el.onclick = async () => {
    const r = await pickBranch(el, {
      branches,
      current,
      value: viewing || current,
      currentLabel: hereLabel(),
      newBranch: !!adapter?.branches,
      actions: ['Open', adapter.remote ? `Compare with ${current}` : 'Compare with yours'],
    });
    if (!r) return;
    const s = readHash();
    if (r.branch === NEW_BRANCH) {
      const fromBranch = viewing || current;
      const store = await chooseWorkBranch(el, fromBranch, { title: 'Create a new feature branch (choose source branch below), or pick an existing one.' });
      if (!store) return;
      const fromSha = store.meta?.fromSha || tipOf(fromBranch) || log.all?.head || null;
      if (store.meta?.isNew && adapter.createBranch && fromSha) {
        el.classList.add('busy');
        const res = await adapter.createBranch({ branch: store.branch, from: fromSha }).catch((e) => ({ ok: false, message: e.message }));
        el.classList.remove('busy');
        if (res.ok) {
          log.branches = await adapter.branches();
          store.setMeta({ isNew: false });
          return writeHash({ file: s.file, flow: s.flow, rev: null, at: store.branch }, true);
        }
        showBranchNotice(res.error === 'token'
          ? `Created local draft ${store.branch} (not on remote yet — edit any flow or XML, then push with a token).`
          : `Created local draft ${store.branch} (could not create on remote: ${res.message || 'unknown error'}).`);
      } else if (tipOf(store.branch)) {
        return writeHash({ file: s.file, flow: s.flow, rev: null, at: store.branch }, true);
      } else {
        showBranchNotice(`Edits will go to new branch ${store.branch} (created on remote when you push).`);
      }
      const base = store.meta?.from || fromBranch;
      const baseAt = base && base !== current ? base : null;
      return writeHash({ file: s.file, flow: s.flow, rev: null, at: baseAt }, true);
    }
    if (r.branch === current && r.action === 'Open') return writeHash({ file: s.file, flow: s.flow, rev: null }, true);
    if (r.action === 'Open') return writeHash({ file: s.file, flow: s.flow, rev: null, at: r.branch }, true);
    writeHash({ file: s.file, rev: tips[r.branch], base: tips[current] || headSha, ref: r.branch, with: current || head }, true);
  };
  $('where-back').onclick = () => { const s = readHash(); writeHash({ file: s.file, flow: s.flow, rev: null }, true); };
}

// ------------------------------------------------------------------ merging (merge.js, merge-view.js)

const merges = new Map();   // `${source}|${target}|${base}` -> {files: Promise, resolutions, version, save()}
const MAX_MERGES = 4;

/** The merge the address shows (a merge preview, or its result), or null. Resolutions last for the browser session. */
function mergeOf(s) {
  if (!s.rev || !s.vs || !s.base || !adapter.at) return null;
  const source = s.rev === MERGED ? s.from : s.rev;
  if (!source || source === WORKTREE) return null;
  const key = `${source}|${s.vs}|${s.base}`;
  if (!merges.has(key)) {
    const stored = `mfv.merge.${key}`;
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem(stored) || '{}'); } catch { /* none */ }
    const m = {
      key, version: 0,
      resolutions: new Map(Object.entries(saved)),
      files: mergeRevisions(adapter, { base: s.base, source, target: s.vs }),
      save() {
        this.version++;
        const done = (x) => Object.fromEntries(Object.entries(x || {}).filter(([, v]) => !v.pending));
        const keep = [...this.resolutions].map(([p, r]) => [p, { picks: r.picks, file: r.file, suggest: done(r.suggest) }]);
        try { sessionStorage.setItem(stored, JSON.stringify(Object.fromEntries(keep))); } catch { /* full */ }
      },
    };
    m.files.catch(() => merges.delete(key));
    if (merges.size >= MAX_MERGES) merges.delete(merges.keys().next().value);
    merges.set(key, m);
  }
  return merges.get(key);
}

function mergeNames(s) {
  const b = log.branches || {};
  return { source: s.ref || b.current || 'this branch', target: s.into || b.default || 'the target' };
}

/** A merge preview of source into target (branch names), from where they split; list: open on its files and conflicts. */
async function mergeInto(target, source, { list = false } = {}) {
  const { tips, current } = log.branches;
  if (!tips[target] || !tips[source] || !adapter.mergeBase) return false;
  const base = await adapter.mergeBase(tips[target], tips[source]).catch(() => null);
  if (!base) return false;
  const s = readHash();
  writeHash({ file: s.file, flow: s.flow, merge: list ? '1' : s.merge, rev: tips[source], base, vs: tips[target], into: target, ref: source === current ? null : source }, true);
  return true;
}

/** The diff bar's "into" (the target) and conflicts buttons. */
function paintMergeButtons(s, merge) {
  const into = $('into');
  const toggle = $('merge-toggle');
  into.hidden = toggle.hidden = !merge;
  if (!merge) return;
  const names = mergeNames(s);
  into.replaceChildren(h('span.muted', 'into'), h('span', names.target));
  into.title = `Merging ${names.source} into ${names.target}: pick another branch to merge into`;
  toggle.textContent = 'Conflicts';
  toggle.classList.remove('conflict');
  merge.files.then((files) => {
    if (readHash().vs !== s.vs) return;
    const open = files.filter((f) => f.kind === 'conflict' && resultOf(f, merge.resolutions.get(f.path)) === undefined).length;
    const all = files.filter((f) => f.kind === 'conflict').length;
    toggle.textContent = all ? (open ? `${open} ${open === 1 ? 'conflict' : 'conflicts'}` : 'Conflicts resolved') : 'No conflicts';
    toggle.classList.toggle('conflict', !!open);
    toggle.title = `${files.length} ${files.length === 1 ? 'file' : 'files'} to merge${all ? `, ${all} with conflicts` : ''}: see them, and resolve each conflict`;
  }, () => { toggle.textContent = 'Conflicts'; toggle.title = 'Could not merge these branches here'; });
}

/** What each branch set out to do: its commit subjects since they split (asked once per merge). */
function mergeCommits(s, m) {
  if (!adapter.log) return Promise.resolve({});
  m.commits ??= Promise.all([adapter.log(s.base, m.key.split('|')[0]), adapter.log(s.base, s.vs)])
    .then(([a, b]) => ({ source: (a.commits || []).map((c) => c.subject), target: (b.commits || []).map((c) => c.subject) }))
    .catch(() => ({}));
  return m.commits;
}

/** Claude Code's or Codex's proposal for the n-th conflict of f (per-file ephemeral chat, closed immediately after). */
async function suggestResolution(s, m, f, n) {
  const names = mergeNames(s);
  const chat = `merge-${Math.random().toString(36).slice(2, 10)}`;
  const commits = await mergeCommits(s, m);
  try {
    const r = await ask.run({ chat, text: conflictPrompt(f, n, names, commits), files: [{ path: f.path, text: markedText(f.hunks, names) }] });
    if (r.error) return { error: r.error, by: r.provider };
    return { ...parseSuggestion(r.text), by: r.provider, model: r.model };
  } finally {
    ask.endChat?.(chat);
  }
}

/** Batched resolution for all open conflicts in one file `f` in a single LLM turn (falls back per-conflict if unparsed). */
async function suggestFileResolutions(s, m, f, indices) {
  const names = mergeNames(s);
  const chat = `merge-${Math.random().toString(36).slice(2, 10)}`;
  const commits = await mergeCommits(s, m);
  try {
    const r = await ask.run({ chat, text: conflictsPrompt(f, indices, names, commits), files: [{ path: f.path, text: markedText(f.hunks, names) }] });
    if (r.error) return { error: r.error, by: r.provider, fatal: true };
    const parsed = parseBatchSuggestions(r.text, indices);
    const items = new Map();
    for (const [n, item] of parsed) items.set(n, { ...item, by: r.provider, model: r.model });
    return { items, by: r.provider, model: r.model };
  } finally {
    ask.endChat?.(chat);
  }
}

async function renderMergeRoute(s, seq) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, null);
  const main = $('main');
  const m = mergeOf(s);
  main.replaceChildren(h('div.empty-state', 'Merging…'));
  let files;
  try {
    files = await m.files;
  } catch (e) {
    if (seq === routeSeq) main.replaceChildren(h('p.notice', `Could not merge these branches: ${e.message}`));
    return;
  }
  if (seq !== routeSeq) return;
  const task = taskOf(mergeNames(s));
  const open = (path) => {
    const at = { file: s.file, flow: s.flow };
    if (/\.xml$/.test(path) && /^src\/main\/mule\//.test(path)) writeHash({ file: path }, true);
    else if (/\.dwl$/.test(path)) writeHash({ ...at, dwl: resourcePath(path) || path }, true);
    else writeHash({ ...at, src: path }, true);
  };
  m.view = renderMergeView({
    files, names: mergeNames(s), resolutions: m.resolutions,
    onStale: () => m.view?.isConnected && m.view.repaint(),
    wanted: () => mergeOf(readHash()) === m,
    onChange: () => { m.save(); paintMergeButtons(s, m); },
    onOpen: open,
    onResult: () => openCommit(MERGED),
    suggest: ask ? (f, n) => suggestResolution(s, m, f, n) : null,
    suggestFile: ask ? (f, indices) => suggestFileResolutions(s, m, f, indices) : null,
    who: () => ask?.who() || '',
    pushBar: adapter.push
      ? (adapter.canMergePush === false
        ? () => h('p.notice.merge-host-note', 'Merge commits on GitLab and Bitbucket cannot be pushed from the browser API — preview or resolve here, then push the merge from a local clone or merge in the pull request.')
        : () => mergePushBar(s, m, files, task))
      : null,
    // a branch task asks for every conflict's fix once, on opening
    autoSuggest: !!(task && ask && !m.autoSuggested && (m.autoSuggested = true)),
  });
  main.replaceChildren(m.view);
}

/**
 * The merge result pushed as a new branch: a merge commit of the target's tip and the source's, so a pull request
 * from it into the target has nothing left to resolve.
 */
function mergePushBar(s, m, files, task) {
  const names = mergeNames(s);
  const source = s.rev === MERGED ? s.from : s.rev;
  const key = `mfv.pushed.${projectKey()}|merge:${m.key}`;
  let pushed = null;
  try { pushed = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { /* none */ }
  const short = (b) => b.replace(/^origin\//, '').replace(/^(feature|bugfix|hotfix)\//, '');
  return renderPushBar({
    branch: task?.name || `merge/${short(names.source)}-into-${short(names.target)}`, nameable: true, pushed,
    valid: (b) => pushBlock(b) || (tipOf(b) ? `${b} exists already: name a new branch for the merge.` : ''),
    message: `Merge ${names.source.replace(/^origin\//, "")} into ${names.target.replace(/^origin\//, "")}`,
    target: names.target.replace(/^origin\//, ''),
    branches: prTargets(),
    push: async (branch, message) => {
      const texts = {};
      const binaryPicks = {};
      for (const f of files) {
        const res = m.resolutions.get(f.path);
        const t = resultOf(f, res);
        if (t === undefined) return { ok: false, message: `${f.path} still has a conflict.` };
        if (f.binary) {
          binaryPicks[f.path] = f.kind === 'source' ? 'source' : res.file;
          continue;
        }
        if (t !== f.target) texts[f.path] = t;
      }
      const r = await adapter.push({ branch, from: s.vs, fromName: names.target, merge: source, files: texts, binaryPicks, message });
      // the target here is ahead of the remote's: merge into the remote's instead
      const theirs = `origin/${names.target}`;
      if (r.error === 'unpushed' && tipOf(theirs) && !names.target.startsWith('origin/')) r.action = { label: `Merge into ${theirs}`, run: () => mergeInto(theirs, names.source) };
      return r;
    },
    prUrl: (b, target, title) => adapter.prUrl(b, target, title),
    reviewAgents: reviewAgentOptions,
    onReview: async (b, target, agent) => {
      pendingReviewAgent = agent || null;
      autoStartReview = true;
      log.branches ??= adapter.branches ? await adapter.branches() : { current: '', branches: [], tips: {} };
      const tips = log.branches?.tips || {};
      const srcSha = tips[b];
      const targetSha = tips[target];
      if (!srcSha || !targetSha) {
        autoStartReview = false;
        showEditToast(`Push ${b} first to review it against ${target}.`, { error: true });
        return;
      }
      const base = (adapter.mergeBase ? await adapter.mergeBase(targetSha, srcSha).catch(() => null) : null) || targetSha;
      writeHash({ file: null, rev: srcSha, base, vs: targetSha, ref: b, into: target, review: '1' }, true);
    },
    setToken: setWriteToken,
    onPushed: (r, target) => {
      if (task) sessionStorage.removeItem(taskKey(names.target, names.source));   // done: a later merge of the two is not this task
      afterPush('', r, target, key);
    },
  });
}

// ------------------------------------------------------------------ branch tasks asked in Ask (branch-task.js)

const taskKey = (target, source) => `mfv.task.${projectKey()}|${target}|${source}`;
/** The branch task that opened the merge of source into target, if one did: {name} of the branch to push. */
function taskOf({ source, target }) {
  try { return JSON.parse(sessionStorage.getItem(taskKey(target, source)) || 'null'); } catch { return null; }
}

const knownBranches = () => [...new Set([...Object.keys(log.branches?.tips || {}), ...(log.branches?.branches || [])])];

/** Ask's card for a branch task: what it will do, the new branch's name (editable), and Start. Nothing is pushed here. */
let branchesLoading = null;   // one listing for every task card drawn before the branches are known
const loadBranches = () => (log.branches ? Promise.resolve(log.branches)
  : (branchesLoading ??= adapter.branches().then((b) => (log.branches ??= b), (e) => { branchesLoading = null; throw e; })));
/** A branch as the viewer has it: named (parsed before the branches were known) or only as the remote's. */
const exactBranch = (b) => (log.branches?.tips?.[b] || !log.branches?.tips?.[`origin/${b}`] ? b : `origin/${b}`);

/** Ask's card for a branch task: what it will do, the new branch's name (editable), and Start. Nothing is pushed here. */
function branchTaskView(task, asQuestion) {
  if (task.chore) return choreView(task, asQuestion);
  const name = h('input.mono.ask-task-name', { value: task.started?.name || taskBranchName(task), spellcheck: 'false', 'aria-label': 'New branch' });
  const steps = h('div.ask-task-steps');
  const why = h('div.ask-task-why');
  const start = h('button.run-button', 'Start');
  const problem = () => {
    if (!adapter?.branches || (task.merge && !adapter.mergeBase)) return 'Branch tasks need a repository with branches.';
    for (const b of [task.from, task.merge].filter(Boolean)) if (log.branches && !tipOf(b)) return `${b} is not a branch here.`;
    const n = name.value.trim();
    if (!n || n.endsWith('/')) return 'Name the new branch.';
    return pushBlock(n) || (tipOf(n) || newBranches().includes(n) ? `${n} exists: name a new branch.` : '');
  };
  const paint = () => {
    if (task.started) {
      steps.textContent = task.started.text;
      why.textContent = '';
      start.textContent = 'Started';
      start.disabled = name.disabled = true;   // the push bar has the name now: it is changed there
      return;
    }
    steps.textContent = describeTask(task, name.value.trim() || '…');
    why.textContent = problem();
    start.disabled = !!why.textContent;
  };
  name.oninput = paint;
  start.onclick = async () => {
    start.disabled = true;
    try {
      await loadBranches();
      paint();
      if (start.disabled) return;
      start.disabled = true;
      const n = name.value.trim();
      const from = exactBranch(task.from);
      const merge = task.merge && exactBranch(task.merge);
      let text;
      if (merge) {
        sessionStorage.setItem(taskKey(from, merge), JSON.stringify({ name: n }));
        if (!await mergeInto(from, merge, { list: true })) {
          sessionStorage.removeItem(taskKey(from, merge));
          why.textContent = `Could not find where ${from} and ${merge} split.`;
          start.disabled = false;
          return;
        }
        text = `Merging ${merge} into ${from}: use or change each suggested fix, then push to ${n}.`;
      } else {
        // a new branch with nothing on it yet: what is changed on the canvas now is kept for it
        const store = changesFor(n);
        if (!store.meta?.isNew) store.setMeta({ isNew: true, from, fromSha: tipOf(from) });
        if (isStable(from)) sessionStorage.setItem(`mfv.work.${projectKey()}|${from.replace(/^origin\//, '')}`, n);
        paintChangesButton();
        const s = readHash();
        writeHash({ file: s.file, flow: s.flow, rev: CHANGES, ref: n }, true);
        text = `${n} started from ${from.replace(/^origin\//, '')}: changes you make now are kept for it, to push from Changes.`;
      }
      task.started = { name: n, text };   // kept with the chat: drawn again as started
      paint();
    } catch (e) {
      why.textContent = `Could not start: ${e.message}`;
      start.disabled = false;
    }
  };
  if (!log.branches && adapter?.branches && !task.started) loadBranches().then(paint, () => {});
  paint();
  return h('div.ask-task',
    h('div.ask-task-head', h('strong', 'Branch task'), h('span.spacer'), h('button.link', { onclick: asQuestion, title: 'Send it to the assistant as a question instead' }, 'Ask instead')),
    steps,
    task.taken ? h('div.muted', `${task.taken} exists already, so the new branch has another name.`) : null,
    h('label.ask-task-row', h('span.muted', 'New branch'), name), why, h('div.ask-task-actions', start));
}

// ------------------------------------------------------------------ chores across the owner's apps (chores.js)

/**
 * A chore: the same edit in this app or in each of the owner's apps, read from each default branch, shown per
 * repository as a diff; each pushed to a new branch of its own repository on its own Push (never a stable branch).
 */
function choreView(task, asQuestion) {
  const name = h('input.mono.ask-task-name', { value: task.branch || choreBranch(task), spellcheck: 'false', 'aria-label': 'New branch' });
  const why = h('div.ask-task-why');
  const list = h('ul.chore-list');
  const note = h('div.muted');
  const prepare = h('button.run-button', task.all ? 'Prepare in every app' : 'Prepare');
  task.pushed ||= {};   // repository -> {branch, url}: kept with the chat
  const check = () => { why.textContent = pushBlock(name.value.trim()) || ''; prepare.disabled = !!why.textContent; };
  name.oninput = check;
  const row = (repo, a, prepared) => {
    const li = h('li.chore-repo');
    const status = h('span.ask-task-why');
    const tokenBox = h('div.review-token');
    const paint = () => {
      const done = task.pushed[repo];
      const patch = Object.entries(prepared.files).map(([p, t]) => unifiedDiff(p, prepared.before[p] ?? null, t)).join('');
      const diffEl = h('pre.chore-diff', { hidden: true }, patch.split('\n').map((l) => h(/^\+(?!\+\+)/.test(l) ? 'span.add' : /^-(?!--)/.test(l) ? 'span.del' : 'span', `${l}\n`)));
      const show = h('button.link', { onclick: () => { diffEl.hidden = !diffEl.hidden; show.textContent = diffEl.hidden ? 'Diff' : 'Hide'; } }, 'Diff');
      const push = h('button.run-button', { title: `Push to ${name.value.trim() || '…'}, a new branch of ${repo}`, onclick: () => go(push) }, 'Push');
      li.replaceChildren(
        h('div.chore-row', h('strong', repo), h('span.muted.chore-summary', { title: prepared.summary }, prepared.summary), show,
          done ? [h('span.muted', { title: `Pushed to ${done.branch}` }, '✓ Pushed'), done.url ? h('a', { href: done.url, target: '_blank', rel: 'noopener', title: `A pull request from ${done.branch}` }, 'Pull request') : null] : push),
        status, tokenBox, diffEl);
    };
    const go = async (button) => {
      const branch = name.value.trim();
      const block = pushBlock(branch);
      if (block) { status.textContent = block; return; }
      button.disabled = true;
      button.textContent = 'Pushing…';
      status.textContent = '';
      const message = task.chore === 'bump' ? `Bump ${task.artifactId} to ${task.version}` : 'Log the correlation ID first in every flow with a source';
      const r = prepared.tips[branch]
        ? { ok: false, message: `${branch} exists in ${repo}: name another branch.` }
        : await a.push({ branch, from: prepared.from, fromName: prepared.base, files: prepared.files, message });
      if (r.ok) {
        task.pushed[repo] = { branch, url: a.prUrl ? await a.prUrl(branch, prepared.base, message).catch(() => null) : null };
        task.branch = branch;
        return paint();
      }
      button.disabled = false;
      button.textContent = 'Push';
      if (r.error !== 'token') { status.textContent = r.message; return; }
      const input = h('input.mono', { type: 'password', placeholder: 'Token', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Token' });
      tokenBox.replaceChildren(h('div', r.message, r.need ? ` Push with ${r.need}. ` : ' ', h('span.muted', `Kept for this browser session only, sent only to ${r.site.replace(/^\w+:/, '').replace(/^https?:\/\//, '')}.`), ' ',
        r.tokenUrl ? h('a', { href: r.tokenUrl, target: '_blank', rel: 'noopener' }, 'Create one') : null),
      h('form.push-token-row', { onsubmit: async (ev) => { ev.preventDefault(); if (!input.value.trim()) return; await setWriteToken(r.site, input.value.trim()); tokenBox.replaceChildren(); go(button); } },
        input, h('button.run-button', { type: 'submit' }, 'Push with it')));
      input.focus();
    };
    paint();
    return li;
  };
  prepare.onclick = async () => {
    prepare.disabled = name.disabled = true;
    list.replaceChildren();
    note.textContent = 'Reading the apps…';
    try {
      const repos = task.all && adapter.ownerRepos && adapter.ownerAdapter ? await adapter.ownerRepos() : [adapter.repo || adapter.name];
      // For `bump` chores across all apps, batch-read pom.xml first and skip repos that do not need an edit (~95-99% fewer API calls).
      if (task.all && task.chore === 'bump' && adapter.ownerPrimePoms) await adapter.ownerPrimePoms();
      const skipped = [];
      let notMule = 0;
      let i = 0;
      let failed = 0;
      const one = async (repo) => {
        try {
          if (task.all && task.chore === 'bump' && repo !== adapter.repo && adapter.ownerPom) {
            const info = await adapter.ownerPom(repo);
            if (!info) { notMule++; return; }
            const quick = choreEdits(task, { texts: new Map([['pom.xml', info.pomText]]) });
            if (quick.skip) { skipped.push(`${repo} ${quick.skip}`); return; }
          }
          const a = task.all && repo !== adapter.repo ? await adapter.ownerAdapter(repo) : adapter;
          const b = await a.branches();
          const base = b.default || b.current;
          const from = b.tips?.[base];
          if (!from) { skipped.push(`${repo} (no default branch)`); return; }
          const p = task.chore === 'bump'
            ? { texts: new Map([['pom.xml', await (await a.at(from)).read('pom.xml').catch(() => '')]]) }
            : await loadProject(await a.at(from), catalog);
          const e = choreEdits(task, p);
          if (e.skip) { skipped.push(`${repo} ${e.skip}`); return; }
          const before = Object.fromEntries(Object.keys(e.files).map((f) => [f, p.texts.get(f) ?? null]));
          list.append(row(repo, a, { ...e, before, from, base, tips: b.tips || {} }));
        } catch (err) {
          if (err.code === 'no-mule' || err.code === 'empty') notMule++;
          else { failed++; skipped.push(`${repo} not read: ${err.message}`); }
        }
      };
      // a few at a time: each app is a few requests to the code host
      await Promise.all(Array.from({ length: Math.min(4, repos.length) }, async () => { while (i < repos.length) await one(repos[i++]); }));
      const ready = list.children.length;
      note.replaceChildren(...[
        h('span', ready ? `${plural(ready, 'app')} to change, each pushed on its own` : 'Nothing to change.'),
        notMule ? h('span', ` · ${plural(notMule, 'repository', 'repositories')} without a Mule app`) : null,
        skipped.length ? h('details.chore-skipped', h('summary', `${skipped.length} left as they are${failed ? ` (${failed} not read)` : ''}`), h('ul', skipped.sort().map((x) => h('li', x)))) : null].filter(Boolean));
    } catch (e) {
      note.textContent = `Could not read the apps: ${e.message}`;
    }
    prepare.disabled = name.disabled = false;
    prepare.textContent = 'Prepare again';
  };
  check();
  return h('div.ask-task',
    h('div.ask-task-head', h('strong', task.all ? 'Chore in every app' : 'Chore'), h('span.spacer'), h('button.link', { onclick: asQuestion, title: 'Send it to the assistant as a question instead' }, 'Ask instead')),
    h('div', describeChore(task)),
    h('label.ask-task-row', h('span.muted', 'New branch'), name), why,
    h('div.ask-task-actions', prepare), note, list);
}

// ------------------------------------------------------------------ changes kept in this browser (edits.js)

const changeStores = new Map();
const projectKey = () => `${adapter?.remote ? 'host' : 'clone'}:${adapter?.name || ''}`;
const tipOf = (branch) => log.branches?.tips?.[branch] || log.branches?.tips?.[`origin/${branch}`] || null;
const isStable = (branch) => isStableBranch(branch, log.branches?.default);

/** The branch on screen: one opened read-only, else the one checked out (the page's, on a code host). */
const viewBranch = () => readHash().at || log.branches?.current || '';

/**
 * Where changes made while looking at `view` go: that branch, unless it is a stable one (main, qa, ...), which
 * nothing is pushed to: then the feature branch picked for it in this session, or null before one is.
 */
/**
 * Where an edit made on screen is kept: the branch the canvas shows with its changes (a new branch from a branch task,
 * say), else the view's work branch, asked for on a stable branch. -> its store, or null.
 */
async function editStore(anchor) {
  log.branches ??= await adapter.branches();
  const b = shownChangesBranch();
  if (b) return changesFor(b);
  const view = viewBranch();
  return workBranch(view) ? changesFor(workBranch(view)) : chooseWorkBranch(anchor, view);
}

/** The branch drawn with its kept changes (rev=CHANGES), when changes may go to it (not a stable one). */
function shownChangesBranch(s = readHash()) {
  if (s.rev !== CHANGES) return null;
  const b = s.ref || log.branches?.current || '';
  return b && !isStable(b) ? b : null;
}

function workBranch(view = viewBranch()) {
  if (!isStable(view)) return view;
  return sessionStorage.getItem(`mfv.work.${projectKey()}|${view}`) || null;
}

let toastTimer = 0;
function showEditToast(message, { onUndo = null, error = false } = {}) {
  clearTimeout(toastTimer);
  document.querySelector('.edit-toast')?.remove();
  const el = h(`div.edit-toast${error ? '.err' : ''}`, { role: 'status' },
    h('span', message),
    onUndo ? h('button.edit-toast-undo', {
      type: 'button',
      onclick: () => { el.remove(); onUndo(); },
    }, 'Undo ⌘Z') : null);
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), error ? 5500 : 4200);
}

/** Returns the active editable branch store for Undo/Redo & Draft bar on the current screen, or null. */
function activeEditStore(s = readHash()) {
  if (!live || !adapter?.branches) return null;
  const b = s.rev === CHANGES
    ? (s.ref || log.branches?.current || '')
    : (!s.rev && (!s.at || !isSha(s.at)) ? (s.at || workBranch() || log.branches?.current || '') : '');
  if (!b || isStable(b)) return null;
  return changesFor(b);
}

function paintDraftBar() {
  const bar = $('draftbar');
  if (!bar) return;
  const s = readHash();
  const onCanvas = !s.rev && !s.changes && !s.play && !s.app && !s.checks && !s.grid && !s.search && !s.merge && !s.impact && !s.review && !s.text;
  const store = onCanvas ? activeEditStore(s) : null;
  const show = Boolean(store && (store.size > 0 || store.canRedo));
  bar.hidden = !show;
  if (!show) return;
  $('draft-label').textContent = store.size > 0
    ? `Draft · ${store.branch} · ${plural(store.size, 'file')} changed`
    : `All draft edits undone · ${store.branch}`;
  const undoBtn = $('draft-undo');
  const redoBtn = $('draft-redo');
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
  undoBtn.title = store.undoLabel ? `Undo: ${store.undoLabel} (⌘Z / Ctrl+Z)` : 'Undo last edit (⌘Z / Ctrl+Z)';
  redoBtn.title = store.redoLabel ? `Redo: ${store.redoLabel} (⌘⇧Z / Ctrl+Y)` : 'Redo edit (⌘⇧Z / Ctrl+Y)';
  $('draft-diff').hidden = store.size === 0;
  $('draft-discard').hidden = store.size === 0;
  $('draft-save').hidden = store.size === 0;
}

function performUndo(store = activeEditStore()) {
  if (!store?.canUndo) return false;
  const r = store.undo();
  if (!r) return false;
  clearMultiSelect();
  const s = readHash();
  if (s.sel) writeHash({ file: s.file, flow: s.flow, sel: null }, false);
  showEditToast(r.label ? `Undid: ${r.label}` : 'Undid last edit');
  return true;
}

function performRedo(store = activeEditStore()) {
  if (!store?.canRedo) return false;
  const r = store.redo();
  if (!r) return false;
  clearMultiSelect();
  const s = readHash();
  if (s.sel) writeHash({ file: s.file, flow: s.flow, sel: null }, false);
  showEditToast(r.label ? `Redid: ${r.label}` : 'Redid edit');
  return true;
}

/** Refreshes the canvas & XML pane immediately when any mutation (Undo, Redo, Ask, Playground, Discard) updates the displayed branch. */
function syncLiveChanges(branch) {
  queueMicrotask(() => {
    paintDraftBar();
    const s = readHash();
    if (s.changes || s.play || s.app || s.checks || s.grid || s.search || s.merge || s.impact || s.review || s.text) return;
    if (s.rev === CHANGES) {
      if ((s.ref || log.branches?.current || '') !== branch) return;
      const store = changesFor(branch);
      if (!store.size) {
        const ref = branch === log.branches?.current ? null : branch;
        const targetAt = ref && tipOf(branch) ? branch : (store.meta?.from && store.meta.from !== log.branches?.current ? store.meta.from : null);
        writeHash({ file: s.file, flow: s.flow, sel: null, rev: null, at: targetAt }, true);
        return;
      }
      const expectedKey = `${s.ref || ''}|${CHANGES}|${s.base || ''}|${s.vs || ''}|${store.version}`;
      if (pendingRouteKey !== expectedKey && rendered.rev !== expectedKey) route();
      return;
    }
    if (s.rev) return;
    const activeBranch = s.at && !isSha(s.at) ? s.at : (!s.at ? (workBranch() || log.branches?.current || '') : '');
    if (activeBranch !== branch) return;
    const store = changesFor(branch);
    const ver = store.size > 0 ? store.version : 0;
    const expectedKey = s.at ? `at:${s.at}|d:${ver}` : (ver ? `live:${branch}|d:${ver}` : null);
    if (pendingRouteKey !== expectedKey && rendered.rev !== expectedKey) route();
  });
}

/** The changes kept for a branch of this project. */
function changesFor(branch) {
  branch ||= log.branches?.current || '';
  const key = `${projectKey()}|${branch}`;
  if (!changeStores.has(key)) {
    const store = createChanges(key, branch);
    store.onChange(() => {
      paintChangesButton();
      paintDraftBar();
      syncLiveChanges(branch);
    });
    changeStores.set(key, store);
  }
  return changeStores.get(key);
}

/** The commit a branch's changes start from: its tip, or for a new branch (not pushed yet) where it was cut. */
function startOf(branch) {
  return tipOf(branch) || changesFor(branch).meta?.fromSha || null;
}

/** A file of a branch as the repository has it, before the changes kept here (null: absent). */
async function branchText(branch, path) {
  const sha = startOf(branch);
  const source = sha ? await adapter.at(sha) : adapter;
  return source.read(path).catch(() => null);
}

/** Branches started in this browser session (with changes kept, not pushed yet). */
function newBranches() {
  const prefix = `mfv.changes.${projectKey()}|`;
  return Object.keys(sessionStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))
    .filter((b) => !tipOf(b) && changesFor(b).meta?.isNew);
}

/** Asks which feature branch takes the changes (a new one starts from the chosen source branch). -> its store, or null. */
async function chooseWorkBranch(anchor, view = viewBranch(), { title = '' } = {}) {
  log.branches ??= await adapter.branches();
  const allBranches = [...new Set((log.branches.branches || []).map((b) => b.replace(/^origin\//, '')))];
  const names = [...new Set([...allBranches, ...newBranches()])].filter((b) => !isStable(b));
  const exists = (n) => !!tipOf(n) || newBranches().includes(n);
  const r = await pickWorkBranch(anchor, {
    stable: view, branches: names, baseBranches: allBranches, suggest: 'feature/', exists, title,
    valid: (n) => validBranchName(n) && !isStable(n),
  });
  if (!r) return null;
  const base = r.from || view;
  sessionStorage.setItem(`mfv.work.${projectKey()}|${view}`, r.branch);
  if (base !== view) sessionStorage.setItem(`mfv.work.${projectKey()}|${base}`, r.branch);
  const store = changesFor(r.branch);
  if (r.isNew) { if (!store.meta?.isNew) store.setMeta({ isNew: true, from: base, fromSha: tipOf(base) || log.all?.head || null }); }
  else if (tipOf(r.branch)) store.setMeta({ isNew: false });   // one started here earlier keeps where it started
  paintChangesButton();
  return store;
}

/**
 * A script edited in the playground back into its file, kept for the branch it was opened on (a stable branch's
 * feature branch, picked on first use). -> {branch} | {same} | {error} | null (no branch picked).
 */
async function keepScript(anchor, source, script) {
  if (source.project && source.project !== projectKey()) return { error: 'This script is from another project.' };
  log.branches ??= await adapter.branches();
  const work = workBranch(source.branch);
  const store = work ? changesFor(work) : await chooseWorkBranch(anchor, source.branch);
  if (!store) return null;
  const kept = store.textOf(source.path);
  const before = kept !== undefined ? kept : await branchText(store.branch, source.path);
  if (before == null) return { error: `${source.path} is not on ${store.branch}.` };
  // the script there may not be the one opened (opened on main, kept on a branch someone changed it on): only the
  // edit made in the playground goes in, merged with theirs
  const now = scriptIn(before, source);
  if (source.original != null && now != null && now !== source.original && now !== script) {
    const m = mergeEdit(source.original, script, now);
    if (m.conflict) return { error: `Someone changed this script on ${store.branch} at or next to the lines you changed. Switch to ${store.branch}, open the script from there, and make your change again.` };
    script = m.text;
  }
  const r = replaceScript(before, source, script);
  if (r.error) return r;
  if (r.text === before) return { same: true };
  store.set(source.path, before, r.text);
  return { branch: store.branch };
}

function countInnerSteps(item) {
  let n = 0;
  const walk = (list) => {
    if (!Array.isArray(list)) return;
    for (const step of list) {
      n++;
      if (step.steps) walk(step.steps);
      if (step.routes) for (const rt of step.routes) walk(rt.steps);
      if (step.errorHandlers) for (const eh of step.errorHandlers) walk(eh.steps);
    }
  };
  if (item.steps) walk(item.steps);
  if (item.routes) for (const rt of item.routes) walk(rt.steps);
  if (item.errorHandlers) for (const eh of item.errorHandlers) walk(eh.steps);
  return n;
}

/** Deletes one or more elements from their file on a feature/new branch (never on a stable/target branch). */
async function deleteElements(items, anchor) {
  if (!items?.length || !canDeleteOnCurrentBranch()) return;
  const file = items[0].file;
  const sameFile = items.filter((it) => it && it.file === file && it.node && it.diff !== 'removed' && DELETABLE_KINDS.has(it.kind));
  if (!sameFile.length) return;
  flushPendingXmlEdit(file);
  const srcProject = diff ? diff.head : project;
  const config = srcProject?.configFor(file);
  if (!config) return;
  const store = await editStore(anchor);
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(file);
  const before = kept !== undefined ? kept : await branchText(store.branch, file);
  if (before == null) {
    showEditToast(`${file} is not on ${store.branch}.`, { error: true });
    return;
  }
  // Remove nested children whose ancestor is already selected, then delete in reverse document order so offsets stay exact
  const isDescendant = (child, ancestor) => child !== ancestor && child.start >= ancestor.start && child.end <= ancestor.end;
  const topOnly = sameFile.filter((it) => !sameFile.some((other) => isDescendant(it.node, other.node)));
  topOnly.sort((a, b) => (b.node.start ?? 0) - (a.node.start ?? 0));
  let curText = before;
  for (const it of topOnly) {
    const r = removeElement(curText, config.source, it.node);
    if (r.error) {
      showEditToast(r.error, { error: true });
      return;
    }
    curText = r.text;
  }
  const innerCount = topOnly.length === 1 ? countInnerSteps(topOnly[0]) : 0;
  const label = topOnly.length === 1
    ? `Delete "${topOnly[0].label || topOnly[0].name || topOnly[0].key}"${innerCount ? ` (+${innerCount} inside)` : ''}`
    : `Delete ${topOnly.length} components`;
  store.batch(() => {
    store.set(file, before, curText);
  }, label);
  clearMultiSelect();
  $('panel').hidden = true;
  const s = readHash();
  const ref = store.branch === log.branches?.current ? null : store.branch;
  if (s.rev === CHANGES) {
    if (!store.size) {
      const targetAt = ref && tipOf(store.branch) ? store.branch : (store.meta?.from && store.meta.from !== log.branches?.current ? store.meta.from : null);
      writeHash({ file: s.file, flow: s.flow, sel: null, rev: null, at: targetAt }, true);
    } else {
      writeHash({ file: s.file, flow: s.flow, sel: null, rev: CHANGES, ref }, false);
    }
  } else {
    // Stay right on the live editable Flow canvas so user can keep deleting/editing continuously
    const targetAt = ref ? store.branch : null;
    if ((s.at || null) === targetAt && !s.sel) route();
    else writeHash({ file: s.file, flow: s.flow, sel: null, rev: null, at: targetAt }, false);
  }
  showEditToast(label.replace(/^Delete/, 'Deleted'), { onUndo: () => performUndo(store) });
}

/** Deletes a single element from its file on a feature/new branch. */
async function deleteElement(item, anchor) {
  return deleteElements([item], anchor);
}

/** Keeps the user on the live editable canvas for `store.branch` after a draft mutation. */
function stayOnLiveDraft(store, { file = null, sel = undefined, flow = undefined, src = undefined } = {}) {
  const s = readHash();
  const ref = store.branch === log.branches?.current ? null : store.branch;
  const targetAt = ref ? store.branch : null;
  const nextFile = file ?? s.file;
  const nextFlow = flow !== undefined ? flow : s.flow;
  const nextSel = sel !== undefined ? sel : s.sel;
  if (s.rev === CHANGES) {
    writeHash({ file: nextFile, flow: nextFlow, sel: nextSel, rev: CHANGES, ref }, false);
    return;
  }
  const next = { file: nextFile, flow: nextFlow, sel: nextSel, rev: null, at: targetAt };
  if (src !== undefined) next.src = src;
  else if (s.src) next.src = s.src;
  if (!s.rev && (s.at || null) === targetAt && s.file === nextFile && s.sel === nextSel && (s.src || null) === (next.src || null)) {
    route();
  } else {
    writeHash(next, false);
  }
}

/** Updates one or more XML attributes on an element from the right-hand Properties inspector. */
async function editElementAttrs(item, changes) {
  if (!item?.node || !item.file || !canEdit()) return;
  flushPendingXmlEdit(item.file);
  const srcProject = diff ? diff.head : project;
  const config = srcProject?.configFor(item.file);
  if (!config) return;
  const store = await editStore($('panel'));
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(item.file);
  const before = kept !== undefined ? kept : await branchText(store.branch, item.file);
  if (before == null) return showEditToast(`${item.file} is not on ${store.branch}.`, { error: true });
  const r = updateElementAttrs(before, config.source, item.node, changes);
  if (r.error) return showEditToast(r.error, { error: true });
  const bad = parseError(r.text);
  if (bad) return showEditToast(`Invalid XML: ${bad}`, { error: true });
  if (r.text === before) return;
  const keys = Object.keys(changes).join(', ');
  const label = `Edit "${item.label || item.name || item.key}" (${keys})`;
  store.batch(() => store.set(item.file, before, r.text), label);
  stayOnLiveDraft(store, { file: item.file });
  showEditToast(`Updated ${keys}`, { onUndo: () => performUndo(store) });
}

/** Saves an inline DataWeave script edit from the Transform Message Details panel. */
async function saveInlineScript(item, source, newCode) {
  if (!item?.file || !source || !canEdit()) return;
  flushPendingXmlEdit(item.file);
  const store = await editStore($('panel'));
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(item.file);
  const before = kept !== undefined ? kept : await branchText(store.branch, item.file);
  if (before == null) return showEditToast(`${item.file} is not on ${store.branch}.`, { error: true });
  const r = replaceScript(before, source, newCode);
  if (r.error) return showEditToast(r.error, { error: true });
  if (r.text === before) return showEditToast('No script changes.');
  store.batch(() => store.set(item.file, before, r.text), `Edit script in "${item.label || item.key}"`);
  stayOnLiveDraft(store, { file: item.file });
  showEditToast('Saved DataWeave script', { onUndo: () => performUndo(store) });
}

/** Adds a new `<ee:set-variable>` target to an `<ee:transform>` directly from the Details panel. */
async function addTransformVar(item, varName) {
  if (!item?.node || !item.file || !canEdit()) return;
  flushPendingXmlEdit(item.file);
  const srcProject = diff ? diff.head : project;
  const config = srcProject?.configFor(item.file);
  if (!config) return;
  const store = await editStore($('panel'));
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(item.file);
  const before = kept !== undefined ? kept : await branchText(store.branch, item.file);
  if (before == null) return showEditToast(`${item.file} is not on ${store.branch}.`, { error: true });
  const r = addTransformVariable(before, config.source, item.node, varName);
  if (r.error) return showEditToast(r.error, { error: true });
  const bad = parseError(r.text);
  if (bad) return showEditToast(`Invalid XML: ${bad}`, { error: true });
  store.batch(() => store.set(item.file, before, r.text), `Add transform variable "${varName}"`);
  stayOnLiveDraft(store, { file: item.file });
  showEditToast(`Added variable "${varName}"`, { onUndo: () => performUndo(store) });
}

/** Saves an inline edit to any text file in the repository. */
async function saveSourceFile(path, nextText, anchor) {
  const store = await editStore(anchor || $('panel'));
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(path);
  const before = kept !== undefined ? kept : await branchText(store.branch, path);
  if (before === nextText) {
    showEditToast('No changes to save.');
    return;
  }
  store.batch(() => store.set(path, before, nextText), `Edit ${path.split('/').pop()}`);
  stayOnLiveDraft(store, { src: path });
  showEditToast(`Saved ${path.split('/').pop()}`, { onUndo: () => performUndo(store) });
}

/** Deletes a file from the active feature branch draft (undoable with ⌘Z). */
async function deleteSourceFile(path, anchor) {
  if (!canDeleteOnCurrentBranch()) return;
  if (!confirm(`Delete ${path} from this draft branch?`)) return;
  const store = await editStore(anchor || $('panel'));
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(path);
  const before = kept !== undefined ? kept : await branchText(store.branch, path);
  if (before == null && kept === undefined) return;
  store.batch(() => store.set(path, before, null), `Delete ${path.split('/').pop()}`);
  const s = readHash();
  stayOnLiveDraft(store, { file: s.file === path ? null : s.file, src: null, dwl: null });
  showEditToast(`Deleted ${path.split('/').pop()}`, { onUndo: () => performUndo(store) });
}

/** Creates a brand-new Mule XML config, DataWeave module, or arbitrary repo file in the active branch draft. */
async function createNewProjectFile(kind, rawName, anchor) {
  const clean = rawName.trim().replace(/^\/+/, '');
  const parts = clean.split('/');
  if (!clean || parts.some((p) => !p || p === '.' || p === '..' || p === '.git') || /[^\w./+@ -]/.test(clean) || clean.includes('\\')) {
    return { error: 'Invalid path (avoid .., leading /, or \\)' };
  }
  const isXml = kind === 'xml';
  const isDwl = kind === 'dwl';
  let path;
  if (isXml) {
    const baseName = clean.toLowerCase().endsWith('.xml') ? clean : `${clean}.xml`;
    path = baseName.startsWith('src/main/mule/') ? baseName : `src/main/mule/${baseName}`;
  } else if (isDwl) {
    const baseName = clean.toLowerCase().endsWith('.dwl') ? clean : `${clean}.dwl`;
    path = baseName.startsWith('src/main/resources/') ? baseName : `src/main/resources/dwl/${baseName}`;
  } else {
    path = clean;
  }
  if (hasProjectFile(path)) return { error: `${path} already exists.` };
  const store = await editStore(anchor);
  if (!store || isStable(store.branch)) return { error: 'Pick a feature branch first.' };
  const fileName = path.split('/').pop();
  const stem = fileName.replace(/\.(xml|dwl)$/i, '');
  const isMuleXml = path.startsWith(MULE_DIR) && path.endsWith('.xml');
  const isResDwl = path.startsWith(RES_DIR) && path.endsWith('.dwl');
  const content = isMuleXml ? newMuleConfigXml(`${stem}-flow`) : isResDwl ? newDwlModule(stem) : '';
  store.batch(() => store.set(path, null, content), `Create ${fileName}`);
  if (isMuleXml) {
    stayOnLiveDraft(store, { file: path, sel: null, flow: null, src: null });
  } else {
    autoEditSourcePath = path;
    stayOnLiveDraft(store, { src: path });
  }
  showEditToast(`Created ${fileName}`, { onUndo: () => performUndo(store) });
  return { ok: true, path };
}

/** Clipboard for copying/pasting Mule steps across flows and XML files. */
let copiedSteps = null;   // { markups: string[], label: string }
const COPY_STORAGE_KEY = 'mfv.copiedSteps';
function readCopiedSteps() {
  if (copiedSteps) return copiedSteps;
  try { return JSON.parse(sessionStorage.getItem(COPY_STORAGE_KEY) || 'null'); } catch { return null; }
}

function copyElements(items) {
  const valid = (items || []).filter((it) => it && it.node && it.file && it.diff !== 'removed' && MOVABLE_KINDS.has(it.kind));
  if (!valid.length) return false;
  const file = valid[0].file;
  const srcProject = diff ? diff.head : project;
  const config = srcProject?.configFor(file);
  if (!config) return false;
  const sameFile = valid.filter((it) => it.file === file);
  const isDesc = (c, a) => c !== a && c.start >= a.start && c.end <= a.end;
  const topOnly = sameFile.filter((it) => !sameFile.some((o) => isDesc(it.node, o.node)));
  topOnly.sort((a, b) => (a.node.start ?? 0) - (b.node.start ?? 0));
  const markups = topOnly.map((it) => config.source.slice(it.node.start, it.node.end)).filter(Boolean);
  if (!markups.length) return false;
  const label = topOnly.length === 1 ? `"${topOnly[0].label || topOnly[0].key}"` : `${topOnly.length} components`;
  copiedSteps = { markups, label };
  try { sessionStorage.setItem(COPY_STORAGE_KEY, JSON.stringify(copiedSteps)); } catch { /* ignore */ }
  showEditToast(`Copied ${label} · press ⌘V to paste`);
  return true;
}

async function duplicateElements(items, anchor) {
  const valid = (items || []).filter((it) => it && it.node && it.file && it.diff !== 'removed' && MOVABLE_KINDS.has(it.kind));
  if (!valid.length || !canEdit()) return;
  const file = valid[0].file;
  flushPendingXmlEdit(file);
  const srcProject = diff ? diff.head : project;
  const config = srcProject?.configFor(file);
  if (!config) return;
  const store = await editStore(anchor || $('panel'));
  if (!store || isStable(store.branch)) return;
  const kept = store.textOf(file);
  const before = kept !== undefined ? kept : await branchText(store.branch, file);
  if (before == null) return showEditToast(`${file} is not on ${store.branch}.`, { error: true });
  const sameFile = valid.filter((it) => it.file === file);
  const isDesc = (c, a) => c !== a && c.start >= a.start && c.end <= a.end;
  const topOnly = sameFile.filter((it) => !sameFile.some((o) => isDesc(it.node, o.node)));
  topOnly.sort((a, b) => (a.node.start ?? 0) - (b.node.start ?? 0));
  const combined = topOnly.map((it) => config.source.slice(it.node.start, it.node.end)).join('\n');
  const last = topOnly[topOnly.length - 1];
  const r = insertElementMarkup(before, config.source, last.node, 'after', combined, { freshIds: true });
  if (r.error) return showEditToast(r.error, { error: true });
  const bad = parseError(r.text);
  if (bad) return showEditToast(`Invalid XML: ${bad}`, { error: true });
  const label = topOnly.length === 1 ? `Duplicate "${topOnly[0].label || topOnly[0].key}"` : `Duplicate ${topOnly.length} components`;
  store.batch(() => store.set(file, before, r.text), label);
  clearMultiSelect();
  stayOnLiveDraft(store, { file });
  showEditToast(label.replace(/^Duplicate/, 'Duplicated'), { onUndo: () => performUndo(store) });
}

async function pasteElements(anchor) {
  const clip = readCopiedSteps();
  if (!clip?.markups?.length || !canEdit()) return false;
  const s = readHash();
  const sel = s.sel ? itemById(s.sel) : null;
  const srcProject = diff ? diff.head : project;
  const file = sel?.item?.file || rendered.file || s.file;
  const config = file ? srcProject?.configFor(file) : null;
  if (!config) return false;
  let targetNode = null;
  let side = 'after';
  if (sel?.item?.node && sel.item.diff !== 'removed') {
    if (sel.item === sel.flow) { targetNode = sel.item.node; side = 'into'; }
    else if (MOVABLE_KINDS.has(sel.item.kind)) { targetNode = sel.item.node; side = 'after'; }
  }
  if (!targetNode && config.flows.length) {
    targetNode = config.flows[0].node;
    side = 'into';
  }
  if (!targetNode) return false;
  flushPendingXmlEdit(file);
  const store = await editStore(anchor || $('panel'));
  if (!store || isStable(store.branch)) return false;
  const kept = store.textOf(file);
  const before = kept !== undefined ? kept : await branchText(store.branch, file);
  if (before == null) return false;
  const r = insertElementMarkup(before, config.source, targetNode, side, clip.markups.join('\n'), { freshIds: true });
  if (r.error) { showEditToast(r.error, { error: true }); return false; }
  const bad = parseError(r.text);
  if (bad) { showEditToast(`Invalid XML: ${bad}`, { error: true }); return false; }
  store.batch(() => store.set(file, before, r.text), `Paste ${clip.label}`);
  stayOnLiveDraft(store, { file });
  showEditToast(`Pasted ${clip.label}`, { onUndo: () => performUndo(store) });
  return true;
}

/** Moves an existing step on the canvas via drag-and-drop (before/after another step, or into a flow/scope). */
async function moveStep(fromId, fromFile, t) {
  if (!canEdit()) return;
  const fromHit = itemById(fromId);
  if (!fromHit?.item?.node || !MOVABLE_KINDS.has(fromHit.item.kind)) return;
  const srcProject = diff ? diff.head : project;
  const fromConfig = srcProject?.configFor(fromFile);
  const toConfig = srcProject?.configFor(t.file);
  if (!fromConfig || !toConfig || !t.item?.node) return;
  flushPendingXmlEdit(fromFile);
  if (t.file !== fromFile) flushPendingXmlEdit(t.file);
  const store = await editStore($('main'));
  if (!store || isStable(store.branch)) return;
  const side = t.into ? 'into' : (t.side || 'after');
  if (fromFile === t.file) {
    const kept = store.textOf(fromFile);
    const before = kept !== undefined ? kept : await branchText(store.branch, fromFile);
    if (before == null) return;
    const r = moveElement(before, fromConfig.source, fromHit.item.node, t.item.node, side);
    if (r.error) return showEditToast(r.error, { error: true });
    if (r.text === before) return;
    const bad = parseError(r.text);
    if (bad) return showEditToast(`Invalid XML: ${bad}`, { error: true });
    store.batch(() => store.set(fromFile, before, r.text), `Move "${fromHit.item.label || fromHit.item.key}"`);
    stayOnLiveDraft(store, { file: fromFile, sel: null });
    showEditToast(`Moved "${fromHit.item.label || fromHit.item.key}"`, { onUndo: () => performUndo(store) });
  } else {
    const beforeFrom = store.textOf(fromFile) ?? await branchText(store.branch, fromFile);
    const beforeTo = store.textOf(t.file) ?? await branchText(store.branch, t.file);
    if (beforeFrom == null || beforeTo == null) return;
    const piece = fromConfig.source.slice(fromHit.item.node.start, fromHit.item.node.end);
    const ins = insertElementMarkup(beforeTo, toConfig.source, t.item.node, side, piece, { freshIds: false });
    if (ins.error) return showEditToast(ins.error, { error: true });
    const rem = removeElement(beforeFrom, fromConfig.source, fromHit.item.node);
    if (rem.error) return showEditToast(rem.error, { error: true });
    store.batch(() => {
      store.set(fromFile, beforeFrom, rem.text);
      store.set(t.file, beforeTo, ins.text);
    }, `Move "${fromHit.item.label || fromHit.item.key}"`);
    stayOnLiveDraft(store, { file: t.file, sel: null });
    showEditToast(`Moved "${fromHit.item.label || fromHit.item.key}"`, { onUndo: () => performUndo(store) });
  }
}

/**
 * A starting MUnit test for a flow, into its file's suite (a new one when there is none), MUnit added to the pom when
 * missing: kept changes of the branch that takes them. Said under the panel's head, with the way to see them.
 */
async function writeTest(flow, anchor) {
  const head = anchor?.closest?.('.details')?.querySelector('.details-head');
  const say = (...text) => {
    if (head) { head.parentElement.querySelector('.test-notice')?.remove(); head.after(h('p.notice.test-notice', ...text)); }
  };
  const store = await editStore(anchor);
  if (!store) return;
  const read = async (path) => { const kept = store.textOf(path); return kept !== undefined ? kept : branchText(store.branch, path); };
  const path = suitePath(flow.file);
  const suite = await read(path);
  const name = testName(flow.name, new Set([...project.tests.map((t) => t.name), ...testNamesIn(suite)]));
  const t = testMarkup(project, flow, name);
  const r = suite == null ? { text: newSuite(flow.file, t.markup) } : addToSuite(suite, t.markup);
  if (r.error) { say(`${path}: ${r.error}`); showEditToast(`${path}: ${r.error}`, { error: true }); return; }
  const pom = await read('pom.xml');
  const p = pom != null ? withMunit(pom) : null;
  store.batch(() => {
    store.set(path, suite, r.text);
    if (p?.added.length) store.set('pom.xml', pom, p.text);
  }, `Add MUnit test "${name}"`);
  const summary = `${name}: ${t.mocks ? `${t.mocks} call${t.mocks > 1 ? 's' : ''} mocked` : 'no calls to mock'}, in ${path.split('/').pop()}${p?.added.length ? ', MUnit added to pom.xml' : ''}`;
  const see = h('a', { onclick: () => writeHash({ file: readHash().file, src: path }, true) }, 'Open suite XML');
  say(`${summary}${pom == null ? ` (no pom.xml on ${store.branch}: MUnit is not in it)` : ''}. `, see);
  const s = readHash();
  const ref = store.branch === log.branches?.current ? null : store.branch;
  if (!s.rev) {
    const targetAt = ref ? store.branch : null;
    if ((s.at || null) === targetAt) route();
    else writeHash({ file: s.file, flow: s.flow, rev: null, at: targetAt }, false);
  }
  showEditToast(`Generated MUnit test "${name}" (${path.split('/').pop()})`, { onUndo: () => performUndo(store) });
}

/** The branch whose kept changes the address is about: the one drawn with them, else where changes go now. */
function changesBranch(s = readHash()) {
  return s.rev === CHANGES ? (s.ref || log.branches?.current || '') : workBranch();
}

function paintChangesButton() {
  if (!adapter || !log.branches) return;
  const branch = changesBranch();
  const store = branch ? changesFor(branch) : null;
  // pushed, its pull request not opened yet: the button stays, to reach that step
  const pushed = !store?.size && branch && sessionStorage.getItem(`mfv.pushed.${projectKey()}|${branch}`);
  $('changes-toggle').hidden = !store?.size && !pushed;
  $('changes-count').textContent = store?.size || '';
  $('changes-toggle').title = store?.size ? `Changes kept for ${branch} in this browser: review them, see them on the canvas`
    : pushed ? `Pushed to ${branch}: open its pull request` : '';
}

async function renderChangesRoute(s, seq) {
  leaveCanvas();
  $('xml').hidden = true;
  $('panel').hidden = true;
  renderTree(null, null);
  if (!log.branches && adapter.branches) log.branches = await adapter.branches();
  const branch = changesBranch(s);
  const main = $('main');
  if (!branch) {
    main.replaceChildren(h('div.empty-state', `${viewBranch()} is a stable branch: changes go to a feature branch, picked when you add the first one.`));
    return;
  }
  const store = changesFor(branch);
  const meta = store.meta;
  const pushedKey = `mfv.pushed.${projectKey()}|${branch}`;
  const draw = () => {
    if (seq !== routeSeq) return;
    const files = store.list();
    let pushed = null;
    try { pushed = JSON.parse(sessionStorage.getItem(pushedKey) || 'null'); } catch { /* none */ }
    if (!files.length) {
      return main.replaceChildren(h('div.merge-view.changes-view', pushed ? pushBar(branch, store, pushed, draw)
        : h('div.empty-state', 'No changes kept here. Ask Claude or Codex for one, or edit a script in the playground, then Add to changes.')));
    }
    document.body.classList.add('text-view');
    main.replaceChildren(renderTextDiff({
      files: files.map((f) => ({ ...f, actions: [h('button', { onclick: () => { store.discard(f.path); draw(); } }, 'Discard')] })),
      onOpen: openPath,
      head: [h('div.merge-head',
        h('strong', branch),
        h('span.muted', [meta?.isNew ? `new branch from ${meta.from}` : null, meta?.isNew ? `${meta.from} is not changed` : null, 'not pushed'].filter(Boolean).join(' · ')),
        h('span.spacer'),
        h('button', { title: 'A patch of every change, for git apply', onclick: (e) => { navigator.clipboard?.writeText(store.patch()); e.target.textContent = 'Copied'; } }, 'Copy as patch'),
        h('button', { onclick: () => { if (confirm(`Discard every change kept for ${branch}?`)) { store.clear(); draw(); } } }, 'Undo all'),
        h('button', { onclick: () => writeHash({ file: s.file, rev: CHANGES, ref: branch === log.branches?.current ? null : branch }, true) }, 'Review diff'),
        h('button', { onclick: () => writeHash({ file: s.file, rev: null, at: branch === log.branches?.current ? null : branch }, true) }, 'Back to editing')),
      adapter.push ? readinessView(branch, store) : null,
      pushBar(branch, store, null, draw)].filter(Boolean),
    }));
  };
  draw();
}

const readinessCache = new Map();   // `${branch}|${version}` -> promise of {added, fixed}

/** What the changes kept for a branch break that the branch did not have, worked out once per version of them. */
function readinessOf(branch, store) {
  const prefix = `${projectKey()}|${branch}|`;
  const key = `${prefix}${store.version}`;
  if (!readinessCache.has(key)) {
    // Evict older versions for this branch so editing never accumulates stale Promises in readinessCache.
    for (const k of readinessCache.keys()) if (k.startsWith(prefix)) readinessCache.delete(k);
    readinessCache.set(key, (async () => {
      const tip = startOf(branch);
      const texts = new Map(store.list().map((f) => [f.path, f.after]));
      const before = tip ? await projectAt(tip) : live;
      const after = before.withUpdatedFiles(texts);
      const libraryProjects = [...new Set([...(libFlows?.values() || [])].map((x) => x.project))];
      const opts = { libraryFlows: new Set(libFlows?.keys() || []), libraryTexts: libraryProjects.flatMap((p) => [...p.texts.values()]) };
      return newProblems(deployProblems(before, catalog, opts), deployProblems(after, catalog, opts));
    })());
    readinessCache.get(key).catch(() => readinessCache.delete(key));
  }
  return readinessCache.get(key);
}

/** Above the push: the problems these changes bring, each a link to where it is; nothing to read when there are none. */
function readinessView(branch, store) {
  const el = h('div.readiness', h('span.muted', 'Checking the changes…'));
  const ref = branch === log.branches?.current ? null : branch;
  readinessOf(branch, store).then(({ added, fixed }) => {
    if (!added.length) {
      el.replaceChildren(h('span.muted', `✓ No new problems${fixed ? ` · ${plural(fixed, 'problem')} fixed` : ''}`));
      return;
    }
    const where = (p) => {
      const text = `${p.file ? p.file.split('/').pop() : ''}${p.line ? `:${p.line}` : ''}`;
      if (p.id && p.file?.startsWith(MULE_DIR)) return h('a.mono', { onclick: () => writeHash({ file: p.file, flow: p.flow, sel: p.id, rev: CHANGES, ref }, true) }, text);
      return text ? h('span.muted.mono', text) : null;
    };
    el.classList.add('bad');
    el.replaceChildren(
      h('strong', `${plural(added.length, 'new problem')} with these changes`),
      h('ul', added.map((p) => h(`li.${p.severity}`, h('span', p.message, ' ', where(p))))));
  }).catch((e) => el.replaceChildren(h('span.muted', `Not checked: ${e.message}`)));
  return el;
}

/** The branches a pull request can go into: every branch on the remote, the stable ones first. */
function prTargets() {
  const names = [...new Set((log.branches?.branches || []).map((b) => b.replace(/^origin\//, '')))];
  return [...names.filter(isStable), ...names.filter((b) => !isStable(b))];
}

/** Why a branch cannot take a push from here ('' when it can). */
const pushBlock = (name) => (!validBranchName(name) ? 'Not a branch name git takes.'
  : isStable(name) ? `${name} is a stable branch: push to a feature branch and open a pull request into it.` : '');

/** After a push: the branch list again, so its new tip is where the next changes start. */
async function afterPush(branch, r, target, key) {
  try { sessionStorage.setItem(key, JSON.stringify({ sha: r.sha, branch: r.branch, title: r.title, target, checkedOut: r.checkedOut })); } catch { /* full */ }
  log.branches = await adapter.branches();
  if (branch !== r.branch) return;
  changesFor(branch).setMeta(null);
}

/** Push and pull request for the changes kept for `branch` (pushed: the last push from here, once they are gone). */
function pushBar(branch, store, pushed, redraw) {
  if (!adapter.push) return null;
  const key = `mfv.pushed.${projectKey()}|${branch}`;
  const names = store.list().map((f) => f.path.split('/').pop());
  const fresh = store.meta?.isNew;
  return renderPushBar({
    branch, pushed,
    // a new branch may still be renamed; not to one that exists
    nameable: fresh,
    valid: (n) => pushBlock(n) || (n !== branch && (tipOf(n) || newBranches().includes(n)) ? `${n} exists: pick a new name, or keep ${branch}.` : ''),
    message: names.length ? `Update ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : '',
    target: store.meta?.from || log.branches?.default || 'main',
    branches: prTargets(),
    push: async (b, message) => {
      // onto where the branch is now: what someone pushed there since is kept, merged with these changes
      const once = async () => {
        const start = b === branch ? startOf(b) : store.meta?.fromSha;
        if (!start) return { ok: false, message: `Where ${b} starts is not known: reload the page.` };
        const at = await adapter.at(start);
        const { files, conflicts } = await rebaseChanges(store.list(), (p) => at.read(p).catch(() => null));
        if (conflicts.length) {
          const names = conflicts.map((p) => p.split('/').pop()).join(', ');
          return { ok: false, message: `Someone changed the same lines of ${names} on ${b} since you edited ${conflicts.length > 1 ? 'them' : 'it'}. Discard your change there and make it again on the branch as it is now.` };
        }
        return adapter.push({ branch: b, from: start, fromName: store.meta?.isNew ? store.meta.from : b, files, message });
      };
      let r = await once();
      if (r?.error === 'moved') {
        log.branches = await adapter.branches();
        // a new branch's name taken meanwhile: not onto someone else's branch
        if (fresh && tipOf(b)) return { ok: false, message: `A branch named ${b} was made on the remote meanwhile. Push to another name.` };
        r = await once();
      }
      return r;
    },
    prUrl: (b, target, title) => adapter.prUrl(b, target, title),
    reviewAgents: reviewAgentOptions,
    onReview: async (b, target, agent) => {
      pendingReviewAgent = agent || null;
      autoStartReview = true;
      const curHash = readHash();
      if (store.size > 0) {
        writeHash({ file: curHash.file, rev: CHANGES, ref: branch === log.branches?.current ? null : branch, into: target, review: '1' }, true);
        return;
      }
      log.branches ??= adapter.branches ? await adapter.branches() : { current: '', branches: [], tips: {} };
      const tips = log.branches?.tips || {};
      const srcSha = tips[b];
      const targetSha = tips[target];
      if (!srcSha || !targetSha) {
        autoStartReview = false;
        showEditToast(`Could not compare ${b} into ${target}.`, { error: true });
        return;
      }
      const base = (adapter.mergeBase ? await adapter.mergeBase(targetSha, srcSha).catch(() => null) : null) || targetSha;
      writeHash({ file: null, rev: srcSha, base, vs: targetSha, ref: b, into: target, review: '1' }, true);
    },
    setToken: setWriteToken,
    onPushed: async (r, target) => {
      if (r.branch === branch) {
        await afterPush(branch, r, target, key);
        store.clear();
        return redraw();
      }
      // pushed under another name: that is where the next changes, and this push's pull request, are
      await afterPush('', r, target, `mfv.pushed.${projectKey()}|${r.branch}`);
      const work = `mfv.work.${projectKey()}|`;
      for (const k of Object.keys(sessionStorage)) if (k.startsWith(work) && sessionStorage.getItem(k) === branch) sessionStorage.setItem(k, r.branch);
      store.setMeta(null);
      store.clear();
      route();
    },
    onClose: () => { sessionStorage.removeItem(key); paintChangesButton(); writeHash({ file: readHash().file }, true); },
    onTarget: (target) => { try { const v = JSON.parse(sessionStorage.getItem(key)); if (v) sessionStorage.setItem(key, JSON.stringify({ ...v, target })); } catch { /* none */ } },
  });
}

// ------------------------------------------------------------------ ⌘K

async function showPalette() {
  if (!live) return;
  if (adapter.branches) log.branches ??= await adapter.branches();
  const { current, tips = {}, branches = [] } = log.branches || {};
  const s = readHash();
  const items = [
    ...[...project.flows.values()].map((f) => ({
      group: 'Flows', label: f.name, hint: f.file.replace(MULE_DIR, ''), icon: icons.url(f.key), run: () => navigate(f.name),
    })),
    ...project.configs.map((c) => ({ group: 'Files', label: c.path.replace(MULE_DIR, ''), hint: c.path, run: () => writeHash({ file: c.path }, true) })),
    ...allProjectPaths()
      .filter((p) => !project.configFor(p))
      .map((p) => {
        const isDwl = p.startsWith(RES_DIR) && p.endsWith('.dwl');
        const resRel = isDwl ? p.slice(RES_DIR.length) : null;
        return {
          group: 'Files',
          label: p,
          run: () => (isDwl ? openDwl(resRel) : writeHash({ file: s.file, flow: s.flow, src: p }, true)),
        };
      }),
    ...openPrs.map((p) => ({
      group: 'Pull requests',
      label: `#${p.id} ${p.title}`,
      hint: `${p.source || p.sourceLabel || 'fork'} → ${p.target}`,
      run: () => openPullRequest(p),
    })),
    ...branches.filter((b) => b !== current).map((b) => ({
      group: 'Compare a branch with yours', label: b,
      run: () => writeHash({ file: s.file, rev: tips[b], base: tips[current] || 'HEAD', ref: b, with: current }, true),
    })),
    // a release tag compared with yours: what has changed since it (then Release notes in the bar)
    ...(log.branches?.tags || []).map((t) => ({
      group: 'Compare a tag with yours', label: t,
      run: () => writeHash({ file: s.file, rev: tips[current] || 'HEAD', base: tips[t], with: t }, true),
    })),
    ...[
      ['Branches side by side', () => $('grid-toggle').click(), adapter.history],
      ['History', () => $('history').click(), adapter.history],
      ['Show or hide the XML', () => $('xml-toggle').click(), true],
      ['Light or dark theme', () => $('theme').click(), true],
      ['Tour of the viewer', () => startTour(), true],
      ['DataWeave playground', () => $('play-toggle').click(), true],
      // the icon pack is in the toolbar on wide screens only
      ...[...icons.packs].map(([id, pk]) => [`Icons: ${pk.name}`, () => { $('icon-pack').value = id; $('icon-pack').onchange(); }, icons.packs.size > 1]),
      ...(location.protocol === 'chrome-extension:' ? [['Setup guide', () => window.open(chrome.runtime.getURL('setup.html#welcome')), true]] : []),
    ].filter(([, , on]) => on).map(([label, run]) => ({ group: 'Commands', label, run })),
  ];
  openPalette(items, { onLink: openLink, onSearch: adapter.search ? (text) => writeHash({ file: s.file, search: text }, true) : null });
}

// ------------------------------------------------------------------ theme

// ------------------------------------------------------------------ connectors

let connPanel = null;
let connWanted = false;   // opened, and not closed since: it comes back with the canvas
let connOn = false;       // the view is a canvas that takes drops
let localIconError = '';
let helperAvailable = false;

function getIconStatus() {
  const m = icons.active === 'local-studio' ? icons.meta('local-studio') : null;
  if (m) return { mode: 'local', hasHelper: true, studioCount: m.studioCount, m2Count: m.m2Count };
  return { mode: 'default', hasHelper: helperAvailable, error: localIconError };
}

async function loadLocalIcons(activate = true) {
  localIconError = '';
  if (!helperServer) return false;
  try {
    let srv = typeof helperServer === 'function' ? await helperServer() : helperServer;
    if (!srv || typeof srv.base !== 'string') {
      localIconError = 'Local helper is not running yet — install/start it to read ~/.m2.';
      connPanel?.refresh(connectorsUsed());
      return false;
    }
    helperAvailable = true;
    let ok = icons.packs.has('local-studio');
    if (!ok) {
      const iconBase = new URL(`${srv.base || ''}/api/local-studio-icons/`, location.href);
      ok = await icons.loadPack('local-studio', iconBase, {
        headers: srv.token ? { 'X-MFV-Token': srv.token } : {},
      });
      if (!ok && typeof helperServer === 'function') {
        // Helper may have idled out or been restarted — reconnect once cleanly.
        srv = await helperServer(true);
        if (srv && typeof srv.base === 'string') {
          const retryBase = new URL(`${srv.base || ''}/api/local-studio-icons/`, location.href);
          ok = await icons.loadPack('local-studio', retryBase, {
            headers: srv.token ? { 'X-MFV-Token': srv.token } : {},
          });
        }
      }
    }
    if (!ok) {
      localIconError = 'No connector JARs found in ~/.m2 or local Studio — using default icons.';
      connPanel?.refresh(connectorsUsed());
      return false;
    }
    if (activate) {
      icons.use('local-studio');
      prefs.set('icons', 'local-studio');
      setupControls();
      rerender();
      connPanel?.refresh(connectorsUsed());
    }
    return true;
  } catch {
    localIconError = 'Could not reach local helper for ~/.m2 icons — using default icons.';
    connPanel?.refresh(connectorsUsed());
    return false;
  }
}

async function configureIcons(action) {
  if (action === 'setup') {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) chrome.runtime.openOptionsPage();
    else window.open(new URL('../setup.html', location.href).href, '_blank', 'noopener');
    return;
  }
  if (action === 'default') {
    localIconError = '';
    icons.use('builtin');
    prefs.set('icons', 'builtin');
    try { if (typeof chrome !== 'undefined' && chrome.storage?.sync) await chrome.storage.sync.set({ localStudioIcons: false }); } catch {}
    setupControls();
    rerender();
    connPanel?.refresh(connectorsUsed());
    return;
  }
  if (action === 'enable') {
    try { if (typeof chrome !== 'undefined' && chrome.storage?.sync) await chrome.storage.sync.set({ localStudioIcons: true }); } catch {}
    await loadLocalIcons(true);
  }
}

function makeConnPanel() {
  return createConnectorPanel({
    catalog: catalog.connectors,
    icons,
    onClose: () => showConnectors(false),
    getIconStatus,
    onConfigureIcons: configureIcons,
  });
}

/** Prefixes the project already uses: listed first. */
function connectorsUsed() {
  const out = new Set();
  for (const g of project.globals.values()) if (g.key?.includes(':')) out.add(g.key.split(':')[0]);
  for (const { item } of project.byId.values()) if (item.key?.includes(':')) out.add(item.key.split(':')[0]);
  return out;
}

function showConnectors(show) {
  connWanted = show;
  if (show && !connOn && adapter?.branches && live) {
    // Clicked Palette while viewing History / Overview / Playground / read-only commit: switch to the editable canvas preserving branch
    const s = readHash();
    const keepAt = s.at && !isSha(s.at) ? s.at : (s.ref && tipOf(s.ref) ? s.ref : null);
    writeHash({ file: s.file, flow: s.flow, rev: null, at: keepAt }, true);
    return;
  }
  if (show && !connPanel) {
    connPanel = makeConnPanel();
    document.querySelector('.center').append(connPanel.el);
  }
  if (connPanel) {
    connPanel.el.hidden = !(show && connOn);
    document.querySelector('.center').classList.toggle('conn-open', !connPanel.el.hidden);
    if (show && connOn) { connPanel.refresh(connectorsUsed()); connPanel.focus(); }
  }
  $('connectors-toggle').classList.toggle('active', show && connOn);
}

function paintConnectors(on) {
  const canHave = !!adapter?.branches && !!live;
  connOn = !!on && canHave;
  // Keep the Connectors button visible in the top bar so users can find it even while History/Overview is open
  $('connectors-toggle').hidden = !canHave;
  if (connOn && connWanted && !connPanel) {
    connPanel = makeConnPanel();
    document.querySelector('.center').append(connPanel.el);
  }
  if (connPanel) connPanel.el.hidden = !(connWanted && connOn);
  document.querySelector('.center')?.classList.toggle('conn-open', !!connPanel && !connPanel.el.hidden);
  $('connectors-toggle').classList.toggle('active', connWanted && connOn);
  if (connOn && connWanted && connPanel) connPanel.refresh(connectorsUsed());
}

// not a place for a step: inside an error handler's list, a router's routes, a batch job's steps and phases
const NOT_AFTER = /:(on-error-propagate|on-error-continue|when|otherwise|route|error-handler|step|aggregator|on-complete|history|process-records)$/;

/** Where a drag is over: {el, file, item, into} for an operation, {el, file, newFlow} for a source; null: not here. */
function dropTarget(e) {
  const isMove = Boolean(e.dataTransfer?.types.includes(MOVE_DRAG_TYPE));
  const isPalette = Boolean(e.dataTransfer?.types.includes(DRAG_TYPE));
  if (!connOn || (!isPalette && !isMove)) return null;
  const canvas = e.target.closest?.('.canvas');
  if (!canvas) return null;
  const file = diff ? e.target.closest('section.diff-file')?.dataset.file : rendered.canvas;
  if (!file || !project.configFor(file)) return null;
  if (isPalette && document.body.classList.contains('dragging-source')) return { el: canvas, file, newFlow: true };
  // Dropping directly onto a scope's empty body inserts INTO that scope (try, foreach, async, until-successful, etc.)
  const scopeBody = e.target.closest?.('.scope-body');
  const directEl = e.target.closest?.('[data-id]');
  if (scopeBody && directEl && directEl.classList.contains('scope') && !e.target.closest?.('.scope-body [data-id]')) {
    const hit = itemById(directEl.dataset.id);
    if (hit && hit.item.diff !== 'removed') return { el: directEl, file, item: hit.item, into: true, side: null, isMove };
  }
  const el = directEl;
  if (!el || !canvas.contains(el)) return null;
  const hit = itemById(el.dataset.id);
  if (!hit || hit.item.diff === 'removed') return null;
  const into = hit.item === hit.flow;
  const dragErr = isPalette && document.body.classList.contains('dragging-error');
  if (into ? (hit.item.kind === 'error-handler' && !dragErr) : NOT_AFTER.test(hit.item.key || '')) return null;
  let side = null;
  if (!into) {
    const rect = el.getBoundingClientRect();
    side = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
  }
  return { el, file, item: hit.item, into, side, isMove };
}

function clearDropMark() {
  document.querySelectorAll('.drop-target, .drop-before, .drop-after').forEach((x) => x.classList.remove('drop-target', 'drop-before', 'drop-after'));
}

function setupConnectors() {
  $('connectors-toggle').onclick = () => showConnectors(!connWanted || connPanel?.el.hidden);
  const main = $('main');
  main.addEventListener('dragover', (e) => {
    const t = dropTarget(e);
    if (!t) { clearDropMark(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = t.isMove ? 'move' : 'copy';
    const sideCls = t.side === 'before' ? 'drop-before' : t.side === 'after' ? 'drop-after' : '';
    if (!t.el.classList.contains('drop-target') || (sideCls && !t.el.classList.contains(sideCls))) {
      clearDropMark();
      t.el.classList.add('drop-target');
      if (sideCls) t.el.classList.add(sideCls);
    }
  });
  main.addEventListener('dragleave', (e) => { if (!main.contains(e.relatedTarget)) clearDropMark(); });
  main.addEventListener('drop', async (e) => {
    const t = dropTarget(e);
    clearDropMark();
    document.body.classList.remove('dragging-source', 'dragging-op', 'dragging-error');
    if (!t) return;
    e.preventDefault();
    if (t.isMove) {
      let mv;
      try { mv = JSON.parse(e.dataTransfer.getData(MOVE_DRAG_TYPE)); } catch { return; }
      if (mv?.id && mv?.file) await moveStep(mv.id, mv.file, t);
      return;
    }
    let d;
    try { d = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)); } catch { return; }
    const entry = d.core ? corePaletteItem(d.group, d.op) : catalog.connectors[d.prefix];
    if (entry) await addConnector(entry, d.op, d.kind, t);
  });
}

function connNotice(text) {
  connPanel?.el.querySelector('.conn-notice')?.remove();
  if (text && connPanel) connPanel.el.querySelector('.conn-head').after(h('p.notice.conn-notice', text));
}

/**
 * A connector's operation dropped on the canvas: the element, its namespace, a configuration when the project has
 * none of its kind, and the pom dependency, as kept changes of the branch that takes them. Shown with them after.
 */
async function addConnector(entry, op, kind, t) {
  connNotice('');
  flushPendingXmlEdit(t.file);
  const srcProject = diff ? diff.head : project;
  const config = srcProject.configFor(t.file);
  const store = await editStore($('connectors-toggle'));
  if (!store) return;
  const kept = store.textOf(t.file);
  const before = kept !== undefined ? kept : await branchText(store.branch, t.file);
  if (before == null) return connNotice(`${t.file} is not on ${store.branch}.`);
  const isCore = typeof entry.template === 'function';
  const basePrefix = entry.prefix ? `${entry.prefix}-${op}` : op;
  const suffix = kind === 'top' ? '' : '-flow';
  let name = `${basePrefix}${suffix}`;
  for (let n = 2; srcProject.flows.has(name); n++) name = `${basePrefix}${suffix}-${n}`;
  const where = kind === 'top' ? { newTop: name } : kind === 'source' ? { newFlow: name } : t.into ? { into: t.item.node } : t.side === 'before' ? { before: t.item.node } : { after: t.item.node };
  const configs = [...srcProject.globals.values()].map((g) => ({ key: g.key, name: g.name }));
  const r = dropConnector(before, config.source, where, entry, op, configs);
  if (r.error) return connNotice(r.error);
  let note = '';
  let pomBefore = null;
  let pomAfter = null;
  if (!isCore) {
    const dep = dependencyOf(entry);
    const pomKept = store.textOf('pom.xml');
    const pom = pomKept !== undefined ? pomKept : await branchText(store.branch, 'pom.xml').catch(() => null);
    if (pom != null) {
      const p = withDependency(pom, dep);
      if (p.added) {
        pomBefore = pom;
        pomAfter = p.text;
        if (dep.guessed) note = `${dep.artifactId} went into the pom with groupId ${dep.groupId}, a guess: check it in Changes.`;
      }
    } else note = `No pom.xml on ${store.branch}: add ${dep.artifactId} ${dep.version} to it.`;
  }
  store.batch(() => {
    store.set(t.file, before, r.text);
    if (pomAfter != null) store.set('pom.xml', pomBefore, pomAfter);
  }, `Add ${op}`);
  const s = readHash();
  const ref = store.branch === log.branches?.current ? null : store.branch;
  if (s.rev === CHANGES) {
    writeHash({ file: t.file, flow: s.flow, rev: CHANGES, ref }, false);
  } else {
    const targetAt = ref ? store.branch : null;
    if ((s.at || null) === targetAt && s.file === t.file) route();
    else writeHash({ file: t.file, flow: s.flow, rev: null, at: targetAt }, false);
  }
  showEditToast(`Added ${op}`, { onUndo: () => performUndo(store) });
  if (note) setTimeout(() => connNotice(note), 0);
  document.querySelector('.conn-setup')?.remove();
  if (r.config && SETUPS[r.key]) setupCard(store, t.file, r.key, r.config, entry);
  else if (r.config && !note) setTimeout(() => connNotice(`${r.config} has no connection yet: fill it in the XML.`), 0);
}

/**
 * The connection of a configuration a drop added, asked for in a card: values to the project's property files as
 * ${key} (to change per environment), secrets as ${secure::key} with nothing written for them.
 */
function setupCard(store, file, key, name, entry) {
  const setup = SETUPS[key];
  const choice = h('select', { 'aria-label': 'Connection' }, setup.connections.map((c, i) => h('option', { value: i }, c.label)));
  choice.hidden = setup.connections.length < 2;
  const fields = h('div.conn-setup-fields');
  const inputs = new Map();
  const paint = () => {
    const c = setup.connections[choice.value];
    inputs.clear();
    fields.replaceChildren(...[...(setup.attrs || []), ...c.fields].filter((f) => !f.secret).map((f) => {
      const input = f.choices
        ? h('select', f.choices.map((v) => h('option', { value: v }, v)))
        : h('input', { type: 'text', placeholder: f.default || '', spellcheck: 'false', autocomplete: 'off' });
      if (f.choices) input.value = f.default;
      inputs.set(f.name, input);
      return h('label', h('span', f.label), input);
    }));
    secret.textContent = c.fields.some((f) => f.secret) ? `${c.fields.filter((f) => f.secret).map((f) => f.label).join(', ')}: a secure property, not written here.` : '';
  };
  choice.onchange = paint;
  const secret = h('p.muted.conn-setup-secret');
  const error = h('p.conn-setup-error');
  const close = () => card.remove();
  const save = async () => {
    const c = setup.connections[choice.value];
    const values = {};
    for (const [n, input] of inputs) if (input.value.trim()) values[n] = input.value.trim();
    const missing = [...(setup.attrs || []), ...c.fields].find((f) => f.required && !f.secret && !values[f.name] && !f.default);
    if (missing) { error.textContent = `${missing.label} is needed.`; inputs.get(missing.name)?.focus(); return; }
    saveButton.disabled = true;
    try { await saveSetup(store, file, key, name, entry, c, values); close(); } catch (e) { error.textContent = e.message; saveButton.disabled = false; }
  };
  const saveButton = h('button.run-button', { onclick: save }, 'Save');
  const card = h('form.conn-setup', { role: 'dialog', 'aria-label': `Connection of ${name}`, onsubmit: (e) => { e.preventDefault(); save(); } },
    h('strong', `Connect ${name}`), choice, fields, secret, error,
    h('div.conn-setup-actions', saveButton, h('button', { type: 'button', onclick: close }, 'Later')));
  card.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  paint();
  document.body.append(card);
  card.querySelector('input')?.focus();
}

async function saveSetup(store, file, key, name, entry, connection, values) {
  const read = async (path) => { const kept = store.textOf(path); return kept !== undefined ? kept : branchText(store.branch, path); };
  const plain = plainPropertyFileTest(project);
  const files = [];
  for (const pf of project.propertyFiles.filter((pf) => plain(pf.path))) {
    const text = await read(pf.path);
    if (text == null) continue;
    const yaml = /\.ya?ml$/.test(pf.path);
    files.push({ path: pf.path, text, yaml, values: yaml ? parseYaml(text) : parseProperties(text) });
  }
  const prefix = keyPrefix(entry.prefix, name, (p) => files.some((f) => Object.keys(f.values).some((k) => k.startsWith(`${p}.`))));
  const docName = /doc:name="([^"]*)"/.exec(new RegExp(`<${key}\\s+name="${name}"[^>]*>`).exec(store.textOf(file) || '')?.[0] || '')?.[1] || name;
  const m = configMarkup(key, name, docName.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&'), connection, values, { props: files.length > 0, prefix });
  const before = await read(file);
  const after = before != null && fillConfig(before, key, name, m.markup);
  if (!after) throw new Error(`${name} is no longer as it was added: fill its connection in the XML.`);
  store.set(file, before, after);
  for (const f of files) {
    const r = withProperties(f.text, f.yaml ? 'yaml' : 'properties', m.properties, (k) => k in f.values);
    if (r.added.length) store.set(f.path, f.text, r.text);
  }
  const notes = [];
  if (m.secure.length) {
    notes.push(secureConfigs(project).length ? `Add ${m.secure.join(', ')} to the secure properties file, encrypted.`
      : `Add ${m.secure.join(', ')} as secure properties: the project has no secure properties configuration yet.`);
  }
  if (!files.length) notes.push('No property files: the values went into the XML.');
  rendered.rev = null;
  await route();
  if (notes.length) connNotice(notes.join(' '));
}

function setupTheme() {
  const button = $('theme');
  const show = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    button.textContent = dark ? '☾' : '☀';
    button.title = dark ? 'Dark (click for light)' : 'Light (click for dark)';
  };
  button.onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    prefs.set('theme', next);
    show();
  };
  // follow the system until a theme is picked here
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (!prefs.get('theme')) { document.documentElement.dataset.theme = e.matches ? 'dark' : 'light'; show(); }
  });
  show();
}

function showCallers(flow, anchor) {
  document.querySelector('.popover')?.remove();
  const callers = project.callers.get(flow.name) || [];
  const r = anchor.getBoundingClientRect();
  const pop = h('div.popover', { style: `top:${r.bottom + 4}px;left:${Math.max(8, r.right - 280)}px` },
    h('ul.links', callers.map((c) => h('li',
      h('a', { onclick: () => { pop.remove(); navigate(c.flow.name, c.processor?.id); } }, c.flow.name),
      h('span.muted', ` ${c.flow.file.replace(MULE_DIR, '')}${c.dynamic ? ' · lookup()' : ''}`)))));
  document.body.append(pop);
  setTimeout(() => document.addEventListener('click', () => pop.remove(), { once: true }));
}

// ------------------------------------------------------------------ setup

function setupControls() {
  const packSelect = $('icon-pack');
  packSelect.replaceChildren(...[...icons.packs].map(([id, p]) => h('option', { value: id }, p.name)));
  packSelect.value = icons.active;
  $('icons-wrap').hidden = icons.packs.size < 2;
  packSelect.onchange = () => {
    icons.use(packSelect.value);
    prefs.set('icons', packSelect.value);
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
        chrome.storage.sync.set({ localStudioIcons: packSelect.value === 'local-studio' }).catch(() => {});
      }
    } catch { /* non-extension mode */ }
    rerender();
    connPanel?.refresh(connectorsUsed());
  };

  $('env-wrap').hidden = !live.environments.length;
  $('env').replaceChildren(...live.environments.map((e) => h('option', { value: e }, e)));
  $('env').value = env || '';
  $('env').onchange = async () => {
    env = $('env').value;
    prefs.set('env', env);
    await applySecretsEverywhere();
    redrawValues();
  };
  $('secure-key').hidden = !secureConfigs(live).length;
  $('secure-key').onclick = () => askKey();

  $('history').hidden = !adapter.history;
  $('colour-wrap').hidden = !adapter.versions;
  $('colour').value = prefs.get('colour') || '';
  $('colour').onchange = () => {
    prefs.set('colour', $('colour').value);
    if (!diff) paintCanvas(rendered.file);
  };
  $('grid-toggle').hidden = !adapter.history;
  $('prs-toggle').hidden = !adapter.pullRequests;
  $('prs-toggle').onclick = () => openPrPicker($('prs-toggle'));
  showChecksCount();
  $('overview-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.app ? { file: s.file, flow: s.flow } : { file: s.file, app: 'endpoints' }, true);
  };
  $('checks-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.checks ? { file: s.file, flow: s.flow } : { file: s.file, checks: '1' }, true);
  };
  $('play-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.play ? { file: s.file, flow: s.flow } : { file: s.file, play: '1' }, true);
  };
  $('grid-toggle').onclick = async () => {
    const s = readHash();
    if (s.grid) return writeHash({ file: s.file, flow: s.flow }, true);
    log.branches ??= await adapter.branches();
    writeHash({ file: s.file, grid: defaultColumns(log.branches).join(',') }, true);
  };
  $('xml-toggle').hidden = false;
  $('history').onclick = async () => {
    const s = readHash();
    if (s.rev) return writeHash({ file: s.file, flow: s.flow, rev: null }, true);
    const list = await commitList(s.file);
    const first = list.dirty ? WORKTREE : list.commits[0]?.sha;
    if (first) openCommit(first);
  };
  $('branch').onclick = async () => {
    const { branches, current } = log.branches;
    const picked = await pickBranch($('branch'), { branches, current, value: $('branch').dataset.value, currentLabel: hereLabel() });
    if (!picked || picked === $('branch').dataset.value) return;
    const ref = picked === current ? null : picked;
    const s = readHash();
    // a merge goes on into the same branch
    if (s.vs && s.into && s.into !== picked) return mergeInto(s.into, picked);
    const list = await commitList(readHash().file, ref || '');
    const first = firstOf(list);
    if (first) openCommit(first, ref);
  };
  $('into').onclick = async () => {
    const s = readHash();
    const { branches, current } = log.branches;
    const source = s.ref || current;
    const picked = await pickBranch($('into'), { branches, current, value: s.into, exclude: [source], currentLabel: hereLabel() });
    if (picked && picked !== s.into) mergeInto(picked, source);
  };
  $('changes-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.changes ? { file: s.file, flow: s.flow } : { file: s.file, changes: '1' }, true);
  };
  $('merge-toggle').onclick = () => {
    const s = readHash();
    writeHash({ file: s.file, flow: s.flow, merge: s.merge ? null : '1' }, true);
  };
  $('commit-pick').onclick = async () => {
    const picked = await pickCommit($('commit-pick'), { items: commitItems, value: $('commit').value });
    if (picked && picked !== $('commit').value) openCommit(picked);
  };
  $('text-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.text ? { file: s.file, flow: s.flow } : { file: s.file, text: '1' }, true);
  };
  $('impact-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.impact ? { file: s.file, flow: s.flow } : { file: s.file, impact: '1' }, true);
  };
  $('review-toggle').onclick = () => {
    const s = readHash();
    writeHash(s.review ? { file: s.file, flow: s.flow } : { file: s.file, review: '1' }, true);
  };
  $('older').onclick = () => { stopReplay(); step(1); };
  $('newer').onclick = () => { stopReplay(); step(-1); };
  $('replay').onclick = toggleReplay;
  let scrubTimer = null;
  $('scrub').oninput = () => {
    stopReplay();
    clearTimeout(scrubTimer);
    scrubTimer = setTimeout(() => openCommit(replaySteps[+$('scrub').value]), 220);
  };
  $('file-only').onchange = async () => {
    log.fileOnly = $('file-only').checked;
    const s = readHash();
    const list = await commitList(s.file || defaultFile(), s.ref || '');
    if (!s.base && (s.rev === WORKTREE ? !list.dirty : !list.commits.some((c) => c.sha === s.rev))) {
      const first = firstOf(list);
      if (first) return openCommit(first);
    }
    renderDiffBar(s);
  };
}

function rerender() {
  rendered.canvas = null;
  keptCanvas = null;
  route();
}

async function open(a) {
  $('main').replaceChildren(h('div.empty-state', 'Loading…'));
  adapter = a;
  [live, engine] = await Promise.all([loadProject(a, catalog), a.dataweave?.().catch(() => null) ?? null]);
  libraries = a.library ? new Libraries(a, catalog) : null;
  libFlows = null;
  // library flows arrive after the first paint; the canvas redraws once they are known
  libraries?.flows().then((m) => { libFlows = m; showChecksCount(); if (m.size && !diff) rerender(); });
  project = live;
  diff = null;
  activeSchemas = { ...baseSchemas };
  // Live ~/.m2 introspection & opt-in local Studio/~/.m2 icon loader via local helper
  helperAvailable = false;
  if (helperServer) {
    (async () => {
      try {
        const srv = typeof helperServer === 'function' ? await helperServer() : helperServer;
        helperAvailable = !!(srv && typeof srv.base === 'string');
        if (connPanel && !connPanel.el.hidden) connPanel.refresh(connectorsUsed());
        if (!helperAvailable) return;
        // Run local icon loading and local schema introspection independently so a 404/empty /api/schemas on remote repos never blocks icons!
        const iconsTask = (async () => {
          let wantLocalStudio = prefs.get('icons') === 'local-studio';
          try {
            if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
              const st = await chrome.storage.sync.get({ localStudioIcons: false });
              wantLocalStudio = !!st.localStudioIcons;
            }
          } catch { /* non-extension dev mode */ }
          if (wantLocalStudio) await loadLocalIcons(true);
        })();
        const schemasTask = (async () => {
          try {
            const r = await fetch(`${srv.base}/api/schemas`, { headers: srv.token ? { 'X-MFV-Token': srv.token } : {} });
            if (!r.ok) return;
            const j = await r.json();
            if (j?.elements && Object.keys(j.elements).length) {
              activeSchemas = { ...baseSchemas, ...j.elements };
              if (readHash().sel) renderPanel(readHash());
            }
          } catch { /* optional */ }
        })();
        await Promise.allSettled([iconsTask, schemasTask]);
      } catch { /* helper optional */ }
    })();
  }
  projectsAt.clear();
  versions.clear();
  merges.clear();
  readinessCache.clear();
  dwlLast.clear();
  servicesCache = null;
  openPrs = [];
  openPrsLoaded = false;
  activePr = a.pullRequest || null;
  Object.assign(log, { ref: null, all: null, file: null, filePath: null, branches: null });
  const saved = prefs.get('env');
  env = live.environments.includes(saved) ? saved : live.environments.find((e) => e === 'local') || live.environments[0] || null;
  $('project-name').textContent = a.name;
  document.title = `${a.name} · M4View`;
  rendered = { file: null, flow: null, rev: null };
  setupControls();
  showWhere();
  await applySecretsEverywhere();
  route();
  refreshOpenPrs();
  // Do not fire speculative background warm() on every open (saves ~140 reqs/open or ~19 Bitbucket ZIPs); warmed lazily on search.
  if (ask.wasOpen()) ask.open();
}

async function boot() {
  const [cat, sch] = await Promise.all([
    fetch('../catalog/connectors.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('../catalog/schemas.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  if (cat) catalog = cat;
  if (sch?.elements) { baseSchemas = sch.elements; activeSchemas = { ...baseSchemas }; }
  icons.use('builtin');
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && 'localStudioIcons' in changes) {
          if (changes.localStudioIcons.newValue) loadLocalIcons(true);
          else configureIcons('default');
        }
      });
    }
  } catch { /* non-extension mode */ }

  $('back').onclick = () => window.history.back();
  $('forward').onclick = () => window.history.forward();
  let searchTimer = 0;
  $('search').onfocus = () => { if (adapter?.warm) adapter.warm(); };
  $('search').oninput = () => {
    if (!project) return;
    const q = $('search').value.trim();
    if (/^https?:\/\//.test(q)) { clearTimeout(searchTimer); return openLink(q); }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (!project) return;
      if (diff) renderDiffTree(rendered.file, readHash().flow);
      else renderTree(rendered.file, readHash().flow);
    }, 120);
  };
  $('open-folder').hidden = !('showDirectoryPicker' in window);
  $('open-folder').onclick = async () => {
    try {
      const a = await localFolderAdapter();
      window.history.replaceState(null, '', location.pathname);
      await open(a);
    } catch (e) {
      if (e.name !== 'AbortError') throw e;
    }
  };
  window.addEventListener('popstate', route);
  installTooltips($('main'));
  setupXmlPane();
  setupPanelResize();
  setupSidebar();
  setupTheme();
  setupConnectors();
  $('palette-open').onclick = showPalette;
  $('draft-undo').onclick = () => performUndo();
  $('draft-redo').onclick = () => performRedo();
  $('draft-diff').onclick = () => {
    const store = activeEditStore();
    if (!store) return;
    const s = readHash();
    writeHash({ file: s.file, flow: s.flow, rev: CHANGES, ref: store.branch === log.branches?.current ? null : store.branch }, true);
  };
  $('draft-discard').onclick = () => {
    const store = activeEditStore();
    if (!store || !store.size) return;
    store.clear();
    clearMultiSelect();
    showEditToast('Undid all draft changes', { onUndo: () => performUndo(store) });
  };
  $('draft-save').onclick = () => {
    const s = readHash();
    writeHash({ file: s.file, changes: '1' }, true);
  };
  setupAsk();
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      if (multiSelected.size) { clearMultiSelect(); return; }
      closePanel();
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); showPalette(); return; }
    if (mod && !e.altKey && (e.key.toLowerCase() === 'z' || (!e.metaKey && e.key.toLowerCase() === 'y'))) {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const store = activeEditStore();
      if (!store) return;
      const isRedo = e.key.toLowerCase() === 'y' || e.shiftKey;
      if (isRedo ? store.canRedo : store.canUndo) {
        e.preventDefault();
        if (isRedo) performRedo(store); else performUndo(store);
      }
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && ['d', 'c', 'v'].includes(e.key.toLowerCase())) {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (k === 'c' && window.getSelection?.()?.toString()) return;   // preserve normal text copy
      if (k === 'v') {
        if (readCopiedSteps() && canEdit()) { e.preventDefault(); pasteElements($('panel')); }
        return;
      }
      const selectedItems = multiSelected.size >= 2
        ? [...multiSelected].map((id) => itemById(id)?.item).filter(Boolean)
        : (readHash().sel ? [itemById(readHash().sel)?.item].filter(Boolean) : []);
      const movable = selectedItems.filter((it) => it && it.diff !== 'removed' && MOVABLE_KINDS.has(it.kind));
      if (!movable.length) return;
      if (k === 'c') { e.preventDefault(); copyElements(movable); return; }
      if (k === 'd' && canEdit()) { e.preventDefault(); duplicateElements(movable, $('panel')); return; }
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!canDeleteOnCurrentBranch()) return;
      if (multiSelected.size >= 2) {
        const items = [...multiSelected].map((id) => itemById(id)?.item).filter((it) => it && it.diff !== 'removed' && DELETABLE_KINDS.has(it.kind));
        if (!items.length) return;
        e.preventDefault();
        deleteElements(items, $('panel'));
        return;
      }
      const sel = readHash().sel;
      if (!sel) return;
      const hit = itemById(sel);
      if (!hit || hit.item.diff === 'removed' || !DELETABLE_KINDS.has(hit.item.kind)) return;
      e.preventDefault();
      deleteElement(hit.item, $('panel'));
    }
  });

  const session = await extensionSession();
  if (session?.remote) return openRemote(session);
  // tests on this machine: a repository read from a stand-in for its code host (tools/mock_azure.py), as the extension would
  if (!session && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    const hook = new URLSearchParams(location.hash.slice(1));
    if (hook.get('remote')) sessionStorage.setItem('mfv.testRemote', JSON.stringify({ url: hook.get('remote'), apiOrigin: hook.get('api') || '' }));
    if (hook.get('remote') === 'off') sessionStorage.removeItem('mfv.testRemote');
    const remote = JSON.parse(sessionStorage.getItem('mfv.testRemote') || 'null');
    if (remote) return openRemote({ remote, link: null });
  }
  const a = await devServerAdapter('', session?.server).catch(() => null);
  if (a) {
    await open(a);
    // which clone this is: there may be several of one repository
    if (session?.reply?.project) $('project-name').title = session.reply.project;
    if (session?.link) openLink(session.link, session.selection, `${session.title || ''}\n${session.text || ''}`);
  } else if (session !== undefined) {
    $('main').replaceChildren(h('div.empty-state', session
      ? 'The local helper stopped. Click the extension button on the repository page again.'
      : 'Open a repository page (GitHub, GitLab, Bitbucket, Azure DevOps…) and click the extension button, or open a folder.'));
  }
}

/** What the current branch is: the clone's checked-out one, or the one the page showed (read from the code host). */
const hereLabel = () => (adapter?.remote ? 'this page' : 'checked out');

const writeTokens = {};   // site -> a token for pushes, given in this browser session (never written to disk)
async function setWriteToken(site, value) {
  writeTokens[site] = value;
  await globalThis.chrome?.storage?.session?.set({ writeTokens }).catch(() => {});
}

/** Canonical repo base URL (without query/hash/tokens) for shareable viewer URLs across fresh tabs. */
function canonicalRepoUrl(url) {
  try {
    const u = new URL(url);
    const p = u.pathname;
    const ado = /^(.*?\/_git\/[^/]+)/.exec(p);
    if (ado) return `${u.origin}${ado[1]}`;
    const gl = /^(.*?)\/-\//.exec(p);
    if (gl) return `${u.origin}${gl[1]}`;
    const segs = p.split('/').filter(Boolean);
    return segs.length >= 2 ? `${u.origin}/${segs[0]}/${segs[1]}` : `${u.origin}${p}`;
  } catch {
    return null;
  }
}

/** A repository read from its code host with the browser's sign-in (Azure DevOps): nothing local is needed. */
async function openRemote(session) {
  $('main').replaceChildren(h('div.empty-state', 'Loading…'));
  let a;
  try {
    const { tokens = {} } = await globalThis.chrome?.storage?.local.get('tokens') ?? {};
    // tokens given for pushes: this browser session only (chrome.storage.session is memory, gone when it closes)
    Object.assign(writeTokens, (await globalThis.chrome?.storage?.session?.get('writeTokens').catch(() => ({})))?.writeTokens || {});
    a = await remoteAdapter(session.remote.url, { apiOrigin: session.remote.apiOrigin, dataweave: helperEngine, tokens, writeTokens });
  } catch (e) {
    if (e.code === 'token') return askToken(e, session);
    const site = /^https?:\/\/[^/]+/.exec(session.remote.url)?.[0];
    $('main').replaceChildren(h('div.empty-state', e.message,
      e.code === 'sign-in' && site ? h('div', h('a', { href: site, target: '_blank', rel: 'noopener' }, `Open ${site.replace(/^https:\/\//, '')}`)) : null));
    return;
  }
  shareableRepo = !session.remote.apiOrigin && readsDirectly(session.remote.url) ? canonicalRepoUrl(session.remote.url) : null;
  if (shareableRepo) {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get('repo') !== shareableRepo) { p.set('repo', shareableRepo); window.history.replaceState(null, '', `#${p}`); }
  }
  await open(a);
  if (session.link) openLink(session.link, session.selection, `${session.title || ''}\n${session.text || ''}`, a.pullRequest);
}

/** A host whose API ignores the browser's sign-in (GitHub): a read-only token, asked for once and kept in this browser. */
function askToken(e, session) {
  const input = h('input.mono', { type: 'password', placeholder: 'Token', spellcheck: 'false', autocomplete: 'off' });
  const save = h('button.run-button', { type: 'submit' }, 'Save');
  const form = h('form.token-form', {
    onsubmit: async (ev) => {
      ev.preventDefault();
      if (!input.value.trim()) return;
      const { tokens = {} } = await chrome.storage.local.get('tokens');
      await chrome.storage.local.set({ tokens: { ...tokens, [e.site]: input.value.trim() } });
      openRemote(session);
    },
  }, input, save);
  $('main').replaceChildren(h('div.empty-state.token-ask',
    h('p', e.message),
    h('p.muted', 'Create one with read-only access to the repositories you want (Contents and Metadata: Read-only). It is kept in this browser and sent only to ', `api.${e.site}`, '.'),
    h('p', h('a', { href: e.tokenUrl, target: '_blank', rel: 'noopener' }, 'Create a token')),
    form));
  input.focus();
}

/** Running DataWeave needs the local helper (MuleSoft's engine is a program, not a web page): null without it. */
async function helperEngine() {
  if (!globalThis.chrome?.runtime?.sendNativeMessage) return null;
  const s = await helperServer();
  return s ? serverEngine(s) : null;
}

let helperReply = null;
/**
 * The local server Ask and DataWeave talk to: the one serving this clone, else one the helper starts for that alone;
 * on the dev server, the page's own. refresh: it stopped (they do after 30 idle minutes), ask the helper again.
 */
async function helperServer(refresh = false) {
  if (!refresh && adapter?.server) return adapter.server;
  if (!globalThis.chrome?.runtime?.sendNativeMessage) return location.protocol === 'chrome-extension:' ? null : { base: '', token: '' };
  if (refresh || !helperReply) helperReply = chrome.runtime.sendNativeMessage('mule_flow_viewer.helper', { type: 'dw' }).catch(() => null);
  const r = await helperReply;
  if (!r?.ok) { helperReply = null; return null; }
  return { base: r.base, token: r.token };
}

// ------------------------------------------------------------------ Ask

const RES_DIR = 'src/main/resources/';
const TEXT_FILE = /\.(xml|dwl|ya?ml|properties|json|raml|csv|txt|md|java|groovy|js|py|sql|wsdl|xsd|html|conf|cfg|env)$/i;

/**
 * What a question is about, from what the screen shows: {label, paths}, nearest first. A flow brings its file, the
 * flows it calls (and theirs), its error handlers, the DataWeave its scripts load (and what they import), and the
 * files of the global configurations it uses. Views of the whole app bring its Mule configuration.
 */
function askContext() {
  if (!project) return null;
  const p = project;
  const s = readHash();
  const paths = [];
  const add = (path) => { if (path && hasProjectFile(path, p) && !paths.includes(path)) paths.push(path); };
  const addDwl = (res) => {
    add(RES_DIR + res);
    for (const mod of p.dwl.get(res)?.imports || []) { const m = modulePath(mod); if (m) add(RES_DIR + m); }
  };
  const flows = [];
  let label;
  let note = null;
  const name = (path) => path.split('/').pop();
  const hit = s.sel && !s.app && !s.checks && !s.play ? p.byId.get(s.sel) || [...p.globals.values()].find((g) => g.id === s.sel) : null;
  const where = (n, file) => (n?.line ? `${file}:${n.line}${n.endLine > n.line ? `-${n.endLine}` : ''}` : file);
  if (hit?.item && hit.flow) {
    const { item, flow } = hit;
    const what = item === flow ? `flow ${flow.name}` : `${item.key} "${item.label || item.name || ''}" in flow ${flow.name}`;
    label = item === flow ? `This flow: ${flow.name}` : `This step: ${item.label || item.key}`;
    note = `(The developer has selected ${what}, at ${where(item.node, item.file)}. "This" means that.)`;
    flows.push(flow.name);
  } else if (hit?.file) {
    label = `This configuration: ${hit.name || hit.key}`;
    note = `(The developer has selected the global element ${hit.key} "${hit.name || ''}", at ${where(hit.node, hit.file)}. "This" means that.)`;
    add(hit.file);
  } else if (s.app || s.checks || s.play || s.grid || s.search || s.impact || s.text || s.review) {
    label = 'This app';
    for (const path of p.texts.keys()) if (path.startsWith(MULE_DIR)) add(path);
    add('pom.xml');
  } else if (s.flow && p.flows.has(s.flow)) {
    label = `This flow: ${s.flow}`;
    note = `(The developer is looking at flow ${s.flow}, at ${where(p.flows.get(s.flow).node, p.flows.get(s.flow).file)}.)`;
    flows.push(s.flow);
  } else if (s.dwl) {
    label = `This script: ${name(s.dwl)}`;
    addDwl(s.dwl);
  } else if ((s.props || s.src) && hasProjectFile(s.props || s.src, p)) {
    label = `This file: ${name(s.props || s.src)}`;
    add(s.props || s.src);
  } else if (rendered.file && p.texts.has(rendered.file)) {
    label = `This file: ${name(rendered.file)}`;
    add(rendered.file);
    flows.push(...(p.configFor(rendered.file)?.flows || []).map((f) => f.name).filter(Boolean));
  } else return null;
  if (flows.length && p.defaultErrorHandler) flows.push(p.defaultErrorHandler);
  const seen = new Set();
  for (let i = 0; i < flows.length && seen.size < 60; i++) {
    const f = p.flows.get(flows[i]);
    if (!f || seen.has(f.name)) continue;
    seen.add(f.name);
    add(f.file);
    walkFlow(f, (x) => {
      if (x.kind === 'flow-ref' && !x.dynamic) flows.push(x.target);
      if (x.errorHandler?.ref) flows.push(x.errorHandler.ref);
      const config = x.node?.attrs?.['config-ref'];
      if (config) {
        add(p.globals.get(config)?.file);
        if (x.key === 'apikit:router') flows.push(...p.apikitTargets(config).map((t) => t.flow));
      }
      for (const sc of scriptsOf(x)) if (sc.resource) addDwl(sc.resource.replace(/^classpath:\/*/, ''));
    });
    if (f.errorHandler?.ref) flows.push(f.errorHandler.ref);
  }
  return paths.length ? { label, paths, note } : null;
}

/** orders.xml:12, src/main/mule/orders.xml:12-14 -> {path, line} of this version's file it names, or null. */
function resolveRef(text) {
  const m = /^(.+?)(?::(\d+))?(?:\s?[-–,]\s?\d+)*$/.exec(text.trim());
  if (!m || !project) return null;
  const want = m[1].replace(/^\.?\//, '');
  const keys = allProjectPaths(project);
  const path = keys.find((k) => k === want) || keys.find((k) => k.endsWith(`/${want}`));
  return path ? { path, line: +m[2] || 0 } : null;
}

function openRef({ path, line }) {
  if (line) return openHit(path, line);
  const s = readHash();
  const res = resourcePath(path);
  if (project.configFor(path)) writeHash({ file: path }, true);
  else if (res?.endsWith('.dwl')) openDwl(res);
  else writeHash({ file: s.file, flow: s.flow, src: path, L: '1' }, true);
}

function setupAsk() {
  ask = createAsk({
    server: helperServer,
    context: askContext,
    read: async (path) => project?.texts.get(path) ?? (await project?.read?.(path).catch(() => null)) ?? null,
    paths: () => (project?.allPaths || [...(project?.texts.keys() || [])]).filter((p) => TEXT_FILE.test(p)).sort(),
    project: () => ({ key: `${adapter?.remote ? 'host' : 'clone'}:${adapter?.name || ''}`, name: adapter?.name || '', branch: readHash().at || log.branches?.current || '' }),
    resolveRef,
    openRef,
    changes: () => { const b = shownChangesBranch() || workBranch(); return b ? changesFor(b) : null; },
    chooseBranch: (anchor) => chooseWorkBranch(anchor),
    baseText: (store, path) => branchText(store.branch, path),
    viewText: (path) => branchText(viewBranch(), path),
    viewBranch,
    branchTask: {
      parse: (text) => (adapter?.push ? parseChore(text, catalog) : null) || (adapter?.branches ? parseBranchTask(text, knownBranches()) : null),
      hint: (text) => {
        const chore = adapter?.push && text.length < 300 ? parseChore(text.trim(), catalog) : null;
        if (chore) return { task: chore, label: chore.all ? 'Runs as a chore in every app' : 'Runs as a chore in this app' };
        return adapter?.branches ? branchTaskHint(text, knownBranches()) : null;
      },
      view: branchTaskView,
    },
    // the owner's other repositories, to tag in a question (@name) or auto-discover cross-repo calls
    get repos() { return adapter?.ownerRepos && adapter.ownerApp ? askRepos : null; },
    get connectedRepos() { return adapter?.ownerApps ? connectedReposFor : null; },
    openChanges: () => writeHash({ file: readHash().file, changes: '1' }, true),
    setupUrl: location.protocol === 'chrome-extension:' ? chrome.runtime.getURL('setup.html') : null,
    prefs,
    onToggle: (on) => $('ask-toggle').classList.toggle('active', on),
  });
  $('ask-toggle').onclick = () => ask.toggle();
}

/** A Web Store update waits while the extension's pages are open: this one offers to apply it. */
async function updateReady() {
  const show = (v) => {
    $('update-ready').hidden = !v;
    $('update-ready').textContent = v ? `Update to ${v}` : '';
  };
  show((await chrome.storage.session.get('updateReady')).updateReady);
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'session' && c.updateReady) show(c.updateReady.newValue); });
  $('update-ready').onclick = () => chrome.runtime.reload();
}

/**
 * In the extension: what the toolbar button handed over (chrome.storage.session, keyed by #s=), as
 * {server: {base, token}, link, selection}; null when nothing was handed over; undefined outside the extension.
 * The key moves to sessionStorage, so a reload keeps the server but does not jump to the link again.
 */
async function extensionSession() {
  if (location.protocol !== 'chrome-extension:') return undefined;
  // in the side panel: another page opened there from the context menu starts again from panel.html
  const panelWindow = sessionStorage.getItem('mfv.panel');
  if (panelWindow) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === 'panel-target' && String(msg.windowId) === panelWindow) location.replace(chrome.runtime.getURL('panel.html'));
    });
  }
  updateReady();
  const p = new URLSearchParams(location.hash.slice(1));
  let key = p.get('s');
  // keep: opened from the side panel in a tab, where it was (not the page's link again)
  let fresh = !!key && !p.get('keep');
  p.delete('keep');
  if (key) {
    p.delete('s');
    window.history.replaceState(null, '', `#${p}`);
    sessionStorage.setItem('mfv.session', key);
  } else {
    key = sessionStorage.getItem('mfv.session');
  }
  if (!key) {
    // Shareable viewer URL opened in a fresh tab: reopen directly when it carries a supported remote repo URL.
    const repoUrl = p.get('repo');
    if (repoUrl && readsDirectly(repoUrl)) return { remote: { url: repoUrl } };
    return null;
  }
  if (panelWindow) {
    $('open-tab').hidden = false;
    $('open-tab').onclick = async () => {
      const here = new URLSearchParams(location.hash.slice(1));
      here.set('s', key);
      here.set('keep', '1');
      // Chrome caps the side panel's width (the page beside it keeps a minimum): full screen is a window of its own,
      // that moves, resizes and goes full screen like any other
      // sized to the screen: Chrome on macOS ignores state 'maximized' for a new window
      const { availLeft: left = 0, availTop: top = 0, availWidth: width, availHeight: height } = screen;
      await chrome.windows.create({ url: chrome.runtime.getURL(`viewer/index.html#${here}`), type: 'popup', left, top, width, height });
      chrome.sidePanel.close?.({ windowId: +panelWindow }).catch(() => {});
    };
  }
  const data = (await chrome.storage.session.get(key))[key];
  if (!data) return null;
  if (!fresh) return { server: data.server, reply: data.reply, remote: data.remote };
  return data;
}

boot();
