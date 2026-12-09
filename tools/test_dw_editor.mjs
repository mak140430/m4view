// node tools/test_dw_editor.mjs: tests for Cursor-style DataWeave Playground completions, ghost cleaning, secret redaction, and refactoring (src/core/dw-editor.js).
import {
  extractInputSchema,
  projectDwData,
  dwSuggestFor,
  localDwGhost,
  redactSecrets,
  buildDwAiPrompt,
  buildDwRefactorPrompt,
  cleanGhostSuggestion,
  nextGhostChunk,
  nextGhostLine,
  diffLines,
} from '../src/core/dw-editor.js';

let fails = 0;
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fails++;
    console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
  }
};
const ok = (name, cond) => {
  if (!cond) {
    fails++;
    console.log(`FAIL ${name}`);
  }
};

// 1. Live sample input schema inference (JSON + XML + CSV + vars + attributes)
const schema = extractInputSchema([
  {
    name: 'payload',
    mime: 'application/json',
    text: JSON.stringify({
      'order-id': 'ORD-9',
      customer: { firstName: 'Ada', email: 'ada@example.com' },
      items: [{ sku: 'SKU-1', qty: 2, unitPrice: 19.5 }],
    }),
  },
  {
    name: 'vars.xmlDoc',
    mime: 'application/xml',
    text: '<?xml version="1.0"?><invoice id="INV-1" currency="EUR"><buyer><company>Acme</company></buyer></invoice>',
  },
  {
    name: 'vars.rows',
    mime: 'text/csv',
    text: 'emp_id,department,"hire_date"\n101,Engineering,2026-01-15',
  },
]);

const mockProject = {
  propertyFiles: [
    {
      path: 'src/main/resources/config-dev.yaml',
      values: {
        'orders.host': { value: 'api.orders.internal' },
        'orders.port': { value: '8443' },
        'db.password': { value: '![encryptedBlob==]' },
      },
    },
  ],
  flows: new Map([['create-order-flow', {}], ['lookup-tax-subflow', {}]]),
  dwl: new Map([
    ['modules/OrderUtils.dwl', { path: 'modules/OrderUtils.dwl', code: '%dw 2.0\nfun formatMoney(amount, ccy) = ccy ++ " " ++ (amount as String)\nvar TAX_RATE = 0.20\n' }],
  ]),
  secrets: new Map([['dev', new Map([['db.password', 'SuperSecretProdPwd!99']])]]),
};

const data = { ...projectDwData(mockProject), schema };
const labels = (r) => r?.items.map((i) => i.label) || null;

// JSON dot-path & hyphenated selector completions
eq('json root fields', labels(dwSuggestFor('%dw 2.0\n---\npayload.', data)), ['order-id', 'customer', 'items']);
eq('hyphenated json field quotes selector', dwSuggestFor('%dw 2.0\n---\npayload.ord', data)?.items[0]?.insert, '"order-id"');
eq('nested json object fields', labels(dwSuggestFor('%dw 2.0\n---\npayload.customer.', data)), ['firstName', 'email']);
eq('json array element fields via [0]', labels(dwSuggestFor('%dw 2.0\n---\npayload.items[0].', data)), ['sku', 'qty', 'unitPrice']);
eq('json array element fields via direct dot (prefix first, substring second)', labels(dwSuggestFor('%dw 2.0\n---\npayload.items.u', data)), ['unitPrice', 'sku']);

// Lambda item parameter & implicit $ inference
eq('named lambda ((item, idx) -> item.)', labels(dwSuggestFor('%dw 2.0\n---\npayload.items map ((item, idx) -> {\n  code: item.', data)), ['sku', 'qty', 'unitPrice']);
eq('single-arg lambda (x) -> x.', labels(dwSuggestFor('%dw 2.0\n---\npayload.items filter (x) -> x.q', data)), ['qty']);
eq('implicit $ lambda map { sku: $. }', labels(dwSuggestFor('%dw 2.0\n---\npayload.items map {\n  code: $.', data)), ['sku', 'qty', 'unitPrice']);

// Local var alias resolution
const withVar = '%dw 2.0\nvar cust = payload.customer\n---\ncust.';
eq('local var alias dot completion', labels(dwSuggestFor(withVar, data, { fullText: withVar })), ['firstName', 'email']);

// XML & CSV vars completion
eq('vars names', labels(dwSuggestFor('%dw 2.0\n---\nvars.', data)), ['xmlDoc', 'rows']);
eq('xml attributes and child tags', labels(dwSuggestFor('%dw 2.0\n---\nvars.xmlDoc.invoice.', data)), ['@id', '@currency', 'buyer']);
eq('xml nested tag', labels(dwSuggestFor('%dw 2.0\n---\nvars.xmlDoc.invoice.buyer.', data)), ['company']);
eq('csv column headers', labels(dwSuggestFor('%dw 2.0\n---\nvars.rows map $.', data)), ['emp_id', 'department', 'hire_date']);
ok('default HTTP attributes available', labels(dwSuggestFor('%dw 2.0\n---\nattributes.', data)).includes('queryParams'));

// Project properties p('...'), Mule::p("..."), and lookup('...')
const propHit = dwSuggestFor("%dw 2.0\n---\np('orders.", data);
eq('p() property keys', labels(propHit), ['orders.host', 'orders.port']);
eq('p() auto-closes quote and paren', propHit.items[0].insert, "orders.host')");
eq('p() does not double-close existing quote+paren', dwSuggestFor("%dw 2.0\n---\np('orders.h", data, { after: "')" }).items[0].insert, 'orders.host');
ok('secure:: property key offered by name', labels(dwSuggestFor('%dw 2.0\n---\nMule::p("secure::', data)).includes('secure::db.password'));
eq('lookup() flow names', labels(dwSuggestFor("%dw 2.0\n---\nlookup('lookup-", data, { after: "', payload)" })), ['lookup-tax-subflow']);

// Header directives & module imports
eq('header output mime', labels(dwSuggestFor('%dw 2.0\noutput application/j', data)), ['application/json', 'application/java']);
ok('header import project .dwl first', labels(dwSuggestFor('%dw 2.0\nimport * from ', data))[0] === 'modules::OrderUtils');
eq('Module::function completion', labels(dwSuggestFor('%dw 2.0\nimport modules::OrderUtils\n---\nOrderUtils::', data)), ['formatMoney', 'TAX_RATE']);
const impFull = '%dw 2.0\nimport * from modules::OrderUtils\n---\nformatM';
eq('imported wildcard function completion', dwSuggestFor(impFull, data, { fullText: impFull })?.items[0]?.insert, 'formatMoney(|)');

// Comment & string safety
eq('suppressed inside line comment', dwSuggestFor('%dw 2.0\n---\n// payload.', data), null);
eq('suppressed inside block comment', dwSuggestFor('%dw 2.0\n---\n/* payload.', data), null);
eq('url with // inside string does not poison next line', labels(dwSuggestFor('%dw 2.0\n---\n{\n  url: "https://api.example.com",\n  mail: payload.customer.em', data)), ['email']);

// 2. Secret redaction in AI prompts
const secretInputs = [{ name: 'payload', mime: 'application/json', text: '{"token":"SuperSecretProdPwd!99","user":"Ada"}' }];
const aiPrompt = buildDwAiPrompt({
  before: '%dw 2.0\n// SuperSecretProdPwd!99\n---\n{\n  ',
  after: '\n}',
  inputs: secretInputs,
  recentBefore: 'old SuperSecretProdPwd!99 snapshot',
  lastError: 'Failed near SuperSecretProdPwd!99',
  project: mockProject,
});
ok('AI Tab prompt redacts every decrypted secret occurrence', !aiPrompt.includes('SuperSecretProdPwd!99') && aiPrompt.includes('[REDACTED]'));
ok('AI Tab prompt includes refactor snapshot and DW error', aiPrompt.includes('PREVIOUS SCRIPT SNAPSHOT') && aiPrompt.includes('CURRENT DATAWEAVE ERROR'));

const refPrompt = buildDwRefactorPrompt({
  script: '%dw 2.0\n---\n{ secret: "SuperSecretProdPwd!99" }',
  from: 12,
  to: 47,
  instruction: 'Mask SuperSecretProdPwd!99 safely',
  inputs: secretInputs,
  project: mockProject,
});
ok('Refactor prompt redacts decrypted secrets', !refPrompt.includes('SuperSecretProdPwd!99') && refPrompt.includes('[REDACTED]'));

// 3. Ghost cleaning & prefix/suffix overlap stripping
eq('strips markdown fences and closing brace overlap',
  cleanGhostSuggestion('```dw\n  id: payload."order-id",\n  buyer: payload.customer.firstName\n}\n```', '{\n  ', '\n}'),
  'id: payload."order-id",\n  buyer: payload.customer.firstName');
eq('strips echoed partial line prefix',
  cleanGhostSuggestion('customer.email default ""', '  email: payload.customer.', ',\n}'),
  'email default ""');
eq('rejects conversational prose reply',
  cleanGhostSuggestion('Sure, here is the DataWeave mapping you requested:', '{\n  ', '\n}'),
  '');

// 4. Word-by-word and line-by-line partial accept stepping
const multiGhost = 'id: payload.id,\n  total: sum(payload.items.qty)';
let rem = multiGhost;
let acc = '';
let guard = 0;
while (rem && guard++ < 30) {
  const c = nextGhostChunk(rem);
  acc += c;
  rem = rem.slice(c.length);
}
eq('word-by-word partial accept reconstructs exact ghost', acc, multiGhost);
eq('line-by-line partial accept takes first line cleanly', nextGhostLine(multiGhost), 'id: payload.id,');
eq('line-by-line partial accept takes newline+second line next', nextGhostLine(multiGhost.slice('id: payload.id,'.length)), '\n  total: sum(payload.items.qty)');

// 5. Inline refactor diff preview
const d = diffLines('{\n  firstName: payload.first\n}', '{\n  first_name: payload.first default ""\n}');
eq('diffLines shows ctx, del, add, ctx', d.map((r) => r.kind), ['ctx', 'del', 'add', 'ctx']);

// 6. Instant 0 ms local ghost completions (map, filter, groupBy, output, default, match)
const primSchema = extractInputSchema([{ name: 'payload', mime: 'application/json', text: '{"name":"Ada","items":[1,2,3]}' }]);
const sPrim = '{\n  items: payload.items map \n}';
eq('0ms ghost: primitive array map', localDwGhost(sPrim, sPrim.indexOf('map ') + 4, { schema: primSchema }), '((item, index) -> item)');
const objSchema = extractInputSchema([{ name: 'payload', mime: 'application/json', text: '{"items":[{"id":1,"name":"A"}]}' }]);
const sObj = '{\n  items: payload.items map \n}';
ok('0ms ghost: object array map expands live schema fields', localDwGhost(sObj, sObj.indexOf('map ') + 4, { schema: objSchema }).includes('id: item.id') && localDwGhost(sObj, sObj.indexOf('map ') + 4, { schema: objSchema }).includes('name: item.name'));
eq('0ms ghost: filter uses first field', localDwGhost('payload.items filter ', 21, { schema: objSchema }), '((item) -> item.id != null)');
eq('0ms ghost: output directive', localDwGhost('output ', 7, {}), 'application/json');
eq('0ms ghost: default fallback', localDwGhost('payload.name default ', 21, {}), '""');
const sBlankObj = '%dw 2.0\noutput application/json\n---\n{\n  items: payload.items,\n  \n}';
eq('0ms ghost: blank line inside object suggests unmapped payload field', localDwGhost(sBlankObj, sBlankObj.lastIndexOf('\n'), { schema: primSchema }), 'name: payload.name');

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exitCode = fails ? 1 : 0;
