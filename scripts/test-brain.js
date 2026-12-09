/* UNOEditor second-brain layer tests — plain Node, no test framework.
   Run: node scripts/test-brain.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'js', 'brain.js'), 'utf8');

function makeEl(id) {
  return {
    id: id,
    innerHTML: '',
    value: '',
    style: {},
    dataset: {},
    classList: {
      _s: {},
      add(c) { this._s[c] = true; },
      remove(c) { delete this._s[c]; },
      toggle(c, on) { if (on) this._s[c] = true; else delete this._s[c]; },
      contains(c) { return !!this._s[c]; }
    },
    listeners: {},
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    focus() {},
    getAttribute(k) { return this.attrs && this.attrs[k] != null ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs = this.attrs || {}; this.attrs[k] = v; },
    closest(sel) { return this._closest && this._closest[sel] ? this._closest[sel] : null; }
  };
}

function loadBrain(docs) {
  const els = {};
  const ids = ['brainDrawer', 'brainBody', 'brainBtn', 'brainClose', 'brainTagInput',
    'brainTagAdd', 'brainSearchInput', 'brainResults', 'preview'];
  ids.forEach(id => { els[id] = makeEl(id); });
  const tabs = ['tags', 'search', 'links', 'graph'].map(name => {
    const el = makeEl('tab-' + name);
    el.attrs = { 'data-brain-tab': name };
    return el;
  });
  const state = { docs: docs || [] };
  const calls = { changed: 0, opened: [], toasts: [] };
  const sandbox = {
    console,
    Math, JSON, Object, Array, String, Number, Date, RegExp, Error,
    setTimeout, clearTimeout,
    window: {},
    document: {
      getElementById(id) { return els[id] || null; },
      querySelectorAll(sel) { return sel.indexOf('data-brain-tab') >= 0 ? tabs : []; }
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'js/brain.js' });
  const B = sandbox.window.UnoBrain;
  B.init({
    getState() { return state; },
    getActiveDoc() { return state.docs.filter(d => !d.deleted && d.id === state.activeId)[0] || state.docs[0]; },
    openDoc(id) { calls.opened.push(id); },
    toast(msg) { calls.toasts.push(msg); },
    onChanged() { calls.changed++; }
  });
  return { B, els, tabs, state, calls };
}

let passed = 0;
// Values returned from the vm context have a different realm prototype.
// Compare on serialized structure instead of object identity.
function same(actual, expected, msg) {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), msg);
}
function ok(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.error('  FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

console.log('second-brain: front matter');
const env = loadBrain([]);
const B = env.B;
ok('parseFrontMatter reads keys', () => {
  const r = B.parseFrontMatter('---\nuno-id: d1\nuno-tags: a,b\n---\n# Hi');
  assert.strictEqual(r.meta['uno-id'], 'd1');
  assert.strictEqual(r.meta['uno-tags'], 'a,b');
  assert.strictEqual(r.body, '# Hi');
});
ok('parseFrontMatter tolerates missing block', () => {
  const r = B.parseFrontMatter('# Hi\n---\ntext');
  same(r.meta, {});
  assert.strictEqual(r.body, '# Hi\n---\ntext');
});
ok('splitList handles array, CN comma and blanks', () => {
  same(B.splitList([' a ', 'b', '', 'a']), ['a', 'b']);
  same(B.splitList('甲，乙; 丙'), ['甲', '乙', '丙']);
});

console.log('second-brain: tags / parent / wikilinks');
ok('getTags prefers doc.tags then front matter', () => {
  same(B.getTags({ tags: ['x'], content: '---\nuno-tags: y\n---\n' }), ['x']);
  same(B.getTags({ content: '---\nuno-tags: y,z\n---\n' }), ['y', 'z']);
  same(B.getTags({ content: '---\ntags: legacy\n---\n' }), ['legacy']);
});
ok('getParent reads doc field and front matter', () => {
  assert.strictEqual(B.getParent({ parent: 'd1', content: '' }), 'd1');
  assert.strictEqual(B.getParent({ content: '---\nuno-parent: d2\n---\n' }), 'd2');
});
ok('extractLinks ignores code fences and dedupes', () => {
  const doc = { content: '[[Alpha]] and [[Beta|alias]]\n```\n[[Ignored]]\n```\n[[Alpha]]' };
  same(B.extractLinks(doc), ['Alpha', 'Beta']);
});
ok('extractLinks ignores front matter', () => {
  same(B.extractLinks({ content: '---\nuno-links: [[Nope]]\n---\n[[Yes]]' }), ['Yes']);
});

console.log('second-brain: index / backlinks / graph');
const docs = [
  { id: 'a', title: 'Alpha', content: 'see [[Beta]]', tags: ['topic'], updated: 1 },
  { id: 'b', title: 'Beta', content: 'see [[Missing]]', parent: 'a', updated: 2 },
  { id: 'c', title: 'Gamma', content: 'plain', tags: ['topic'], deleted: true, updated: 3 }
];
const idx = B.buildIndex(docs);
ok('buildIndex resolves titles case-insensitively', () => {
  assert.strictEqual(idx.byTitleLower['beta'], 'b');
  same(idx.links.a, ['b']);
});
ok('buildIndex records backlinks and tags, skips deleted', () => {
  same(idx.backlinks.b, ['a']);
  same(idx.tags.topic, ['a']);
});
ok('buildIndex records parent edge', () => {
  assert.ok(idx.edges.some(e => e.kind === 'parent' && e.from === 'b' && e.to === 'a'));
});
ok('graphDataFor caps nodes and does not mutate docs', () => {
  const many = [];
  for (let i = 0; i < 520; i++) many.push({ id: 'n' + i, title: 'N' + i, content: '' });
  const g = B.graphDataFor(many);
  assert.strictEqual(g.nodes.length, 500);
  assert.strictEqual(many[0]._x, undefined);
  assert.ok(typeof g.nodes[0]._x === 'number');
});

console.log('second-brain: search');
ok('search matches title/body/tags with ranking', () => {
  const r = B.search('Alpha', docs);
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].id, 'a');
  assert.ok(r[0].score >= 6);
});
ok('search supports multiple terms (AND) with title ranking', () => {
  same(B.search('see Beta', docs).map(x => x.id), ['b', 'a']);
  same(B.search('see Gamma', docs), []);
});
ok('search returns nothing for empty query', () => {
  same(B.search('   ', docs), []);
});

console.log('second-brain: preview decoration');
ok('decorateHtml links known docs', () => {
  const html = B.decorateHtml('<p>[[Beta]] and [[Nope]]</p>', idx);
  assert.ok(html.indexOf('data-brain-id="b"') > 0);
  assert.ok(html.indexOf('brain-link missing') > 0);
});
ok('decorateHtml escapes link titles', () => {
  const html = B.decorateHtml('[[A&B]]', idx);
  assert.ok(html.indexOf('A&amp;B') > 0);
  assert.ok(html.indexOf('A&B<') < 0);
});

console.log('second-brain: UI + mutations');
const ui = loadBrain([{ id: 'a', title: 'Alpha', content: '', tags: [] }]);
ui.state.activeId = 'a';
ui.B.open();
ui.B.refresh(ui.state.docs);
ok('tags panel renders tag cloud', () => {
  ui.B.appendTag('work');
  ui.B.refresh(ui.state.docs);   // app.js onChanged does this in the real app
  ui.B.setTab('tags');
  assert.ok(ui.els.brainBody.innerHTML.indexOf('#work') >= 0);
  assert.strictEqual(ui.calls.changed, 1);
});
ok('search panel renders results', () => {
  ui.B.setTab('search');
  assert.ok(ui.els.brainBody.innerHTML.indexOf('brainSearchInput') >= 0);
});
ok('background refresh preserves search query and results', () => {
  ui.B.setTab('search');
  ui.els.brainSearchInput.value = 'Alpha';
  const listeners = ui.els.brainSearchInput.listeners.input || [];
  listeners[listeners.length - 1]();
  assert.ok(ui.els.brainResults.innerHTML.indexOf('Alpha') >= 0);
  ui.B.refresh(ui.state.docs);   // app.js save() refreshes the panel asynchronously
  assert.ok(ui.els.brainBody.innerHTML.indexOf('value="Alpha"') >= 0);
  assert.ok(ui.els.brainBody.innerHTML.indexOf('<b>Alpha</b>') >= 0);
});
ok('links panel renders tag editor', () => {
  ui.B.setTab('links');
  assert.ok(ui.els.brainBody.innerHTML.indexOf('brainTagAdd') >= 0);
});
ok('graph panel renders SVG with node', () => {
  ui.B.setTab('graph');
  assert.ok(ui.els.brainBody.innerHTML.indexOf('<svg class="brain-graph"') >= 0);
  assert.ok(ui.els.brainBody.innerHTML.indexOf('data-open="a"') >= 0);
});
ok('open/close toggles drawer class', () => {
  ui.B.open();
  assert.ok(ui.els.brainDrawer.classList.contains('open'));
  ui.B.close();
  assert.ok(!ui.els.brainDrawer.classList.contains('open'));
});
ok('setTags replaces tag list', () => {
  const d = ui.state.docs[0];
  ui.B.setTags(d, ['a', 'b', 'a']);
  same(d.tags, ['a', 'b']);
});

console.log('\nsecond-brain tests: ' + passed + ' passed' + (process.exitCode ? ' (WITH FAILURES)' : ''));
