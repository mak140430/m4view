// node tools/test_edits.mjs: edit blocks (src/core/edits.js), and their patches against git apply.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseEdit, applyEdit, unifiedDiff, countChanges, rebaseChanges, mergeEdit, createChanges,
  updateElementAttrs, regenerateDocIds, insertElementMarkup, moveElement, addTransformVariable, newMuleConfigXml,
} from '../src/core/edits.js';

let fails = 0;
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); }
};
const xml = '<flow name="a">\n\t<logger message="one"/>\n\t<logger message="two"/>\n</flow>';
const block = '<<<<<<< SEARCH\n\t<logger message="one"/>\n=======\n\t<logger message="uno"/>\n\t<logger message="extra"/>\n>>>>>>> REPLACE\n<<<<<<< SEARCH\n\t<logger message="two"/>\n=======\n>>>>>>> REPLACE';
const pairs = parseEdit(block);
eq('parse', pairs.length, 2);
eq('apply', applyEdit(xml, pairs).text, '<flow name="a">\n\t<logger message="uno"/>\n\t<logger message="extra"/>\n</flow>');
eq('partial block', parseEdit('<<<<<<< SEARCH\nx\n=======\ny').length, 0);
eq('other indentation', applyEdit(xml, parseEdit('<<<<<<< SEARCH\n    <logger message="two"/>  \n=======\n\t<logger message="2"/>\n>>>>>>> REPLACE')).text.split('\n')[2], '\t<logger message="2"/>');
eq('numbered lines', applyEdit(xml, parseEdit('<<<<<<< SEARCH\n2\t\t<logger message="one"/>\n=======\n\t<x/>\n>>>>>>> REPLACE')).text.split('\n')[1], '\t<x/>');
eq('not there', !!applyEdit(xml, parseEdit('<<<<<<< SEARCH\nnope\n=======\nx\n>>>>>>> REPLACE')).error, true);
eq('twice', applyEdit('a\nb\na', parseEdit('<<<<<<< SEARCH\na\n=======\nc\n>>>>>>> REPLACE')).error, 'The lines to change appear more than once.');
eq('new file', applyEdit(null, parseEdit('<<<<<<< SEARCH\n=======\nhello\n>>>>>>> REPLACE')).text, 'hello');
eq('new file exists', !!applyEdit('x', parseEdit('<<<<<<< SEARCH\n=======\nhello\n>>>>>>> REPLACE')).error, true);
eq('count', countChanges(xml, applyEdit(xml, pairs).text), { add: 2, del: 2 });

// patches that git applies, giving the same text
const dir = mkdtempSync(join(tmpdir(), 'mfv-edits-'));
execFileSync('git', ['init', '-q', dir]);
let applied = 0;
for (let n = 0; n < 200; n++) {
  const base = Array.from({ length: 5 + Math.floor(Math.random() * 40) }, (_, i) => `line ${i}`);
  const after = [...base];
  for (let e = 0; e < 1 + Math.floor(Math.random() * 4); e++) {
    const at = Math.floor(Math.random() * (after.length + 1));
    const r = Math.random();
    if (r < 0.4) after.splice(at, 0, `new ${e}`); else if (r < 0.7) after.splice(at, 1); else if (at < after.length) after[at] = `changed ${e}`;
  }
  const eol = () => (Math.random() < 0.7 ? "\n" : "");
  const [b, a] = [`${base.join("\n")}${eol()}`, `${after.join("\n")}${eol()}`];
  if (a === b) continue;
  writeFileSync(join(dir, 'f.txt'), b);
  writeFileSync(join(dir, 'p.diff'), unifiedDiff('f.txt', b, a));
  try { execFileSync('git', ['-C', dir, 'apply', 'p.diff'], { stdio: 'pipe' }); } catch (e) { fails++; console.log('FAIL git apply', e.stderr?.toString(), '\n', readFileSync(join(dir, 'p.diff'), 'utf8')); break; }
  if (readFileSync(join(dir, 'f.txt'), 'utf8') !== a) { fails++; console.log('FAIL applied text differs'); break; }
  applied++;
}
// a new file and a deleted one
writeFileSync(join(dir, 'p.diff'), unifiedDiff('new.txt', null, 'hi\n'));
execFileSync('git', ['-C', dir, 'apply', 'p.diff']);
eq('new file patch', readFileSync(join(dir, 'new.txt'), 'utf8'), 'hi\n');
console.log(`git applied ${applied} patches`);

// kept changes onto a branch someone pushed to since
{
  const base = 'a\nb\nc\nd\ne\nf\ng\n';
  const kept = [
    { path: 'same.txt', before: base, after: base.replace('b', 'B') },          // untouched there
    { path: 'merged.txt', before: base, after: base.replace('b', 'B') },        // changed elsewhere there
    { path: 'clash.txt', before: base, after: base.replace('d', 'D') },         // the same line there
    { path: 'new.txt', before: null, after: 'x\n' },                            // made here, absent there
    { path: 'gone.txt', before: base, after: null },                            // deleted here, changed there
  ];
  const now = { 'same.txt': base, 'merged.txt': base.replace('f', 'F'), 'clash.txt': base.replace('d', 'd2'), 'new.txt': null, 'gone.txt': base.replace('a', 'A') };
  const r = await rebaseChanges(kept, async (p) => now[p]);
  eq('rebase: untouched file as kept', r.files['same.txt'], base.replace('b', 'B'));
  eq('rebase: both changes in a file changed elsewhere', r.files['merged.txt'], 'a\nB\nc\nd\ne\nF\ng\n');
  eq('rebase: new file', r.files['new.txt'], 'x\n');
  eq('rebase: the same lines changed, or deleted here and changed there: conflicts', r.conflicts, ['clash.txt', 'gone.txt']);
  const already = await rebaseChanges([{ path: 'p', before: 'a\n', after: 'b\n' }], async () => 'b\n');
  const o = 'a\nX\n';
  eq('edit: theirs is mine with less: mine', mergeEdit(o, 'a\nY\nmore\n', 'a\nY\n'), { text: 'a\nY\nmore\n' });
  eq('edit: mine is theirs with less: theirs', mergeEdit(o, 'a\nY\n', 'pre\na\nY\nmore\n'.replace('pre\n', '')), { text: 'a\nY\nmore\n' });
  eq('edit: different changes to one line: conflict', mergeEdit(o, 'a\nY\n', 'a\nZ\n'), { conflict: true });
  eq('rebase: already there', already, { files: { p: 'b\n' }, conflicts: [] });
}
{
  const { removeElement } = await import('../src/core/edits.js');
  const { parseXml } = await import('../src/core/xml.js');
  const src = '<flow name="f">\n  <logger level="INFO"\n    message="x"/>\n  <set-payload value="1"/>\n</flow>\n';
  const { root } = parseXml(src);
  const logger = root.children.find((c) => c.local === 'logger');
  const r = removeElement(src, src, logger);
  eq('remove: whole lines go', r.text, '<flow name="f">\n  <set-payload value="1"/>\n</flow>\n');
  const other = '<!-- added -->\n' + src;
  eq('remove: found in a changed text', removeElement(other, src, logger).text, '<!-- added -->\n<flow name="f">\n  <set-payload value="1"/>\n</flow>\n');
  eq('remove: gone', !!removeElement('<flow/>', src, logger).error, true);
  eq('remove: not the copy in a comment', removeElement('<!-- was: ' + src.slice(logger.start, logger.end) + ' -->\n' + src, src, logger).text, '<!-- was: ' + src.slice(logger.start, logger.end) + ' -->\n<flow name="f">\n  <set-payload value="1"/>\n</flow>\n');
  eq('remove: only in a comment', !!removeElement('<!-- ' + src.slice(logger.start, logger.end) + ' --><flow/>', src, logger).error, true);
  const inline = '<flow name="f"><logger level="INFO"\n    message="x"/><set-payload value="1"/></flow>';
  const l2 = parseXml(inline).root.children.find((c) => c.local === 'logger');
  eq('remove: inline', removeElement(inline, inline, l2).text, '<flow name="f"><set-payload value="1"/></flow>');
  // Bounds safety: corrupted offsets rejected cleanly
  eq('remove: rejects bad offset', !!removeElement(inline, inline, { start: 999, end: 1005 }).error, true);

  // Undo / Redo / batch / clear on createChanges
  const store = createChanges('test-undo', 'feature/undo-demo');
  store.set('a.xml', 'v0', 'v1', undefined, { label: 'Delete step 1' });
  store.set('a.xml', 'v0', 'v2', undefined, { label: 'Delete step 2' });
  store.batch(() => {
    store.set('a.xml', 'v0', 'v3');
    store.set('pom.xml', 'p0', 'p1');
  }, 'Add HTTP Request');
  eq('undo stack count', store.undoCount, 3);
  eq('undo label', store.undoLabel, 'Add HTTP Request');
  eq('before undo a.xml', store.textOf('a.xml'), 'v3');
  eq('before undo pom.xml', store.textOf('pom.xml'), 'p1');
  // Undo batch reverts BOTH a.xml and pom.xml atomically
  eq('undo batch ok', store.undo()?.label, 'Add HTTP Request');
  eq('after undo batch a.xml', store.textOf('a.xml'), 'v2');
  eq('after undo batch pom.xml', store.textOf('pom.xml'), undefined);
  eq('canRedo after undo', store.canRedo, true);
  // Undo step 2 & step 1 back to clean state
  eq('undo step 2', store.undo()?.label, 'Delete step 2');
  eq('after undo 2', store.textOf('a.xml'), 'v1');
  eq('undo step 1', store.undo()?.label, 'Delete step 1');
  eq('after undo 1 size', store.size, 0);
  // Redo step 1 & step 2
  eq('redo step 1', store.redo()?.label, 'Delete step 1');
  eq('after redo 1', store.textOf('a.xml'), 'v1');
  // Clear is itself undoable
  store.clear();
  eq('cleared size', store.size, 0);
  eq('undo clear restores v1', [store.undo()?.label, store.textOf('a.xml')], ['Undo all changes', 'v1']);

  // updateElementAttrs: update, add, remove, and safely handle '>' inside attribute expressions
  const attrXml = '<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n  <flow name="f">\n    <when expression="#[payload.count > 0]">\n      <logger level="INFO" message="hi" doc:name="Log" />\n    </when>\n  </flow>\n</mule>';
  const parsedAttr = parseXml(attrXml);
  const whenNode = parsedAttr.root.children[0].children[0];
  const logNode = whenNode.children[0];
  const updWhen = updateElementAttrs(attrXml, attrXml, whenNode, { expression: '#[payload.count >= 5 && payload.ok]' });
  eq('updateElementAttrs preserves > inside expression & parses', parseXml(updWhen.text).root.children[0].children[0].attrs.expression, '#[payload.count >= 5 && payload.ok]');
  const updLog = updateElementAttrs(attrXml, attrXml, logNode, { level: 'DEBUG', category: 'com.acme', message: null });
  const logAfter = parseXml(updLog.text).root.children[0].children[0].children[0];
  eq('updateElementAttrs update + add + remove', [logAfter.attrs.level, logAfter.attrs.category, logAfter.attrs.message], ['DEBUG', 'com.acme', undefined]);

  // regenerateDocIds produces fresh UUIDs
  const dup = regenerateDocIds('<logger doc:id="old-1" /><logger doc:id="old-2" />');
  eq('regenerateDocIds replaced old IDs', dup.includes('old-1') || dup.includes('old-2'), false);

  // moveElement: reorder steps up/down, move into scope, reject moving scope into itself
  const moveXml = '<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n  <flow name="f">\n    <logger message="A" />\n    <logger message="B" />\n    <try>\n      <logger message="C" />\n    </try>\n  </flow>\n</mule>';
  const mf = parseXml(moveXml).root.children[0];
  const [nA, nB, nTry] = mf.children;
  const movedDown = moveElement(moveXml, moveXml, nA, nB, 'after');
  eq('moveElement A after B', parseXml(movedDown.text).root.children[0].children.map((c) => c.attrs.message || c.local), ['B', 'A', 'try']);
  const movedUp = moveElement(moveXml, moveXml, nB, nA, 'before');
  eq('moveElement B before A', parseXml(movedUp.text).root.children[0].children.map((c) => c.attrs.message || c.local), ['B', 'A', 'try']);
  const movedInto = moveElement(moveXml, moveXml, nA, nTry, 'into');
  eq('moveElement A into try', parseXml(movedInto.text).root.children[0].children[1].children.map((c) => c.attrs.message), ['C', 'A']);
  eq('moveElement rejects moving scope into child', !!moveElement(moveXml, moveXml, nTry, nTry.children[0], 'after').error, true);

  // insertElementMarkup into self-closing container expands cleanly
  const selfTryXml = '<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n  <flow name="f">\n    <try />\n  </flow>\n</mule>';
  const selfTry = parseXml(selfTryXml).root.children[0].children[0];
  const insIntoSelf = insertElementMarkup(selfTryXml, selfTryXml, selfTry, 'into', '<logger message="X" />');
  eq('insertElementMarkup expands self-closing container', parseXml(insIntoSelf.text).root.children[0].children[0].children[0].attrs.message, 'X');

  // addTransformVariable: creates <ee:variables> when absent and appends when present
  const trXml = '<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core">\n  <flow name="f">\n    <ee:transform>\n      <ee:message>\n        <ee:set-payload><![CDATA[%dw 2.0\noutput application/json\n---\npayload]]></ee:set-payload>\n      </ee:message>\n    </ee:transform>\n  </flow>\n</mule>';
  const trNode = parseXml(trXml).root.children[0].children[0];
  const tr1 = addTransformVariable(trXml, trXml, trNode, 'orderId', '%dw 2.0\noutput application/java\n---\npayload.id');
  const trNode2 = parseXml(tr1.text).root.children[0].children[0];
  const tr2 = addTransformVariable(tr1.text, tr1.text, trNode2, 'status', '%dw 2.0\noutput application/java\n---\n"NEW"');
  const varsEl = parseXml(tr2.text).root.children[0].children[0].children.find((c) => c.local === 'variables');
  eq('addTransformVariable creates & appends vars', varsEl.children.map((c) => c.attrs.variableName), ['orderId', 'status']);

  // newMuleConfigXml parses cleanly
  const freshXml = newMuleConfigXml('orders-api-flow');
  eq('newMuleConfigXml valid flow', parseXml(freshXml).root.children[0].attrs.name, 'orders-api-flow');
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exitCode = fails ? 1 : 0;
