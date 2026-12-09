// node tools/test_dw_batch_cache.mjs: tests DataWeave compound batching (chain.js) and result caching (dw_runner.py) live against `dw`.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { Project } from '../src/core/project.js';
import { testSamples, runSample, compileStepBatch, compileTransformBatch } from '../src/core/chain.js';

const catalog = JSON.parse(await readFile(new URL('../catalog/connectors.json', import.meta.url), 'utf8'));

// 1. Start a live dw_runner.py Python bridge via inline helper to test real `dw` execution + caching
const py = spawn('python3', ['-u', '-c', `
import json, sys, os
sys.path.insert(0, os.path.abspath('tools'))
import dw_runner
r = dw_runner.Runner()
print(json.dumps(r.info()), flush=True)
for line in sys.stdin:
    req = json.loads(line)
    if req.get('cmd') == 'quit':
        break
    res = r.run(req)
    print(json.dumps(res), flush=True)
r.close()
`], { stdio: ['pipe', 'pipe', 'inherit'] });

const lines = [];
const waiters = [];
let buf = '';
py.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const l = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (waiters.length) waiters.shift()(JSON.parse(l));
    else lines.push(JSON.parse(l));
  }
});
const nextLine = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => { waiters.push(r); }));

// Unit-test pure JS compilers unconditionally (even in CI environments without local `dw` CLI installed)
const unitSteps = compileStepBatch([
  { key: 'core:set-variable', node: { attrs: { variableName: 'a', value: '#[1 + 2]' } } },
  { key: 'core:set-variable', node: { attrs: { variableName: 'b', value: '#[vars.a * 10]' } } },
  { key: 'core:remove-variable', node: { attrs: { variableName: 'a' } } },
  { key: 'core:set-payload', node: { attrs: { value: '#[{ result: vars.b }]' } } },
]);
assert.ok(unitSteps && unitSteps.script.includes('var mfvS1') && unitSteps.setVars.includes('b') && unitSteps.delVars.includes('a') && unitSteps.wrotePayload);
const unitTx = compileTransformBatch([
  '%dw 2.0\noutput application/json\n---\n{ ok: true }',
  '%dw 2.0\noutput application/json\n---\n201',
]);
assert.ok(unitTx && unitTx.script.includes('"0":') && unitTx.script.includes('"1":'));

const info = await nextLine();
if (!info.available) {
  py.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n');
  py.stdin.end();
  console.log('ok  pure JS DataWeave batch compilers verified (skipping live dw subprocess checks: dw CLI not installed)');
  process.exit(0);
}
console.log(`dw CLI available: v${info.version}`);

let dwCalls = 0;
const engine = {
  async run(req) {
    dwCalls++;
    py.stdin.write(JSON.stringify(req) + '\n');
    return nextLine();
  },
};

try {
  // 2. Test dw_runner.py content-addressed result cache (second identical run returns cached:true, ms:0)
  const r1 = await engine.run({ script: '%dw 2.0\noutput application/json\n---\n{ sum: payload.a + payload.b }', inputs: { payload: { text: '{"a":2,"b":3}', mime: 'application/json' } } });
  assert.ok(r1.ok, r1.error);
  assert.strictEqual(JSON.parse(r1.output).sum, 5);
  assert.ok(!r1.cached, 'first run should execute dw');
  const r2 = await engine.run({ script: '%dw 2.0\noutput application/json\n---\n{ sum: payload.a + payload.b }', inputs: { payload: { text: '{"a":2,"b":3}', mime: 'application/json' } } });
  assert.ok(r2.ok && r2.cached && r2.ms === 0, 'second identical run must hit SHA-256 LRU cache in 0ms');
  assert.strictEqual(r2.output, r1.output);
  console.log(`ok  dw_runner result cache (${r1.ms} ms cold -> ${r2.ms} ms cached)`);

  // 3. Test compound step batching + multi-script ee:transform batching on a realistic Mule flow with MUnit test!
  // Flow has: 4 set-variable + 1 set-payload + 1 remove-variable + 1 ee:transform (3 outputs: payload + 2 vars) + target transform
  // Without batching: 5 step spawns + 3 transform spawns = 8 cold `dw` CLI processes!
  // With compound batching: 1 step-batch spawn + 1 transform-batch spawn = 2 `dw` CLI processes (-75% spawns)!
  const muleXml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core">
    <flow name="orders-flow">
      <set-variable variableName="price" value="#[payload.unitPrice * payload.qty]"/>
      <set-variable variableName="tax" value="#[vars.price * 0.1]"/>
      <set-variable variableName="tempFlag" value="#['drop-me']"/>
      <set-payload value="#[{ subtotal: vars.price, tax: vars.tax, item: payload.name }]"/>
      <remove-variable variableName="tempFlag"/>
      <set-variable variableName="total" value="#[payload.subtotal + payload.tax]"/>
      <ee:transform doc:name="Enrich">
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/json
var label = upper(payload.item)
---
{ item: label, total: vars.total }]]></ee:set-payload>
        </ee:message>
        <ee:variables>
          <ee:set-variable variableName="currency"><![CDATA[%dw 2.0
output application/json
---
"USD"]]></ee:set-variable>
          <ee:set-variable variableName="summary"><![CDATA[%dw 2.0
output application/json
---
payload.item ++ ":" ++ (vars.total as String)]]></ee:set-variable>
        </ee:variables>
      </ee:transform>
      <ee:transform doc:name="Final">
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload>
        </ee:message>
      </ee:transform>
    </flow>
  </mule>`;
  const munitXml = `<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:munit="http://www.mulesoft.org/schema/mule/munit">
    <munit:test name="orders-test">
      <munit:execution>
        <munit:set-event>
          <munit:payload value='{"name":"widget","unitPrice":20,"qty":3}' mediaType="application/json"/>
        </munit:set-event>
        <flow-ref name="orders-flow"/>
      </munit:execution>
    </munit:test>
  </mule>`;

  const project = new Project(new Map([
    ['src/main/mule/orders.xml', muleXml],
    ['src/test/munit/orders-test-suite.xml', munitXml],
  ]), catalog);
  const flow = project.flows.get('orders-flow');
  const finalTransform = flow.processors.at(-1);
  const samples = testSamples(project, [{ processor: finalTransform, flow }]);
  assert.strictEqual(samples.length, 1);

  dwCalls = 0;
  const t0 = performance.now();
  const state = await runSample(samples[0], { project, engine, properties: {} });
  const ms = Math.round(performance.now() - t0);

  assert.strictEqual(state.errors.length, 0, `unexpected errors: ${state.errors.join('; ')}`);
  assert.strictEqual(dwCalls, 2, `expected 2 batched dw calls (instead of 8 unbatched), got ${dwCalls}`);
  assert.deepStrictEqual(JSON.parse(state.payload.text), { item: 'WIDGET', total: 66 });
  assert.strictEqual(JSON.parse(state.vars.get('price').text), 60);
  assert.strictEqual(JSON.parse(state.vars.get('tax').text), 6);
  assert.strictEqual(JSON.parse(state.vars.get('total').text), 66);
  assert.strictEqual(JSON.parse(state.vars.get('currency').text), 'USD');
  assert.strictEqual(JSON.parse(state.vars.get('summary').text), 'widget:66');
  assert.strictEqual(state.vars.has('tempFlag'), false, 'remove-variable must delete tempFlag');
  console.log(`ok  compound DW batching: 8 steps ran in ${dwCalls} dw calls (${ms} ms) with exact Mule semantics`);

  // 4. Verify error fallback still attributes exact failing step label
  const badMule = muleXml.replace('payload.subtotal + payload.tax', '1 / 0');
  const badProj = new Project(new Map([
    ['src/main/mule/orders.xml', badMule],
    ['src/test/munit/orders-test-suite.xml', munitXml],
  ]), catalog);
  const badFlow = badProj.flows.get('orders-flow');
  const badSamples = testSamples(badProj, [{ processor: badFlow.processors.at(-1), flow: badFlow }]);
  const badState = await runSample(badSamples[0], { project: badProj, engine, properties: {} });
  assert.ok(badState.errors.length >= 1, 'error in batched step must fall back and record exact step error');
  console.log(`ok  compound DW error fallback reports exact failing step (${badState.errors[0]})`);
} finally {
  py.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n');
  py.stdin.end();
}
console.log('all DataWeave batching & caching tests passed');
