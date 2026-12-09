// node tools/test_schemas.mjs: validates catalog/schemas.json & schema-driven XML autocomplete.
import fs from 'node:fs';
import { suggestFor } from '../src/core/xml-editor.js';

let fails = 0;
const ok = (name, cond) => { if (!cond) { fails++; console.log(`FAIL ${name}`); } };
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fails++;
    console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
  }
};

const raw = JSON.parse(fs.readFileSync(new URL('../catalog/schemas.json', import.meta.url), 'utf8'));
const els = raw.elements || {};
ok('catalog has >= 500 element schemas', Object.keys(els).length >= 500);

// Core XSD checks
ok('core:logger has level enum', els['core:logger']?.attrs?.level?.enum?.includes('DEBUG'));
ok('core:set-variable requires variableName & value', els['core:set-variable']?.attrs?.variableName?.req && els['core:set-variable']?.attrs?.value?.req);
ok('core:foreach has collection & batchSize int', els['core:foreach']?.attrs?.collection && els['core:foreach']?.attrs?.batchSize?.type === 'int');
ok('batch:job requires jobName & has schedulingStrategy enum', els['batch:job']?.attrs?.jobName?.req && els['batch:job']?.attrs?.schedulingStrategy?.enum?.includes('ROUND_ROBIN'));

// Bytecode + Extension-descriptions connector checks
ok('http:request requires config-ref & has sendBodyMode enum', els['http:request']?.attrs?.['config-ref']?.req && els['http:request']?.attrs?.sendBodyMode?.enum?.includes('ALWAYS'));
ok('http:request followRedirects is bool and optional (ConfigOverride)', els['http:request']?.attrs?.followRedirects?.type === 'bool' && !els['http:request']?.attrs?.followRedirects?.req);
ok('http:listener requires config-ref & path', els['http:listener']?.attrs?.['config-ref']?.req && els['http:listener']?.attrs?.path?.req);
ok('db:select has queryTimeoutUnit TimeUnit enum', els['db:select']?.attrs?.queryTimeoutUnit?.enum?.includes('SECONDS'));
ok('sftp:read requires path & lock is bool', els['sftp:read']?.attrs?.path?.req && els['sftp:read']?.attrs?.lock?.type === 'bool');
ok('salesforce:query requires config-ref & salesforceQuery', els['salesforce:query']?.attrs?.['config-ref']?.req && els['salesforce:query']?.attrs?.salesforceQuery?.req);

// No private/org-specific connectors leaked into bundled catalog
ok('all bundled schemas have valid prefixes and attrs objects', Object.entries(els).every(([k, v]) => /^[a-z0-9-]+:[a-z0-9-]+$/i.test(k) && v && typeof v.attrs === 'object'));

// XML Editor schema-driven autocomplete
const data = {
  elements: ['logger', 'http:request', 'sftp:read'],
  attributes: (q) => Object.keys((els[q] || els[`core:${q}`])?.attrs || {}),
  attrValues: (q, a) => {
    const m = (els[q] || els[`core:${q}`])?.attrs?.[a];
    return m?.enum || (m?.type === 'bool' ? ['true', 'false'] : null);
  },
  attrHint: (q, a) => {
    const m = (els[q] || els[`core:${q}`])?.attrs?.[a];
    return m?.req ? 'required' : m?.type === 'bool' ? 'boolean' : m?.enum ? 'enum' : '';
  },
  configs: ['HTTP_Request'],
  flows: ['orders-flow'],
  properties: ['http.port'],
};

const enumSug = suggestFor('<http:request sendBodyMode="A', data);
eq('XML autocomplete suggests enum values', enumSug?.items.map((i) => i.label), ['AUTO', 'ALWAYS']);
const boolSug = suggestFor('<sftp:read lock="t', data);
eq('XML autocomplete suggests boolean values', boolSug?.items.map((i) => i.label), ['true']);
const attrSug = suggestFor('<http:request sendB', data);
eq('XML autocomplete suggests schema attr with enum hint', [attrSug?.items[0]?.label, attrSug?.items[0]?.hint], ['sendBodyMode', 'enum']);

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exitCode = fails ? 1 : 0;
