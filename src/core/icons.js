// Icon packs are swappable. "builtin" is 100% original geometric SVG artwork drawn for M4View
// with zero third-party or vendor logos.
// Users who own a local Anypoint Studio installation may optionally load icons from their own
// local machine at runtime through the local helper (nothing is redistributed).

const COLORS = {
  flow: '#4F46E5',      // indigo: flows, sub-flows, flow-ref, async, scheduler
  router: '#D97706',    // amber: choice, scatter-gather, first-successful, round-robin
  scope: '#2563EB',     // blue: foreach, parallel-foreach, until-successful, try
  transform: '#0D9488', // teal: ee:transform, set-payload, set-variable, cache
  error: '#DC2626',     // crimson: raise-error, on-error-propagate, error-handler
  warn: '#EA580C',      // orange-red: on-error-continue
  batch: '#7C3AED',     // violet: batch scopes
  logger: '#475569',    // slate: logger
  http: '#0284C7',      // ocean: http, apikit, sockets, wsc
  db: '#1D4ED8',        // cobalt: database
  file: '#0891B2',      // cyan: file, sftp, ftp, smb
  msg: '#9333EA',       // purple: jms, vm, amqp, kafka, anypoint-mq, solace, sqs
  mail: '#DB2777',      // pink: email
  store: '#0F766E',     // deep teal: os (object store), redis, compression
  valid: '#059669',     // emerald: validation
  munit: '#16A34A',     // green: munit, munit-tools
  code: '#334155',      // slate-dark: java, scripting, xml-module, json
  sec: '#B45309',       // bronze: crypto, tls, oauth, secure
};

// 24x24 clean-room geometric stroke glyphs (path + category color), authored for M4View.
const GLYPHS = {
  'core:flow': ['M5 12h12M13 8l4 4-4 4', COLORS.flow],
  'core:sub-flow': ['M4 12h8M9 9l3 3-3 3M14 7h6v10h-6', COLORS.flow],
  'core:flow-ref': ['M7 18v-7a4 4 0 0 1 4-4h7M15 4l3 3-3 3', COLORS.flow],
  'core:async': ['M13 3L6 13h5l-1 8 7-10h-5z', COLORS.flow],
  'core:scheduler': ['M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM12 8v4.5l3 2', COLORS.flow],

  'core:choice': ['M4 12h5l5-5h5M9 12l5 5h5M16 5l3 2-3 2M16 15l3 2-3 2', COLORS.router],
  'core:scatter-gather': ['M4 12h4l4-5h7M8 12h11M8 12l4 5h7', COLORS.router],
  'core:first-successful': ['M5 12h9M11 8l4 4-4 4M18 6v12', COLORS.router],
  'core:round-robin': ['M12 5a7 7 0 1 1-7 7M5 7v5h5', COLORS.router],

  'core:foreach': ['M18 9a6.5 6.5 0 1 0 1 5M19 4v5h-5', COLORS.scope],
  'core:parallel-foreach': ['M17 8a6 6 0 1 0 1 5M18 4v4h-4M8 12h4M8 15h4', COLORS.scope],
  'core:until-successful': ['M5 12a7 7 0 0 1 12-5l2 2M19 4v5h-5M19 12a7 7 0 0 1-12 5', COLORS.scope],
  'core:try': ['M12 3.5l7 3v5.5c0 4.2-3 7.2-7 8.5-4-1.3-7-4.3-7-8.5V6.5zM9 12l2 2 4-4', COLORS.scope],

  'core:logger': ['M7 6h10M7 10h10M7 14h10M7 18h6', COLORS.logger],
  'core:set-payload': ['M6 6h12v12H6zM9 12h6M12 9v6', COLORS.transform],
  'core:set-variable': ['M5 8l5 8M10 8l-5 8M13 10h6M13 14h6', COLORS.transform],
  'core:remove-variable': ['M5 8l5 8M10 8l-5 8M13 12h6', COLORS.transform],
  'ee:transform': ['M5 9h12l-3-3M19 15H7l3 3', COLORS.transform],
  'ee:cache': ['M6 7c0-1.7 2.7-3 6-3s6 1.3 6 3-2.7 3-6 3-6-1.3-6-3zM6 7v10c0 1.7 2.7 3 6 3s6-1.3 6-3V7M6 12c0 1.7 2.7 3 6 3s6-1.3 6-3', COLORS.store],

  'core:raise-error': ['M12 4l8.5 15h-17zM12 10v4M12 16.5v.5', COLORS.error],
  'core:error-handler': ['M12 4l8.5 15h-17zM12 10v4M12 16.5v.5', COLORS.error],
  'core:on-error-continue': ['M10 5l7 12H3zM10 10v3M10 15v.5M18 9l3 3-3 3', COLORS.warn],
  'core:on-error-propagate': ['M12 6l7 12H5zM12 11v3M12 16v.5M12 2v2', COLORS.error],

  'batch:job': ['M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4', COLORS.batch],
  'batch:step': ['M4 10l8-4 8 4-8 4zM4 14l8 4 8-4', COLORS.batch],
  'batch:aggregator': ['M6 6h12M8 10h8M10 14h4M12 18v.5', COLORS.batch],

  'http:listener': ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.5 2.5 2.5 13.5 0 16M12 4c-2.5 2.5-2.5 13.5 0 16', COLORS.http],
  'http:request': ['M11 4a7 7 0 1 0 0 14M4 11h7M11 4c-2 2-2 12 0 14M15 13l5 5M20 13v5h-5', COLORS.http],
  'apikit:router': ['M4 12h5M9 12l5-6h6M9 12h11M9 12l5 6h6', COLORS.http],
  'apikit:console': ['M5 6h14v12H5zM8 10l3 2-3 2M13 14h3', COLORS.http],

  // Generic category glyphs for standard technical protocol connectors (zero vendor logos)
  'cat:http': ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.5 2.5 2.5 13.5 0 16M12 4c-2.5 2.5-2.5 13.5 0 16', COLORS.http],
  'cat:db': ['M6 7c0-1.7 2.7-3 6-3s6 1.3 6 3-2.7 3-6 3-6-1.3-6-3zM6 7v10c0 1.7 2.7 3 6 3s6-1.3 6-3V7M6 12c0 1.7 2.7 3 6 3s6-1.3 6-3', COLORS.db],
  'cat:file': ['M4 7h6l2 2h8v9H4z', COLORS.file],
  'cat:msg': ['M4 7h16v10H4zM4 8l8 5 8-5', COLORS.msg],
  'cat:mail': ['M4 6h16v12H4zM4 7l8 6 8-6', COLORS.mail],
  'cat:store': ['M5 7h14v4H5zM5 13h14v4H5zM8 9h.01M8 15h.01', COLORS.store],
  'cat:valid': ['M12 3.5l7 3v5.5c0 4.2-3 7.2-7 8.5-4-1.3-7-4.3-7-8.5V6.5zM9 12l2 2 4-4', COLORS.valid],
  'cat:munit': ['M9 4h6M10 4v5l-4.5 8.5A1.5 1.5 0 0 0 6.8 20h10.4a1.5 1.5 0 0 0 1.3-2.5L14 9V4M8 15h8', COLORS.munit],
  'cat:code': ['M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12', COLORS.code],
  'cat:sec': ['M7 11V8a5 5 0 0 1 10 0v3M6 11h12v8H6zM12 14v2', COLORS.sec],
  generic: ['M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01', COLORS.flow],
};

const PREFIX_CATEGORY = {
  http: 'cat:http', https: 'cat:http', apikit: 'cat:http', 'apikit-soap': 'cat:http',
  'apikit-asyncapi': 'cat:http', 'apikit-odata': 'cat:http', sockets: 'cat:http', wsc: 'cat:http',
  websocket: 'cat:http', wss: 'cat:http',
  db: 'cat:db', jdbc: 'cat:db', mongodb: 'cat:db', cassandra: 'cat:db', dynamodb: 'cat:db',
  file: 'cat:file', sftp: 'cat:file', ftp: 'cat:file', ftps: 'cat:file', smb: 'cat:file',
  jms: 'cat:msg', vm: 'cat:msg', amqp: 'cat:msg', kafka: 'cat:msg', 'anypoint-mq': 'cat:msg',
  solace: 'cat:msg', mqtt: 'cat:msg', sqs: 'cat:msg', sns: 'cat:msg', pubsub: 'cat:msg',
  'azure-service-bus-messaging': 'cat:msg', 'azure-eventhubs': 'cat:msg', ibmmq: 'cat:msg',
  email: 'cat:mail', smtp: 'cat:mail', imap: 'cat:mail', pop3: 'cat:mail',
  os: 'cat:store', redis: 'cat:store', compression: 'cat:store', aggregators: 'cat:store',
  validation: 'cat:valid',
  munit: 'cat:munit', 'munit-tools': 'cat:munit',
  java: 'cat:code', scripting: 'cat:code', 'xml-module': 'cat:code', json: 'cat:code',
  dw: 'cat:code', groovy: 'cat:code',
  crypto: 'cat:sec', tls: 'cat:sec', oauth: 'cat:sec', 'secure-properties': 'cat:sec',
  'api-gateway': 'cat:sec', 'spring-security': 'cat:sec',
};

const ALIASES = {
  'core:when': 'core:choice', 'core:otherwise': 'core:choice', 'core:route': 'core:scatter-gather',
  'core:idempotent-message-validator': 'core:try', 'core:parse-template': 'ee:transform',
  'ee:dynamic-evaluate': 'ee:transform', 'ee:invalidate-cache': 'ee:cache', 'ee:invalidate-key': 'ee:cache',
  'batch:on-complete': 'batch:aggregator',
};

const svgUri = (svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

function glyphIcon(path, color = COLORS.flow) {
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">` +
    `<circle cx="24" cy="24" r="23" fill="${color}"/>` +
    `<circle cx="24" cy="24" r="22" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="1.5"/>` +
    `<g transform="translate(12 12)" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></g>` +
    `</svg>`,
  );
}

function hue(s) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function monogram(prefix) {
  const parts = prefix.split(/[^a-z0-9]+/i).filter(Boolean);
  let text = parts.length > 1
    ? parts.map((p) => p[0]).join('').slice(0, 3)
    : (parts[0] || '?').slice(0, 3);
  text = text.toUpperCase() || '?';
  const size = text.length <= 2 ? 17 : 13.5;
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">` +
    `<circle cx="24" cy="24" r="23" fill="hsl(${hue(prefix)} 52% 44%)"/>` +
    `<circle cx="24" cy="24" r="22" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="1.5"/>` +
    `<text x="24" y="24" dy=".36em" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-weight="700" font-size="${size}" letter-spacing=".02em" fill="#fff">${text}</text>` +
    `</svg>`,
  );
}

export class Icons {
  constructor() {
    this.packs = new Map([['builtin', { name: 'Built-in' }]]);
    this.active = 'builtin';
    this.cache = new Map();
  }

  /** Load a file pack (e.g. from the user's own local Studio / ~/.m2 via the optional helper). */
  async loadPack(id, baseUrl, init = {}) {
    try {
      const res = await fetch(new URL('pack.json', baseUrl), init);
      if (!res.ok) return false;
      const manifest = await res.json();
      if (!manifest?.icons || !Object.keys(manifest.icons).length) return false;
      this.packs.set(id, {
        name: manifest.name || id,
        base: baseUrl,
        manifest,
        studioCount: manifest.studioCount || 0,
        m2Count: manifest.m2Count || 0,
      });
      return true;
    } catch {
      return false;
    }
  }

  meta(id = this.active) {
    const p = this.packs.get(id);
    if (!p) return null;
    return {
      id,
      name: p.name,
      studioCount: p.studioCount || 0,
      m2Count: p.m2Count || 0,
      total: p.manifest?.icons ? Object.keys(p.manifest.icons).length : 0,
    };
  }

  /** True when the active pack (e.g. local Studio / ~/.m2) supplies a real icon for `key` instead of falling back to built-in defaults. */
  hasPackIcon(key) {
    const [prefix] = key.split(':');
    const pack = this.packs.get(this.active);
    const icons = pack?.manifest?.icons;
    return !!(icons && (icons[key] ?? icons[ALIASES[key]] ?? icons[`${prefix}:*`]));
  }

  use(id) {
    if (this.packs.has(id)) {
      this.active = id;
      this.cache.clear();
    }
  }

  url(key) {
    if (!this.cache.has(key)) this.cache.set(key, this.#resolve(key));
    return this.cache.get(key);
  }

  #resolve(key) {
    const [prefix] = key.split(':');
    const pack = this.packs.get(this.active);
    const icons = pack.manifest?.icons;
    if (icons) {
      const file = icons[key] ?? icons[ALIASES[key]] ?? icons[`${prefix}:*`];
      if (file) return new URL(file, pack.base).href;
    }
    const exact = GLYPHS[key] ?? GLYPHS[ALIASES[key]];
    if (exact) return glyphIcon(exact[0], exact[1]);
    const cat = PREFIX_CATEGORY[prefix];
    if (cat && GLYPHS[cat]) return glyphIcon(GLYPHS[cat][0], GLYPHS[cat][1]);
    if (prefix === 'core' || prefix === 'ee') return glyphIcon(GLYPHS.generic[0], GLYPHS.generic[1]);
    return monogram(prefix);
  }
}
