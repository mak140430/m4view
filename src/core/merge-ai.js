// Asking Claude Code or Codex (ask.js run()) how to resolve one conflict of a merge (merge.js): the question, and
// the lines its answer proposes. The developer still decides: a suggestion is only used when they say so.

const fence = (lines) => ['```', ...lines, '```'].join('\n');

/**
 * The question for the n-th conflict of file f. names: {source, target}; commits: {source, target} (subjects since
 * the branches split, newest first), what each branch set out to do.
 */
export function conflictPrompt(f, n, names, commits = {}) {
  const c = f.hunks.filter((x) => x.conflict)[n].conflict;
  const why = (side) => (commits[side]?.length ? `\nCommits on ${names[side]} since the branches split:\n${commits[side].slice(0, 12).map((s) => `- ${s}`).join('\n')}` : '');
  return [
    `${names.source} is being merged into ${names.target}. ${f.path} has ${f.conflicts === 1 ? 'a conflict' : `${f.conflicts} conflicts`}; the file`
      + ` is attached as it is after the merge, each conflict between <<<<<<< ${names.target}, ======= and >>>>>>> ${names.source}.`,
    `Resolve conflict ${n + 1} of ${f.conflicts}.`,
    c.base.length ? `Before either change:\n${fence(c.base)}` : 'Before either change these lines did not exist.',
    `${names.target} has:\n${c.target.length ? fence(c.target) : '(nothing: it removed them)'}`,
    `${names.source} has:\n${c.source.length ? fence(c.source) : '(nothing: it removed them)'}`,
    `${why('target')}${why('source')}`.trim(),
    'Keep what each branch meant to do wherever they do not contradict; where they do, say which one wins and why.'
      + ' The result must keep the file valid (XML, DataWeave, YAML) and its indentation.',
    'Reply with one line starting "Why:" (one or two sentences), then one fenced code block with exactly the lines that'
      + ' replace this conflict (from <<<<<<< to >>>>>>>, markers excluded), and nothing else.',
  ].filter(Boolean).join('\n\n');
}

/**
 * One batched question for several open conflicts in the same file `f` (indices: 0-based conflict indexes).
 * Resolves all of them in a single turn with full file context for better cross-conflict consistency and lower cost.
 */
export function conflictsPrompt(f, indices, names, commits = {}) {
  const all = f.hunks.filter((x) => x.conflict).map((x) => x.conflict);
  const why = (side) => (commits[side]?.length ? `\nCommits on ${names[side]} since the branches split:\n${commits[side].slice(0, 12).map((s) => `- ${s}`).join('\n')}` : '');
  const sections = indices.map((n) => {
    const c = all[n];
    return [
      `### Conflict ${n + 1}`,
      c.base.length ? `Before either change:\n${fence(c.base)}` : 'Before either change these lines did not exist.',
      `${names.target} has:\n${c.target.length ? fence(c.target) : '(nothing: it removed them)'}`,
      `${names.source} has:\n${c.source.length ? fence(c.source) : '(nothing: it removed them)'}`,
    ].join('\n');
  }).join('\n\n');
  return [
    `${names.source} is being merged into ${names.target}. ${f.path} has ${f.conflicts} conflicts; the file`
      + ` is attached as it is after the merge, each conflict between <<<<<<< ${names.target}, ======= and >>>>>>> ${names.source}.`,
    `Resolve these conflicts in ${f.path}: ${indices.map((n) => `#${n + 1}`).join(', ')}.`,
    sections,
    `${why('target')}${why('source')}`.trim(),
    'Keep what each branch meant to do wherever they do not contradict; where they do, say which one wins and why.'
      + ' The result must keep the file valid (XML, DataWeave, YAML) and its indentation.',
    'Reply with ONLY a JSON array (no code fence, no other text). Each item: {"conflict": <1-based number>, "why": "<one or two sentences>", "text": "<exact replacement text, markers excluded, or empty string>"}.',
  ].filter(Boolean).join('\n\n');
}

/** Parses conflictsPrompt()'s JSON array into Map(0-based index -> {lines, why}). Missing/bad items are omitted for fallback. */
export function parseBatchSuggestions(text, indices) {
  const out = new Map();
  const s = String(text || '').replace(/```(?:json)?/g, '');
  const start = s.indexOf('[');
  let items = null;
  for (let end = s.lastIndexOf(']'); start >= 0 && end > start; end = s.lastIndexOf(']', end - 1)) {
    try { const v = JSON.parse(s.slice(start, end + 1)); if (Array.isArray(v)) { items = v; break; } } catch { /* shorter */ }
  }
  if (!items) return out;
  const wanted = new Set(indices);
  for (const it of items) {
    const n = Number(it?.conflict) - 1;
    if (!wanted.has(n) || typeof it?.text !== 'string') continue;
    const body = it.text.replace(/\r\n/g, '\n');
    if (/^(<{7}|={7}|>{7})/m.test(body)) continue;
    out.set(n, { lines: body === '' ? [] : body.split('\n'), why: String(it.why || '').trim() });
  }
  return out;
}

/** The answer's proposal: {lines, why} or {error}. */
export function parseSuggestion(text) {
  const blocks = [...String(text || '').matchAll(/```[^\n]*\n([\s\S]*?)\n?```/g)];
  if (!blocks.length) return { error: 'The answer had no lines to use.' };
  const body = blocks.at(-1)[1];
  if (/^(<{7}|={7}|>{7})/m.test(body)) return { error: 'The answer still had conflict markers in it.' };
  const why = (/^\s*\**why:?\**:?\s*(.+)$/im.exec(text)?.[1] || '').trim();
  return { lines: body === '' ? [] : body.split('\n'), why };
}
