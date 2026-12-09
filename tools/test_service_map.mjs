// node tools/test_service_map.mjs: the owner's apps as one system (src/core/service-map.js), on three small apps.
import { readFile } from 'node:fs/promises';
import { uniqueRepoNames } from '../src/adapters/git-host.js';
import { loadProject } from '../src/core/project.js';
import { surfaceOf, buildServiceMap, scenarioFrom, connectedScenario, flowsReached, describeMap, mermaidOf, pathPattern, pathMatch } from '../src/core/service-map.js';
import { repairMermaid } from '../src/core/diagram.js';
import { wantsCrossRepoContext } from '../src/core/ask.js';

let fails = 0;
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); }
};
const catalog = JSON.parse(await readFile(new URL('../catalog/connectors.json', import.meta.url), 'utf8'));
const NS = 'xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:http="http://www.mulesoft.org/schema/mule/http" xmlns:apikit="http://www.mulesoft.org/schema/mule/mule-apikit" xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"';
const app = (files) => loadProject({ list: async () => Object.keys(files), read: async (p) => files[p] }, catalog);

// orders-papi: an API (APIkit) that calls customers-sapi by host property and pricing by an expression path
const orders = await app({
  'pom.xml': '<project><artifactId>orders-papi</artifactId></project>',
  'src/main/resources/config-dev.yaml': 'customers:\n  host: "customers-sapi-dev.cloudhub.io"\n  basePath: "/api"\npricing:\n  host: "pricing.internal"\nerp:\n  host: "erp.acme.example"\n',
  'src/main/mule/main.xml': `<mule ${NS}>
  <http:listener-config name="listener"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
  <apikit:config name="orders-api-config" api="orders.raml"/>
  <http:request-config name="customers" basePath="\${customers.basePath}"><http:request-connection host="\${customers.host}" port="443" protocol="HTTPS"/></http:request-config>
  <http:request-config name="pricingConfig"><http:request-connection host="\${pricing.host}"/></http:request-config>
  <http:request-config name="erpConfig"><http:request-connection host="\${erp.host}"/></http:request-config>
  <flow name="orders-main"><http:listener config-ref="listener" path="/api/*"/><apikit:router config-ref="orders-api-config"/></flow>
  <flow name="post:\\orders:application\\json:orders-api-config"><flow-ref name="create-order"/></flow>
  <sub-flow name="create-order">
    <http:request config-ref="customers" method="GET" path="/customers/{id}" doc:name="Get customer"/>
    <http:request config-ref="pricingConfig" method="POST" path="#['/prices/' ++ vars.sku ++ '/quote']" doc:name="Quote"/>
    <http:request config-ref="erpConfig" method="POST" path="/orders" doc:name="ERP order"/>
  </sub-flow>
  <flow name="get:\\orders\\(id):orders-api-config"><logger message="x"/></flow>
</mule>`,
});
// customers-sapi: a plain listener per resource
const customers = await app({
  'src/main/mule/api.xml': `<mule ${NS}>
  <http:listener-config name="l" basePath="/api"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
  <flow name="get-customer"><http:listener config-ref="l" path="/customers/{customerId}" allowedMethods="GET"/><logger message="c"/></flow>
</mule>`,
});
// pricing-sapi: nothing names it in the host, but it alone has the route
const pricing = await app({
  'src/main/mule/api.xml': `<mule ${NS}>
  <http:listener-config name="l"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
  <flow name="quote"><http:listener config-ref="l" path="/prices/{sku}/quote" allowedMethods="POST"/><logger message="p"/></flow>
</mule>`,
});

eq('pattern: params', pathPattern('/customers/{id}'), '/customers/{}');
eq('pattern: expression', pathPattern("#['/prices/' ++ vars.sku ++ '/quote']"), '/prices/{}/quote');
eq('pattern: listener wildcard', pathPattern('/api/*'), '/api/*');
eq('match: parameter', pathMatch('/customers/{}', '/customers/{}'), 2);
eq('match: value into parameter', pathMatch('/customers/42', '/customers/{}'), 1);
eq('match: computed into literal', pathMatch('/prices/{}', '/prices/list'), 1);
eq('match: tail is not a parameter', pathMatch('/customers/{}', '/customers'), 0);
eq('match: tail', pathMatch('/api/orders/1', '/api/*'), 1);
eq('match: no', pathMatch('/orders', '/customers/*'), 0);

const s = [surfaceOf('orders-papi', orders, 'dev'), surfaceOf('customers-sapi', customers, 'dev'), surfaceOf('pricing-sapi', pricing, 'dev')];
eq('routes: APIkit resources, not /api/*', s[0].routes.map((r) => `${r.method} ${r.path}`).sort(), ['GET /api/orders/{id}', 'POST /api/orders']);
eq('calls: resolved', s[0].calls.map((c) => `${c.method} ${c.pattern} @${c.host}`).sort(), ['GET /api/customers/{} @customers-sapi-dev.cloudhub.io', 'POST /orders @erp.acme.example', 'POST /prices/{}/quote @pricing.internal']);
eq('calls: where', s[0].calls.map((c) => `${c.file}:${c.line > 0}`)[0], 'src/main/mule/main.xml:true');
const map = buildServiceMap(s);
eq('edges', map.edges.map((e) => `${e.from.name} -> ${e.to.name} ${e.route.path}${e.sure ? '' : ' ?'}`), ['orders-papi -> customers-sapi /api/customers/{customerId}', 'orders-papi -> pricing-sapi /prices/{sku}/quote']);
eq('outside', map.outside.map((o) => o.host), ['erp.acme.example']);
const projects = { 'orders-papi': orders, 'customers-sapi': customers, 'pricing-sapi': pricing };
const sc = scenarioFrom(map, s[0], s[0].routes.find((r) => r.method === 'POST'), (a, f) => flowsReached(projects[a.name], f));
eq('scenario: POST /orders', [sc.edges.length, sc.outside.length], [2, 1]);
const none = scenarioFrom(map, s[0], s[0].routes.find((r) => r.method === 'GET'), (a, f) => flowsReached(projects[a.name], f));
eq('scenario: GET /orders/{id} calls nothing', [none.edges.length, none.outside.length], [0, 0]);
const mm = mermaidOf(sc);
eq('mermaid', mm.split('\n')[0], 'flowchart LR');
eq('mermaid edges', mm.split('\n').filter((l) => l.includes('->')).length, 3);

// review fixes
eq('expression path: computed end kept', pathPattern("#['/prices/' ++ vars.sku]"), '/prices/{}');
eq('expression path: computed start kept', pathPattern("#[vars.base ++ '/quote']"), '/{}/quote');
{
  const m = mermaidOf({ edges: Array.from({ length: 600 }, () => ({ from: { name: 'a-app' }, to: { name: 'b-app' }, call: { method: 'GET' }, route: { method: 'GET', path: '/x' }, sure: true })), outside: [] });
  eq('600 same calls: one arrow', m.split('\n').filter((l) => l.includes('-->')).length, 1);
  eq('counted', m.includes('×600'), true);
  const c = mermaidOf({ edges: [], outside: [{ from: { name: 'ext-orders' }, host: 'orders', calls: [{ method: 'GET', path: '/' }] }] });
  eq('app ext-orders and host orders: two boxes', c.split('\n').filter((l) => /^\s+n\d+[\[(]/.test(l)).length, 2);
}

{
  const l = uniqueRepoNames([{ name: 'orders-api', id: 'A/orders-api', self: true }, { name: 'orders-api', id: 'B/orders-api' }, { name: 'x', id: 'A/x' }]);
  eq('same name in two projects: the other named by its id', l.map((r) => r.name), ['orders-api', 'B/orders-api', 'x']);
}

// ------------------------------------------------------------------ corpus-agnostic enterprise matching (zero hardcoded prefixes)
{
  const FULL_NS = `${NS} xmlns:sb="http://www.mulesoft.org/schema/mule/azure-service-bus-messaging" xmlns:db="http://www.mulesoft.org/schema/mule/db"`;

  // 1. Upstream portal EAPI calling billing PAPI via reverse-proxy ingress prefix (/gateway/billing/api/invoices)
  const portalEapi = await app({
    'pom.xml': '<project><artifactId>zeta-portal-eapi</artifactId></project>',
    'src/main/resources/env/cfg.prod.yaml': 'gateway:\n  host: "dlb.internal.corp"\n',
    'src/main/mule/experience-routes.xml': `<mule ${FULL_NS}>
      <http:listener-config name="el"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
      <http:request-config name="BillingPapiHttp" basePath="/gateway/billing/api"><http:request-connection host="\${gateway.host}"/></http:request-config>
      <flow name="portal-submit-invoice">
        <http:listener config-ref="el" path="/portal/invoices" allowedMethods="POST"/>
        <http:request config-ref="BillingPapiHttp" method="POST" path="/invoices"/>
      </flow>
    </mule>`,
  });

  // 2. Middle billing PAPI: local.yaml uses localhost while dev.yaml has real hostname; properties omit org prefix `zeta-`;
  //    calls ledger-v2-sapi (disambiguated from ledger-v1-sapi), calls archive-blob-sapi with dynamic path, and publishes Service Bus event
  const billingPapi = await app({
    'pom.xml': '<project><parent><artifactId>corp-parent</artifactId></parent><artifactId>zeta-billing-papi</artifactId></project>',
    'src/main/resources/settings/app-local.yaml': 'ledger:\n  v2:\n    sapi:\n      host: "localhost"\narchive:\n  blob:\n    host: "localhost"\nbus:\n  topic: "billing.invoice.posted"\n',
    'src/main/resources/settings/app-dev.yaml': 'ledger:\n  v2:\n    sapi:\n      host: "dlb.internal.corp"\narchive:\n  blob:\n    host: "archive-blob-sapi.internal"\nbus:\n  topic: "billing.invoice.posted"\n',
    'src/main/mule/billing-orchestration.xml': `<mule ${FULL_NS}>
      <http:listener-config name="bl" basePath="/api"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
      <http:request-config name="Ledger_V2_SAPI_Config" basePath="/v2/ledger/api"><http:request-connection host="\${ledger.v2.sapi.host}"/></http:request-config>
      <http:request-config name="ArchiveBlobSapiConfig"><http:request-connection host="\${archive.blob.host}"/></http:request-config>
      <sb:config name="ServiceBus_Cfg"/>
      <flow name="create-invoice-flow">
        <http:listener config-ref="bl" path="/invoices" allowedMethods="POST"/>
        <http:request config-ref="Ledger_V2_SAPI_Config" method="POST" path="/postings"/>
        <http:request config-ref="ArchiveBlobSapiConfig" method="PUT" path="#[vars.dynamicArchivePath]"/>
        <sb:publish config-ref="ServiceBus_Cfg" destinationName="ignored" topicName="\${bus.topic}"/>
      </flow>
    </mule>`,
  });

  // 3. Sibling v1 ledger SAPI (must NOT match v2 call!)
  const ledgerV1Sapi = await app({
    'pom.xml': '<project><artifactId>zeta-ledger-v1-sapi</artifactId></project>',
    'src/main/mule/impl.xml': `<mule ${FULL_NS}>
      <http:listener-config name="l1" basePath="/api"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
      <flow name="post-v1"><http:listener config-ref="l1" path="/postings" allowedMethods="POST"/><logger/></flow>
    </mule>`,
  });

  // 4. Target v2 ledger SAPI -> talks to external HANA database
  const ledgerV2Sapi = await app({
    'pom.xml': '<project><artifactId>zeta-ledger-v2-sapi</artifactId></project>',
    'src/main/resources/db-local.yaml': 'hana:\n  host: "hana-prod.erp.internal"\n',
    'src/main/mule/ledger-core.xml': `<mule ${FULL_NS}>
      <http:listener-config name="l2" basePath="/api"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
      <db:config name="HANA_DB"><db:generic-connection url="jdbc:sap://\${hana.host}:30015"/></db:config>
      <flow name="post-v2">
        <http:listener config-ref="l2" path="/postings" allowedMethods="POST"/>
        <db:insert config-ref="HANA_DB" doc:name="Insert journal"/>
      </flow>
    </mule>`,
  });

  // 5. Archive Blob SAPI (only wildcard listener /api/* in XML, called via dynamic #[...] path)
  const archiveBlobSapi = await app({
    'pom.xml': '<project><artifactId>zeta-archive-blob-sapi</artifactId></project>',
    'src/main/mule/router.xml': `<mule ${FULL_NS}>
      <http:listener-config name="al"><http:listener-connection host="0.0.0.0" port="8081"/></http:listener-config>
      <apikit:config name="api-cfg" api="external.raml"/>
      <flow name="api-main"><http:listener config-ref="al" path="/api/*"/><apikit:router config-ref="api-cfg"/></flow>
    </mule>`,
  });

  // 6. Async subscriber repo consuming Service Bus topic `billing.invoice.posted`
  const notifyWorker = await app({
    'pom.xml': '<project><artifactId>zeta-notify-worker</artifactId></project>',
    'src/main/resources/local.properties': 'bus.topic=billing.invoice.posted\n',
    'src/main/mule/listener.xml': `<mule ${FULL_NS}>
      <sb:config name="SB_Sub"/>
      <flow name="on-invoice-posted">
        <sb:message-listener config-ref="SB_Sub" topicName="\${bus.topic}"/>
        <logger message="notified"/>
      </flow>
    </mule>`,
  });

  const corpProjects = {
    'zeta-portal-eapi': portalEapi,
    'zeta-billing-papi': billingPapi,
    'zeta-ledger-v1-sapi': ledgerV1Sapi,
    'zeta-ledger-v2-sapi': ledgerV2Sapi,
    'zeta-archive-blob-sapi': archiveBlobSapi,
    'zeta-notify-worker': notifyWorker,
  };
  // Deliberately evaluate under `local` env where hosts are "localhost", testing corpus-derived kernel tokens + cross-env hints + gateway prefixes!
  const corpSurfaces = Object.entries(corpProjects).map(([n, p]) => surfaceOf(n, p, 'local'));
  const corpMap = buildServiceMap(corpSurfaces);
  const edgePairs = corpMap.edges.map((e) => `${e.from.name} -[${e.kind}]-> ${e.to.name}`).sort();
  eq('corpus-agnostic cross-repo HTTP + async broker matching', edgePairs, [
    'zeta-billing-papi -[channel]-> zeta-notify-worker',
    'zeta-billing-papi -[http]-> zeta-archive-blob-sapi',
    'zeta-billing-papi -[http]-> zeta-ledger-v2-sapi',
    'zeta-portal-eapi -[http]-> zeta-billing-papi',
  ]);

  // Multi-hop connectedScenario centered on middle `zeta-billing-papi` finds upstream EAPI + downstream SAPIs + async worker + HANA DB backend!
  const billingSurf = corpSurfaces.find((x) => x.name === 'zeta-billing-papi');
  const fullSc = connectedScenario(corpMap, billingSurf, null, (a, f) => flowsReached(corpProjects[a.name], f));
  eq('connectedScenario includes upstream EAPI + 3 downstream repos', fullSc.edges.length, 4);
  eq('connectedScenario traces through SAPI to external HANA DB', fullSc.outside.map((o) => `${o.from.name} -> ${o.host}`), [
    'zeta-ledger-v2-sapi -> db: jdbc:sap://hana-prod.erp.internal:30015',
  ]);
  const desc = describeMap({ ...fullSc, apps: corpSurfaces });
  eq('describeMap separates repos from external backends',
    [desc.includes('Repositories inspected (6)'), desc.includes('[REPO -> REPO via HTTP]'), desc.includes('[REPO -> REPO via service-bus: billing.invoice.posted]'), desc.includes('[REPO -> EXTERNAL]')],
    [true, true, true, true]);
  const corpMermaid = mermaidOf(fullSc);
  eq('mermaidOf draws thick ==> arrow for async channel', corpMermaid.includes('==>'), true);
}

// ------------------------------------------------------------------ Mermaid self-healing & Ask intent detection
{
  const brokenFlow = [
    'flowchart LR',
    '  subgraph Org / Integration Layer (Prod)',
    '    A[/api/v1/invoices] -->|POST /postings/{id} (201)| B[Ledger SAPI (SAP/HANA)]',
    '    B -.-> C(SAP/HANA: 30015)',
    '  end',
  ].join('\n');
  const healed = repairMermaid(brokenFlow);
  eq('repairMermaid quotes subgraph title with slashes/parens', healed.includes('subgraph sg_1 ["Org / Integration Layer (Prod)"]'), true);
  eq('repairMermaid quotes /api/... node shape', healed.includes('A["/api/v1/invoices"]'), true);
  eq('repairMermaid quotes pipe label with parens/braces', healed.includes('-->|"POST /postings/{id} (201)"|'), true);
  eq('repairMermaid quotes node labels with parens/slashes/colons',
    healed.includes('B["Ledger SAPI (SAP/HANA)"]') && healed.includes('C("SAP/HANA: 30015")'), true);

  const brokenSeq = 'sequenceDiagram\n  participant S as Ledger SAPI (SAP/HANA)\n  P->>S: POST /postings; retry=3';
  const healedSeq = repairMermaid(brokenSeq);
  eq('repairMermaid fixes sequenceDiagram alias & semicolons',
    healedSeq.includes('participant S as "Ledger SAPI (SAP/HANA)"') && healedSeq.includes('POST /postings, retry=3'), true);

  eq('wantsCrossRepoContext detects cross-repo & diagram questions', [
    wantsCrossRepoContext('Draw a diagram of which repos talk to each other'),
    wantsCrossRepoContext('Who calls this API upstream and what downstream services does it call?'),
    wantsCrossRepoContext('Show an end-to-end Mermaid sequence diagram across apps'),
    wantsCrossRepoContext('Explain what this DataWeave transform does'),
    wantsCrossRepoContext('Add an on-error-propagate handler to this flow'),
  ], [true, true, true, false, false]);
}

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exitCode = fails ? 1 : 0;
