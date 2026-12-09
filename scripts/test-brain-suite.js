/* DOM-stub tests for js/brain-suite.js — six tabs, workspace mutations. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

function el(id) {
  return {
    id, value: '', checked: false, innerHTML: '', textContent: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    appendChild() {}, getAttribute(k) { return this.attrs && this.attrs[k] || null; },
    setAttribute(k, v) { this.attrs = this.attrs || {}; this.attrs[k] = v; },
    focus() {}, closest() { return null; }, querySelectorAll() { return []; }
  };
}

function makeSandbox() {
  const elements = {};
  const tabs = [];
  const body = el('brainBody');
  const sandbox = {
    console, Promise, Math, Date, JSON, Object, Array, String, Number, encodeURIComponent, decodeURIComponent, RegExp, Error,
    localStorage: {
      getItem() { return null; },
      setItem() {}
    },
    document: {
      getElementById(id) {
        if (/^brainTab/.test(id)) return null; // tabs are created dynamically
        return elements[id] || (elements[id] = el(id));
      },
      querySelector(sel) {
        if (sel === '.brain-tabs') {
          return {
            appendChild(b) { tabs.push(b); }
          };
        }
        return null;
      },
      createElement(tag) {
        const node = el('');
        node.tag = tag;
        return node;
      }
    },
    window: {},
    confirm() { return true; },
    prompt() { return 'hi'; }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/brain-data.js'), 'utf8'), sandbox, { filename: 'brain-data.js' });
  // stub brain provider registry before suite loads
  sandbox.UnoBrain = {
    registerProvider(id, p) { (sandbox.providers = sandbox.providers || {})[id] = p; },
    setTab() {}, close() {}, refresh() {}
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/brain-suite.js'), 'utf8'), sandbox, { filename: 'brain-suite.js' });
  sandbox.tabs = tabs;
  return sandbox;
}

let passed = 0, failed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + ' — ' + e.message); }
}

const docs = [
  { id: 'a', title: 'Alpha', content: '# Alpha\n\nhello', props: { status: 'todo', date: '2026-11-25' }, tags: ['work'], updated: 2 },
  { id: 'b', title: 'Beta', content: '# Beta\n\nworld', props: { status: 'done', date: '2026-12-01' }, tags: ['home'], updated: 1 }
];

let sb = makeSandbox();
const init = sb.UnoBrainSuite.init({
  getState() { return { docs }; },
  getActiveDoc() { return docs[0]; },
  openDoc() {},
  onChanged() { sb.changed = (sb.changed || 0) + 1; },
  toast() {},
  createChild() { sb.childCreated = true; },
  deleteDoc() { sb.deleted = true; }
});
sb.UnoI18n = { t(k) { return k; } };

console.log('\n== suite init ==');
ok('registers six providers and tab buttons', () => {
  const ids = Object.keys(sb.providers);
  ['pages', 'blocks', 'views', 'templates', 'trash', 'ai'].forEach(k => assert.ok(ids.indexOf(k) >= 0, k));
  assert.strictEqual(sb.tabs.length, 6);
  assert.strictEqual(init.workspaceOn, true);
});

console.log('\n== tab rendering ==');
ok('page tree renders rows with add buttons', () => {
  const html = sb.UnoBrainSuite.treeHtml();
  assert.ok(html.indexOf('data-page="a"') >= 0);
  assert.ok(html.indexOf('data-addchild="a"') >= 0);
  assert.ok(html.indexOf('brainNewRoot') >= 0);
});
ok('block editor renders blocks and slash input', () => {
  const html = sb.UnoBrainSuite.blocksHtml();
  assert.ok(html.indexOf('data-binput="0"') >= 0);
  assert.ok(html.indexOf('brainSlash') >= 0);
  assert.ok(html.indexOf('brainApplyBlocks') >= 0);
  assert.ok(html.indexOf('brainAddBlock') >= 0, 'new block button');
});
ok('views render all three types', () => {
  ['table', 'board', 'calendar'].forEach(type => {
    sb.UnoBrainSuite.setViewCfg({ type, groupBy: 'status', sortBy: 'updated', sortDir: 'desc', filter: { key: '', value: '' } });
    const html = sb.UnoBrainSuite.viewHtml();
    assert.ok(html.indexOf('brain-view-group') >= 0, type);
  });
});
ok('views show properties editor for active doc', () => {
  const html = sb.UnoBrainSuite.viewHtml();
  assert.ok(html.indexOf('data-prop="status"') >= 0);
});
ok('templates render save button', () => {
  assert.ok(sb.UnoBrainSuite.templatesHtml().indexOf('brainSaveTemplate') >= 0);
});
ok('trash renders history section', () => {
  assert.ok(sb.UnoBrainSuite.trashHtml().indexOf('brainHistory') >= 0);
});
ok('AI tab lists documents with checkboxes', () => {
  const html = sb.UnoBrainSuite.aiHtml();
  assert.ok(html.indexOf('data-aidoc="a"') >= 0);
  assert.ok(html.indexOf('brainAISend') >= 0 || html.indexOf('brainAIBuildScope') >= 0);
});

console.log('\n== provider clicks ==');
ok('tree click opens document', () => {
  let opened = null;
  sb.UnoBrain.close = function () {};
  sb.UnoBrainSuite.setHooks({ getState() { return { docs }; }, getActiveDoc() { return docs[0]; }, openDoc(id) { opened = id; }, onChanged() {}, toast() {}, createChild() {} });
  const e = { target: { closest(sel) { return sel === '[data-open]' ? { getAttribute() { return 'b'; } } : null; } } };
  assert.strictEqual(sb.providers.pages.click(e, {}), true);
  assert.strictEqual(opened, 'b');
});
ok('tree click creates child', () => {
  let parent = null;
  sb.UnoBrainSuite.setHooks({ getState() { return { docs }; }, createChild(p) { parent = p; } });
  const e = { target: { closest(sel) { return sel === '[data-addchild]' ? { getAttribute() { return 'a'; } } : null; } } };
  assert.strictEqual(sb.providers.pages.click(e, {}), true);
  assert.strictEqual(parent, 'a');
});
ok('block apply writes serialized markdown back', () => {
  let changed = 0;
  const localDocs = [{ id: 'z', title: 'Z', content: '# Z\n\nold' }];
  sb.UnoBrainSuite.setHooks({ getState() { return { docs: localDocs }; }, getActiveDoc() { return localDocs[0]; }, onChanged() { changed++; }, toast() {} });
  const html = sb.providers.blocks.render({});
  assert.ok(html.indexOf('data-binput="0"') >= 0);
  // simulate editing the first block through the delegated input handler
  const node = sb.document.getElementById('brainBody');
  const inputEvent = { target: { id: '', getAttribute(k) { return k === 'data-binput' ? '0' : null; }, value: '# Changed' } };
  node.listeners && node.listeners.input && node.listeners.input(inputEvent);
  const applyEvent = { target: { id: 'brainApplyBlocks', closest() { return null; } } };
  assert.strictEqual(sb.providers.blocks.click(applyEvent, {}), true);
  assert.ok(localDocs[0].content.indexOf('# Changed') >= 0, 'serialized content should contain edit');
  assert.strictEqual(changed, 1);
});
ok('slash command inserts a typed block even with no empty block', () => {
  const localDocs = [{ id: 'slash', title: 'Slash', content: 'first line' }];
  sb.UnoBrainSuite.setHooks({ getState() { return { docs: localDocs }; }, getActiveDoc() { return localDocs[0]; }, onChanged() {}, toast() {} });
  sb.providers.blocks.render({});
  const e = { target: { id: '', closest(sel) {
    return sel === '[data-slash]' ? { getAttribute() { return 'task'; } } : null;
  } } };
  assert.strictEqual(sb.providers.blocks.click(e, {}), true);
  const html = sb.UnoBrainSuite.blocksHtml();
  assert.ok(html.indexOf('data-binput="1"') >= 0, 'a new block was appended');
  assert.ok(html.indexOf('>task<') >= 0, 'new block type is task');
  const apply = { target: { id: 'brainApplyBlocks', closest() { return null; } } };
  sb.providers.blocks.click(apply, {});
  assert.ok(localDocs[0].content.indexOf('- [ ]') >= 0, 'task block serialized back');
});
ok('add-block button appends an empty paragraph', () => {
  const localDocs = [{ id: 'addblock', title: 'Add', content: 'only' }];
  sb.UnoBrainSuite.setHooks({ getState() { return { docs: localDocs }; }, getActiveDoc() { return localDocs[0]; }, onChanged() {}, toast() {} });
  sb.providers.blocks.render({});
  const e = { target: { id: 'brainAddBlock', closest() { return null; } } };
  assert.strictEqual(sb.providers.blocks.click(e, {}), true);
  assert.ok(sb.UnoBrainSuite.blocksHtml().indexOf('data-binput="1"') >= 0);
});
ok('page tree drag reparents and persists order', () => {
  const dragDocs = [
    { id: 'p', title: 'Parent', content: '# P', parent: '', order: 0 },
    { id: 'q', title: 'Child', content: '# Q', parent: '', order: 5 }
  ];
  let changes = 0;
  sb.UnoBrainSuite.setHooks({
    getState() { return { docs: dragDocs }; },
    getActiveDoc() { return dragDocs[0]; },
    onChanged() { changes++; },
    toast() {}
  });
  const body = sb.document.getElementById('brainBody');
  const row = { getAttribute(k) { return k === 'data-page' ? 'q' : null; } };
  const target = { getAttribute(k) { return k === 'data-page' ? 'p' : null; } };
  body.listeners.dragstart({ target: { closest(s) { return s === '[data-page]' ? row : null; } }, dataTransfer: { setData() {} } });
  let prevented = false;
  body.listeners.dragover({ target: { closest(s) { return s === '[data-page]' ? target : null; } }, preventDefault() { prevented = true; } });
  assert.strictEqual(prevented, true);
  body.listeners.drop({ target: { closest(s) { return s === '[data-page]' ? target : null; } }, preventDefault() {} });
  assert.strictEqual(dragDocs[1].parent, 'p', 'rep parent persisted');
  assert.strictEqual(changes, 1);
});
ok('AI scope is calculated from checked docs only', () => {
  const scope = sb.UnoBrainSuite.buildScope ? null : null;
  // buildScope is internal; verify via pure data module
  const s = sb.UnoBrainData.buildScope(docs, ['a'], 1000);
  assert.strictEqual(s.included.length, 1);
  assert.strictEqual(s.included[0].id, 'a');
});

console.log('\nsuite tests: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
