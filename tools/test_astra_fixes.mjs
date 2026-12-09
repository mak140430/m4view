// node tools/test_astra_fixes.mjs: regression tests for all 5 Astra 0.2.4 review findings.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseXml } from '../src/core/xml.js';
import { Project } from '../src/core/project.js';
import { mergeEdit } from '../src/core/edits.js';
import { locate } from '../src/core/locate.js';
import { mergeRevisions } from '../src/core/merge.js';
import { gitHostAdapter } from '../src/adapters/git-host.js';

const catalog = JSON.parse(await readFile(new URL('../catalog/connectors.json', import.meta.url), 'utf8'));

// Bug #2: Concurrent edit vs delete must report a conflict (never silently restore the deleted line)
{
  const base = 'line1\nkeep-me\nline3';
  const mine = 'line1\nkeep-me-edited\nline3';
  const theirs = 'line1\nline3';   // deleted line 2
  assert.deepStrictEqual(mergeEdit(base, mine, theirs), { conflict: true }, 'edit vs delete must conflict');
  assert.deepStrictEqual(mergeEdit(base, theirs, mine), { conflict: true }, 'delete vs edit must conflict');
  // Legitimate additive edit on same line still merges cleanly
  const addMine = 'line1\nkeep-me-v2\nadded-after\nline3';
  const addTheirs = 'line1\nkeep-me-v2\nline3';
  const r = mergeEdit(base, addMine, addTheirs);
  assert.strictEqual(r.conflict, undefined);
  assert.strictEqual(r.text, addMine);
  console.log('ok  Bug #2: edit vs delete conflicts instead of silently restoring');
}

// Bug #3: Commit-pinned URLs (GitHub, Azure DevOps version=GC<sha>, even when branch names appear in URL) extract SHA first
{
  const qaSha = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
  const repo = { files: ['src/main/mule/orders.xml'], branches: ['main', 'qa', 'feature/qa-retry'] };
  const adoCommit = await locate({ url: `https://dev.azure.com/acme/qa/_git/orders?path=/src/main/mule/orders.xml&version=GC${qaSha}&line=12` }, repo);
  assert.strictEqual(adoCommit.sha, qaSha, 'Azure DevOps version=GC<sha> must resolve commit SHA even when "qa" is in URL');
  assert.strictEqual(adoCommit.branch, null);
  assert.deepStrictEqual(adoCommit.lines, [12, 12]);
  const ghCommit = await locate({ url: `https://github.com/acme/orders/blob/${qaSha}/src/main/mule/orders.xml#L5-L8` }, repo);
  assert.strictEqual(ghCommit.sha, qaSha);
  assert.deepStrictEqual(ghCommit.lines, [5, 8]);
  console.log('ok  Bug #3: commit-pinned review URLs resolve exact SHA (including Azure GC<sha>)');
}

// Bug #4: XML validation in BOTH directions — valid namespace-prefixed flows load, invalid XML (2 roots, duplicate attrs, unclosed comment) throws
{
  const prefixed = `<?xml version="1.0" encoding="UTF-8"?>
<m:mule xmlns:m="http://www.mulesoft.org/schema/mule/core" xmlns:http="http://www.mulesoft.org/schema/mule/http">
  <m:flow name="prefixed-orders">
    <http:listener path="/orders" config-ref="HTTP"/>
    <m:logger message="ok"/>
  </m:flow>
  <m:sub-flow name="prefixed-sub">
    <m:set-payload value="hi"/>
  </m:sub-flow>
</m:mule>`;
  const p = new Project(new Map([['src/main/mule/prefixed.xml', prefixed]]), catalog);
  assert.strictEqual(p.errors.length, 0, `valid prefixed Mule XML failed: ${JSON.stringify(p.errors)}`);
  assert.ok(p.flows.has('prefixed-orders'), 'namespace-prefixed <m:flow> must appear in project.flows');
  assert.ok(p.flows.has('prefixed-sub'), 'namespace-prefixed <m:sub-flow> must appear in project.flows');
  assert.strictEqual(p.flows.get('prefixed-orders').processors[0].key, 'core:logger');

  // Invalid XML must be rejected by parseXml
  assert.throws(() => parseXml('<mule><flow name="a"/></mule><mule/>'), /Multiple root elements/);
  assert.throws(() => parseXml('<mule><flow name="a" name="b"/></mule>'), /Duplicate attribute/);
  assert.throws(() => parseXml('<mule><!-- unclosed</mule>'), /Unclosed comment/);
  assert.throws(() => parseXml('<mule/> stray text'), /Unexpected text outside root/);
  console.log('ok  Bug #4: namespace-prefixed flows parsed & duplicate attrs / multiple roots rejected');
}

// Bug #1 (JS/remote side): mergeRevisions never UTF-8 decodes binary PNGs & remote push preserves blob SHAs / refuses lossy host APIs
{
  let readBinaryCalled = false;
  const shaBase = '1'.repeat(40);
  const shaTarget = '2'.repeat(40);
  const shaSource = '3'.repeat(40);
  const trees = {
    [shaBase]: [{ path: 'app/pom.xml', id: 'pom1' }, { path: 'app/src/main/mule/a.xml', id: 'a1' }, { path: 'sibling.txt', id: 'sib1' }],
    [shaTarget]: [{ path: 'app/pom.xml', id: 'pom1' }, { path: 'app/src/main/mule/a.xml', id: 'a1' }, { path: 'sibling.txt', id: 'sib1' }],
    [shaSource]: [{ path: 'app/pom.xml', id: 'pom2' }, { path: 'app/src/main/mule/a.xml', id: 'a1' }, { path: 'app/logo.png', id: 'png_blob_sha' }, { path: 'sibling.txt', id: 'sib2' }],
  };
  const blobs = { pom1: '<project><v>1</v></project>', pom2: '<project><v>2</v></project>', a1: '<mule/>' };
  let pushedPayload = null;
  const makeHost = (supportsBlobSha) => ({
    key: `test|mono-${supportsBlobSha}`,
    name: 'mono',
    supportsBlobSha,
    refs: async () => ({ default: 'main', branches: [{ name: 'main', sha: shaTarget, date: '2026-01-01' }, { name: 'feat', sha: shaSource, date: '2026-01-02' }], tags: [] }),
    tree: async (sha, dir) => (trees[sha] || []).filter((f) => !dir || f.path.startsWith(`${dir}/`)),
    blob: async (id) => { if (id === 'png_blob_sha') readBinaryCalled = true; return blobs[id] || ''; },
    item: async (sha, path) => (trees[sha] || []).find((f) => f.path === path)?.id ?? null,
    commit: async () => ({ parents: [], author: 'a', date: '', subject: '', changes: [] }),
    commits: async () => [],
    mergeBase: async () => shaBase,
    pullRequest: async () => null,
    push: async (req) => { pushedPayload = req; return { sha: '4'.repeat(40) }; },
  });

  const ghAdapter = await gitHostAdapter(makeHost(true));
  const merged = await mergeRevisions(ghAdapter, { base: shaBase, source: shaSource, target: shaTarget });
  assert.strictEqual(readBinaryCalled, false, 'mergeRevisions must NEVER UTF-8 decode binary PNG blobs');
  const pngEntry = merged.find((f) => f.path === 'logo.png');
  assert.ok(pngEntry?.binary && pngEntry.sourceId === 'png_blob_sha');

  const okPush = await ghAdapter.push({ branch: 'merge/feat-into-main', from: shaTarget, merge: shaSource, files: { 'pom.xml': blobs.pom2 }, binaryPicks: { 'logo.png': 'source' }, message: 'Merge feat' });
  assert.strictEqual(okPush.ok, true);
  assert.ok(pushedPayload.changes.some((c) => c.path === 'app/logo.png' && c.sha === 'png_blob_sha'), 'GitHub merge push must preserve exact PNG blob SHA');
  assert.ok(pushedPayload.changes.some((c) => c.path === 'sibling.txt' && c.sha === 'sib2'), 'GitHub merge push must preserve sibling file outside Mule subfolder');

  // Host without blob-SHA support (e.g. Azure DevOps) must safely refuse rather than corrupt PNG / omit sibling
  const adoAdapter = await gitHostAdapter(makeHost(false));
  const refused = await adoAdapter.push({ branch: 'merge/feat-into-main', from: shaTarget, merge: shaSource, files: { 'pom.xml': blobs.pom2 }, binaryPicks: { 'logo.png': 'source' }, message: 'Merge feat' });
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.error, 'unsupported');
  console.log('ok  Bug #1 (remote): binary PNG & sibling files preserved on GitHub, safely refused on rawtext-only hosts');
}

console.log('all Astra regression tests passed');
