// GitHub (github.com) as a `host` for git-host.js. GitHub's API ignores the browser's sign-in, so private
// repositories (and more than 60 requests an hour) need a token the user creates once: read-only, kept in this
// browser's extension storage and sent only to api.github.com.

import { limiter, politely, isSha, branchIn, segmentsOf, limited, keep } from './git-host.js';
import { needToken as askToken } from './azure-devops.js';

const enc = encodeURIComponent;
const RESERVED = new Set(['settings', 'orgs', 'organizations', 'marketplace', 'explore', 'topics', 'notifications', 'login',
  'new', 'sponsors', 'features', 'enterprise', 'pricing', 'search', 'collections', 'trending', 'apps', 'codespaces', 'pulls', 'issues']);
export const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

/** {owner, repo, rest, url} of a repository page on github.com, or null. */
export function githubRepo(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname !== 'github.com') return null;
  const segs = segmentsOf(u);
  if (segs.length < 2 || RESERVED.has(segs[0].toLowerCase())) return null;
  return { owner: segs[0], repo: segs[1].replace(/\.git$/, ''), rest: segs.slice(2), url };
}

const needToken = (why) => Object.assign(new Error(why), { code: 'token', site: 'github.com', tokenUrl: TOKEN_URL });

/** opts: {fetch, token, apiOrigin (tests), limit, writeTokens: {site: token} for this browser session (pushes)} */
export function githubHost(loc, { fetch: rawFetch = globalThis.fetch.bind(globalThis), token = '', apiOrigin = '', limit = limiter(8), writeTokens = {} } = {}) {
  const fetch = politely(rawFetch);
  const api = apiOrigin || 'https://api.github.com';
  const base = `${api}/repos/${enc(loc.owner)}/${enc(loc.repo)}`;
  const trees = new Map();
  // ETag conditional cache for mutable GET endpoints: 304 Not Modified costs 0 GitHub rate-limit points.
  const etags = new Map();   // url -> {etag, data, link}

  async function call(url, { raw = false, missing = false, top = 0, method = 'GET', body, cache = false } = {}) {
    const out = [];
    let next = url;
    while (next) {
      const prev = cache && method === 'GET' ? etags.get(next) : null;
      const r = await limit(() => fetch(next, {
        method, body, credentials: 'omit',
        headers: {
          Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(prev?.etag ? { 'If-None-Match': prev.etag } : {}),
        },
      }));
      if (r.status === 304 && prev) {
        if (!top) return prev.data;
        out.push(...prev.data);
        next = out.length < top ? /<([^>]+)>;\s*rel="next"/.exec(prev.link || '')?.[1] : null;
        continue;
      }
      if (r.status === 404 && missing) return null;
      if (r.status === 401) throw needToken('The GitHub token was refused (expired or revoked). Enter a new one.');
      if (r.status === 403 || r.status === 429) {
        if (r.headers.get('x-ratelimit-remaining') === '0') {
          if (!token) throw needToken('GitHub allows 60 requests an hour without a token. A read-only token raises that to 5,000.');
          throw limited(r, 'GitHub', '');
        }
        const errText = r.status === 429 ? 'rate limit' : await r.clone().text().catch(() => '');
        if (r.status === 429 || r.headers.has('retry-after') || /secondary rate limit|rate limit/i.test(errText)) {
          throw limited(r, 'GitHub', token ? '' : ' A read-only token raises the limit to 5,000 requests an hour.');
        }
      }
      if (r.status === 404 && !token) throw needToken('This repository is private, or GitHub needs a token to show it.');
      if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${next.replace(api, '')}`);
      const data = raw ? await r.text() : await r.json();
      const etag = r.headers.get('etag');
      const link = r.headers.get('link') || '';
      if (cache && method === 'GET' && etag) {
        if (etags.size >= 200) etags.delete(etags.keys().next().value);
        etags.set(next, { etag, data, link });
      }
      if (raw || !top) return data;
      out.push(...data);
      next = out.length < top ? /<([^>]+)>;\s*rel="next"/.exec(link)?.[1] : null;
    }
    return out.slice(0, top);
  }

  async function graphql(query, variables) {
    const r = await call(`${api}/graphql`, { method: 'POST', body: JSON.stringify({ query, variables }) });
    if (r.errors?.length) throw new Error(r.errors[0].message);
    return r.data;
  }

  const fullTree = (sha) => {
    if (!trees.has(sha)) {
      const p = call(`${base}/git/trees/${sha}?recursive=1`).then((t) => (t.tree || []).filter((x) => x.type === 'blob').map((x) => ({ path: x.path, id: x.sha, mode: x.mode })));
      p.catch(() => trees.delete(sha));
      trees.set(sha, p);
    }
    return trees.get(sha);
  };
  const subject = (m) => (m || '').split('\n')[0];

  // pushes: a token that can write (the saved one is read-only), given for this browser session
  const NEED = `a fine-grained token with Contents: Read and write on ${loc.owner}/${loc.repo}`;
  async function write(url, method, body) {
    const t = writeTokens['github.com'] || token;
    if (!t) throw askToken('GitHub takes pushes from here only with a token.', 'github.com', TOKEN_URL, NEED);
    const r = await limit(() => fetch(url, {
      method, credentials: 'omit', body: body && JSON.stringify(body),
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
    }));
    const json = await r.json().catch(() => null);
    if (r.status === 401) throw askToken('GitHub refused the token (expired or revoked).', 'github.com', TOKEN_URL, NEED);
    if (r.status === 403 || r.status === 404) {
      if (/protected branch|rule/i.test(json?.message || '')) throw Object.assign(new Error(`GitHub refused the push: ${json.message}`), { code: 'denied' });
      throw askToken('The token cannot write to this repository.', 'github.com', TOKEN_URL, NEED);
    }
    if (r.status === 422 && /fast forward|already exists/i.test(json?.message || '')) {
      throw Object.assign(new Error('The branch changed on GitHub while pushing: push again to put the changes on top.'), { code: 'moved' });
    }
    if (!r.ok) throw new Error(`GitHub answered ${r.status}${json?.message ? `: ${json.message}` : ''}`);
    return json;
  }

  return {
    key: `github|${loc.owner}/${loc.repo}`,
    name: loc.repo,
    pageBranch: (names) => (['blob', 'tree', 'commits'].includes(loc.rest[0]) ? branchIn(loc.rest.slice(1), names) : ''),

    async refs() {
      if (token) {
        // With a token: default branch, branches with dates, and tags in 1 GraphQL query (paginating only if >100).
        const branches = [];
        const tags = [];
        let def = '';
        let bAfter = null;
        let tAfter = null;
        let needTags = true;
        do {
          const d = await graphql(`query($o:String!,$r:String!,$ba:String,$ta:String,$wt:Boolean!){repository(owner:$o,name:$r){
            defaultBranchRef{name}
            heads:refs(refPrefix:"refs/heads/",first:100,after:$ba){pageInfo{hasNextPage endCursor} nodes{name target{oid ... on Commit{committedDate}}}}
            tags:refs(refPrefix:"refs/tags/",first:100,after:$ta) @include(if:$wt){pageInfo{hasNextPage endCursor} nodes{name target{oid ... on Tag{target{oid}}}}}
          }}`, { o: loc.owner, r: loc.repo, ba: bAfter, ta: tAfter, wt: needTags });
          const repo = d.repository;
          if (!def) def = repo.defaultBranchRef?.name || '';
          if (repo.heads) {
            branches.push(...repo.heads.nodes.map((n) => ({ name: n.name, sha: n.target.oid, date: n.target.committedDate || '' })));
            bAfter = repo.heads.pageInfo.hasNextPage ? repo.heads.pageInfo.endCursor : null;
          }
          if (needTags && repo.tags) {
            tags.push(...repo.tags.nodes.map((n) => ({ name: n.name, sha: n.target?.target?.oid || n.target?.oid || '' })).filter((t) => t.sha));
            tAfter = repo.tags.pageInfo.hasNextPage ? repo.tags.pageInfo.endCursor : null;
            if (!tAfter) needTags = false;
          }
        } while (bAfter || (needTags && tAfter));
        return { default: def, branches, tags };
      }
      const info = await call(base, { cache: true });
      const [branches, tags] = await Promise.all([call(`${base}/branches?per_page=100`, { top: 1000, cache: true }), call(`${base}/tags?per_page=100`, { top: 1000, cache: true })]);
      return {
        default: info.default_branch,
        branches: branches.map((b) => ({ name: b.name, sha: b.commit.sha, date: '' })),
        tags: tags.map((t) => ({ name: t.name, sha: t.commit.sha })),
      };
    },

    async tree(sha, dir) {
      return (await fullTree(sha)).filter((f) => !dir || f.path.startsWith(`${dir}/`));
    },

    blob: (id) => call(`${base}/git/blobs/${id}`, { raw: true }),

    async item(sha, path) {
      if (trees.has(sha)) return (await fullTree(sha)).find((f) => f.path === path)?.id ?? null;
      const r = await call(`${base}/contents/${path.split('/').map(enc).join('/')}?ref=${sha}`, { missing: true });
      return r && !Array.isArray(r) && r.type === 'file' ? r.sha : null;
    },

    async commit(sha) {
      const c = await call(`${base}/commits/${sha}`);
      return {
        parents: (c.parents || []).map((p) => p.sha),
        author: c.commit?.author?.name || '',
        date: c.commit?.author?.date || '',
        subject: subject(c.commit?.message),
        changes: (c.files || []).map((f) => ({
          path: f.filename,
          status: f.status === 'added' ? 'A' : f.status === 'removed' ? 'D' : 'M',
          after: f.status === 'removed' ? null : f.sha || undefined,
          ...(f.status === 'added' ? { before: null } : {}),
        })),
      };
    },

    async commits(rev, path, top) {
      const list = await call(`${base}/commits?sha=${enc(rev)}${path ? `&path=${enc(path)}` : ''}&per_page=${Math.min(100, top)}`, { top });
      return list.map((c) => ({ sha: c.sha, author: c.commit?.author?.name || '', date: c.commit?.author?.date || '', subject: subject(c.commit?.message) }));
    },

    async mergeBase(a, b) {
      return (await call(`${base}/compare/${a}...${b}?per_page=1`)).merge_base_commit?.sha || null;
    },

    supportsBlobSha: true,

    /** Create a new branch pointing at `from` immediately on GitHub. */
    async createBranch({ branch, from }) {
      await write(`${base}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: from });
      return { sha: from };
    },

    /** One commit on `branch` (see git-host.js push): a tree on the start's, a commit, the branch moved to it. */
    async push({ branch, from, merge, changes, message, isNew }) {
      const start = await write(`${base}/git/commits/${from}`, 'GET');
      const modes = new Map((await fullTree(from).catch(() => [])).map((f) => [f.path, f.mode]));
      if (merge) {
        for (const f of await fullTree(merge).catch(() => [])) if (!modes.has(f.path)) modes.set(f.path, f.mode);
      }
      const tree = changes.length ? await write(`${base}/git/trees`, 'POST', {
        base_tree: start.tree.sha,
        tree: changes.map((c) => {
          const mode = modes.get(c.path) || '100644';
          if (c.sha !== undefined) return { path: c.path, mode, type: 'blob', sha: c.sha };
          return c.text == null ? { path: c.path, mode, type: 'blob', sha: null }
            : { path: c.path, mode, type: 'blob', content: c.text };
        }),
      }) : { sha: start.tree.sha };
      const commit = await write(`${base}/git/commits`, 'POST', { message, tree: tree.sha, parents: [from, ...(merge ? [merge] : [])] });
      if (isNew) await write(`${base}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: commit.sha });
      else await write(`${base}/git/refs/heads/${branch.split('/').map(enc).join('/')}`, 'PATCH', { sha: commit.sha, force: false });
      return { sha: commit.sha };
    },

    prUrl: (branch, target, title = '') => `https://github.com/${enc(loc.owner)}/${enc(loc.repo)}/compare/${target.split('/').map(enc).join('/')}...${branch.split('/').map(enc).join('/')}?expand=1${title ? `&title=${enc(title)}` : ''}`,

    /**
     * A comment on a pull request at a line of the new version of a file, or an overall comment when path/line omitted. -> {inline}
     */
    async comment({ path, line, body, prId }) {
      const n = prId || (loc.rest[0] === 'pull' && /^\d+$/.test(loc.rest[1] || '') ? loc.rest[1] : null);
      if (!n) throw new Error('Not a pull request.');
      const t = writeTokens['github.com'] || token;
      const need = `a fine-grained token with Pull requests: Read and write on ${loc.owner}/${loc.repo}`;
      if (!t) throw askToken('GitHub takes comments from here only with a token.', 'github.com', TOKEN_URL, need);
      const post = async (url, payload) => {
        const r = await limit(() => fetch(url, { method: 'POST', credentials: 'omit', body: JSON.stringify(payload),
          headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', Authorization: `Bearer ${t}` } }));
        const json = await r.json().catch(() => null);
        if (r.status === 401) throw askToken('GitHub refused the token (expired or revoked).', 'github.com', TOKEN_URL, need);
        if (r.status === 403 || r.status === 404) throw askToken('The token cannot comment on this pull request.', 'github.com', TOKEN_URL, need);
        return { r, json };
      };
      if (path && line) {
        const pr = await call(`${base}/pulls/${n}`);
        const { r, json } = await post(`${base}/pulls/${n}/comments`, { body, commit_id: pr.head.sha, path, line, side: 'RIGHT' });
        if (r.ok) return { inline: true };
        if (r.status !== 422) throw new Error(`GitHub answered ${r.status}${json?.message ? `: ${json.message}` : ''}`);
      }
      const content = !path ? body : `\`${path}${line ? `:${line}` : ''}\`\n\n${body}`;
      const { r, json } = await post(`${base}/issues/${n}/comments`, { body: content });
      if (!r.ok) throw new Error(`GitHub answered ${r.status}${json?.message ? `: ${json.message}` : ''}`);
      return { inline: false };
    },

    /** Submit a PR review (APPROVE / REQUEST_CHANGES / COMMENT) on GitHub. */
    async reviewPr({ prId, verdict = 'comment', body = '' }) {
      const n = prId || (loc.rest[0] === 'pull' && /^\d+$/.test(loc.rest[1] || '') ? loc.rest[1] : null);
      if (!n) throw new Error('Not a pull request.');
      const t = writeTokens['github.com'] || token;
      const need = `a fine-grained token with Pull requests: Read and write on ${loc.owner}/${loc.repo}`;
      if (!t) throw askToken('GitHub takes reviews from here only with a token.', 'github.com', TOKEN_URL, need);
      const EVENT = { approve: 'APPROVE', approve_suggestions: 'APPROVE', request_changes: 'REQUEST_CHANGES', reject: 'REQUEST_CHANGES', comment: 'COMMENT' };
      const event = EVENT[verdict] || 'COMMENT';
      const payload = { event, body: body.trim() || (event === 'REQUEST_CHANGES' ? 'Changes requested via M4View.' : '') };
      const r = await limit(() => fetch(`${base}/pulls/${n}/reviews`, {
        method: 'POST', credentials: 'omit', body: JSON.stringify(payload),
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      }));
      const json = await r.json().catch(() => null);
      if (r.status === 401) throw askToken('GitHub refused the token (expired or revoked).', 'github.com', TOKEN_URL, need);
      if (r.status === 403 || r.status === 404) throw askToken('The token cannot submit reviews on this pull request.', 'github.com', TOKEN_URL, need);
      if (!r.ok) throw new Error(`GitHub answered ${r.status}${json?.message ? `: ${json.message}` : ''}`);
      return { ok: true, verdict };
    },

    async pullRequests() {
      const list = await call(`${base}/pulls?state=open&per_page=50`);
      return (list || []).map((p) => {
        const same = p.head?.repo?.full_name === p.base?.repo?.full_name;
        return {
          id: String(p.number),
          title: p.title || `PR #${p.number}`,
          author: p.user?.login || '',
          draft: !!p.draft,
          date: p.updated_at || p.created_at || '',
          source: same ? p.head.ref : '',
          target: p.base.ref,
          ...(!same ? { fork: true, sourceLabel: p.head?.label || p.head?.ref || 'fork' } : {}),
          ...(p.head?.sha ? { headSha: p.head.sha } : {}),
          ...(p.base?.sha ? { baseSha: p.base.sha } : {}),
          url: p.html_url || `https://github.com/${enc(loc.owner)}/${enc(loc.repo)}/pull/${p.number}`,
        };
      });
    },

    async pullRequest() {
      if (loc.rest[0] !== 'pull' || !/^\d+$/.test(loc.rest[1] || '')) return null;
      const p = await call(`${base}/pulls/${loc.rest[1]}`);
      const same = p.head?.repo?.full_name === p.base?.repo?.full_name;
      const merged = Boolean(p.merged || p.merged_at);
      const mergeSha = p.merge_commit_sha || '';
      const meta = {
        id: String(p.number),
        title: p.title || `PR #${p.number}`,
        url: p.html_url || '',
        ...(merged ? { merged: true } : {}),
        ...(mergeSha ? { mergeSha } : {}),
      };
      if (same) return { ...meta, source: p.head.ref, target: p.base.ref, ...(p.head?.sha ? { headSha: p.head.sha } : {}), ...(p.base?.sha ? { baseSha: p.base.sha } : {}) };
      return { ...meta, source: '', target: p.base.ref, fork: true, sourceLabel: p.head?.label || p.head?.ref || 'fork', headSha: p.head?.sha || '', baseSha: p.base?.sha || '' };
    },

    async sibling(name) {
      const r = await call(`${api}/repos/${enc(loc.owner)}/${enc(name)}`, { missing: true }).catch(() => null);
      return r ? githubHost({ ...loc, repo: r.name, rest: [], url: '' }, { fetch: rawFetch, token, apiOrigin, limit, writeTokens }) : null;
    },

    async repos() {
      const list = await call(`${api}/orgs/${enc(loc.owner)}/repos?per_page=100`, { top: 1000, missing: true, cache: true }).catch(() => null)
        ?? await call(`${api}/users/${enc(loc.owner)}/repos?per_page=100`, { top: 1000, cache: true });
      return (list || []).filter((r) => !r.archived).map((r) => ({
        name: r.name, url: r.html_url, defaultBranch: r.default_branch,
        open: () => githubHost({ ...loc, repo: r.name, rest: [], url: '' }, { fetch: rawFetch, token, apiOrigin, limit, writeTokens }),
      }));
    },

    /**
     * Batched GraphQL read for org-wide views (Libraries, Services Map, Chores): reads up to 10 repositories per
     * single GraphQL query (separate 5,000 pts/hr quota), returning Map(repoName -> {sha, branch, pomId, pomText, files?}).
     * Repositories with nested resource subtrees omit `files` so git-host.js falls back to full tree cleanly.
     */
    batchOwnerFiles: token ? async (repos, { withAppFiles = false } = {}) => {
      const out = new Map();
      const CHUNK = 10;
      const appFields = withAppFiles ? `
        mule:object(expression:"HEAD:src/main/mule"){... on Tree{entries{name oid type object{... on Blob{text}}}}}
        res:object(expression:"HEAD:src/main/resources"){... on Tree{entries{name oid type object{... on Blob{text}}}}}
      ` : '';
      for (let i = 0; i < repos.length; i += CHUNK) {
        const slice = repos.slice(i, i + CHUNK);
        const fields = slice.map((r, j) => `r${j}:repository(owner:${JSON.stringify(loc.owner)},name:${JSON.stringify(r.name)}){
          defaultBranchRef{name target{oid}}
          pom:object(expression:"HEAD:pom.xml"){... on Blob{oid text}}
          ${appFields}
        }`).join('\n');
        let d;
        try { d = await graphql(`query{${fields}}`, {}); } catch { continue; }
        slice.forEach((r, j) => {
          const node = d?.[`r${j}`];
          if (!node) return;
          const branch = node.defaultBranchRef?.name || r.defaultBranch;
          const sha = node.defaultBranchRef?.target?.oid || '';
          const pomId = node.pom?.oid || null;
          const pomText = typeof node.pom?.text === 'string' ? node.pom.text : null;
          const rKey = `github|${loc.owner}/${r.name}`;
          if (sha && pomId) {
            keep(`${rKey}|item|${sha}|pom.xml`, pomId);
            if (pomText != null) keep(`${rKey}|blob|${pomId}`, pomText);
          }
          let files = null;
          if (withAppFiles && pomText != null && node.mule?.entries) {
            const muleEntries = node.mule.entries;
            const resEntries = node.res?.entries || [];
            const hasSubTree = muleEntries.some((e) => e.type === 'tree') || resEntries.some((e) => e.type === 'tree');
            if (!hasSubTree) {
              const texts = new Map([['pom.xml', pomText]]);
              let ok = true;
              for (const e of muleEntries) {
                if (!e.name.endsWith('.xml')) continue;
                if (typeof e.object?.text !== 'string') { ok = false; break; }
                texts.set(`src/main/mule/${e.name}`, e.object.text);
                if (e.oid) keep(`${rKey}|blob|${e.oid}`, e.object.text);
              }
              if (ok) {
                for (const e of resEntries) {
                  if (!/\.(ya?ml|properties)$/.test(e.name)) continue;
                  if (typeof e.object?.text !== 'string') { ok = false; break; }
                  texts.set(`src/main/resources/${e.name}`, e.object.text);
                  if (e.oid) keep(`${rKey}|blob|${e.oid}`, e.object.text);
                }
              }
              if (ok) files = texts;
            }
          }
          out.set(r.name, { sha, branch, pomId, pomText, files });
        });
      }
      return out;
    } : undefined,
  };
}
