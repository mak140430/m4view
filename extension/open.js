// Opening the viewer on a page; shared by the toolbar button and the setup page. Repositories on a host the viewer
// reads directly (Azure DevOps) need nothing else; other pages go to the local helper, which finds a clone.

import { readsDirectly } from './src/adapters/remote.js';

export const HOST = 'mule_flow_viewer.helper';
// openIn: where the toolbar button opens the viewer, 'tab' or 'panel' (Chrome's side panel, next to the page)
// edge: the arrow on the right edge of code host pages (edge.js)
export const DEFAULTS = { roots: [], openIn: 'tab', edge: true, localStudioIcons: false };

export const ask = (msg) => chrome.runtime.sendNativeMessage(HOST, msg)
  .catch((e) => ({ ok: false, error: 'no-helper', message: e.message }));

/**
 * page: {url, title, selection}. Opens the viewer, or the setup page when the helper could not serve it.
 * where: {index, openerTabId} for a new tab, {replace: tabId} to load it in that tab, {self: true} to load it in this
 * page (the side panel has no tab), or {urlOnly: true} to only return its URL.
 */
// what each open hands the viewer, kept for the session: the last ones only, or the session's 10 MB fill up
const KEEP_OPENS = 30;
async function handOver(key, value) {
  const { opens = [] } = await chrome.storage.session.get({ opens: [] });
  const keep = [...opens, key];
  const drop = keep.splice(0, Math.max(0, keep.length - KEEP_OPENS));
  if (drop.length) await chrome.storage.session.remove(drop);
  await chrome.storage.session.set({ [key]: value, opens: keep });
}

const NON_REPO_HOSTS = new Set([
  'chromewebstore.google.com', 'chrome.google.com', 'mail.google.com', 'docs.google.com',
  'drive.google.com', 'calendar.google.com', 'www.google.com', 'google.com',
  'www.linkedin.com', 'linkedin.com', 'www.youtube.com', 'youtube.com',
  'x.com', 'twitter.com', 'app.slack.com', 'teams.microsoft.com',
  'outlook.office.com', 'outlook.live.com', 'windows.cloud.microsoft',
  'chatgpt.com', 'claude.ai', 'gemini.google.com',
]);

function isObviouslyNotRepo(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const h = u.hostname.toLowerCase();
    return NON_REPO_HOSTS.has(h) || h.endsWith('.chromewebstore.google.com');
  } catch {
    return true;
  }
}

export async function openPage(page, where = {}) {
  const key = crypto.randomUUID();
  let ok = true;
  if (readsDirectly(page.url)) {
    // read in the viewer with the browser's own sign-in (apiOrigin: tests' stand-in for the host)
    await handOver(key, { ...page, link: page.url, remote: { url: page.url, apiOrigin: page.apiOrigin || '' } });
  } else if (isObviouslyNotRepo(page.url)) {
    ok = false;
    await handOver(key, {
      ...page,
      link: page.url,
      server: null,
      reply: { ok: false, error: 'not-repo', message: 'This tab is not a Git repository. Open a Mule 4 repo on Azure DevOps, GitHub, GitLab, or Bitbucket — or open a local project folder directly.' },
    });
  } else {
    const { roots } = await chrome.storage.sync.get(DEFAULTS);
    const reply = await ask({ type: 'open', url: page.url, title: page.title, text: page.text || '', roots });
    ok = reply.ok;
    // handed over by key, so the token never appears in a URL or the history
    await handOver(key, { ...page, link: page.url, server: reply.ok ? { base: reply.base, token: reply.token } : null, reply });
  }
  const url = chrome.runtime.getURL(ok ? `viewer/index.html#s=${key}` : `setup.html#s=${key}`);
  if (where.urlOnly) return url;
  if (where.self) return location.replace(url);
  if (where.replace != null) return chrome.tabs.update(where.replace, { url });
  return chrome.tabs.create({ url, ...(where.index != null ? { index: where.index } : {}), ...(where.openerTabId != null ? { openerTabId: where.openerTabId } : {}) });
}
