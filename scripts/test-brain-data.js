/* Node tests for js/brain-data.js — structured data kernel, migration, views,
   blocks, history, graph layout and AI scope. No DOM required. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const sandbox = { console, localStorage: null, Promise, Math, Date, JSON, Number, String, Object, Array };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/brain-data.js'), 'utf8'), sandbox, { filename: 'brain-data.js' });
const D = sandbox.UnoBrainData;

let passed = 0, failed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + ' — ' + e.message); }
}
function same(actual, expected, msg) {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), msg);
}

const doc = (id, content, extra) => Object.assign({
  id, title: id, content: content || ('# ' + id + '\n\ntext of ' + id), updated: 1000, rev: 'r1'
}, extra || {});

console.log('\n== front matter & props ==');
ok('parse/encode front matter', () => {
  const p = D.parseFrontMatter('---\nuno-id: a\nuno-tags: x,y\n---\n# hi\n');
  assert.strictEqual(p.meta['uno-id'], 'a');
  assert.strictEqual(p.body, '# hi\n');
});
ok('encodeMeta escapes backslash and newline', () => {
  assert.strictEqual(D.encodeMeta('a\\b\nc'), 'a\\\\b\\nc');
});
ok('props round-trip through front matter', () => {
  const props = { status: '进行中', date: '2026-11-25', priority: 'P1', custom: 'a,b' };
  const md = D.embedProps('# t\n\nbody', props);
  same(D.getProps({ id: 'x', content: md }), props);
});
ok('legacy uno-prop-* keys are read', () => {
  const md = '---\nuno-prop-status: done\nuno-date: 2026-01-01\n---\nbody';
  const p = D.getProps({ content: md });
  assert.strictEqual(p.status, 'done');
  assert.strictEqual(p.date, '2026-01-01');
});

console.log('\n== block model ==');
ok('parse blocks keeps exact bytes on serialize', () => {
  const md = '# Title\n\npara one\npara two\n\n- a\n- b\n\n> quote\n\n```js\nconst x = 1;\n```\n\n---\n';
  same(D.serializeBlocks(D.parseBlocks(md)), md);
});
ok('block types detected', () => {
  const blocks = D.parseBlocks('# H\n\n- [ ] task\n\n![alt](x.png)\n\n| a |\n\n---\n');
  const types = blocks.filter(b => b.type !== 'blank').map(b => b.type);
  assert.ok(types.indexOf('heading') >= 0);
  assert.ok(types.indexOf('task') >= 0);
  assert.ok(types.indexOf('image') >= 0);
  assert.ok(types.indexOf('table') >= 0);
  assert.ok(types.indexOf('divider') >= 0);
});
ok('slash matches types and labels', () => {
  assert.ok(D.slashMatches('/head').some(x => x.type === 'heading'));
  assert.ok(D.slashMatches('/quote').some(x => x.type === 'quote'));
  assert.strictEqual(D.slashMatches('/zzz').length, 0);
});
ok('moveBlock reorders without mutating input', () => {
  const blocks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  same(D.moveBlock(blocks, 0, 2).map(x => x.id), ['b', 'c', 'a']);
  same(blocks.map(x => x.id), ['a', 'b', 'c']);
});
ok('convertBlock changes type and text', () => {
  const b = { id: 'x', type: 'paragraph', lines: ['hello'] };
  const c = D.convertBlock(b, 'heading');
  assert.strictEqual(c.type, 'heading');
  assert.strictEqual(D.toBlockText(c), '## hello');
});

console.log('\n== migration & rollback ==');
ok('migrate 1000 docs losslessly', () => {
  const docs = [];
  for (let i = 0; i < 1000; i++) docs.push(doc('d' + i, '# ' + i + '\n\nline ' + i + '\n\n```js\nx=' + i + '\n```\n'));
  const m = D.migrate(docs);
  assert.strictEqual(m.report.migrated, 1000);
  assert.strictEqual(m.report.skipped, 0);
  const back = D.rollback(m.pages);
  assert.strictEqual(back.length, 1000);
  for (let i = 0; i < 1000; i++) assert.strictEqual(back[i].content, docs[i].content, 'content changed at ' + i);
});
ok('migrate preserves tags/parent/props', () => {
  const d = doc('a', '---\nuno-tags: x,y\nuno-parent: root\nuno-props: ' + encodeURIComponent(JSON.stringify({ status: 'todo' })) + '\n---\nbody');
  const p = D.migrate([d]).pages[0];
  same(p.tags, ['x', 'y']);
  assert.strictEqual(p.parentId, 'root');
  assert.strictEqual(p.props.status, 'todo');
});
ok('rollback drops workspace-only fields', () => {
  const p = D.toPage(doc('a'));
  const back = D.rollback([p])[0];
  assert.ok(!('blocks' in back));
  assert.ok(!('props' in back));
  assert.strictEqual(back.content, doc('a').content);
});
ok('migration skips invalid entries with report', () => {
  const m = D.migrate([null, { title: 'no id' }, doc('ok')]);
  assert.strictEqual(m.report.migrated, 1);
  assert.strictEqual(m.report.skipped, 2);
  assert.strictEqual(m.report.errors.length, 2);
});

console.log('\n== page tree ==');
ok('children and descendants', () => {
  const pages = [
    Object.assign(D.toPage(doc('root')), { parentId: '', order: 0 }),
    Object.assign(D.toPage(doc('a')), { parentId: 'root', order: 1 }),
    Object.assign(D.toPage(doc('b')), { parentId: 'a', order: 2 }),
    Object.assign(D.toPage(doc('c')), { parentId: 'root', order: 0 })
  ];
  same(D.childrenOf(pages, 'root').map(x => x.id), ['c', 'a']);
  same(D.descendantsOf(pages, 'root'), ['a', 'b', 'c']);
});
ok('setParent rejects cycles', () => {
  const pages = [
    Object.assign(D.toPage(doc('a')), { parentId: '' }),
    Object.assign(D.toPage(doc('b')), { parentId: 'a' })
  ];
  assert.strictEqual(D.setParent(pages, 'a', 'b'), false);
  assert.strictEqual(D.setParent(pages, 'b', 'a'), true);
  assert.strictEqual(D.setParent(pages, 'b', 'b'), false);
});

console.log('\n== views ==');
ok('applyView filters, sorts, groups', () => {
  const docs = [
    Object.assign(doc('a', '# a'), { props: { status: 'todo', date: '2026-11-01' }, tags: ['work'], updated: 3 }),
    Object.assign(doc('b', '# b'), { props: { status: 'done', date: '2026-11-02' }, tags: ['home'], updated: 1 }),
    Object.assign(doc('c', '# c'), { props: { status: 'todo', date: '2026-11-03' }, tags: ['work'], updated: 2 }),
    Object.assign(doc('d', '# d'), { deleted: true, props: { status: 'todo' } })
  ];
  const v = D.applyView(docs, { type: 'board', groupBy: 'status', sortBy: 'updated', sortDir: 'asc', filter: { key: 'tag', value: 'work' } });
  assert.strictEqual(v.docs.length, 2);
  same(v.docs.map(x => x.id), ['c', 'a']);
  assert.strictEqual(v.groups.length, 1);
  assert.strictEqual(v.groups[0].name, 'todo');
});
ok('calendar groups by month', () => {
  const docs = [Object.assign(doc('a'), { props: { date: '2026-11-25' } }), Object.assign(doc('b'), { props: { date: '2026-12-01' } })];
  const v = D.applyView(docs, { type: 'calendar', groupBy: 'date' });
  same(v.groups.map(g => g.name), ['2026-11', '2026-12']);
});
ok('view keys cover planner properties', () => {
  ['status', 'date', 'priority', 'tag', 'title', 'updated'].forEach(k => assert.ok(D.viewKeys().indexOf(k) >= 0));
});

console.log('\n== templates / history / trash ==');
ok('template save and remove', () => {
  const mem = {};
  sandbox.localStorage = {
    getItem: k => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = v; }
  };
  const t = D.saveTemplate('Daily', '# Daily\n', { status: 'todo' });
  assert.strictEqual(D.templates().length, 1);
  assert.strictEqual(D.templates()[0].name, 'Daily');
  D.removeTemplate(t.id);
  assert.strictEqual(D.templates().length, 0);
});
ok('history captures up to 20 snapshots and dedupes', () => {
  const mem = {};
  sandbox.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; } };
  const d = doc('a', '# v0');
  D.captureHistory(d);
  D.captureHistory(d);
  assert.strictEqual(D.historyFor('a').length, 1);
  for (let i = 1; i <= 25; i++) D.captureHistory(doc('a', '# v' + i));
  assert.strictEqual(D.historyFor('a').length, 20);
  assert.strictEqual(D.historyFor('a')[19].content, '# v25');
});
ok('trash and restore', () => {
  const docs = [doc('a'), Object.assign(doc('b'), { deleted: true })];
  same(D.trashDocs(docs).map(x => x.id), ['b']);
  assert.strictEqual(D.restoreDoc(docs[1]).deleted, undefined);
});

console.log('\n== graph ==');
ok('force layout is deterministic and bounded', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const edges = [{ from: 'a', to: 'b', kind: 'link' }];
  const a = D.forceLayout(nodes, edges), b = D.forceLayout(nodes, edges);
  same(a, b);
  a.forEach(n => {
    assert.ok(n._x >= 24 && n._x <= 496);
    assert.ok(n._y >= 24 && n._y <= 396);
  });
  assert.strictEqual(a[0]._deg, 1);
});

console.log('\n== AI scope ==');
ok('buildScope adds explicit sources, caps chars', () => {
  const docs = [doc('a', 'a'.repeat(100)), doc('b', 'b'.repeat(100)), doc('c', 'c'.repeat(100))];
  const s = D.buildScope(docs, ['a', 'b', 'c'], 250);
  assert.strictEqual(s.included.length, 2);
  assert.strictEqual(s.excluded.length, 1);
  assert.strictEqual(s.totalChars, 200);
  assert.strictEqual(s.text.indexOf('--- a ---'), 0);
});
ok('buildScope ignores missing ids and deleted docs', () => {
  const docs = [doc('a'), Object.assign(doc('b'), { deleted: true })];
  const s = D.buildScope(docs, ['a', 'b', 'missing']);
  assert.strictEqual(s.included.length, 1);
});

console.log('\n== storage adapter ==');
ok('createStore read/write/mirror fallback', () => {
  const mem = {};
  sandbox.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; } };
  const store = D.createStore('test-space');
  assert.strictEqual(store.write({ hello: 1 }), true);
  same(store.read(), { hello: 1 });
  assert.strictEqual(typeof store.mirror, 'function');
});

console.log('\nstructured-data tests: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
