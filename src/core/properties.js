// Mule configuration-properties files flattened to dotted keys, e.g. `pr.file.path.full`.
// Covers the YAML Mule projects actually use: nested maps, scalars, block scalars (| and >), quotes, comments,
// and Java .properties files with line continuations and \uXXXX escapes.

const YAML_ESC = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/', 0: '\0' };
const unquote = (v) => {
  v = v.trim();
  // "…" takes backslash escapes, '…' only '' for a quote; an escape YAML does not know is kept as written
  if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\(.)/g, (m, c) => YAML_ESC[c] ?? m);
  if (v.length > 1 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v.replace(/(?:^|\s+)#.*$/, '');
};

const PROP_ESC = { n: '\n', t: '\t', r: '\r', f: '\f' };
const BLOCK_SCALAR = /^([|>])([+-]?\d*|\d*[+-])?$/;

export function parseYaml(text) {
  const out = {};
  const stack = []; // [{indent, key}]
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || /^\s*#/.test(raw) || /^\s*-\s/.test(raw)) continue;
    const m = /^(\s*)("[^"]+"|'[^']+'|[^:#]+?)\s*:(?:\s+(.*))?$/.exec(raw);
    if (!m) continue;
    const indent = m[1].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const key = unquote(m[2]);
    const rawTail = (m[3] ?? '').trim();
    const quoted = rawTail.length > 1 && ((rawTail.startsWith('"') && rawTail.endsWith('"')) || (rawTail.startsWith("'") && rawTail.endsWith("'")));
    const unquotedTail = quoted ? null : rawTail.replace(/(?:^|\s+)#.*$/, '').trim();
    const full = [...stack.map((s) => s.key), key].join('.');

    // YAML literal (|) and folded (>) block scalars (with -, +, or explicit indentation indicators)
    const block = unquotedTail ? BLOCK_SCALAR.exec(unquotedTail) : null;
    if (block) {
      const style = block[1];
      const chomp = block[2]?.includes('-') ? 'strip' : block[2]?.includes('+') ? 'keep' : 'clip';
      const explicitIndent = Number((block[2] || '').replace(/[+-]/g, '')) || 0;
      const startLine = i + 1;
      const rawBlock = [];
      let j = i + 1;
      while (j < lines.length) {
        const bl = lines[j];
        if (!/\S/.test(bl)) { rawBlock.push(bl); j++; continue; }
        if (/^\s*/.exec(bl)[0].length <= indent) break;
        rawBlock.push(bl);
        j++;
      }
      i = j - 1;
      const nonEmpty = rawBlock.filter((bl) => /\S/.test(bl));
      const baseIndent = explicitIndent ? indent + explicitIndent
        : nonEmpty.length ? Math.min(...nonEmpty.map((bl) => /^\s*/.exec(bl)[0].length)) : indent + 2;
      const stripped = rawBlock.map((bl) => (bl.length >= baseIndent && /^\s*$/.test(bl.slice(0, baseIndent)) ? bl.slice(baseIndent) : /\S/.test(bl) ? bl.trimStart() : ''));
      let trailingBlanks = 0;
      while (stripped.length && stripped[stripped.length - 1] === '') {
        stripped.pop();
        trailingBlanks++;
      }
      let blockVal = '';
      if (!stripped.length) {
        blockVal = chomp === 'keep' ? '\n'.repeat(trailingBlanks) : '';
      } else {
        if (style === '|') {
          blockVal = stripped.join('\n');
        } else {
          // Fold single newlines between normal lines into spaces; blank lines become paragraph breaks.
          let acc = '';
          let blanks = 0;
          let prevIndented = false;
          for (let k = 0; k < stripped.length; k++) {
            const cur = stripped[k];
            if (cur === '') { blanks++; continue; }
            const curIndented = /^\s/.test(cur);
            if (!acc && k === 0) acc = cur;
            else if (blanks > 0) acc += (prevIndented || curIndented ? '\n'.repeat(blanks + 1) : '\n'.repeat(blanks)) + cur;
            else acc += (prevIndented || curIndented ? '\n' : ' ') + cur;
            blanks = 0;
            prevIndented = curIndented;
          }
          blockVal = acc;
        }
        if (chomp === 'clip') blockVal += '\n';
        else if (chomp === 'keep') blockVal += '\n'.repeat(1 + trailingBlanks);
      }
      out[full] = { value: blockVal, line: startLine };
      continue;
    }

    if (!quoted && (unquotedTail === '{}' || unquotedTail === '[]')) continue;
    const value = m[3] === undefined ? '' : unquote(m[3]);
    if (value === '') stack.push({ indent, key });
    else out[full] = { value, line: i + 1 };
  }
  return out;
}

export function parseProperties(text) {
  const out = {};
  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];
    if (!line.trim() || /^\s*[#!]/.test(line)) continue;
    const startLine = i + 1;
    // Java .properties logical lines: an odd number of trailing backslashes continues onto the next line.
    while ((/\\+$/.exec(line)?.[0].length || 0) % 2 === 1 && i + 1 < rawLines.length) {
      line = line.slice(0, -1) + rawLines[++i].replace(/^[ \t\f]+/, '');
    }
    const m = /^\s*([^#!=:\s][^=:]*?)\s*[=:]\s*(.*)$/.exec(line);
    if (m) {
      const val = m[2].replace(/\\u([0-9a-fA-F]{4})|\\(.)/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : (PROP_ESC[c] ?? c)));
      out[m[1]] = { value: val, line: startLine };
    }
  }
  return out;
}

/** `${a.b}` keys inside a string. */
export function placeholderKeys(s) {
  return [...s.matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]);
}
