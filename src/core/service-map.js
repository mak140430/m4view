// The owner's apps as one system: which app's HTTP requests and async messaging publications reach which app's
// listeners, API resources, and queues/topics. Built purely from each app's own files (no AI, no hardcoded project
// prefixes, filename- and git-host-agnostic):
// - Identity tokens are derived dynamically relative to the corpus of discovered apps (shared org affixes and generic
//   tier words are down-weighted automatically; distinctive subject tokens + tier/version qualifiers disambiguate).
// - Routes match both directly and behind API gateways / reverse proxies / ingress prefixes.
// - Async messaging producers and consumers (Anypoint MQ, Azure Service Bus, JMS, AMQP, Kafka, Solace, SQS/SNS, etc.)
//   are linked across repositories by normalized connector family and resolved destination name.
// - Remaining unmatched HTTP targets and non-HTTP external connectors (SAP, DB, Blob Storage, SFTP, SOAP, etc.) are
//   recorded as external systems so multi-hop diagrams distinguish internal repos from third-party backends.

import { entryPoints, outboundCalls } from './surface.js';
import { walkFlow } from './model.js';

const joinPath = (...parts) => `/${parts.map((p) => (p || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')}`;
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Generic Mule/HTTP architectural role tokens (language-level, never project-specific)
const ARCH_TOKENS = new Set([
  'api', 'sapi', 'papi', 'eapi', 'xapi', 'bapi', 'app', 'application', 'svc', 'service', 'services',
  'mule', 'mule4', 'integration', 'integrations', 'sys', 'system', 'proc', 'process', 'exp', 'experience',
  'impl', 'ws', 'rest', 'http', 'https', 'internal', 'external', 'gateway', 'proxy',
]);

const TIER_TOKENS = new Set(['sapi', 'papi', 'eapi', 'xapi', 'sys', 'proc', 'exp']);
const LOCAL_HOSTS = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\$\{.*\}|)$/i;

// Connectors whose destinations are intra-app or filesystem paths rather than cross-app message brokers
const NON_BROKER_NS = new Set(['http', 'https', 'vm', 'os', 'file', 'ftp', 'sftp', 'ftps', 'db', 'sap', 'wsc', 'email', 'smtp', 'imap', 'ldap', 's3', 'azure-storage', 'objectstore']);
const DEST_ATTRS = ['destination', 'queueName', 'queue', 'topic', 'topicName', 'channel', 'subject', 'streamName', 'streamingChannel', 'replayChannel', 'exchange', 'routingKey', 'eventType'];

/** Splits camelCase and non-alphanumeric separators into lowercase word tokens. */
export function wordsOf(text) {
  return String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** `${key}` resolved in `env` (up to 3 nested passes); unresolved or encrypted tokens stay as-is. */
function resolve(project, text, env) {
  let cur = String(text || '');
  for (let pass = 0; pass < 3 && cur.includes('${'); pass++) {
    const next = cur.replace(/\$\{([^}]+)\}/g, (all, k) => {
      if (k.startsWith('secure::')) return all;
      const r = project.resolveProperty(k, env);
      return r && !/^!\[/.test(r.value) ? r.value : all;
    });
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** Collects non-localhost resolved values of `rawText` across the project's other environments as extra identity hints. */
function crossEnvHints(project, rawText) {
  if (!rawText || !rawText.includes('${') || !project.environments?.length) return '';
  const seen = new Set();
  for (const e of project.environments) {
    const val = resolve(project, rawText, e).trim();
    if (val && !val.includes('${') && !LOCAL_HOSTS.test(val)) seen.add(val);
  }
  return [...seen].join(' ');
}

/** Extracts the project's own <artifactId> (skipping <parent><artifactId>) from pom.xml when present. */
function pomArtifactId(project) {
  const pomEntry = project.texts?.get?.('pom.xml')
    || [...(project.texts?.entries?.() || [])].find(([p]) => p.endsWith('/pom.xml'))?.[1]
    || '';
  if (!pomEntry) return '';
  const withoutParent = pomEntry.replace(/<!--[\s\S]*?-->/g, '').replace(/<parent\b[\s\S]*?<\/parent>/gi, '');
  return /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i.exec(withoutParent)?.[1] || '';
}

/** Normalizes messaging connector prefixes so publisher & subscriber match across minor connector naming variants. */
function brokerFamily(prefix) {
  const p = String(prefix || '').toLowerCase();
  if (!p || NON_BROKER_NS.has(p)) return '';
  if (p.includes('service-bus') || p.includes('servicebus')) return 'service-bus';
  if (p.includes('anypoint-mq') || p === 'mq') return 'anypoint-mq';
  if (p.includes('ibm-mq') || p === 'ibmmq') return 'ibm-mq';
  if (p.includes('kafka')) return 'kafka';
  if (p.includes('amqp') || p.includes('rabbit')) return 'amqp';
  if (p.includes('jms')) return 'jms';
  if (p.includes('solace')) return 'solace';
  if (p === 'sqs' || p === 'sns' || p.includes('amazon-sqs') || p.includes('amazon-sns')) return 'aws-messaging';
  if (p.includes('pubsub')) return 'pubsub';
  if (p === 'salesforce' || p.includes('salesforce-pub-sub')) return 'salesforce-events';
  return p;
}

/** The literal parts of a path, with what is computed (#[...], ${...} left over, {param}) as {}; a listener's own * stays. */
export function pathPattern(path) {
  let p = String(path || '').trim();
  const expr = /^#\[([\s\S]*)\]$/.exec(p);
  if (expr) {
    const code = expr[1].trim();
    const found = [...code.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)];
    const literals = found.map((m) => (m[1] ?? m[2]).replace(/\$\([^)]*\)/g, '\0'));
    const last = found.at(-1);
    p = literals.length
      ? `${found[0].index > 0 ? '\0' : ''}${literals.join('\0')}${last.index + last[0].length < code.length ? '\0' : ''}`
      : '\0';
  }
  p = p.replace(/#\[[^\]]*\]/g, '\0').replace(/\$\{[^}]+\}/g, '\0').replace(/\{[^}]*\}|\([^)]*\)|:[A-Za-z_]\w*/g, '\0').split('?')[0];
  return joinPath(...p.split('/')).replace(/\0+/g, '{}').toLowerCase();
}

/**
 * Whether a request's path pattern reaches a route's: segment by segment, {} on either side matching anything in
 * that segment (a route's {} and a request's computed part are both "some value"); a route ending in /* takes
 * everything under it. -> 0 (no), 1 (through a wildcard or a computed part), 2 (exactly, parameters included).
 */
export function pathMatch(call, route) {
  const a = call.split('/').filter(Boolean);
  const b = route.split('/').filter(Boolean);
  const tail = b[b.length - 1] === '*' && route.endsWith('/*');
  if (tail) b.pop();
  if (tail ? a.length < b.length : a.length !== b.length) return 0;
  let exact = !tail;
  const re = (s) => new RegExp(`^${s.split(/\{\}|\*/).map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  for (let i = 0; i < b.length; i++) {
    if (a[i] === b[i]) continue;
    if (/\{\}|\*/.test(b[i]) && re(b[i]).test(a[i].replace(/\{\}/g, 'x'))) { exact = false; continue; }
    if (/\{\}/.test(a[i]) && re(a[i]).test(b[i])) { exact = false; continue; }
    return 0;
  }
  return exact ? 2 : 1;
}

/** Gateway / reverse-proxy prefix-tolerant path match: strips up to 3 leading gateway segments when direct match is 0. */
function gatewayPathMatch(callPattern, routePattern) {
  const direct = pathMatch(callPattern, routePattern);
  if (direct) return { match: direct, stripped: 0 };
  const a = callPattern.split('/').filter(Boolean);
  const b = routePattern.split('/').filter(Boolean);
  const routeNonTrivial = b.some((seg) => seg !== '*' && seg !== '{}');
  if (!routeNonTrivial || a.length <= b.length) return { match: 0, stripped: 0 };
  const maxStrip = Math.min(3, a.length - Math.max(1, b.filter((s) => s !== '*').length));
  for (let k = 1; k <= maxStrip; k++) {
    const sub = `/${a.slice(k).join('/')}`;
    const subLiterals = a.slice(k).filter((s) => s !== '{}' && s !== '*').length;
    if (!subLiterals) continue;
    const m = pathMatch(sub, routePattern);
    if (m) return { match: m, stripped: k, subLiterals };
  }
  return { match: 0, stripped: 0 };
}

/** Where a step is: its flow's file, its own line. */
const at = (flow, step) => ({ file: flow?.file || '', line: (step || flow)?.node?.line || 0 });

function extractDest(attrs, project, env) {
  for (const k of DEST_ATTRS) {
    if (attrs?.[k]) {
      const raw = attrs[k];
      const val = resolve(project, raw, env).trim();
      if (val && !val.startsWith('#[') && !val.includes('${')) return { attr: k, raw, destination: val };
    }
  }
  return null;
}

/**
 * One app's side of the map, from its loaded project:
 * {name, artifactId, routes, rawListeners, calls, channelsIn, channelsOut, backends}.
 */
export function surfaceOf(name, project, env) {
  const artifactId = pomArtifactId(project);
  const routes = [];
  const rawListeners = [];
  const channelsIn = [];

  for (const e of entryPoints(project)) {
    if (e.kind === 'api' || (e.kind === 'http' && !e.routes?.length)) {
      const resolvedPath = resolve(project, e.path, env);
      routes.push({ method: e.method, path: resolvedPath, pattern: pathPattern(resolvedPath), flow: e.flow.name, ...at(e.flow, e.kind === 'api' ? null : e.source) });
    } else if (e.kind === 'http' && e.routes?.length) {
      const resolvedPath = resolve(project, e.path, env);
      rawListeners.push({ method: e.method, path: resolvedPath, pattern: pathPattern(resolvedPath), flow: e.flow.name, ...at(e.flow, e.source) });
    } else if (e.kind === 'source' && e.source) {
      const prefix = e.source.key.split(':')[0];
      const family = brokerFamily(prefix);
      const dest = family && extractDest(e.source.node?.attrs, project, env);
      if (dest) channelsIn.push({ family, destination: dest.destination, flow: e.flow.name, ...at(e.flow, e.source) });
    }
  }

  const calls = [];
  const channelsOut = [];
  const backends = [];

  for (const c of outboundCalls(project)) {
    if (c.config.key === 'http:request-config') {
      const cfg = c.config.node;
      const conn = cfg.children.find((x) => x.local === 'request-connection')?.attrs || {};
      const rawHost = conn.host || '';
      const host = resolve(project, rawHost, env);
      const rawBase = cfg.attrs.basePath || '';
      const base = resolve(project, rawBase, env);
      const envHostHints = crossEnvHints(project, rawHost);
      const envBaseHints = crossEnvHints(project, rawBase);
      const cfgDoc = cfg.attrs['doc:name'] || '';

      for (const u of c.uses) {
        const a = u.processor.node.attrs;
        if (u.processor.key !== 'http:request') continue;
        const rawPath = a.path || '';
        let path = resolve(project, rawPath, env);
        let callHost = host;
        const rawUrl = a.url || '';
        if (rawUrl) {
          const url = resolve(project, rawUrl, env);
          const m = /^[a-z]+:\/\/([^/:]+)(?::\d+)?(\/[^?#]*)?/i.exec(url);
          if (m) { callHost = m[1]; path = m[2] || '/'; } else path = url;
        }
        const full = /^#\[/.test(path) && base ? `${base}/${path}` : joinPath(base, path);
        const method = (a.method || 'GET').includes('#[') ? 'ANY' : (a.method || 'GET').toUpperCase();
        const propNames = [...`${rawHost} ${rawBase} ${rawUrl} ${rawPath}`.matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]);
        const hint = [
          callHost, envHostHints, base, envBaseHints, crossEnvHints(project, rawUrl),
          ...propNames, c.config.name, cfgDoc, u.label || '', /^#\[/.test(path) ? '' : full,
        ].filter(Boolean).join(' ');
        const pattern = /^#\[/.test(path) ? joinPath(pathPattern(base || '/'), pathPattern(path)) : pathPattern(full);
        calls.push({
          method,
          path: /^#\[/.test(path) ? path : full,
          pattern,
          host: /\$\{/.test(callHost) ? '' : callHost,
          basePath: /\$\{/.test(base) ? '' : base,
          hint,
          config: c.config.name,
          flow: u.flow.name,
          label: u.label,
          ...at(u.flow, u.processor),
        });
      }
      continue;
    }

    // Async messaging publishers vs external non-HTTP backends (SAP, DB, SFTP, Blob Storage, SOAP, etc.)
    const family = brokerFamily(c.connector);
    let matchedBroker = false;
    if (family) {
      for (const u of c.uses) {
        const dest = extractDest(u.processor.node?.attrs, project, env) || extractDest(c.config.node?.attrs, project, env);
        if (dest) {
          matchedBroker = true;
          channelsOut.push({ family, destination: dest.destination, config: c.config.name, flow: u.flow.name, label: u.label, ...at(u.flow, u.processor) });
        }
      }
    }
    if (!matchedBroker && c.uses.length) {
      const connSetting = c.settings.find((s) => ['host', 'url', 'address', 'wsdlLocation', 'database', 'bucket', 'serverUrl', 'brokerUrl', 'instance'].includes(s.name));
      const resolvedTarget = connSetting ? resolve(project, connSetting.raw, env).trim() : '';
      const cleanTarget = resolvedTarget && !resolvedTarget.includes('${') && !LOCAL_HOSTS.test(resolvedTarget)
        ? `${c.connector}: ${resolvedTarget}`
        : `${c.connector}: ${c.config.name}`;
      backends.push({
        host: cleanTarget,
        connector: c.connector,
        config: c.config.name,
        calls: c.uses.map((u) => ({
          method: c.connector.toUpperCase(),
          path: u.what || u.label || c.config.name,
          flow: u.flow.name,
          label: u.label,
          ...at(u.flow, u.processor),
        })),
      });
    }
  }

  return { name, artifactId, routes, rawListeners, calls, channelsIn, channelsOut, backends };
}

// ------------------------------------------------------------------ corpus-derived project-agnostic identity matching

function buildCorpus(surfaces) {
  const n = surfaces.length;
  const df = new Map();
  const rawTokens = new Map();

  for (const app of surfaces) {
    const primary = wordsOf(app.name.includes('/') ? app.name.split('/').pop() : app.name);
    const alt = app.artifactId ? wordsOf(app.artifactId) : [];
    const combined = [...new Set([...primary, ...alt])];
    rawTokens.set(app, { primary, alt, combined });
    for (const t of combined) df.set(t, (df.get(t) || 0) + 1);
  }

  // A token shared by >= 3 apps AND >= 35% of the corpus (when corpus has >= 4 apps) is an org-wide affix, discovered automatically
  const isCorpusAffix = (t) => n >= 4 && (df.get(t) || 0) >= 3 && (df.get(t) || 0) / n >= 0.35;

  const profiles = new Map();
  for (const app of surfaces) {
    const { primary, alt, combined } = rawTokens.get(app);
    const makeKernel = (toks) => {
      const k = toks.filter((t) => !ARCH_TOKENS.has(t) && !isCorpusAffix(t) && !/^v\d+$/.test(t));
      return k.length ? k : toks.filter((t) => !isCorpusAffix(t));
    };
    const kernel = makeKernel(primary);
    const altKernel = alt.length ? makeKernel(alt) : [];
    const qualifiers = combined.filter((t) => TIER_TOKENS.has(t) || /^v\d+$/.test(t));
    profiles.set(app, {
      fullSq: squash(app.name.includes('/') ? app.name.split('/').pop() : app.name),
      altSq: squash(app.artifactId),
      kernel: kernel.length ? kernel : primary,
      altKernel,
      qualifiers,
      df,
    });
  }
  return profiles;
}

/** True when all tokens of `kernel` appear in `wordList` (either individually or as adjacent concatenated tokens like "saps4" for ["sap","s4"]). */
function matchesKernelTokens(kernel, wordSet, wordList) {
  if (!kernel.length) return false;
  const joined = kernel.join('');
  if (joined.length < 3) return false;
  if (kernel.every((t) => wordSet.has(t))) return true;
  if (joined.length >= 4 && wordSet.has(joined)) return true;
  // Check pairwise concatenation in wordList (e.g. kernel=['sap','s4'] against word='saps4', or kernel=['orderlines'] against ['order','lines'])
  for (let i = 0; i < wordList.length; i++) {
    let acc = '';
    for (let j = i; j < Math.min(wordList.length, i + 4); j++) {
      acc += wordList[j];
      if (acc === joined && joined.length >= 4) return true;
    }
  }
  return false;
}

/**
 * Scores how strongly `call` identifies `app` relative to the corpus:
 * 3 = full repo/artifact name in host; 2 = full name in hint OR distinctive kernel in host/basePath;
 * 1.5 = multi-token/unique kernel in hint; 1 = single kernel token in hint; 0 = no match or contradictory tier/version.
 */
function scoreAppName(call, app, profiles) {
  const prof = profiles.get(app);
  if (!prof) return 0;
  const hostSq = squash(call.host);
  const baseSq = squash(call.basePath);
  const hintSq = squash(call.hint);

  // 1. Exact full squashed name match (repo name or pom artifactId)
  if ((prof.fullSq.length >= 3 && hostSq.includes(prof.fullSq)) || (prof.altSq.length >= 4 && hostSq.includes(prof.altSq))) {
    return 3 + prof.fullSq.length / 1000;
  }
  if ((prof.fullSq.length >= 4 && (baseSq.includes(prof.fullSq) || hintSq.includes(prof.fullSq)))
      || (prof.altSq.length >= 4 && (baseSq.includes(prof.altSq) || hintSq.includes(prof.altSq)))) {
    return 2.2 + prof.fullSq.length / 1000;
  }

  // 2. Corpus-relative distinctive kernel token match
  const hostWords = wordsOf(`${call.host} ${call.basePath || ''}`);
  const hostSet = new Set(hostWords);
  const allWords = wordsOf(`${call.host} ${call.hint}`);
  const allSet = new Set(allWords);

  const inHost = matchesKernelTokens(prof.kernel, hostSet, hostWords) || (prof.altKernel.length > 0 && matchesKernelTokens(prof.altKernel, hostSet, hostWords));
  const inHint = inHost || matchesKernelTokens(prof.kernel, allSet, allWords) || (prof.altKernel.length > 0 && matchesKernelTokens(prof.altKernel, allSet, allWords));
  if (!inHint) return 0;

  // Check tier/version qualifiers when multiple apps could share a kernel (e.g. orders-papi vs orders-sapi, orders-v1 vs orders-v2)
  const callTiers = [...TIER_TOKENS].filter((t) => allSet.has(t));
  const appTiers = prof.qualifiers.filter((t) => TIER_TOKENS.has(t));
  if (callTiers.length && appTiers.length && !callTiers.some((t) => appTiers.includes(t))) {
    return 0; // call explicitly names a different API tier (e.g. `.sapi.` while this app is `-papi`)
  }
  const callVers = allWords.filter((w) => /^v\d+$/.test(w));
  const appVers = prof.qualifiers.filter((t) => /^v\d+$/.test(t));
  if (callVers.length && appVers.length && !callVers.some((v) => appVers.includes(v))) {
    return 0;
  }

  const qualBonus = prof.qualifiers.filter((q) => allSet.has(q)).length * 0.25;
  const kernelLenBonus = prof.kernel.join('').length / 1000;
  const base = inHost ? 2.0 : (prof.kernel.length >= 2 || (prof.df.get(prof.kernel[0]) || 0) <= 1 ? 1.5 : 1.0);
  return base + qualBonus + kernelLenBonus;
}

/**
 * The map of every app: {apps: [surface], edges: [{from, call, to, route, sure, kind?}], outside: [{host, calls, from}]}.
 */
export function buildServiceMap(surfaces) {
  const profiles = buildCorpus(surfaces);
  const edges = [];
  const outside = new Map();
  const addOutside = (app, host, call) => {
    const h = host || 'unknown';
    const key = `${app.name}\n${h}`;
    if (!outside.has(key)) outside.set(key, { host: h, from: app, calls: [] });
    outside.get(key).calls.push(call);
  };

  // 1. HTTP calls -> routes (direct, gateway-prefixed, or unambiguous named-app fallback)
  for (const app of surfaces) {
    for (const call of app.calls) {
      let best = null;
      let bestNamedOnly = null;

      for (const other of surfaces) {
        if (other === app) continue;
        const named = scoreAppName(call, other, profiles);
        if (named >= 1.5) {
          if (!bestNamedOnly || named > bestNamedOnly.named) bestNamedOnly = { named, to: other, ties: 0 };
          else if (Math.abs(named - bestNamedOnly.named) < 0.05 && other !== bestNamedOnly.to) bestNamedOnly.ties++;
        }

        const candidateRoutes = other.routes.length ? other.routes : other.rawListeners;
        for (const route of candidateRoutes) {
          if (call.method !== 'ANY' && route.method !== 'ANY' && !route.method.split(', ').includes(call.method)) continue;
          const gm = gatewayPathMatch(call.pattern, route.pattern);
          if (!gm.match) continue;
          // Stripped gateway prefix requires either app name signal OR an exact multi-segment route match
          if (gm.stripped > 0 && named === 0 && !(gm.match === 2 && (gm.subLiterals || 0) >= 2)) continue;
          const pathScore = gm.match - gm.stripped * 0.1;
          const score = named * 10 + pathScore;
          if (!best || score > best.score + 1e-6) {
            best = { score, named, exact: gm.match === 2 && gm.stripped === 0, to: other, route, ties: 0 };
          } else if (Math.abs(score - best.score) <= 1e-6 && other !== best.to) {
            best.ties++;
          }
        }
      }

      if (best && (best.named > 0 || (best.exact && !best.ties))) {
        edges.push({
          kind: 'http',
          from: app,
          call,
          to: best.to,
          route: best.route,
          sure: best.named >= 2 || (best.exact && !best.ties),
        });
      } else if (bestNamedOnly && !bestNamedOnly.ties && (bestNamedOnly.to.routes.length || bestNamedOnly.to.rawListeners.length)) {
        // Unambiguously named sibling repo whose path is dynamic (#[...]/${...}) or rewritten by a gateway
        const pool = bestNamedOnly.to.routes.length ? bestNamedOnly.to.routes : bestNamedOnly.to.rawListeners;
        const methodHit = pool.filter((r) => call.method === 'ANY' || r.method === 'ANY' || r.method.split(', ').includes(call.method));
        const fallbackRoute = methodHit.length === 1 ? methodHit[0] : {
          method: call.method,
          path: call.path || pool[0].path,
          flow: (methodHit[0] || pool[0]).flow,
          file: (methodHit[0] || pool[0]).file,
          line: (methodHit[0] || pool[0]).line,
        };
        edges.push({
          kind: 'http',
          from: app,
          call,
          to: bestNamedOnly.to,
          route: fallbackRoute,
          sure: bestNamedOnly.named >= 2.2,
        });
      } else {
        addOutside(app, call.host || call.config, call);
      }
    }

    // 2. Async messaging publications -> listeners across repositories
    for (const pub of app.channelsOut || []) {
      const destKey = pub.destination.toLowerCase();
      const consumers = [];
      for (const other of surfaces) {
        if (other === app) continue;
        for (const sub of other.channelsIn || []) {
          if (sub.family === pub.family && sub.destination.toLowerCase() === destKey) {
            consumers.push({ other, sub });
          }
        }
      }
      if (consumers.length) {
        for (const { other, sub } of consumers) {
          edges.push({
            kind: 'channel',
            channel: `${pub.family}: ${pub.destination}`,
            from: app,
            call: { method: pub.family.toUpperCase(), path: pub.destination, config: pub.config, flow: pub.flow, label: pub.label, file: pub.file, line: pub.line },
            to: other,
            route: { method: pub.family.toUpperCase(), path: sub.destination, flow: sub.flow, file: sub.file, line: sub.line },
            sure: true,
          });
        }
      } else {
        addOutside(app, `${pub.family}: ${pub.destination}`, {
          method: 'PUBLISH',
          path: pub.destination,
          flow: pub.flow,
          label: pub.label,
          file: pub.file,
          line: pub.line,
        });
      }
    }

    // 3. Non-HTTP external backends (SAP, DB, Blob Storage, Salesforce, SFTP, SOAP, etc.)
    for (const b of app.backends || []) {
      for (const c of b.calls) addOutside(app, b.host, c);
    }
  }

  return { apps: surfaces, edges, outside: [...outside.values()] };
}

/**
 * The part of the map a request to `app`'s entry point `start` (a route, or null for every entry flow of the app) goes
 * through: the edges from the flows it reaches, then from the routes/listeners those reach, and so on.
 */
export function scenarioFrom(map, app, start, reaches) {
  const seen = new Set();
  const edges = [];
  const outside = [];
  const entryFlows = start
    ? [[app, start.flow]]
    : [...app.routes, ...(app.rawListeners || []), ...(app.channelsIn || [])].map((r) => [app, r.flow]);
  const queue = entryFlows.length ? entryFlows : (map.edges.filter((e) => e.from === app).map((e) => [app, e.call.flow]));
  while (queue.length) {
    const [a, flow] = queue.shift();
    if (!flow) continue;
    const key = `${a.name}\n${flow}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const flows = reaches(a, flow);
    for (const e of map.edges) {
      if (e.from === a && flows.has(e.call.flow) && !edges.includes(e)) { edges.push(e); queue.push([e.to, e.route.flow]); }
    }
    for (const o of map.outside) {
      if (o.from === a && o.calls.some((c) => flows.has(c.flow)) && !outside.includes(o)) outside.push(o);
    }
  }
  return { edges, outside };
}

/**
 * Full multi-hop upstream callers + multi-hop downstream callees around `app` (and optional `start` route):
 * traces backwards through callers' entry flows (`EAPI -> PAPI -> SAPI`) as well as forwards (`PAPI -> SAPI -> External`).
 */
export function connectedScenario(map, app, start, reaches) {
  const down = scenarioFrom(map, app, start, reaches);
  const upEdges = [];
  const visitedTargets = new Set();
  // Queue items: { targetApp, targetFlow: string | null } (null = any route/listener on targetApp)
  const queue = [{ targetApp: app, targetFlow: start ? start.flow : null }];

  while (queue.length) {
    const { targetApp, targetFlow } = queue.shift();
    const visitKey = `${targetApp.name}\n${targetFlow || '*'}`;
    if (visitedTargets.has(visitKey)) continue;
    visitedTargets.add(visitKey);

    for (const e of map.edges) {
      if (e.to !== targetApp) continue;
      if (targetFlow && e.route.flow && e.route.flow !== targetFlow) continue;
      if (!upEdges.includes(e) && !down.edges.includes(e)) upEdges.unshift(e);
      // Find which entry flows on `e.from` reach `e.call.flow` so upstream hops into `e.from` chain transitively
      const entries = [...(e.from.routes || []), ...(e.from.rawListeners || []), ...(e.from.channelsIn || [])];
      let matchedEntry = false;
      for (const ent of entries) {
        if (ent.flow && reaches(e.from, ent.flow).has(e.call.flow)) {
          matchedEntry = true;
          queue.push({ targetApp: e.from, targetFlow: ent.flow });
        }
      }
      if (!matchedEntry) queue.push({ targetApp: e.from, targetFlow: null });
    }
  }

  const edges = [...upEdges, ...down.edges];
  const involvedApps = new Set([app, ...edges.flatMap((e) => [e.from, e.to])]);
  return {
    apps: [...involvedApps],
    edges,
    outside: down.outside,
  };
}

/** The flows a flow runs: itself and every flow it references, transitively. */
export function flowsReached(project, name) {
  const out = new Set();
  if (!project) return out;
  const visit = (n) => {
    if (out.has(n)) return;
    const flow = project.flows.get(n);
    if (!flow) return;
    out.add(n);
    walkFlow(flow, (p) => { if (p.kind === 'flow-ref' && p.node.attrs.name && !p.node.attrs.name.includes('#[')) visit(p.node.attrs.name); });
  };
  visit(name);
  return out;
}

/** The map in words for the AI model: clearly separates internal repositories from external systems. */
export function describeMap({ edges = [], outside = [], apps = [] }) {
  const repoNames = apps.length
    ? apps.map((a) => a.name)
    : [...new Set([...edges.flatMap((e) => [e.from.name, e.to.name]), ...outside.map((o) => o.from.name)])];
  const edgeLines = edges.map((e) => (e.kind === 'channel'
    ? `- [REPO -> REPO via ${e.channel}] ${e.from.name} (${e.call.flow}, ${e.call.file}:${e.call.line}) publishes ${e.call.path} -> ${e.to.name} listener (${e.route.flow})`
    : `- [REPO -> REPO via HTTP] ${e.from.name} (${e.call.flow}, ${e.call.file}:${e.call.line}) calls ${e.call.method} ${e.call.path} -> ${e.to.name} ${e.route.method} ${e.route.path} (${e.route.flow})${e.sure ? '' : ' [matched by path/name]'}`));
  const extLines = outside.map((o) => `- [REPO -> EXTERNAL] ${o.from.name} calls external system ${o.host}: ${[...new Set(o.calls.map((c) => `${c.method} ${c.path}`))].slice(0, 6).join(', ')}`);

  return [
    '# Cross-Repository Service Map (verified from repository files)',
    repoNames.length ? `\n## Repositories inspected (${repoNames.length})\n${repoNames.map((n) => `- ${n}`).join('\n')}` : '',
    `\n## Repository-to-repository calls (${edgeLines.length})\n${edgeLines.join('\n') || 'No direct call between inspected repositories was matched.'}`,
    extLines.length ? `\n## External systems & backends (outside these repositories)\n${extLines.join('\n')}` : '',
    '\n## Diagramming rules\n- Represent repositories by their exact repository names and trace calls across them end-to-end; only represent items under "External systems & backends" as external systems.\n- In Mermaid diagrams, always wrap node and edge labels in double quotes (e.g. `A["app-name"] -->|"POST /orders"| B["other-app"]`) so slashes and parentheses parse cleanly.\n',
  ].filter(Boolean).join('\n');
}

const label = (s) => String(s).replace(/"/g, "'");

/** A Mermaid flowchart of edges (and outside systems): apps as boxes, async channels as thick arrows, outside systems as rounded boxes. */
export function mermaidOf({ edges, outside }) {
  const lines = ['flowchart LR'];
  const ids = new Map();
  const node = (key, text, shape) => {
    if (!ids.has(key)) { ids.set(key, `n${ids.size}`); lines.push(`  ${ids.get(key)}${shape[0]}"${label(text)}"${shape[1]}`); }
    return ids.get(key);
  };
  const arrows = new Map();
  for (const e of edges) {
    const a = node(`app:${e.from.name}`, e.from.name, ['[', ']']);
    const b = node(`app:${e.to.name}`, e.to.name, ['[', ']']);
    const arrow = e.kind === 'channel' ? '==>' : '-->';
    const text = e.kind === 'channel'
      ? (e.channel || `${e.route.method} ${e.route.path}`)
      : `${e.call.method === 'ANY' ? e.route.method : e.call.method} ${e.route.path}${e.sure ? '' : ' ?'}`;
    const k = `${a}|${arrow}|${b}|${text}`;
    arrows.set(k, { a, arrow, b, text, n: (arrows.get(k)?.n || 0) + 1 });
  }
  for (const { a, arrow, b, text, n } of arrows.values()) {
    lines.push(`  ${a} ${arrow}|"${label(text)}${n > 1 ? ` ×${n}` : ''}"| ${b}`);
  }
  for (const o of outside) {
    const a = node(`app:${o.from.name}`, o.from.name, ['[', ']']);
    const key = node(`host:${o.host}`, o.host, ['(', ')']);
    const what = [...new Set(o.calls.map((c) => `${c.method} ${c.path}`))];
    lines.push(`  ${a} -.->|"${label(what.slice(0, 2).join(', ') + (what.length > 2 ? ` +${what.length - 2}` : ''))}"| ${key}`);
  }
  return lines.join('\n');
}
