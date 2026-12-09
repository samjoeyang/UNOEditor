/* UNOEditor — structured second-brain data kernel (ES5 / old WebKit safe)
   Pure functions + storage adapter. Markdown `content` stays canonical:
   blocks are derived from it and serialize back byte-for-byte, so migration
   is lossless and rollback is trivial. No runtime dependencies. */
(function (global) {
  'use strict';

  var PROP_PREFIX = 'uno-prop-';
  var HISTORY_KEY = 'uno-brain-history-v1';
  var TEMPLATE_KEY = 'uno-brain-templates-v1';
  var VIEW_KEY = 'uno-brain-views-v1';
  var HISTORY_LIMIT = 20;

  /* ---------------- generic helpers ---------------- */
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function copy(o) {
    var c = {}, k;
    for (k in o) if (has(o, k)) c[k] = o[k];
    return c;
  }
  function str(v) { return v == null ? '' : String(v); }
  function trim(s) { return str(s).replace(/^\s+|\s+$/g, ''); }
  function uniq(arr) {
    var out = [], i;
    for (i = 0; i < arr.length; i++) if (out.indexOf(arr[i]) < 0) out.push(arr[i]);
    return out;
  }

  /* ---------------- front matter (superset of brain.js parser) ---------------- */
  function parseFrontMatter(content) {
    var src = str(content);
    var meta = {};
    if (src.slice(0, 4) !== '---\n') return { meta: meta, body: src };
    var end = src.indexOf('\n---\n', 4);
    if (end < 0) return { meta: meta, body: src };
    var lines = src.slice(4, end).split('\n'), i, m;
    for (i = 0; i < lines.length; i++) {
      m = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (m) meta[m[1]] = m[2].replace(/\\n/g, '\n').replace(/\\\\/g, '\\').trim();
    }
    return { meta: meta, body: src.slice(end + 5) };
  }
  function encodeMeta(s) {
    return str(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '');
  }
  function splitList(raw) {
    if (Object.prototype.toString.call(raw) === '[object Array]') {
      return uniq(raw.map(function (x) { return trim(x); }).filter(Boolean));
    }
    return uniq(str(raw).split(/[,，;；]/).map(trim).filter(Boolean));
  }

  /* ---------------- block model ----------------
     A block is {id, type, lines:[string]}. `serializeBlocks` joins lines with
     '\n' — therefore any untouched document round-trips byte-for-byte. */
  function blockId(seed) { return 'b' + str(seed).length + '-' + Math.random().toString(36).slice(2, 8); }
  function blockType(line) {
    var s = str(line);
    if (/^\s*$/.test(s)) return 'blank';
    if (/^#{1,6}\s/.test(s)) return 'heading';
    if (/^\s*```/.test(s)) return 'fence';
    if (/^\s*>/.test(s)) return 'quote';
    if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(s)) return 'task';
    if (/^\s*[-*+]\s/.test(s) || /^\s*\d+\.\s/.test(s)) return 'list';
    if (/^\s*!\[[^\]]*\]\([^)]*\)/.test(s)) return 'image';
    if (/^\s*\|.*\|\s*$/.test(s)) return 'table';
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(s)) return 'divider';
    return 'paragraph';
  }
  function parseBlocks(content) {
    var body = parseFrontMatter(content).body;
    var lines = body.split('\n'), out = [], i, type, cur = null;
    for (i = 0; i < lines.length; i++) {
      type = blockType(lines[i]);
      if (type === 'fence') {
        // collect whole fenced region, including opening and closing line
        var fence = [lines[i]];
        var marker = trim(lines[i]).slice(0, 3);
        i++;
        while (i < lines.length && trim(lines[i]).indexOf(marker) !== 0) { fence.push(lines[i]); i++; }
        if (i < lines.length) fence.push(lines[i]);
        out.push({ id: blockId(i), type: 'fence', lines: fence });
        cur = null;
      } else if (type === 'table') {
        if (cur && cur.type === 'table') cur.lines.push(lines[i]);
        else { cur = { id: blockId(i), type: 'table', lines: [lines[i]] }; out.push(cur); }
      } else {
        // paragraphs merge consecutive plain lines; every other block is single-line
        if (type === 'paragraph' && cur && cur.type === 'paragraph') cur.lines.push(lines[i]);
        else { cur = { id: blockId(i), type: type, lines: [lines[i]] }; out.push(cur); }
      }
    }
    return out;
  }
  function serializeBlocks(blocks) {
    var out = [], i, j;
    for (i = 0; i < blocks.length; i++) {
      for (j = 0; j < blocks[i].lines.length; j++) out.push(str(blocks[i].lines[j]));
    }
    return out.join('\n');
  }
  function toBlockText(b) { return str(b && b.lines ? b.lines.join('\n') : ''); }
  function setBlockText(b, text) { b.lines = str(text).split('\n'); return b; }
  function blockKinds() {
    return [
      { type: 'paragraph', label: 'Paragraph', prefix: '' },
      { type: 'heading', label: 'Heading', prefix: '## ' },
      { type: 'quote', label: 'Quote', prefix: '> ' },
      { type: 'list', label: 'List', prefix: '- ' },
      { type: 'task', label: 'Task', prefix: '- [ ] ' },
      { type: 'code', label: 'Code', prefix: '```\n' },
      { type: 'image', label: 'Image', prefix: '![]()' },
      { type: 'divider', label: 'Divider', prefix: '---' }
    ];
  }
  function slashMatches(query) {
    var q = str(query).replace(/^\//, '').toLowerCase();
    return blockKinds().filter(function (b) { return !q || b.type.indexOf(q) >= 0 || b.label.toLowerCase().indexOf(q) >= 0; });
  }
  function moveBlock(blocks, from, to) {
    if (from < 0 || from >= blocks.length || to < 0 || to >= blocks.length || from === to) return blocks.slice();
    var out = blocks.slice(), item = out.splice(from, 1)[0];
    out.splice(to, 0, item);
    return out;
  }
  function convertBlock(b, type) {
    var kinds = blockKinds(), i, prefix = '';
    for (i = 0; i < kinds.length; i++) if (kinds[i].type === type) prefix = kinds[i].prefix;
    var text = toBlockText(b);
    if (type === 'code') return { id: b.id, type: 'code', lines: ['```', text, '```'] };
    return setBlockText({ id: b.id, type: type }, prefix + text.replace(/^(#{1,6}\s+|>\s+|[-*+]\s+|- \[[ xX]\]\s+)/, ''));
  }

  /* ---------------- props ---------------- */
  function getProps(doc) {
    if (!doc) return {};
    var out = {}, k;
    if (doc.props && typeof doc.props === 'object') for (k in doc.props) if (has(doc.props, k)) out[k] = doc.props[k];
    var meta = parseFrontMatter(doc.content).meta;
    if (meta['uno-props']) {
      try {
        var parsed = JSON.parse(decodeURIComponent(meta['uno-props']));
        if (parsed && typeof parsed === 'object') for (k in parsed) if (has(parsed, k) && !has(out, k)) out[k] = parsed[k];
      } catch (e) { /* ignore malformed legacy props */ }
    }
    ['status', 'date', 'priority'].forEach(function (key) {
      var legacy = meta[PROP_PREFIX + key] || meta['uno-' + key];
      if (legacy && !has(out, key)) out[key] = legacy;
    });
    return out;
  }
  function setProps(doc, props) {
    if (!doc) return doc;
    doc.props = copy(props || {});
    return doc;
  }
  function getProp(doc, key) { return getProps(doc)[key] || ''; }
  function embedProps(content, props) {
    var fm = parseFrontMatter(content), meta = copy(fm.meta), keys = Object.keys(props || {}), i;
    for (i = 0; i < keys.length; i++) meta[PROP_PREFIX + keys[i]] = encodeMeta(str(props[keys[i]]));
    // also write a compact JSON map for round-tripping arbitrary keys
    meta['uno-props'] = encodeURIComponent(JSON.stringify(props || {}));
    var lines = [], k;
    for (k in meta) if (has(meta, k)) lines.push(k + ': ' + meta[k]);
    return '---\n' + lines.join('\n') + '\n---\n' + fm.body;
  }

  /* ---------------- migration (lossless) ---------------- */
  function toPage(doc) {
    var page = copy(doc);
    page.pageId = doc.id || doc.pageId || '';
    page.parentId = str(doc.parent || doc.parentId || parseFrontMatter(doc.content).meta['uno-parent'] || '');
    page.order = typeof doc.order === 'number' ? doc.order : 0;
    page.props = getProps(doc);
    page.blocks = parseBlocks(doc.content);
    if (!page.tags) page.tags = splitList(parseFrontMatter(doc.content).meta['uno-tags'] || '');
    return page;
  }
  function fromPage(page) {
    var doc = copy(page);
    delete doc.blocks;
    delete doc.pageId;
    delete doc.parentId;
    delete doc.order;
    delete doc.props;
    // content is canonical — never rewritten by the block tree
    if (page.parentId) doc.parent = page.parentId;
    return doc;
  }
  function migrate(docs) {
    var list = docs || [], pages = [], report = { total: list.length, migrated: 0, skipped: 0, errors: [] }, i;
    for (i = 0; i < list.length; i++) {
      if (!list[i] || !list[i].id) { report.skipped++; report.errors.push('index ' + i + ': missing id'); continue; }
      try { pages.push(toPage(list[i])); report.migrated++; }
      catch (e) { report.skipped++; report.errors.push(list[i].id + ': ' + e.message); }
    }
    return { pages: pages, report: report };
  }
  function rollback(pages) {
    var list = pages || [], docs = [], i;
    for (i = 0; i < list.length; i++) docs.push(fromPage(list[i]));
    return docs;
  }
  function childrenOf(pages, parentId) {
    var parent = str(parentId), out = [], i;
    for (i = 0; i < pages.length; i++) if (!pages[i].deleted && str(pages[i].parentId) === parent) out.push(pages[i]);
    out.sort(function (a, b) { return (a.order || 0) - (b.order || 0) || str(a.title).localeCompare(str(b.title)); });
    return out;
  }
  function descendantsOf(pages, id) {
    // Pre-order DFS in document array order — deterministic and cycle-safe.
    var out = [], seen = {}, root = str(id), i;
    seen[root] = true;
    function walk(parent) {
      for (var k = 0; k < pages.length; k++) {
        var p = pages[k];
        if (!p || p.deleted || seen[p.id] || str(p.parentId) !== parent) continue;
        seen[p.id] = true;
        out.push(p.id);
        walk(p.id);
      }
    }
    walk(root);
    return out;
  }
  function setParent(pages, id, parentId) {
    var target = null, i;
    for (i = 0; i < pages.length; i++) if (pages[i].id === id) target = pages[i];
    if (!target || id === parentId) return false;
    var desc = descendantsOf(pages, id);
    if (parentId && desc.indexOf(parentId) >= 0) return false; // no cycles
    target.parentId = str(parentId);
    return true;
  }

  /* ---------------- views ---------------- */
  function applyView(docs, config) {
    var cfg = config || {}, type = cfg.type || 'table';
    var list = [], i, j;
    for (i = 0; i < docs.length; i++) if (!docs[i].deleted) list.push(docs[i]);
    if (cfg.filter && cfg.filter.key && str(cfg.filter.value)) {
      var fk = cfg.filter.key, fv = str(cfg.filter.value).toLowerCase();
      list = list.filter(function (d) {
        var v = str(fk === 'tag' ? (d.tags || []).join(',') : getProp(d, fk)).toLowerCase();
        return v.indexOf(fv) >= 0;
      });
    }
    if (cfg.sortBy) {
      var sk = cfg.sortBy, dir = cfg.sortDir === 'desc' ? -1 : 1;
      list.sort(function (a, b) {
        var av = sk === 'title' ? str(a.title) : (sk === 'updated' ? Number(a.updated || 0) : str(getProp(a, sk)));
        var bv = sk === 'title' ? str(b.title) : (sk === 'updated' ? Number(b.updated || 0) : str(getProp(b, sk)));
        return (av < bv ? -1 : (av > bv ? 1 : 0)) * dir;
      });
    }
    var groupKey = cfg.groupBy || (type === 'board' ? 'status' : '');
    var groups = [], byName = {};
    for (i = 0; i < list.length; i++) {
      var name = groupKey === 'tag' ? str((list[i].tags || [])[0] || '—')
        : (groupKey === 'date' ? str(getProp(list[i], 'date')).slice(0, 7) || '—'
          : (groupKey ? str(getProp(list[i], groupKey)) || '—' : 'all'));
      if (!has(byName, name)) { byName[name] = { name: name, docs: [] }; groups.push(byName[name]); }
      byName[name].docs.push(list[i]);
    }
    if (type === 'calendar') groups.sort(function (a, b) { return a.name.localeCompare(b.name); });
    return { type: type, docs: list, groups: groups };
  }
  function viewKeys() { return ['status', 'date', 'priority', 'tag', 'title', 'updated']; }

  /* ---------------- templates / history / trash ---------------- */
  function readJSON(key, fallback) {
    try {
      var raw = global.localStorage && global.localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { if (global.localStorage) { global.localStorage.setItem(key, JSON.stringify(value)); return true; } }
    catch (e) { }
    return false;
  }
  function templates() { var v = readJSON(TEMPLATE_KEY, []); return Object.prototype.toString.call(v) === '[object Array]' ? v : []; }
  function saveTemplate(name, content, props) {
    var list = templates(), t = { id: 't' + Date.now().toString(36), name: str(name), content: str(content), props: copy(props || {}) };
    list.push(t); writeJSON(TEMPLATE_KEY, list); return t;
  }
  function removeTemplate(id) { writeJSON(TEMPLATE_KEY, templates().filter(function (t) { return t.id !== id; })); }

  function history() { var v = readJSON(HISTORY_KEY, {}); return v && typeof v === 'object' ? v : {}; }
  function captureHistory(doc, limit) {
    if (!doc || !doc.id) return history();
    var all = history(), list = all[doc.id] || [];
    var snap = { at: Date.now(), content: str(doc.content), title: str(doc.title), rev: str(doc.rev || '') };
    if (list.length && list[list.length - 1].content === snap.content) return all;
    list.push(snap);
    var cap = limit || HISTORY_LIMIT;
    if (list.length > cap) list = list.slice(list.length - cap);
    all[doc.id] = list; writeJSON(HISTORY_KEY, all); return all;
  }
  function historyFor(id) { return history()[id] || []; }
  function trashDocs(docs) {
    return (docs || []).filter(function (d) { return !!d.deleted; });
  }
  function restoreDoc(doc) { if (doc) delete doc.deleted; return doc; }

  /* ---------------- graph force layout (deterministic) ---------------- */
  function seeded(seed) {
    var s = Number(seed) || 1;
    return function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function forceLayout(nodes, edges, iterations) {
    var out = [], i, n = nodes.length, rnd = seeded(n * 17 + edges.length);
    for (i = 0; i < n; i++) {
      out.push({ id: nodes[i].id, _x: 260 + (rnd() - 0.5) * 300, _y: 210 + (rnd() - 0.5) * 260, _deg: 0 });
    }
    var pos = {}, deg = {}, j, e;
    for (i = 0; i < out.length; i++) pos[out[i].id] = out[i];
    for (i = 0; i < edges.length; i++) {
      e = edges[i];
      if (!pos[e.from] || !pos[e.to]) continue;
      pos[e.from]._deg++; pos[e.to]._deg++;
    }
    var steps = iterations || 60;
    for (var step = 0; step < steps; step++) {
      var fx = [], fy = [], k;
      for (i = 0; i < n; i++) { fx.push(0); fy.push(0); }
      for (i = 0; i < edges.length; i++) {
        e = edges[i]; var a = pos[e.from], b = pos[e.to];
        if (!a || !b) continue;
        var dx = b._x - a._x, dy = b._y - a._y, dist = Math.sqrt(dx * dx + dy * dy) || 1;
        var pull = (dist - 110) * 0.012, ux = dx / dist * pull, uy = dy / dist * pull;
        for (k = 0; k < n; k++) if (out[k].id === e.from) { fx[k] += ux; fy[k] += uy; }
        for (k = 0; k < n; k++) if (out[k].id === e.to) { fx[k] -= ux; fy[k] -= uy; }
      }
      for (i = 0; i < n; i++) {
        for (j = i + 1; j < n; j++) {
          var px = out[j]._x - out[i]._x, py = out[j]._y - out[i]._y;
          var d2 = px * px + py * py || 1;
          if (d2 < 9000) {
            var push = 420 / d2, vx = px * push, vy = py * push;
            fx[i] -= vx; fy[i] -= vy; fx[j] += vx; fy[j] += vy;
          }
        }
      }
      for (i = 0; i < n; i++) {
        out[i]._x += Math.max(-8, Math.min(8, fx[i] + (260 - out[i]._x) * 0.006));
        out[i]._y += Math.max(-8, Math.min(8, fy[i] + (210 - out[i]._y) * 0.006));
        out[i]._x = Math.max(24, Math.min(496, out[i]._x));
        out[i]._y = Math.max(24, Math.min(396, out[i]._y));
      }
    }
    return out;
  }

  /* ---------------- cross-page AI scope ---------------- */
  function buildScope(docs, selectedIds, maxChars) {
    var ids = selectedIds || [], cap = maxChars || 12000, seen = {}, included = [], excluded = [], total = 0, i, j;
    for (i = 0; i < docs.length; i++) if (!docs[i].deleted && ids.indexOf(docs[i].id) >= 0) seen[docs[i].id] = true;
    var picked = [], byId = {};
    for (i = 0; i < docs.length; i++) byId[docs[i].id] = docs[i];
    for (i = 0; i < ids.length; i++) if (seen[ids[i]]) picked.push(byId[ids[i]]);
    for (i = 0; i < picked.length; i++) {
      var d = picked[i], content = str(d.content), chars = content.length;
      if (total + chars > cap) { excluded.push({ id: d.id, title: d.title, chars: chars }); continue; }
      total += chars;
      included.push({ id: d.id, title: d.title, chars: chars, content: content });
    }
    return { included: included, excluded: excluded, totalChars: total, maxChars: cap, text: included.map(function (x) {
      return '--- ' + str(x.title) + ' ---\n' + x.content;
    }).join('\n\n') };
  }

  /* ---------------- storage adapter ---------------- */
  function createStore(namespace) {
    var ns = namespace || 'uno-brain-v1';
    return {
      namespace: ns,
      read: function () { return readJSON(ns, null); },
      write: function (value) { return writeJSON(ns, value); },
      // IndexedDB mirror is optional: keeps larger workspaces off localStorage
      // when available, but every read has a synchronous localStorage fallback.
      mirror: function (value) {
        if (!global.indexedDB) return Promise.resolve(false);
        return new Promise(function (resolve) {
          try {
            var req = global.indexedDB.open(ns, 1);
            req.onupgradeneeded = function () { req.result.createObjectStore('workspace'); };
            req.onsuccess = function () {
              var db = req.result, tx = db.transaction('workspace', 'readwrite');
              tx.objectStore('workspace').put(value, 'data');
              tx.oncomplete = function () { db.close(); resolve(true); };
              tx.onerror = function () { db.close(); resolve(false); };
            };
            req.onerror = function () { resolve(false); };
          } catch (e) { resolve(false); }
        });
      }
    };
  }

  global.UnoBrainData = {
    PROP_PREFIX: PROP_PREFIX,
    parseFrontMatter: parseFrontMatter,
    encodeMeta: encodeMeta,
    splitList: splitList,
    parseBlocks: parseBlocks,
    serializeBlocks: serializeBlocks,
    toBlockText: toBlockText,
    setBlockText: setBlockText,
    blockType: blockType,
    blockKinds: blockKinds,
    slashMatches: slashMatches,
    moveBlock: moveBlock,
    convertBlock: convertBlock,
    getProps: getProps,
    setProps: setProps,
    getProp: getProp,
    embedProps: embedProps,
    toPage: toPage,
    fromPage: fromPage,
    migrate: migrate,
    rollback: rollback,
    childrenOf: childrenOf,
    descendantsOf: descendantsOf,
    setParent: setParent,
    applyView: applyView,
    viewKeys: viewKeys,
    templates: templates,
    saveTemplate: saveTemplate,
    removeTemplate: removeTemplate,
    captureHistory: captureHistory,
    historyFor: historyFor,
    trashDocs: trashDocs,
    restoreDoc: restoreDoc,
    forceLayout: forceLayout,
    buildScope: buildScope,
    createStore: createStore
  };
})(typeof window !== 'undefined' ? window : globalThis);
