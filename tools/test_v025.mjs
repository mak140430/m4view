// node tools/test_v025.mjs: verifies v0.2.5 bug fixes (B1-B7), PR Impact Summary, and API Contract Drift checks.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Project, isRelevant } from '../src/core/project.js';
import { parseYaml, parseProperties } from '../src/core/properties.js';
import { trace, varsRead } from '../src/core/trace.js';
import { checks, maskComments } from '../src/core/lint.js';
import { envMatrix, propertyRefs } from '../src/core/env-matrix.js';
import { diffProjects } from '../src/core/diff.js';
import { impact } from '../src/core/impact.js';
import { parseApiSpec, apiContractChecks } from '../src/core/api-spec.js';
import { withMunit, MUNIT_VERSION, MUNIT_TOOLS_VERSION } from '../src/core/munit-gen.js';
import { gitHostAdapter } from '../src/adapters/git-host.js';
import { githubHost } from '../src/adapters/github.js';
import { gitlabHost } from '../src/adapters/gitlab.js';
import { bitbucketHost } from '../src/adapters/bitbucket.js';

const catalog = JSON.parse(await readFile(new URL('../catalog/connectors.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const helperPy = await readFile(new URL('../helper/mfv_helper.py', import.meta.url), 'utf8');

// ------------------------------------------------------------------ B1 & B7: MUnit versions & 0.2.5 version sync
assert.strictEqual(MUNIT_VERSION, '3.7.4');
assert.strictEqual(MUNIT_TOOLS_VERSION, '3.4.0');
assert.ok(/^\d+\.\d+\.\d+$/.test(manifest.version));
const helperVer = /^VERSION = "([^"]+)"/m.exec(helperPy)?.[1];
assert.strictEqual(manifest.version, helperVer);
{
  const res = withMunit('<project><properties><app.runtime>4.8.0</app.runtime></properties></project>');
  assert.ok(res.text.includes('<munit.version>3.7.4</munit.version>'));
  assert.ok(res.text.includes('<munit.tools.version>3.4.0</munit.tools.version>'));
  assert.ok(/<artifactId>munit-runner<\/artifactId>\s*<version>\$\{munit\.version\}<\/version>/.test(res.text));
  assert.ok(/<artifactId>munit-tools<\/artifactId>\s*<version>\$\{munit\.tools\.version\}<\/version>/.test(res.text));
  assert.ok(/<artifactId>munit-maven-plugin<\/artifactId>\s*<version>\$\{munit\.tools\.version\}<\/version>/.test(res.text));
}
console.log('ok  B1 & B7: valid MUnit artifact versions (3.7.4 / 3.4.0) & 0.2.5 version sync');

// ------------------------------------------------------------------ B2: Cross-branch search partial-failure tracking
{
  let failBranch = true;
  let failBlob = true;
  const shaMain = '1'.repeat(40);
  const shaFeat = '2'.repeat(40);
  const host = {
    key: 'test|b2-search',
    name: 'orders-api',
    pageBranch: () => 'main',
    pullRequest: async () => null,
    refs: async () => ({
      default: 'main',
      branches: [
        { name: 'main', sha: shaMain, date: '2026-05-02T00:00:00Z' },
        { name: 'feat/retry', sha: shaFeat, date: '2026-05-01T00:00:00Z' },
      ],
      tags: [],
    }),
    tree: async (sha) => {
      if (sha === shaFeat && failBranch) throw new Error('429 rate limit');
      if (sha === shaFeat) return [{ path: 'pom.xml', id: 'p1' }, { path: 'src/main/mule/orders.xml', id: 'b-feat' }];
      return [{ path: 'pom.xml', id: 'p1' }, { path: 'src/main/mule/orders.xml', id: 'b-main' }];
    },
    blob: async (id) => {
      if (id === 'p1') return '<project/>';
      if (id === 'b-main') {
        if (failBlob) throw new Error('network error');
        return '<mule><flow name="orders"><logger message="retryTarget"/></flow></mule>';
      }
      if (id === 'b-feat') return '<mule><flow name="orders"><logger message="retryTarget-feat"/></flow></mule>';
      return '';
    },
    item: async () => null,
    commit: async () => ({ parents: [], changes: [] }),
    commits: async () => [],
    mergeBase: async () => shaMain,
  };
  const ad = await gitHostAdapter(host);
  const first = await ad.search('retryTarget');
  assert.strictEqual(first.hits.length, 0);
  assert.deepStrictEqual(first.incomplete, { branches: 1, files: 1 });

  // Second search after transient network recovery retries the previously failed branch (not permanently cached empty!)
  failBranch = false;
  failBlob = false;
  const second = await ad.search('retryTarget');
  assert.strictEqual(second.incomplete, undefined);
  assert.strictEqual(second.hits.length, 2);
}
console.log('ok  B2: cross-branch search reports incomplete branch/file counts and retries on next search');

// ------------------------------------------------------------------ B3: YAML block scalars & .properties continuations/escapes
{
  const yaml = parseYaml(`
tls:
  cert: |-
    -----BEGIN CERTIFICATE-----
    Subject: CN=orders.internal:8443
    -----END CERTIFICATE-----
  sql: |
    SELECT id, status
    FROM orders
  summary: >-
    First sentence
    continues here.

    Second paragraph.
  emptyMap: {}
  host: api.example.com # inline comment
`);
  assert.strictEqual(yaml['tls.cert'].value, '-----BEGIN CERTIFICATE-----\nSubject: CN=orders.internal:8443\n-----END CERTIFICATE-----');
  assert.strictEqual(yaml['tls.cert.Subject'], undefined, 'colons inside YAML block scalar must not become child keys');
  assert.strictEqual(yaml['tls.sql'].value, 'SELECT id, status\nFROM orders\n');
  assert.strictEqual(yaml['tls.summary'].value, 'First sentence continues here.\nSecond paragraph.');
  assert.strictEqual(yaml['tls.emptyMap'], undefined, 'empty inline {} map must not become string "{}"');
  assert.strictEqual(yaml['tls.host'].value, 'api.example.com');

  const props = parseProperties(`
# Comment ending with backslash \\
db.url = jdbc:postgresql://db.internal:5432/orders?\\
  ssl=true&\\
  connectTimeout=10
greeting = Hello\\u0020Mule\\u003d4
literalBackslash = C:\\\\temp\\\\
`);
  assert.strictEqual(props['db.url'].value, 'jdbc:postgresql://db.internal:5432/orders?ssl=true&connectTimeout=10');
  assert.strictEqual(props['db.url'].line, 3);
  assert.strictEqual(props.greeting.value, 'Hello Mule=4');
  assert.strictEqual(props.literalBackslash.value, 'C:\\temp\\');
}
console.log('ok  B3: YAML literal/folded block scalars & Java .properties continuations and \\uXXXX escapes');

// ------------------------------------------------------------------ B4: Variable lifetime & scope in Trace
{
  assert.deepStrictEqual([...varsRead('// vars.commentedOut\n/* vars.blockComment */\n"http://example.com" ++ vars.realVar')], ['realVar']);

  const muleXml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core" xmlns:http="http://www.mulesoft.org/schema/mule/http">
    <http:listener-config name="http"/>
    <flow name="entry-flow">
      <http:listener config-ref="http" path="/orders"/>
      <set-variable variableName="temp" value="#['1']"/>
      <remove-variable variableName="temp"/>
      <logger doc:name="AfterRemove" message="#[vars.temp]"/>
      <async doc:name="AsyncScope">
        <set-variable variableName="asyncOnly" value="#['bg']"/>
      </async>
      <logger doc:name="AfterAsync" message="#[vars.asyncOnly]"/>
      <choice doc:name="PartialChoice">
        <when expression="#[payload.vip]">
          <set-variable variableName="discount" value="#[10]"/>
        </when>
      </choice>
      <logger doc:name="AfterPartialChoice" message="#[vars.discount]"/>
      <choice doc:name="ExhaustiveChoice">
        <when expression="#[payload.vip]">
          <set-variable variableName="tier" value="#['VIP']"/>
        </when>
        <otherwise>
          <set-variable variableName="tier" value="#['STD']"/>
        </otherwise>
      </choice>
      <logger doc:name="AfterExhaustiveChoice" message="#[vars.tier]"/>
      <ee:transform doc:name="UsesHelper">
        <ee:message><ee:set-payload resource="dw/main.dwl"/></ee:message>
      </ee:transform>
    </flow>
  </mule>`;

  const proj = new Project(new Map([
    ['src/main/mule/orders.xml', muleXml],
    ['src/main/resources/dw/main.dwl', '%dw 2.0\nimport * from modules::helper\noutput application/json\n---\nbuildHeader()'],
    ['src/main/resources/modules/helper.dwl', '%dw 2.0\nfun buildHeader() = { corr: vars.missingFromModule, tier: vars.tier }'],
  ]), catalog);

  const t = trace(proj, 'entry-flow');
  const byName = new Map(t.root.steps.map((s) => [s.label, s]));
  assert.deepStrictEqual(byName.get('AfterRemove').unset, ['temp'], 'read after <remove-variable> must be flagged unset');
  assert.deepStrictEqual(byName.get('AfterAsync').unset, ['asyncOnly'], 'variable set inside <async> must not leak to outer flow');
  assert.deepStrictEqual(byName.get('AfterPartialChoice').unset, ['discount'], 'variable set in only one <choice> branch without <otherwise> must be flagged unset');
  assert.deepStrictEqual(byName.get('AfterExhaustiveChoice').unset, [], 'variable set in every <choice> branch including <otherwise> is guaranteed known');
  assert.deepStrictEqual(byName.get('UsesHelper').unset, ['missingFromModule'], 'transitive imported .dwl module vars must be traced');
}
console.log('ok  B4: Trace tracks remove-variable, async isolation, choice intersection, comments, and imported .dwl modules');

// ------------------------------------------------------------------ B5: Comment masking for property refs & env regex escaping
{
  const proj = new Project(new Map([
    ['src/main/mule/app.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:http="http://www.mulesoft.org/schema/mule/http">
      <configuration-properties file="config-\${mule.env}.yaml"/>
      <!-- <http:request url="\${commented.xml.prop}"/> -->
      <flow name="f"><logger message="\${active.prop}"/></flow>
    </mule>`],
    ['src/main/resources/dw/map.dwl', `// p('commented.dwl.prop')\n/* \${commented.block.prop} */\np('active.prop')`],
    ['src/main/resources/config-qa+us.yaml', `active:\n  prop: "ok"\ndead:\n  prop: "unused"\n`],
    ['src/main/resources/config-prod.yaml', `active:\n  prop: "ok"\ndead:\n  prop: "unused"\n`],
  ]), catalog);

  const refs = propertyRefs(proj);
  assert.ok(!refs.has('commented.xml.prop'), 'XML comment property ref must be ignored');
  assert.ok(!refs.has('commented.dwl.prop'), 'DWL line-comment property ref must be ignored');
  assert.ok(!refs.has('commented.block.prop'), 'DWL block-comment property ref must be ignored');
  assert.strictEqual(refs.get('active.prop')[0].line, 4, 'XML line numbers preserved after multi-line/comment masking');

  const matrix = envMatrix(proj);
  assert.deepStrictEqual(matrix.columns, ['prod', 'qa+us']);
  const activeRow = matrix.rows.find((r) => r.key === 'active.prop');
  assert.ok(activeRow.cells.every((c) => c?.own), 'env name with regex metacharacters (qa+us) must match its own file cleanly');
}
console.log('ok  B5: commented-out property references masked with exact line numbers & env regex escaped');

// ------------------------------------------------------------------ B6: Fork PR metadata & canMergePush capability
{
  const shaBase = 'a'.repeat(40);
  const shaHead = 'b'.repeat(40);
  const gh = githubHost(
    { owner: 'acme', repo: 'orders-api', rest: ['pull', '42'], url: 'https://github.com/acme/orders-api/pull/42' },
    {
      token: 'tok',
      fetch: async () => new Response(JSON.stringify({
        head: { ref: 'patch-1', sha: shaHead, label: 'contributor:patch-1', repo: { full_name: 'contributor/orders-api' } },
        base: { ref: 'main', sha: shaBase, repo: { full_name: 'acme/orders-api' } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    },
  );
  const ghPr = await gh.pullRequest();
  assert.strictEqual(ghPr.fork, true);
  assert.strictEqual(ghPr.headSha, shaHead);
  assert.strictEqual(ghPr.baseSha, shaBase);
  assert.strictEqual(ghPr.sourceLabel, 'contributor:patch-1');
  assert.strictEqual(ghPr.target, 'main');

  const gl = gitlabHost(
    { origin: 'https://gitlab.com', path: 'acme/orders-api', rest: ['merge_requests', '7'], url: 'https://gitlab.com/acme/orders-api/-/merge_requests/7' },
    {
      fetch: async () => new Response(JSON.stringify({
        source_project_id: 999,
        target_project_id: 100,
        source_branch: 'fix-timeout',
        target_branch: 'main',
        diff_refs: { head_sha: shaHead, base_sha: shaBase },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    },
  );
  const glPr = await gl.pullRequest();
  assert.strictEqual(glPr.fork, true);
  assert.strictEqual(glPr.headSha, shaHead);
  assert.strictEqual(glPr.sourceLabel, 'fork:fix-timeout');

  const bb = bitbucketHost(
    { workspace: 'acme', repo: 'orders-api', rest: ['pull-requests', '9'], url: 'https://bitbucket.org/acme/orders-api/pull-requests/9' },
    {
      fetch: async () => new Response(JSON.stringify({
        source: { branch: { name: 'feat' }, commit: { hash: shaHead }, repository: { full_name: 'ext/orders-api' } },
        destination: { branch: { name: 'main' }, commit: { hash: shaBase }, repository: { full_name: 'acme/orders-api' } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    },
  );
  const bbPr = await bb.pullRequest();
  assert.strictEqual(bbPr.fork, true);
  assert.strictEqual(bbPr.headSha, shaHead);
  assert.strictEqual(bbPr.sourceLabel, 'ext/orders-api:feat');

  // Verify gitHostAdapter preserves fork pullRequest & computes canMergePush accurately per host
  const makeStub = (key, pr) => gitHostAdapter({
    key,
    name: 'orders-api',
    pageBranch: () => '',
    pullRequest: async () => pr,
    push: async () => ({ sha: shaHead }),
    refs: async () => ({ default: 'main', branches: [{ name: 'main', sha: shaBase, date: '2026-05-01' }], tags: [] }),
    tree: async () => [{ path: 'pom.xml', id: 'p' }, { path: 'src/main/mule/a.xml', id: 'm' }],
    blob: async (id) => (id === 'p' ? '<project/>' : '<mule/>'),
    item: async () => null,
    commit: async () => ({ parents: [], changes: [] }),
    commits: async () => [],
    mergeBase: async () => shaBase,
  });
  const ghAdapter = await makeStub('github|acme/orders-api', ghPr);
  const glAdapter = await makeStub('gitlab|https://gitlab.com|acme/orders-api', glPr);
  const bbAdapter = await makeStub('bitbucket|acme/orders-api', bbPr);
  assert.ok(ghAdapter.pullRequest?.fork && ghAdapter.pullRequest.headSha === shaHead);
  assert.strictEqual(ghAdapter.canMergePush, true);
  assert.strictEqual(glAdapter.canMergePush, false);
  assert.strictEqual(bbAdapter.canMergePush, false);
}
console.log('ok  B6: fork PRs preserve headSha/baseSha/sourceLabel across hosts & GitLab/Bitbucket expose canMergePush=false');

// ------------------------------------------------------------------ Enhancement 2: API Contract Drift (RAML & OpenAPI vs APIkit)
{
  assert.ok(isRelevant('src/main/resources/api/orders.raml'));
  assert.ok(isRelevant('src/main/resources/api/openapi.yaml'));
  assert.ok(isRelevant('src/main/resources/api/openapi.json'));
  assert.ok(!isRelevant('src/main/resources/api/examples/order.json'));

  // 1. RAML 1.0 drift check (including parameter rename {orderId} vs (id) matching cleanly, unimplemented DELETE, orphaned PUT)
  const ramlProj = new Project(new Map([
    ['src/main/mule/api.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:apikit="http://www.mulesoft.org/schema/mule/mule-apikit" xmlns:http="http://www.mulesoft.org/schema/mule/http">
      <http:listener-config name="http"/>
      <apikit:config name="orders-config" api="api/orders.raml"/>
      <flow name="orders-main"><http:listener config-ref="http" path="/api/*"/><apikit:router config-ref="orders-config"/></flow>
      <flow name="get:\\console:orders-config"><logger message="console"/></flow>
      <flow name="get:\\orders:orders-config"><logger message="list"/></flow>
      <flow name="get:\\orders\\(id):orders-config"><logger message="one"/></flow>
      <flow name="put:\\orders\\(id):application\\json:orders-config"><logger message="legacy"/></flow>
    </mule>`],
    ['src/main/resources/api/orders.raml', `#%RAML 1.0
title: Orders API
resourceTypes:
  collection:
    post:
/orders:
  get:
    description: List orders
  /{orderId}:
    get:
      description: Get order (param name differs from flow's (id), should still match!)
    delete:
      description: Cancel order (unimplemented!)
`],
  ]), catalog);

  const drift = apiContractChecks(ramlProj);
  assert.strictEqual(drift.length, 2, `expected 2 drift warnings, got: ${JSON.stringify(drift)}`);
  assert.ok(drift.some((d) => d.rule === 'unimplemented-route' && d.message.includes('DELETE /orders/{orderId}')));
  assert.ok(drift.some((d) => d.rule === 'orphaned-route' && d.message.includes('PUT /orders/{id}') && d.flow === 'put:\\orders\\(id):application\\json:orders-config'));

  // 2. OpenAPI 3.0 YAML + JSON parsing, and ensuring OpenAPI YAML is NOT added to propertyFiles
  const oasYaml = `openapi: "3.0.3"
info:
  title: Payments API
  version: "1.0.0"
paths:
  /payments:
    post:
      summary: Create payment
  /payments/{paymentId}:
    get:
      summary: Fetch payment
`;
  const oasProj = new Project(new Map([
    ['src/main/mule/payments.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:apikit="http://www.mulesoft.org/schema/mule/mule-apikit">
      <apikit:config name="payments-config" api="api/payments.yaml"/>
      <flow name="post:\\payments:application\\json:payments-config"><logger/></flow>
    </mule>`],
    ['src/main/resources/api/payments.yaml', oasYaml],
  ]), catalog);
  assert.strictEqual(oasProj.propertyFiles.length, 0, 'OpenAPI YAML spec must not pollute propertyFiles');
  const allChecks = checks(oasProj);
  assert.ok(allChecks.some((c) => c.rule === 'unimplemented-route' && c.message.includes('GET /payments/{paymentId}')));

  const oasJsonSpec = parseApiSpec(JSON.stringify({
    openapi: '3.0.1',
    paths: { '/health': { get: { responses: { 200: { description: 'ok' } } } } },
  }));
  assert.strictEqual(oasJsonSpec?.routes.length, 1);
  assert.strictEqual(oasJsonSpec.routes[0].matchKey, 'GET /health');
}
console.log('ok  Enhancement 2: RAML 1.0 & OpenAPI YAML/JSON contract drift checks');

// ------------------------------------------------------------------ Enhancement 1: PR Impact Summary
{
  const baseProj = new Project(new Map([
    ['pom.xml', '<project><dependencies><dependency><groupId>org.mule.connectors</groupId><artifactId>mule-http-connector</artifactId><version>1.9.0</version></dependency></dependencies></project>'],
    ['src/main/mule/orders.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:http="http://www.mulesoft.org/schema/mule/http" xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core" xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">
      <configuration-properties file="config-\${mule.env}.yaml"/>
      <http:listener-config name="http"/>
      <flow name="get-orders">
        <http:listener config-ref="http" path="/orders" doc:id="l1"/>
        <ee:transform doc:name="MapOrders" doc:id="t1"><ee:message><ee:set-payload resource="dw/orders.dwl"/></ee:message></ee:transform>
      </flow>
    </mule>`],
    ['src/main/resources/dw/orders.dwl', '%dw 2.0\noutput application/json\n---\npayload'],
    ['src/main/resources/config-dev.yaml', 'api:\n  timeout: "5000"\n'],
    ['src/main/resources/config-prod.yaml', 'api:\n  timeout: "5000"\n'],
    ['src/test/munit/orders-suite.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:munit="http://www.mulesoft.org/schema/mule/munit">
      <munit:test name="get-orders-test"><munit:execution><flow-ref name="get-orders"/></munit:execution></munit:test>
    </mule>`],
  ]), catalog);

  const headProj = new Project(new Map([
    ['pom.xml', '<project><dependencies><dependency><groupId>org.mule.connectors</groupId><artifactId>mule-http-connector</artifactId><version>1.10.0</version></dependency></dependencies></project>'],
    ['src/main/mule/orders.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:http="http://www.mulesoft.org/schema/mule/http" xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core" xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">
      <configuration-properties file="config-\${mule.env}.yaml"/>
      <http:listener-config name="http"/>
      <flow name="get-orders">
        <http:listener config-ref="http" path="/orders" doc:id="l1"/>
        <ee:transform doc:name="MapOrders" doc:id="t1"><ee:message><ee:set-payload resource="dw/orders.dwl"/></ee:message></ee:transform>
      </flow>
      <sub-flow name="audit-helper">
        <logger doc:name="AuditLog" doc:id="u1" message="\${audit.endpoint}"/>
      </sub-flow>
    </mule>`],
    ['src/main/resources/dw/orders.dwl', '%dw 2.0\noutput application/json\n---\npayload map $'],
    ['src/main/resources/config-dev.yaml', 'api:\n  timeout: "5000"\naudit:\n  endpoint: "https://dev.audit"\n'],
    ['src/main/resources/config-prod.yaml', 'api:\n  timeout: "5000"\n'],
    ['src/test/munit/orders-suite.xml', `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:munit="http://www.mulesoft.org/schema/mule/munit">
      <munit:test name="get-orders-test"><munit:execution><flow-ref name="get-orders"/></munit:execution></munit:test>
    </mule>`],
  ]), catalog);

  const d = diffProjects(baseProj, headProj);
  const imp = impact(d);
  assert.strictEqual(imp.entries.length, 1);
  assert.strictEqual(imp.entries[0].entry.label, 'ANY /orders');
  assert.strictEqual(imp.transforms.length, 1);
  assert.strictEqual(imp.transforms[0].path, 'dw/orders.dwl');
  assert.deepStrictEqual(imp.transforms[0].flows, ['get-orders']);
  assert.strictEqual(imp.tests.covering.length, 1);
  assert.strictEqual(imp.tests.covering[0].name, 'get-orders-test');
  assert.strictEqual(imp.tests.untested.length, 1);
  assert.strictEqual(imp.tests.untested[0].label, 'AuditLog');
  assert.deepStrictEqual(imp.properties.find((p) => p.key === 'audit.endpoint')?.missing, ['prod']);
  assert.strictEqual(imp.dependencies[0].to, '1.10.0');
  assert.ok(imp.dependencies[0].line >= 1);
}
console.log('ok  Enhancement 1: PR Impact Summary aggregates endpoints, transforms, MUnit coverage/untested steps, missing env props & deps');

console.log('ALL v0.2.5 TESTS PASSED');
