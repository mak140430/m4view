// node tools/test_optimizations.mjs: verifies Tier 1 + Tier 2 architecture, security, network, and AI quality optimizations.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Project } from '../src/core/project.js';
import { testedProcessorIds, testSamples } from '../src/core/chain.js';
import { guardSecrets, remember } from '../src/core/secure.js';
import { conflictsPrompt, parseBatchSuggestions } from '../src/core/merge-ai.js';
import { reviewRequest } from '../src/core/pr-review.js';
import { diffProjects } from '../src/core/diff.js';
import { githubHost } from '../src/adapters/github.js';
import { gitHostAdapter } from '../src/adapters/git-host.js';

const catalog = JSON.parse(await readFile(new URL('../catalog/connectors.json', import.meta.url), 'utf8'));

// 1. Incremental Project.withUpdatedFiles() reuses unchanged parsed configs by reference and updates modified file
{
  const xmlA = `<mule xmlns="http://www.mulesoft.org/schema/mule/core"><flow name="a"><logger message="a"/></flow></mule>`;
  const xmlB = `<mule xmlns="http://www.mulesoft.org/schema/mule/core"><flow name="b"><logger message="b"/></flow></mule>`;
  const xmlB2 = `<mule xmlns="http://www.mulesoft.org/schema/mule/core"><flow name="b"><logger message="b2"/></flow></mule>`;
  const base = new Project(new Map([['src/main/mule/a.xml', xmlA], ['src/main/mule/b.xml', xmlB]]), catalog);
  const next = base.withUpdatedFiles(new Map([['src/main/mule/b.xml', xmlB2]]));
  assert.strictEqual(next.configFor('src/main/mule/a.xml'), base.configFor('src/main/mule/a.xml'), 'unchanged config must be reused by reference');
  assert.notStrictEqual(next.configFor('src/main/mule/b.xml'), base.configFor('src/main/mule/b.xml'), 'edited config must be re-parsed');
  assert.strictEqual(next.flows.get('b').processors[0].node.attrs.message, 'b2');
  console.log('ok  Project.withUpdatedFiles incremental reuse');
}

// 2. Single-pass testedProcessorIds matches testSamples reachability
{
  const mule = `<mule xmlns="http://www.mulesoft.org/schema/mule/core">
    <flow name="tested"><flow-ref name="sub"/><logger message="hi"/></flow>
    <sub-flow name="sub"><set-payload value="1"/></sub-flow>
    <flow name="untested"><logger message="nope"/></flow>
  </mule>`;
  const testXml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:munit="http://www.mulesoft.org/schema/mule/munit">
    <munit:test name="t1"><munit:execution><flow-ref name="tested"/></munit:execution></munit:test>
  </mule>`;
  const p = new Project(new Map([['src/main/mule/app.xml', mule], ['src/test/munit/app-test-suite.xml', testXml]]), catalog);
  const reached = testedProcessorIds(p);
  for (const [, { item, flow }] of p.byId) {
    if (item === flow) continue;
    const expected = testSamples(p, [{ processor: item, flow }]).length > 0;
    assert.strictEqual(reached.has(item.id), expected, `reachability mismatch for ${item.id}`);
  }
  console.log('ok  testedProcessorIds matches testSamples');
}

// 3. guardSecrets blocks secrets inside FormData and Uint8Array bodies
{
  const fakeTarget = {
    location: { href: 'chrome-extension://test/viewer/index.html' },
    fetch: async () => ({ ok: true }),
  };
  guardSecrets(fakeTarget);
  remember('SuperSecretToken123');
  const fd = new FormData();
  fd.append('src/main/resources/app.yaml', 'key: SuperSecretToken123');
  await assert.rejects(() => fakeTarget.fetch('https://bitbucket.org/!api/2.0/repositories/a/b/src', { method: 'POST', body: fd }), /secure property/);
  const buf = new TextEncoder().encode('payload=SuperSecretToken123');
  await assert.rejects(() => fakeTarget.fetch('https://api.github.com/repos/a/b/git/blobs', { method: 'POST', body: buf }), /secure property/);
  // Local helper still allowed
  await fakeTarget.fetch('http://127.0.0.1:9999/api/dw/run', { method: 'POST', body: fd });
  console.log('ok  guardSecrets inspects FormData & Uint8Array');
}

// 4. Batched merge-ai prompt & parser (with safe omission for malformed items)
{
  const f = {
    path: 'src/main/mule/orders.xml',
    conflicts: 2,
    hunks: [
      { conflict: { base: ['a'], target: ['b'], source: ['c'] } },
      { lines: ['mid'] },
      { conflict: { base: ['x'], target: ['y'], source: ['z'] } },
    ],
  };
  const prompt = conflictsPrompt(f, [0, 1], { source: 'feat', target: 'main' });
  assert.ok(prompt.includes('### Conflict 1') && prompt.includes('### Conflict 2'));
  const good = JSON.stringify([
    { conflict: 1, why: 'Keep both', text: 'b\nc' },
    { conflict: 2, why: 'Bad markers', text: '<<<<<<< main\ny\n=======\nz\n>>>>>>> feat' },
  ]);
  const parsed = parseBatchSuggestions(good, [0, 1]);
  assert.deepStrictEqual(parsed.get(0), { lines: ['b', 'c'], why: 'Keep both' });
  assert.strictEqual(parsed.has(1), false, 'hunk with conflict markers must be rejected for per-conflict fallback');
  console.log('ok  merge-ai batch prompt & safe parser');
}

// 5. PR review prioritizes Mule XML before test fixtures & passes deterministic new lint findings
{
  const baseXml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core"><flow name="f"><logger message="ok"/></flow></mule>`;
  const headXml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core"><flow name="f"><flow-ref name="missing-target"/></flow></mule>`;
  const base = new Project(new Map([['src/main/mule/app.xml', baseXml], ['src/test/resources/a.json', '{}']]), catalog);
  const head = new Project(new Map([['src/main/mule/app.xml', headXml], ['src/test/resources/a.json', '{"x":1}']]), catalog);
  const d = diffProjects(base, head);
  const req = reviewRequest(d, { title: 'feat into main' });
  assert.strictEqual(req.files[0].path, 'src/main/mule/app.xml.diff', 'Mule XML diff must be prioritized ahead of test fixtures');
  assert.ok(req.text.includes('Already flagged by automated static checks') && req.text.includes('missing-flow'), 'new static check findings should guide PR review');
  console.log('ok  pr-review priority ordering & deterministic lint pre-filter');
}

// 6. GitHub adapter: 1-call GraphQL refs, ETag 304 caching, secondary rate limit -> code:'limited', and batchOwnerFiles
{
  let calls = 0;
  let graphqlCalls = 0;
  const mockFetch = async (url, init = {}) => {
    calls++;
    if (url.endsWith('/graphql')) {
      graphqlCalls++;
      const q = JSON.parse(init.body).query;
      if (q.includes('heads:refs')) {
        return new Response(JSON.stringify({
          data: {
            repository: {
              defaultBranchRef: { name: 'main' },
              heads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ name: 'main', target: { oid: '1'.repeat(40), committedDate: '2026-01-01T00:00:00Z' } }] },
              tags: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ name: 'v1.0.0', target: { oid: '1'.repeat(40) } }] },
            },
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        data: {
          r0: {
            defaultBranchRef: { name: 'main', target: { oid: '2'.repeat(40) } },
            pom: { oid: '3'.repeat(40), text: '<project><artifactId>app1</artifactId></project>' },
          },
        },
      }), { status: 200 });
    }
    if (url.includes('/orgs/acme/repos')) {
      if (init.headers?.['If-None-Match'] === '"etag-1"') return new Response(null, { status: 304 });
      return new Response(JSON.stringify([{ name: 'app1', html_url: 'https://github.com/acme/app1', default_branch: 'main', archived: false }]), { status: 200, headers: { etag: '"etag-1"' } });
    }
    if (url.includes('/secondary-limit')) {
      return new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), { status: 403, headers: { 'x-ratelimit-remaining': '4900' } });
    }
    return new Response('{}', { status: 200 });
  };
  const gh = githubHost({ owner: 'acme', repo: 'app1', rest: [], url: '' }, { fetch: mockFetch, token: 'tok', apiOrigin: 'https://api.test' });
  const refs = await gh.refs();
  assert.strictEqual(refs.default, 'main');
  assert.strictEqual(refs.tags[0].name, 'v1.0.0');
  assert.strictEqual(calls, 1, 'authenticated GitHub refs() should take 1 GraphQL request (not 3+)');
  const repos1 = await gh.repos();
  const repos2 = await gh.repos();
  assert.strictEqual(repos1.length, 1);
  assert.strictEqual(repos2.length, 1);
  const batched = await gh.batchOwnerFiles(repos1, { withAppFiles: false });
  assert.strictEqual(batched.get('app1').pomText, '<project><artifactId>app1</artifactId></project>');
  assert.strictEqual(graphqlCalls, 2);

  // Secondary rate limit must throw code:'limited'
  const ghLimit = githubHost({ owner: 'acme', repo: 'secondary-limit', rest: [], url: '' }, {
    fetch: async () => new Response('You have exceeded a secondary rate limit', { status: 403, headers: { 'x-ratelimit-remaining': '4000' } }),
    token: 'tok',
    apiOrigin: 'https://api.test',
  });
  await assert.rejects(() => ghLimit.commit('a'.repeat(40)), (e) => e.code === 'limited');
  console.log('ok  github GraphQL refs, ETag 304, batchOwnerFiles & secondary rate limit');
}

// 7. git-host: tags-first library resolution (0 branch commit scans), lastCommit fast path, Bitbucket warm() skip
{
  let libCommitsCalled = 0;
  let commitDetailCalls = 0;
  const sha = 'a'.repeat(40);
  const libHost = {
    key: 'test|lib',
    name: 'shared-lib',
    refs: async () => ({ default: 'main', branches: [{ name: 'main', sha, date: '2026-01-01' }], tags: [{ name: 'v1.2.3', sha }] }),
    tree: async () => [{ path: 'pom.xml', id: 'p1' }, { path: 'src/main/mule/lib.xml', id: 'l1' }],
    blob: async (id) => (id === 'p1' ? '<project><version>1.2.3</version></project>' : '<mule/>'),
    item: async () => 'p1',
    commit: async () => ({ parents: [], author: 'a', date: '', subject: '', changes: [] }),
    commits: async () => { libCommitsCalled++; return []; },
    mergeBase: async () => null,
    pullRequest: async () => null,
  };
  const mainHost = {
    key: 'bitbucket|ws/orders',
    name: 'orders',
    refs: async () => ({ default: 'main', branches: [{ name: 'main', sha, date: '2026-01-01' }], tags: [] }),
    tree: async () => [{ path: 'pom.xml', id: 'mp' }, { path: 'src/main/mule/app.xml', id: 'ma' }],
    blob: async (id) => (id === 'mp' ? '<project><artifactId>orders</artifactId></project>' : '<mule/>'),
    item: async () => 'mp',
    commit: async () => { commitDetailCalls++; return { parents: [], author: 'a', date: '', subject: '', changes: [] }; },
    commits: async (_rev, _path, top) => [{ sha, author: 'dev', date: '2026-02-01', subject: `top=${top}` }],
    mergeBase: async () => null,
    pullRequest: async () => null,
    sibling: async (n) => (n === 'shared-lib' ? libHost : null),
  };
  const a = await gitHostAdapter(mainHost);
  const libFiles = await a.library('com.acme', 'shared-lib', '1.2.3');
  assert.strictEqual(libFiles['lib.xml'], '<mule/>');
  assert.strictEqual(libCommitsCalled, 0, 'tagged library version must NOT scan branch pom.xml commits');
  const lc = await a.lastCommit('src/main/resources/a.dwl');
  assert.strictEqual(lc.subject, 'top=1');
  assert.strictEqual(commitDetailCalls, 0, 'lastCommit must NOT fetch full commit detail');
  assert.strictEqual(await a.warm(), 0, 'Bitbucket warm() must be skipped to avoid downloading full repo ZIPs');
  console.log('ok  git-host tags-first library, lastCommit fast path & Bitbucket warm skip');
}

// 8. Arbitrary repo files: withUpdatedFiles retains non-Mule edits & deletes, without polluting configs/props/dwl
{
  const xml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core"><flow name="f"><logger message="ok"/></flow></mule>`;
  const store = {
    'src/main/mule/app.xml': xml,
    'src/main/resources/config.yaml': 'port: "8081"\n',
    'README.md': '# App\n',
    'azure-pipelines.yml': 'trigger:\n  - main\n',
    'src/test/resources/sample.dwl': '%dw 2.0\noutput application/json\n---\n{ ok: true }\n',
    'src/test/resources/mock.json': '{"id":1}',
  };
  const base = await (await import('../src/core/project.js')).loadProject({
    list: async () => Object.keys(store),
    read: async (p) => { if (!(p in store)) throw new Error('404'); return store[p]; },
  }, catalog);
  assert.strictEqual(base.texts.has('README.md'), false, 'non-relevant files stay lazy on initial load');
  assert.ok(base.allPaths.includes('README.md') && base.allPaths.includes('azure-pipelines.yml'));

  const updated = base.withUpdatedFiles(new Map([
    ['README.md', '# App v2\n'],
    ['azure-pipelines.yml', 'trigger:\n  - develop\n'],
    ['src/test/resources/sample.dwl', '%dw 2.0\n---\n{ ok: false }\n'],
    ['docs/new-guide.md', 'hello'],
    ['src/test/resources/mock.json', null],
  ]));
  assert.strictEqual(updated.texts.get('README.md'), '# App v2\n');
  assert.strictEqual(updated.texts.get('azure-pipelines.yml'), 'trigger:\n  - develop\n');
  assert.strictEqual(updated.texts.get('docs/new-guide.md'), 'hello');
  assert.strictEqual(updated.allPaths.includes('docs/new-guide.md'), true);
  assert.strictEqual(updated.allPaths.includes('src/test/resources/mock.json'), false);
  assert.strictEqual(updated.propertyFiles.some((pf) => pf.path === 'azure-pipelines.yml'), false, 'CI yaml outside src/main/resources must not pollute Mule propertyFiles');
  assert.strictEqual(updated.dwl.size, 0, 'test .dwl outside src/main/resources must not pollute dwl map');
  assert.strictEqual(await updated.read('README.md'), '# App v2\n');
  await assert.rejects(() => updated.read('src/test/resources/mock.json'), /deleted/);
  console.log('ok  arbitrary repo files editable, creatable & deletable without polluting Mule indexes');
}

console.log('all optimization tests passed');
