// API contract drift checks: lightweight zero-dependency RAML (0.8 / 1.0) and OpenAPI / Swagger (2.0 / 3.x, YAML or
// JSON) route extraction, compared against <apikit:config> flows so unimplemented spec endpoints and surviving flows
// whose contract was removed are caught locally.

import { apikitRoute } from './surface.js';

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const BLOCK_SCALAR = /^([|>])([+-]?\d*|\d*[+-])?$/;

const unquoteKey = (k) => {
  const s = k.trim();
  if (s.length > 1 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) return s.slice(1, -1);
  return s;
};

export function cleanRoutePath(p) {
  const s = `/${String(p || '').trim()}`.replace(/\/+/g, '/');
  return s.length > 1 ? s.replace(/\/$/, '') : s;
}

export const routeCanonPath = (p) => cleanRoutePath(p).replace(/\{[^}]+\}/g, '{}');
export const routeMatchKey = (method, p) => `${method.toUpperCase()} ${routeCanonPath(p)}`;

/** Whether `text` is a RAML or OpenAPI/Swagger specification rather than a Mule configuration-properties file. */
export function isApiSpecText(text) {
  if (!text) return false;
  const head = text.slice(0, 800);
  if (/^\s*#%RAML\s+(?:0\.8|1\.0)\b/m.test(head)) return true;
  if (/^(?:["']?(?:openapi|swagger)["']?\s*:\s*["']?[23]\.)/m.test(head)) return true;
  if (head.trimStart().startsWith('{') && /"(?:openapi|swagger)"\s*:\s*"[23]\./.test(head)) return true;
  return false;
}

function skipBlockScalar(lines, i, indent) {
  let j = i + 1;
  while (j < lines.length) {
    const l = lines[j];
    if (!/\S/.test(l)) { j++; continue; }
    if (/^\s*/.exec(l)[0].length <= indent) break;
    j++;
  }
  return j - 1;
}

/** Parses a RAML 0.8 or 1.0 specification's resource & method tree. */
export function parseRamlSpec(text) {
  if (!/^\s*#%RAML\s+(?:0\.8|1\.0)\b/m.test((text || '').slice(0, 400))) return null;
  const lines = text.split(/\r?\n/);
  const stack = []; // [{indent, kind: 'resource' | 'method' | 'other', segment?}]
  const routes = [];
  const dynamicPaths = new Set();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || /^\s*#/.test(raw) || /^\s*-\s/.test(raw)) continue;
    const m = /^(\s*)("[^"]+"|'[^']+'|[^:#]+?)\s*:(?:\s+(.*))?$/.exec(raw);
    if (!m) continue;
    const indent = m[1].length;
    const key = unquoteKey(m[2]);
    const rawVal = (m[3] ?? '').trim().replace(/(?:^|\s+)#.*$/, '').trim();
    if (BLOCK_SCALAR.test(rawVal)) {
      i = skipBlockScalar(lines, i, indent);
      continue;
    }
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const atResources = stack.every((s) => s.kind === 'resource');
    if (atResources && key.startsWith('/')) {
      stack.push({ indent, kind: 'resource', segment: key });
      if (rawVal.startsWith('!include')) {
        const full = cleanRoutePath(stack.map((s) => s.segment).join(''));
        dynamicPaths.add(routeCanonPath(full));
      }
      continue;
    }
    if (atResources && stack.length > 0) {
      const method = key.replace(/\?$/, '').toLowerCase();
      const full = cleanRoutePath(stack.map((s) => s.segment).join(''));
      if (METHODS.has(method) && !key.endsWith('?')) {
        routes.push({ method: method.toUpperCase(), path: full, matchKey: routeMatchKey(method, full), line: i + 1 });
        if (!rawVal) stack.push({ indent, kind: 'method' });
        continue;
      }
      if (key === 'type' || key === 'is') {
        // Resource inherits methods from a RAML resourceType/trait (possibly from an external library).
        if (key === 'type') dynamicPaths.add(routeCanonPath(full));
      }
    }
    if (!rawVal) stack.push({ indent, kind: 'other' });
  }
  return { format: 'raml', routes, dynamicPaths };
}

/** Parses an OpenAPI 3.x or Swagger 2.0 specification (JSON or YAML). */
export function parseOpenApiSpec(text) {
  if (!text) return null;
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    let doc;
    try { doc = JSON.parse(text); } catch { return null; }
    if (typeof (doc?.openapi || doc?.swagger) !== 'string' || !doc.paths || typeof doc.paths !== 'object') return null;
    const routes = [];
    const dynamicPaths = new Set();
    const lineAt = (idx) => (idx <= 0 ? 1 : text.slice(0, idx).split('\n').length);
    for (const [rawP, item] of Object.entries(doc.paths)) {
      if (!rawP.startsWith('/') || !item || typeof item !== 'object') continue;
      const pClean = cleanRoutePath(rawP);
      if (item.$ref) dynamicPaths.add(routeCanonPath(pClean));
      const pIdx = text.indexOf(JSON.stringify(rawP));
      for (const k of Object.keys(item)) {
        const m = k.toLowerCase();
        if (!METHODS.has(m)) continue;
        const mIdx = pIdx >= 0 ? text.indexOf(JSON.stringify(k), pIdx + rawP.length) : -1;
        routes.push({ method: m.toUpperCase(), path: pClean, matchKey: routeMatchKey(m, pClean), line: lineAt(mIdx >= 0 ? mIdx : pIdx) });
      }
    }
    return { format: 'openapi', routes, dynamicPaths };
  }

  if (!/^(?:["']?(?:openapi|swagger)["']?\s*:\s*["']?[23]\.)/m.test(text.slice(0, 800))) return null;
  const lines = text.split(/\r?\n/);
  const routes = [];
  const dynamicPaths = new Set();
  let pathsIndent = -1;
  let pathIndent = -1;
  let methodIndent = -1;
  let currentPath = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || /^\s*#/.test(raw) || /^\s*-\s/.test(raw)) continue;
    const m = /^(\s*)("[^"]+"|'[^']+'|[^:#]+?)\s*:(?:\s+(.*))?$/.exec(raw);
    if (!m) continue;
    const indent = m[1].length;
    const key = unquoteKey(m[2]);
    const rawVal = (m[3] ?? '').trim().replace(/(?:^|\s+)#.*$/, '').trim();
    if (BLOCK_SCALAR.test(rawVal)) {
      i = skipBlockScalar(lines, i, indent);
      continue;
    }
    if (pathsIndent >= 0 && indent <= pathsIndent) {
      pathsIndent = -1;
      pathIndent = -1;
      methodIndent = -1;
      currentPath = null;
    }
    if (pathsIndent < 0) {
      if (indent === 0 && key === 'paths' && !rawVal) pathsIndent = 0;
      continue;
    }
    if (key.startsWith('/') && (pathIndent < 0 || indent === pathIndent)) {
      pathIndent = indent;
      methodIndent = -1;
      currentPath = cleanRoutePath(key);
      continue;
    }
    if (pathIndent >= 0 && indent <= pathIndent) {
      currentPath = null;
      methodIndent = -1;
      continue;
    }
    if (currentPath && indent > pathIndent) {
      if (key === '$ref') {
        dynamicPaths.add(routeCanonPath(currentPath));
        continue;
      }
      const lower = key.toLowerCase();
      if (METHODS.has(lower) && (methodIndent < 0 || indent === methodIndent)) {
        methodIndent = indent;
        routes.push({ method: lower.toUpperCase(), path: currentPath, matchKey: routeMatchKey(lower, currentPath), line: i + 1 });
      }
    }
  }
  return { format: 'openapi', routes, dynamicPaths };
}

export function parseApiSpec(text) {
  return parseRamlSpec(text) || parseOpenApiSpec(text);
}

function findSpecFile(project, config, singleConfig) {
  const raw = config.node.attrs.api || config.node.attrs.raml || '';
  const clean = raw
    .replace(/^classpath:\/*/, '')
    .replace(/^resource::[^:]+:[^:]+:[^:]+:[^:]+:zip:/, '')
    .replace(/^\/+/, '');
  if (clean && !clean.includes('${') && !clean.includes('#[')) {
    for (const candidate of [`src/main/resources/${clean}`, `src/main/resources/api/${clean}`]) {
      if (project.texts.has(candidate)) return candidate;
    }
    const base = clean.split('/').pop();
    const byName = [...project.texts.keys()].filter((p) => p.startsWith('src/main/resources/') && (p.endsWith(`/${clean}`) || p.split('/').pop() === base));
    if (byName.length === 1) return byName[0];
  }
  if (singleConfig) {
    const specs = [...project.texts.entries()].filter(([p, t]) => p.startsWith('src/main/resources/') && isApiSpecText(t)).map(([p]) => p);
    if (specs.length === 1) return specs[0];
  }
  return null;
}

/**
 * Checks every <apikit:config> whose RAML or OpenAPI spec is in `project.texts`:
 * - `unimplemented-route`: endpoint in the API spec with no corresponding APIkit flow.
 * - `orphaned-route`: APIkit flow whose method + path is absent from the API spec.
 */
export function apiContractChecks(project) {
  const configs = [...project.globals.values()].filter((g) => g.key === 'apikit:config' && g.name);
  if (!configs.length) return [];
  const out = [];
  const seenSpec = new Set();

  for (const cfg of configs) {
    const specPath = findSpecFile(project, cfg, configs.length === 1);
    if (!specPath) continue;
    const spec = parseApiSpec(project.texts.get(specPath));
    if (!spec) continue;
    const specName = specPath.replace(/^src\/main\/resources\//, '');

    const impl = [];
    const seenFlows = new Set();
    for (const t of project.apikitTargets(cfg.name)) {
      if (seenFlows.has(t.flow)) continue;
      const flow = project.flows.get(t.flow);
      if (!flow) continue;
      seenFlows.add(t.flow);
      const r = apikitRoute(t.flow) || (([m, p]) => (m && p ? { method: m.toUpperCase(), path: p } : null))(t.label.trim().split(/\s+/));
      if (!r || !r.method || !r.path) continue;
      const clean = cleanRoutePath(r.path);
      if (clean === '/console' || clean.startsWith('/console/') || /^[^:]+:\\console\b/i.test(t.flow)) continue;
      impl.push({
        method: r.method.toUpperCase(),
        path: clean,
        canonPath: routeCanonPath(clean),
        matchKey: routeMatchKey(r.method, clean),
        flow,
      });
    }

    const implKeys = new Set(impl.map((x) => x.matchKey));
    const specKeys = new Set(spec.routes.map((r) => r.matchKey));

    for (const r of spec.routes) {
      const dedup = `${cfg.name}|${r.matchKey}`;
      if (seenSpec.has(dedup)) continue;
      seenSpec.add(dedup);
      if (!implKeys.has(r.matchKey)) {
        out.push({
          severity: 'warning',
          rule: 'unimplemented-route',
          message: `${r.method} ${r.path} is in ${specName}, with no APIkit flow for ${cfg.name}.`,
          file: specPath,
          line: r.line,
        });
      }
    }

    for (const x of impl) {
      if (!specKeys.has(x.matchKey) && !spec.dynamicPaths.has(x.canonPath)) {
        out.push({
          severity: 'warning',
          rule: 'orphaned-route',
          message: `${x.method} ${x.path} (${x.flow.name}) is not in ${specName}.`,
          id: x.flow.id,
          flow: x.flow.name,
          file: x.flow.file,
          line: x.flow.node?.line,
        });
      }
    }
  }
  return out;
}
