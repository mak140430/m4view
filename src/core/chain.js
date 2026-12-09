// Runs a flow from an MUnit test's event up to a script, so the script gets the event it would see:
// transforms, set-variable / set-payload and the Choice routes taken are executed with the local
// engine, mocked processors return their then-return, flow references run in line. A processor that
// is neither (a connector call the test doesn't mock) leaves the payload unknown; the last value is
// kept as the guess and the sample is marked approximate.

import { mockFor, evaluateValue, expressionScript, JSON_MIME } from './munit.js';
import { scriptsOf } from './model.js';
import { dwImports, modulePath } from './dataweave.js';

const NO_EFFECT = new Set(['core:logger']);
const INLINE_SCOPES = new Set(['core:try', 'core:until-successful', 'ee:cache']);
// the payload afterwards is the one before (For Each restores it); what runs inside is skipped
const SIDE_SCOPES = new Set(['core:async', 'core:foreach', 'core:parallel-foreach', 'batch:job']);
const MAX_STEPS = 300;

/** Project modules imported directly or transitively, as {path: code}. */
export function modulesOf(code, project) {
  const out = {};
  const queue = dwImports(code).map(modulePath).filter(Boolean);
  while (queue.length) {
    const path = queue.shift();
    const d = project.dwl.get(path);
    if (!d || out[path]) continue;
    out[path] = d.code;
    queue.push(...d.imports.map(modulePath).filter(Boolean));
  }
  return out;
}

// ------------------------------------------------------------ where a script sits in a test's run

/** Lists a processor leads into, with how the event enters them. */
function inner(project, p, viaRouter) {
  const out = [];
  p.routes?.forEach((route) => out.push({ list: route.processors, enter: { kind: 'route', processor: p, route } }));
  if (p.body) out.push({ list: p.body, enter: { kind: /foreach$/.test(p.key) ? 'foreach' : 'scope', processor: p } });
  p.errorHandler?.handlers?.forEach((h) => out.push({ list: h.body, enter: { kind: 'handler', processor: h } }));
  const flows = p.kind === 'flow-ref' && !p.dynamic ? [p.target]
    : viaRouter && p.key === 'apikit:router' ? project.apikitTargets(p.node.attrs['config-ref']).map((t) => t.flow) : [];
  for (const name of flows) {
    const flow = project.flows.get(name);
    if (!flow) continue;
    out.push({ list: flow.processors, enter: { kind: 'flow', flow } });
    flow.errorHandler?.handlers?.forEach((h) => out.push({ list: h.body, enter: { kind: 'handler', processor: h }, flow }));
  }
  return out;
}

/** [{list, index, enter}] from the test's flow references down to `target`, or null. */
function pathTo(project, list, target, seen, viaRouter) {
  for (const [index, q] of list.entries()) {
    if (q === target) return [{ list, index }];
    for (const c of inner(project, q, viaRouter)) {
      const flow = c.enter.flow || c.flow;
      if (flow) {
        if (seen.has(flow.name + c.enter.kind)) continue;
        seen.add(flow.name + c.enter.kind);
      }
      const rest = pathTo(project, c.list, target, seen, viaRouter);
      if (rest) return [{ list, index, enter: c.enter }, ...rest];
    }
  }
  return null;
}

const flowRef = (name) => ({ key: 'core:flow-ref', kind: 'flow-ref', target: name, dynamic: false, label: name });

/** Without running anything: does every step before the script have a known effect? */
function likelyExact(project, test, frames) {
  const known = (list, depth = 0) => depth < 20 && list.every((q) => {
    if (mockFor(test, q) || NO_EFFECT.has(q.key) || SIDE_SCOPES.has(q.key) || q.node?.attrs.target || q.key.startsWith('validation:')) return true;
    if (['core:set-variable', 'core:remove-variable', 'core:set-payload', 'ee:transform'].includes(q.key)) return true;
    if (q.key === 'core:choice') return q.routes.every((r) => known(r.processors, depth + 1));
    if (INLINE_SCOPES.has(q.key)) return known(q.body, depth + 1);
    if (q.kind === 'flow-ref' && project.flows.has(q.target)) return known(project.flows.get(q.target).processors, depth + 1);
    return false;
  });
  return frames.every((f) => f.enter?.kind !== 'handler' && known(f.list.slice(0, f.index)));
}

/** Tests that run a script used by processors `sites` ([{processor, flow}]), likely-exact ones first. */
export function testSamples(project, sites) {
  const collect = (viaRouter) => {
    const out = [];
    for (const test of project.tests || []) {
      if (test.ignored) continue;
      const start = test.targets.map(flowRef);
      for (const site of sites) {
        const frames = pathTo(project, start, site.processor, new Set(), viaRouter);
        if (frames) { out.push({ test, site, frames, likely: likelyExact(project, test, frames) }); break; }
      }
    }
    return out;
  };
  const out = collect(false);
  return (out.length ? out : collect(true)).sort((a, b) => b.likely - a.likely);
}

/** Single forward reachability pass: Set of every processor id reachable from any non-ignored MUnit test (O(tests * graph)). */
export function testedProcessorIds(project) {
  const reached = new Set();
  const seenFlows = new Set();
  const walk = (list) => {
    for (const q of list) {
      if (q.id) reached.add(q.id);
      for (const c of inner(project, q, true)) {
        const flow = c.enter.flow || c.flow;
        if (flow) {
          const k = flow.name + c.enter.kind;
          if (seenFlows.has(k)) continue;
          seenFlows.add(k);
        }
        walk(c.list);
      }
    }
  };
  for (const test of project.tests || []) {
    if (test.ignored) continue;
    walk(test.targets.map(flowRef));
  }
  return reached;
}

// ------------------------------------------------------------ running it

/** Runner inputs for the current event: vars as one JSON object, other formats one by one. */
export function eventInputs(state) {
  const vars = [...state.vars];
  return {
    payload: state.payload || { text: 'null', mime: JSON_MIME },
    attributes: state.attributes || { text: 'null', mime: JSON_MIME },
    vars: { text: jsonObject(vars.filter(([, v]) => v.mime === JSON_MIME), []), mime: JSON_MIME },
    ...Object.fromEntries(vars.filter(([, v]) => v.mime !== JSON_MIME).map(([k, v]) => [`vars.${k}`, v])),
  };
}

export function jsonObject(entries, missing) {
  const lines = entries.map(([k, v]) => `  ${JSON.stringify(k)}: ${v.text.trim().replace(/\n/g, '\n  ')}`)
    .concat(missing.map((k) => `  ${JSON.stringify(k)}: null`));
  return lines.length ? `{\n${lines.join(',\n')}\n}` : '{}';
}

/** A script with its output as JSON when it would be Java or DataWeave values; {script, mime}. */
function chainScript(code) {
  const lines = code.split('\n');
  const sep = lines.findIndex((l) => l.trim() === '---');
  if (sep < 0) return { script: code, mime: JSON_MIME };
  const at = lines.slice(0, sep).findIndex((l) => /^\s*output\s+/.test(l));
  const mime = at >= 0 ? /^\s*output\s+([\w/+.-]+)/.exec(lines[at])[1] : null;
  if (mime && !/^application\/(java|dw)$/.test(mime)) return { script: code, mime };
  if (at >= 0) lines[at] = 'output application/json';
  else lines.splice(Math.max(0, lines.findIndex((l) => /^\s*%dw/.test(l)) + 1), 0, 'output application/json');
  return { script: lines.join('\n'), mime: JSON_MIME };
}

const dwStr = (s) => JSON.stringify(String(s)).replace(/\$/g, '\\$');

/** Plain DW expression inside #[...] that can be safely embedded inside a compound `do { ... }` script. */
function plainExpr(raw) {
  const m = /^#\[([\s\S]*)\]$/.exec((raw ?? '').trim());
  if (!m) return null;
  const code = m[1].trim();
  if (!code || /(?:^|\n)\s*(%dw\b|import\b|fun\b|type\b|ns\b|output\b|---\s*(?:\n|$))/.test(code)) return null;
  return code;
}

/**
 * Compiles a multi-script ee:transform into 1 single DataWeave script when every script outputs JSON/Java/DW
 * and has no conflicting header directives (import/fun/type/ns). Returns {script, code} or null to run individually.
 */
export function compileTransformBatch(codes) {
  if (codes.length < 2) return null;
  const parts = [];
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code == null) return null;
    const { script, mime } = chainScript(code);
    if (mime !== JSON_MIME) return null;
    const lines = script.split('\n');
    const sep = lines.findIndex((l) => l.trim() === '---');
    if (sep < 0) {
      if (/(?:^|\n)\s*(%dw|import|fun|type|ns|output)\b/.test(script)) return null;
      parts.push(`  "${i}": (\n${script}\n  )`);
      continue;
    }
    const header = lines.slice(0, sep);
    const body = lines.slice(sep + 1).join('\n').trim();
    if (!body) return null;
    const vars = [];
    for (const l of header) {
      const t = l.trim();
      if (!t || t.startsWith('//') || t.startsWith('%dw') || t.startsWith('output ')) continue;
      if (t.startsWith('var ')) { vars.push(l); continue; }
      return null;   // import / fun / type / ns / multiline block comment: run individually
    }
    parts.push(vars.length ? `  "${i}": do {\n${vars.join('\n')}\n---\n${body}\n  }` : `  "${i}": (\n${body}\n  )`);
  }
  return {
    script: `%dw 2.0\noutput application/json\n---\n{\n${parts.join(',\n')}\n}`,
    code: codes.join('\n'),
  };
}

/**
 * Compiles a consecutive run of pure JSON set-variable / set-payload / remove-variable steps into 1 single
 * compound DataWeave script (only when >=2 steps require DW evaluation). Returns {script, code, wrotePayload, setVars, delVars} or null.
 */
export function compileStepBatch(batch) {
  const decls = ['var mfvP0 = payload', 'var mfvV0 = vars default {}'];
  let idx = 0;
  let exprCount = 0;
  let wrotePayload = false;
  const setVars = new Set();
  const delVars = new Set();
  const codes = [];

  for (const q of batch) {
    if (NO_EFFECT.has(q.key)) continue;
    const a = q.node?.attrs || {};
    const prevP = `mfvP${idx}`;
    const prevV = `mfvV${idx}`;
    idx++;
    const nextP = `mfvP${idx}`;
    const nextV = `mfvV${idx}`;
    if (q.key === 'core:remove-variable') {
      const vn = a.variableName;
      decls.push(`var ${nextP} = ${prevP}`);
      decls.push(`var ${nextV} = ${prevV} - ${dwStr(vn)}`);
      setVars.delete(vn);
      delVars.add(vn);
      continue;
    }
    const raw = a.value ?? '';
    const isExpr = /^#\[[\s\S]*\]$/.test(raw.trim());
    let valExpr;
    if (isExpr) {
      const expr = plainExpr(raw);
      if (!expr) return null;
      exprCount++;
      codes.push(expr);
      valExpr = `do {\n  var payload = ${prevP}\n  var vars = ${prevV}\n  ---\n  (\n${expr}\n  )\n}`;
    } else {
      valExpr = a.mimeType && /json/i.test(a.mimeType) ? `read(${dwStr(raw)}, "application/json")` : dwStr(raw ?? null);
    }
    if (q.key === 'core:set-payload') {
      decls.push(`var ${nextP} = ${valExpr}`);
      decls.push(`var ${nextV} = ${prevV}`);
      wrotePayload = true;
    } else if (q.key === 'core:set-variable') {
      const vn = a.variableName;
      decls.push(`var mfvS${idx} = ${valExpr}`);
      decls.push(`var ${nextP} = ${prevP}`);
      decls.push(`var ${nextV} = (${prevV} - ${dwStr(vn)}) ++ { (${dwStr(vn)}): mfvS${idx} }`);
      delVars.delete(vn);
      setVars.add(vn);
    } else {
      return null;
    }
  }
  if (exprCount < 2) return null;
  const setFields = [...setVars].map((k) => `    (${dwStr(k)}): mfvV${idx}[${dwStr(k)}]`).join(',\n');
  const script = `%dw 2.0\noutput application/json\n${decls.join('\n')}\n---\n{\n  "payload": ${wrotePayload ? `mfvP${idx}` : 'null'},\n  "set": {\n${setFields}\n  }\n}`;
  return { script, code: codes.join('\n'), wrotePayload, setVars: [...setVars], delVars: [...delVars] };
}

/**
 * Runs the test up to the script. Returns the event there: {payload, attributes, vars: Map,
 * exact, blocker, errors, unknownVars: Map(name -> processor that sets it), offRoute}. onStep(count) reports progress.
 */
export async function runSample(sample, env, onStep = () => {}) {
  const { project, engine, properties } = env;
  const { test, frames } = sample;
  const state = {
    payload: null, attributes: null, vars: new Map(), exact: true, blocker: null, errors: [], unknownVars: new Map(),
    offRoute: null,   // {choice, taken}: the test takes another route, so it never reaches the script
  };
  let steps = 0;

  const run = async (code, script) => {
    const r = await engine.run({ script, modules: modulesOf(code, project), properties, inputs: eventInputs(state) });
    if (!r.ok) throw new Error(r.error.split('\n')[0]);
    if (r.truncated) throw new Error('its output is larger than 1 MB');
    return r.output;
  };
  const value = (v) => evaluateValue(v, env, eventInputs(state));
  /** `#[expr]` or a literal, as {text, mime}. */
  const expression = async (raw, mimeType = '') => {
    const code = /^#\[([\s\S]*)\]$/.exec((raw ?? '').trim())?.[1];
    if (code == null) return /json|xml|csv|yaml/.test(mimeType) ? { text: raw ?? '', mime: mimeType } : { text: JSON.stringify(raw ?? null), mime: JSON_MIME };
    const { script, mime } = expressionScript(code, JSON_MIME);
    return { text: await run(code, script), mime };
  };
  const opaque = (q) => {
    const target = q.node?.attrs.target;
    if (target) { state.vars.delete(target); state.unknownVars.set(target, q); return; }
    state.exact = false;
    state.blocker = q;
  };

  async function mock(m, q) {
    for (const v of m.vars) state.vars.set(v.key, await value(v));
    if (!m.payload) return;
    const target = q.node?.attrs.target;
    if (target) { state.vars.set(target, await value(m.payload)); return; }
    const attributes = m.attributes ? await value(m.attributes) : state.attributes;
    state.payload = await value(m.payload);
    state.attributes = attributes;
    state.exact = true;
    state.blocker = null;
  }

  async function transform(q) {
    // every script of a Transform Message reads the same event; results apply together
    const scripts = scriptsOf(q);
    const codes = scripts.map((s) => project.scriptCode(s));
    const batch = compileTransformBatch(codes);
    if (batch) {
      try {
        const parsed = JSON.parse(await run(batch.code, batch.script));
        for (let i = 0; i < scripts.length; i++) {
          const label = scripts[i].label;
          const v = { text: JSON.stringify(parsed[String(i)] ?? null, null, 2), mime: JSON_MIME };
          if (label === 'payload') state.payload = v;
          else if (label === 'attributes') state.attributes = v;
          else state.vars.set(label.slice('vars.'.length), v);
        }
        return;
      } catch {
        // Fall back to individual scripts so errors pinpoint the exact script and unusual syntax still runs.
      }
    }
    const results = await Promise.all(scripts.map(async (s, i) => {
      const code = codes[i];
      if (code == null) throw new Error(`${s.resource} is not in the project`);
      const { script, mime } = chainScript(code);
      return [s.label, { text: await run(code, script), mime }];
    }));
    for (const [label, v] of results) {
      if (label === 'payload') state.payload = v;
      else if (label === 'attributes') state.attributes = v;
      else state.vars.set(label.slice('vars.'.length), v);
    }
  }

  async function route(q) {
    for (const r of q.routes) {
      if (r.label === 'Default') return r;
      const v = await expression(r.expr);
      if (v.text.trim() === 'true') return r;
    }
    return null;
  }

  async function step(q, depth) {
    if (++steps > MAX_STEPS) throw new Error(`stopped after ${MAX_STEPS} steps`);
    onStep(steps);
    const m = mockFor(test, q);
    if (m) return mock(m, q);
    const a = q.node?.attrs || {};
    if (NO_EFFECT.has(q.key) || SIDE_SCOPES.has(q.key) || q.key.startsWith('validation:')) return;
    if (q.key === 'core:remove-variable') return void state.vars.delete(a.variableName);
    if (q.key === 'core:set-variable') return void state.vars.set(a.variableName, await expression(a.value, a.mimeType));
    if (q.key === 'core:set-payload') return void (state.payload = await expression(a.value, a.mimeType));
    if (q.key === 'ee:transform') return transform(q);
    if (q.key === 'core:choice') {
      const r = await route(q);
      return r && list(r.processors, depth + 1);
    }
    if (INLINE_SCOPES.has(q.key)) return list(q.body, depth + 1);
    if (q.kind === 'flow-ref' && !q.dynamic && project.flows.has(q.target) && depth < 40) {
      return list(project.flows.get(q.target).processors, depth + 1);
    }
    return opaque(q);
  }

  const isBatchableStep = (q) => {
    if (mockFor(test, q)) return false;
    if (NO_EFFECT.has(q.key) || q.key === 'core:remove-variable') return true;
    if (q.key !== 'core:set-variable' && q.key !== 'core:set-payload') return false;
    const a = q.node?.attrs || {};
    if (a.mimeType && !/json/i.test(a.mimeType)) return false;
    const raw = (a.value ?? '').trim();
    return !/^#\[[\s\S]*\]$/.test(raw) || !!plainExpr(raw);
  };

  async function list(processors, depth = 0) {
    for (let i = 0; i < processors.length; i++) {
      // Coalesce consecutive pure set-variable / set-payload / remove-variable steps into 1 single DW CLI spawn.
      let j = i;
      while (j < processors.length && isBatchableStep(processors[j])) j++;
      if (j - i >= 2) {
        const slice = processors.slice(i, j);
        const compiled = compileStepBatch(slice);
        if (compiled) {
          if (steps + slice.length > MAX_STEPS) throw new Error(`stopped after ${MAX_STEPS} steps`);
          try {
            const parsed = JSON.parse(await run(compiled.code, compiled.script));
            steps += slice.length;
            onStep(steps);
            if (compiled.wrotePayload) state.payload = { text: JSON.stringify(parsed.payload ?? null, null, 2), mime: JSON_MIME };
            for (const k of compiled.delVars) state.vars.delete(k);
            for (const k of compiled.setVars) state.vars.set(k, { text: JSON.stringify(parsed.set?.[k] ?? null, null, 2), mime: JSON_MIME });
            i = j - 1;
            continue;
          } catch {
            // Fall back to step-by-step execution so the exact failing processor is reported and marked opaque.
          }
        }
      }
      const q = processors[i];
      try {
        await step(q, depth);
      } catch (e) {
        if (/^stopped after/.test(e.message)) throw e;
        state.errors.push(`“${q.label}”: ${e.message}`);
        opaque(q);
      }
    }
  }

  async function enter({ kind, processor, route: wanted }) {
    if (kind === 'route' && processor.key === 'core:choice' && !state.offRoute) {
      try {
        const taken = await route(processor);
        if (taken && taken !== wanted) state.offRoute = { choice: processor, taken };
      } catch { /* the condition can't be evaluated with this event: assume the route is taken */ }
    } else if (kind === 'handler') {
      state.exact = false;
      state.blocker = processor;
    } else if (kind === 'foreach') {
      // inside a For Each the payload is one item; the first one stands in
      const a = processor.node.attrs;
      const collection = /^#\[([\s\S]*)\]$/.exec((a.collection || '#[payload]').trim())?.[1] ?? 'payload';
      try {
        state.payload = await expression(`#[(${collection})[0]]`);
        if (processor.key === 'core:foreach') state.vars.set(a.counterVariableName || 'counter', { text: '1', mime: JSON_MIME });
      } catch (e) {
        state.errors.push(`“${processor.label}”: ${e.message}`);
        opaque(processor);
      }
    }
  }

  try {
    if (test.event.payload) state.payload = await value(test.event.payload);
    if (test.event.attributes) state.attributes = await value(test.event.attributes);
    for (const v of test.event.vars) state.vars.set(v.key, await value(v));
  } catch (e) {
    state.errors.push(`The test's event: ${e.message}`);
  }
  try {
    for (const f of frames) {
      await list(f.list.slice(0, f.index));
      if (f.enter) await enter(f.enter);
    }
  } catch (e) {
    state.errors.push(e.message);
    state.exact = false;
  }
  return state;
}
