// A pull request reviewed by Claude Code or Codex: comments tied to the elements it adds or changes (a step, a flow,
// a global element, or a line of another file), shown on the canvas, each posted to the pull request only when its
// Post is clicked. The model sees the diff of each changed file and the list of changed elements with their ids.

import { walkFlow } from './model.js';
import { unifiedDiff } from './edits.js';
import { checks } from './lint.js';

const SEVERITIES = ['issue', 'suggestion', 'question'];
const VERDICTS = ['approve', 'approve_suggestions', 'request_changes'];
const DIFF_BUDGET = 160_000;

/** Core runtime files first so large PRs never truncate Mule flows or DataWeave behind test fixtures. */
function diffPriority(path) {
  if (/^src\/main\/mule\/.+\.xml$/.test(path)) return 0;
  if (/^src\/main\/resources\/.+\.dwl$/.test(path)) return 1;
  if (path === 'pom.xml') return 2;
  if (/^src\/main\/resources\/.+\.(ya?ml|properties)$/.test(path)) return 3;
  return 4;
}

/** Static-check issues introduced by the PR (absent on base) so the model does not waste tokens repeating them. */
function newStaticFindings(d) {
  if (!d.head?.configs || !d.base?.configs) return [];
  try {
    const key = (c) => `${c.rule}|${c.file || ''}|${c.flow || ''}|${c.message}`;
    const baseSet = new Set(checks(d.base).map(key));
    return checks(d.head).filter((c) => c.severity !== 'info' && !baseSet.has(key(c))).slice(0, 15);
  } catch {
    return [];
  }
}

/** The elements a comparison adds or changes, on its new side: [{id, file, line, label, key, diff, reasons, flow}]. */
export function changedElements(d) {
  const out = [];
  const add = (item, flow) => {
    if (!item.node?.line) return;
    out.push({ id: item.id, file: item.file, line: item.node.line, label: item.name && item.kind !== 'processor' ? item.name : item.label, key: item.key, diff: item.diff, reasons: item.reasons || [], flow: flow?.name || null });
  };
  for (const c of d.configs.values()) {
    for (const g of c.globals || []) if (g.diff === 'added' || g.diff === 'changed') add(g, null);
    for (const f of c.flows) {
      if (f.diff === 'added') { add(f, f); continue; }
      walkFlow(f, (p) => { if (p.diff === 'added' || p.diff === 'changed') add(p, f); });
    }
  }
  return out;
}

/** What is sent: the instructions with the changed elements in `text`, each changed file's diff in `files`. */
export function reviewRequest(d, { title, includeSummary = false }) {
  const elements = changedElements(d);
  const files = [];
  let used = 0;
  const ordered = [...d.files].filter((f) => f.status !== 'removed').sort((a, b) => diffPriority(a.path) - diffPriority(b.path) || a.path.localeCompare(b.path));
  for (const f of ordered) {
    const patch = unifiedDiff(f.path, d.base.texts.get(f.path) ?? null, d.head.texts.get(f.path) ?? null);
    if (used + patch.length > DIFF_BUDGET) { files.push({ path: `${f.path}.diff`, text: '(too large to send: not reviewed)' }); continue; }
    used += patch.length;
    files.push({ path: `${f.path}.diff`, text: patch });
  }
  const list = elements.map((e) => `- [${e.id}] ${e.file}:${e.line} ${e.key} "${e.label}" ${e.diff}${e.reasons.length ? ` (${e.reasons.join(', ')})` : ''}${e.flow ? ` in flow ${e.flow}` : ''}`).join('\n');
  const linted = newStaticFindings(d);
  const lintNote = linted.length
    ? `\n\nAlready flagged by automated static checks (do not repeat these; focus on deeper logic, DataWeave, error handling and integration issues):\n${linted.map((c) => `- ${c.file || ''}${c.line ? `:${c.line}` : ''} [${c.rule}] ${c.message}`).join('\n')}`
    : '';
  const formatInstr = includeSummary
    ? `Reply with ONLY a JSON object, no code fence, no other text:
{"summary": "<concise 2-4 sentence overall assessment of what changed, key risks, and readiness to merge>", "verdict": "approve" | "approve_suggestions" | "request_changes", "comments": [{"id": "<an id from the list, or empty>", "file": "<path>", "line": <line in the new version>, "severity": "issue" | "suggestion" | "question", "comment": "<what is wrong and what to do, in one to three sentences>"}]}
Use an element's id when the comment is about it. Use an empty comments array [] when nothing needs a line comment.`
    : `Reply with ONLY a JSON array, no code fence, no other text. Each item: {"id": "<an id from the list, or empty>", "file": "<path>", "line": <line in the new version>, "severity": "issue" | "suggestion" | "question", "comment": "<what is wrong and what to do, in one to three sentences>"}. Use an element's id when the comment is about it. Reply [] when nothing needs a comment.`;
  const text = `Review this MuleSoft (Mule 4) pull request, ${title}, as a senior Mule developer would before approving it. The attached files are the diff of each changed file.

Comment only on what this pull request adds or changes, and only where it matters: bugs, wrong error handling, a missing or wrong config-ref or flow-ref, DataWeave mistakes, secrets or hosts written in the XML, performance or reliability problems, missing tests. No praise, no filler, no comment on formatting. Fewer, better comments.

Changed elements (id, file:line of the new version, kind, label, how it changed):
${list || '(none: only other files changed)'}${lintNote}

${formatInstr}`;
  return { text, files, elements };
}

/** The first JSON object or array in a reply (a code fence or words around it are dropped). */
function jsonIn(text) {
  const s = text.replace(/```(?:json)?/g, '');
  const objStart = s.indexOf('{');
  const arrStart = s.indexOf('[');
  // Prefer top-level object when it precedes any array (summary+comments format)
  if (objStart >= 0 && (arrStart < 0 || objStart < arrStart)) {
    for (let end = s.lastIndexOf('}'); end > objStart; end = s.lastIndexOf('}', end - 1)) {
      try {
        const v = JSON.parse(s.slice(objStart, end + 1));
        if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.comments)) return v;
      } catch { /* try shorter */ }
    }
  }
  for (let end = s.lastIndexOf(']'); arrStart >= 0 && end > arrStart; end = s.lastIndexOf(']', end - 1)) {
    try { const v = JSON.parse(s.slice(arrStart, end + 1)); if (Array.isArray(v)) return v; } catch { /* a shorter one */ }
  }
  return null;
}

/**
 * The comments (and optional overall summary + verdict) in a reply.
 * -> {comments: [{id, file, line, severity, comment, label}], summary?: string, verdict?: string, error?}
 */
export function parseReview(text, elements, d) {
  const parsed = jsonIn(text || '');
  if (!parsed) return { comments: [], error: 'The answer was not a list of comments.' };
  const items = Array.isArray(parsed) ? parsed : parsed.comments;
  const summary = !Array.isArray(parsed) && typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const verdict = !Array.isArray(parsed) && VERDICTS.includes(parsed.verdict) ? parsed.verdict : '';
  const byId = new Map(elements.map((e) => [e.id, e]));
  const files = new Set(d.files.filter((f) => f.status !== 'removed').map((f) => f.path));
  const comments = [];
  for (const it of items) {
    const comment = typeof it?.comment === 'string' ? it.comment.trim() : '';
    if (!comment) continue;
    const severity = SEVERITIES.includes(it.severity) ? it.severity : 'suggestion';
    const el = byId.get(String(it.id || ''));
    if (el) { comments.push({ id: el.id, file: el.file, line: el.line, severity, comment, label: el.label }); continue; }
    const file = typeof it.file === 'string' ? it.file.replace(/^\/+/, '') : '';
    const line = Number.isInteger(it.line) && it.line > 0 ? it.line : null;
    if (!files.has(file)) continue;
    // a line of a changed element: tied to it
    const near = elements.find((e) => e.file === file && e.line === line);
    comments.push({ id: near?.id || null, file, line, severity, comment, label: near?.label || file.split('/').pop() });
  }
  return { comments, ...(summary ? { summary } : {}), ...(verdict ? { verdict } : {}) };
}

/** The text posted for a single inline comment. */
export const postBody = (c) => `${c.severity === 'issue' ? '**Issue:** ' : c.severity === 'question' ? '**Question:** ' : ''}${c.comment}`;

/** Formats an overall PR review comment (optional summary + optional bulleted findings). */
export function formatOverallReview(summary, comments = []) {
  const parts = [];
  if (summary && summary.trim()) parts.push(summary.trim());
  if (comments.length) {
    const bullets = comments.map((c) => {
      const loc = `\`${c.file}${c.line ? `:${c.line}` : ''}\``;
      const tag = c.severity === 'issue' ? '**Issue**' : c.severity === 'question' ? '**Question**' : '**Suggestion**';
      return `- ${loc} (${tag}): ${c.comment.trim()}`;
    }).join('\n');
    parts.push(`### Review notes\n${bullets}`);
  }
  return parts.join('\n\n').trim();
}
