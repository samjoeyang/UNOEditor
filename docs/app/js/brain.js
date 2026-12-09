/* UNOEditor — second-brain workspace layer (ES5 / old WebKit safe)
   Adds tags, [[wikilinks]], backlinks, full-text search and a local graph view
   on top of the existing flat document list. The textarea editor is untouched. */
(function () {
  'use strict';

  var hooks = {};
  var index = null;
  var uiBound = false;
  var drawerOpen = false;
  var activeTab = 'tags';
  var selectedTag = '';
  var graphData = null;
  var searchQuery = '';
  var providers = {};   // id -> {render(ctx), click(e, ctx)}

  function t(k) { return window.UnoI18n ? window.UnoI18n.t(k) : k; }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function uniq(arr) {
    var out = [], i;
    for (i = 0; i < arr.length; i++) if (out.indexOf(arr[i]) < 0) out.push(arr[i]);
    return out;
  }
  function visibleDocs(docs) {
    var out = [], i;
    for (i = 0; i < docs.length; i++) if (!docs[i].deleted) out.push(docs[i]);
    return out;
  }

  /* ---------------- front matter ---------------- */
  function parseFrontMatter(content) {
    var src = String(content == null ? '' : content);
    var meta = {};
    if (src.slice(0, 4) !== '---\n') return { meta: meta, body: src };
    var end = src.indexOf('\n---\n', 4);
    if (end < 0) return { meta: meta, body: src };
    var lines = src.slice(4, end).split('\n');
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (m) meta[m[1]] = m[2].replace(/\\n/g, '\n').replace(/\\\\/g, '\\').trim();
    }
    return { meta: meta, body: src.slice(end + 5) };
  }
  function splitList(raw) {
    if (Array.isArray(raw)) return uniq(raw.map(function (x) { return String(x).trim(); }).filter(Boolean));
    return uniq(String(raw || '').split(/[,，;；]/).map(function (x) { return x.trim(); }).filter(Boolean));
  }
  function getTags(doc) {
    if (!doc) return [];
    if (Array.isArray(doc.tags)) return uniq(doc.tags.filter(Boolean));
    var meta = parseFrontMatter(doc.content).meta;
    return splitList(meta['uno-tags'] || meta.tags || '');
  }
  function getParent(doc) {
    if (!doc) return '';
    if (doc.parent) return String(doc.parent);
    var meta = parseFrontMatter(doc.content).meta;
    return meta['uno-parent'] || '';
  }

  /* ---------------- wikilinks ---------------- */
  function extractLinks(doc) {
    if (!doc) return [];
    var body = parseFrontMatter(doc.content).body;
    body = body.replace(/```[\s\S]*?```/g, '');
    body = body.replace(/`[^`\n]*`/g, '');
    var out = [], re = /\[\[([^\]\n]+)\]\]/g, m;
    while ((m = re.exec(body))) {
      var name = String(m[1]).split('|')[0].trim();
      if (name && out.indexOf(name) < 0) out.push(name);
    }
    return out;
  }

  /* ---------------- index ---------------- */
  function buildIndex(docs) {
    var all = docs || [];
    var idx = {
      docs: all,
      byId: {}, byTitle: {}, byTitleLower: {},
      links: {}, backlinks: {}, tags: {},
      edges: []
    };
    var i, d;
    for (i = 0; i < all.length; i++) {
      d = all[i];
      if (!d || !d.id) continue;
      idx.byId[d.id] = d;
      if (d.title) {
        idx.byTitle[d.title] = d.id;
        idx.byTitleLower[d.title.toLowerCase()] = d.id;
      }
    }
    for (i = 0; i < all.length; i++) {
      d = all[i];
      if (!d || !d.id || d.deleted) continue;
      var targets = [], names = extractLinks(d);
      for (var j = 0; j < names.length; j++) {
        var key = names[j].toLowerCase();
        var target = idx.byTitle[names[j]] || idx.byTitleLower[key] || null;
        if (target && target !== d.id && targets.indexOf(target) < 0) targets.push(target);
        idx.edges.push({ from: d.id, to: target || ('?' + names[j]), kind: 'link' });
      }
      idx.links[d.id] = targets;
      for (j = 0; j < targets.length; j++) {
        if (!idx.backlinks[targets[j]]) idx.backlinks[targets[j]] = [];
        if (idx.backlinks[targets[j]].indexOf(d.id) < 0) idx.backlinks[targets[j]].push(d.id);
      }
      var tags = getTags(d);
      for (j = 0; j < tags.length; j++) {
        if (!idx.tags[tags[j]]) idx.tags[tags[j]] = [];
        if (idx.tags[tags[j]].indexOf(d.id) < 0) idx.tags[tags[j]].push(d.id);
      }
      var parent = getParent(d);
      if (parent && idx.byId[parent] && parent !== d.id) {
        idx.edges.push({ from: d.id, to: parent, kind: 'parent' });
      }
    }
    return idx;
  }
  function refresh(docs) {
    index = buildIndex(docs);
    graphData = null;
    if (uiBound) renderPanel();
    return index;
  }

  /* ---------------- search ---------------- */
  function tokenize(q) {
    return String(q || '').toLowerCase().split(/\s+/).filter(function (x) { return x.length > 0; });
  }
  function search(q, docs) {
    var terms = tokenize(q);
    if (!terms.length) return [];
    var list = visibleDocs(docs || (index ? index.docs : []));
    var out = [], i, j;
    for (i = 0; i < list.length; i++) {
      var d = list[i];
      var title = String(d.title || '').toLowerCase();
      var body = parseFrontMatter(d.content).body.toLowerCase();
      var tags = getTags(d).join(' ').toLowerCase();
      var score = 0, ok = true;
      for (j = 0; j < terms.length; j++) {
        var term = terms[j];
        var inTitle = title.indexOf(term) >= 0;
        var inTags = tags.indexOf(term) >= 0;
        var inBody = body.indexOf(term) >= 0;
        if (!inTitle && !inTags && !inBody) { ok = false; break; }
        score += inTitle ? 6 : (inTags ? 4 : 1);
      }
      if (!ok) continue;
      var pos = body.indexOf(terms[0]);
      var snippet = pos >= 0
        ? body.slice(Math.max(0, pos - 30), pos + 70).replace(/\s+/g, ' ')
        : '';
      out.push({ id: d.id, title: d.title || '', score: score, snippet: snippet });
    }
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  /* ---------------- graph ---------------- */
  function graphDataFor(docs) {
    // Always rebuild from the supplied snapshot: callers may pass a fresh
    // document set (tests, import) while `index` still holds the old one.
    var idx = buildIndex(docs || (index ? index.docs : []));
    // shallow-copy nodes: graph layout fields must never leak into state.docs
    var nodes = visibleDocs(idx.docs).slice(0, 500).map(function (d) {
      var c = {}, k;
      for (k in d) if (Object.prototype.hasOwnProperty.call(d, k)) c[k] = d[k];
      return c;
    });
    var ids = {}, i;
    for (i = 0; i < nodes.length; i++) ids[nodes[i].id] = true;
    var edges = [];
    for (i = 0; i < idx.edges.length; i++) {
      var e = idx.edges[i];
      if (ids[e.from] && ids[e.to]) edges.push(e);
    }
    var degrees = {}, degree = 0;
    for (i = 0; i < edges.length; i++) {
      degrees[edges[i].from] = (degrees[edges[i].from] || 0) + 1;
      degrees[edges[i].to] = (degrees[edges[i].to] || 0) + 1;
    }
    var radius = 150, cx = 260, cy = 210, n = nodes.length;
    for (i = 0; i < n; i++) {
      var a = (Math.PI * 2 * i) / Math.max(1, n) - Math.PI / 2;
      nodes[i]._x = cx + Math.cos(a) * radius * (0.55 + (i % 3) * 0.22);
      nodes[i]._y = cy + Math.sin(a) * radius * (0.55 + (i % 3) * 0.22);
      nodes[i]._deg = degrees[nodes[i].id] || 0;
    }
    if (hooks.graphLayout) {
      var laid = hooks.graphLayout(nodes, edges);
      if (laid && laid.length === nodes.length) {
        for (i = 0; i < n; i++) {
          nodes[i]._x = laid[i]._x; nodes[i]._y = laid[i]._y;
          nodes[i]._deg = degrees[nodes[i].id] || 0;
        }
      }
    }
    return { nodes: nodes, edges: edges };
  }

  /* ---------------- preview decoration ---------------- */
  function decorateHtml(html, idx) {
    var g = idx || index;
    return String(html || '').replace(/\[\[([^\]<\n]+)\]\]/g, function (all, name) {
      var key = String(name).split('|')[0].trim();
      var target = g && (g.byTitle[key] || g.byTitleLower[key.toLowerCase()]);
      var cls = target ? 'brain-link' : 'brain-link missing';
      return '<a class="' + cls + '" data-brain-link="' + esc(key) + '"' +
        (target ? ' data-brain-id="' + esc(target) + '"' : '') + '>[[' + esc(key) + ']]</a>';
    });
  }
  function decoratePreview(el) {
    if (!el) return;
    el.innerHTML = decorateHtml(el.innerHTML);
  }

  /* ---------------- mutations ---------------- */
  function setTags(doc, tags) {
    if (!doc) return;
    doc.tags = splitList(tags);
    if (hooks.onChanged) hooks.onChanged();
  }
  function appendTag(tag) {
    var doc = hooks.getActiveDoc ? hooks.getActiveDoc() : null;
    if (!doc) return;
    var name = String(tag || '').trim().replace(/^#/, '');
    if (!name) return;
    var tags = getTags(doc);
    if (tags.indexOf(name) < 0) tags.push(name);
    setTags(doc, tags);
  }
  function openDoc(id) {
    if (hooks.openDoc) hooks.openDoc(id);
    close();
  }

  /* ---------------- UI ---------------- */
  function ctx() {
    return {
      hooks: hooks, index: index, t: t, esc: esc, $: $,
      refresh: function () { renderPanel(); },
      rerender: function () { renderPanel(); },
      activeId: hooks.getActiveDoc ? (hooks.getActiveDoc() || {}).id : ''
    };
  }
  function searchResultsHtml(q) {
    var res = search(q);
    if (!res.length) return '<p class="brain-empty">' + esc(t('brainEmpty')) + '</p>';
    return res.map(function (r) {
      return '<button class="brain-doc" data-open="' + esc(r.id) + '"><b>' + esc(r.title) + '</b>' +
        (r.snippet ? '<small>' + esc(r.snippet) + '</small>' : '') + '</button>';
    }).join('');
  }
  function paintSearchResults() {
    var box = $('brainResults');
    if (box) box.innerHTML = searchResultsHtml(searchQuery);
  }
  function panelHtml() {
    if (!index) index = buildIndex(hooks.getState ? (hooks.getState().docs || []) : []);
    if (providers[activeTab]) return providers[activeTab].render(ctx());
    var out = [], i;
    if (activeTab === 'tags') {
      var tags = Object.keys(index.tags).sort(function (a, b) {
        return index.tags[b].length - index.tags[a].length || a.localeCompare(b);
      });
      if (!tags.length) return '<p class="brain-empty">' + esc(t('brainNoTags')) + '</p>';
      out.push('<div class="brain-tag-cloud">');
      for (i = 0; i < tags.length; i++) {
        out.push('<button class="brain-tag' + (selectedTag === tags[i] ? ' active' : '') +
          '" data-tag="' + esc(tags[i]) + '">#' + esc(tags[i]) +
          '<small>' + index.tags[tags[i]].length + '</small></button>');
      }
      out.push('</div>');
      if (selectedTag) {
        var ids = index.tags[selectedTag] || [];
        out.push('<div class="brain-doc-list">');
        for (i = 0; i < ids.length; i++) {
          var d = index.byId[ids[i]];
          if (d) out.push('<button class="brain-doc" data-open="' + esc(d.id) + '">' + esc(d.title || t('untitled')) + '</button>');
        }
        out.push('</div>');
      }
    } else if (activeTab === 'search') {
      out.push('<input id="brainSearchInput" class="brain-search" type="search" value="' + esc(searchQuery) + '" placeholder="' + esc(t('brainSearchHint')) + '">');
      out.push('<div class="brain-doc-list" id="brainResults">' + searchResultsHtml(searchQuery) + '</div>');
    } else if (activeTab === 'links') {
      var active = hooks.getActiveDoc ? hooks.getActiveDoc() : null;
      if (!active) return '<p class="brain-empty">' + esc(t('brainNoDoc')) + '</p>';
      var back = index.backlinks[active.id] || [];
      var fwd = index.links[active.id] || [];
      out.push('<div class="brain-section-title">' + esc(t('brainBacklinks')) + ' (' + back.length + ')</div>');
      out.push('<div class="brain-doc-list">');
      for (i = 0; i < back.length; i++) {
        var b = index.byId[back[i]];
        if (b) out.push('<button class="brain-doc" data-open="' + esc(b.id) + '">' + esc(b.title || t('untitled')) + '</button>');
      }
      if (!back.length) out.push('<p class="brain-empty">' + esc(t('brainEmpty')) + '</p>');
      out.push('</div>');
      out.push('<div class="brain-section-title">' + esc(t('brainOutgoing')) + ' (' + fwd.length + ')</div>');
      out.push('<div class="brain-doc-list">');
      for (i = 0; i < fwd.length; i++) {
        var f = index.byId[fwd[i]];
        if (f) out.push('<button class="brain-doc" data-open="' + esc(f.id) + '">' + esc(f.title || t('untitled')) + '</button>');
      }
      if (!fwd.length) out.push('<p class="brain-empty">' + esc(t('brainEmpty')) + '</p>');
      out.push('</div>');
      out.push('<div class="brain-tag-editor"><input id="brainTagInput" type="text" placeholder="' + esc(t('brainTagHint')) + '">' +
        '<button class="mini-btn" id="brainTagAdd">' + esc(t('add')) + '</button></div>');
      var cur = getTags(active);
      out.push('<div class="brain-tag-cloud small">' + (cur.length
        ? cur.map(function (x) { return '<span class="brain-tag static">#' + esc(x) + '</span>'; }).join('')
        : '<span class="brain-empty">' + esc(t('brainNoTags')) + '</span>') + '</div>');
    } else if (activeTab === 'graph') {
      var g = graphData = graphDataFor(index.docs);
      out.push('<svg class="brain-graph" viewBox="0 0 520 420" role="img" aria-label="' + esc(t('brainGraph')) + '">');
      for (i = 0; i < g.edges.length; i++) {
        var a = g.nodes.filter(function (n) { return n.id === g.edges[i].from; })[0];
        var b2 = g.nodes.filter(function (n) { return n.id === g.edges[i].to; })[0];
        if (a && b2) out.push('<line x1="' + a._x.toFixed(1) + '" y1="' + a._y.toFixed(1) +
          '" x2="' + b2._x.toFixed(1) + '" y2="' + b2._y.toFixed(1) + '" stroke="currentColor" stroke-opacity=".28"/>');
      }
      for (i = 0; i < g.nodes.length; i++) {
        var nd = g.nodes[i], r = Math.min(11, 4 + nd._deg * 1.6);
        out.push('<g class="brain-node" data-open="' + esc(nd.id) + '">' +
          '<circle cx="' + nd._x.toFixed(1) + '" cy="' + nd._y.toFixed(1) + '" r="' + r.toFixed(1) + '"/>' +
          '<title>' + esc(nd.title || t('untitled')) + '</title></g>');
      }
      out.push('</svg>');
      out.push('<p class="brain-graph-note">' + esc(t('brainGraphNote')) + '</p>');
    }
    return out.join('');
  }
  function renderPanel() {
    var body = $('brainBody');
    if (!body || !drawerOpen) return;
    var hadFocus = document.activeElement && document.activeElement.id === 'brainSearchInput';
    body.innerHTML = panelHtml();
    var input = $('brainSearchInput');
    if (activeTab === 'search' && input) {
      if (hadFocus) input.focus();
      input.addEventListener('input', function () {
        searchQuery = input.value;
        paintSearchResults();
      });
    }
  }
  function setTab(tab) {
    activeTab = tab;
    var tabs = document.querySelectorAll('#brainDrawer [data-brain-tab]');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-brain-tab') === tab);
    renderPanel();
  }
  function open(tab) {
    drawerOpen = true;
    var drawer = $('brainDrawer');
    if (drawer) drawer.classList.add('open');
    if (tab) setTab(tab); else renderPanel();
  }
  function close() {
    drawerOpen = false;
    var drawer = $('brainDrawer');
    if (drawer) drawer.classList.remove('open');
  }

  function bindUI() {
    if (uiBound) return;
    uiBound = true;
    var btn = $('brainBtn');
    if (btn) btn.addEventListener('click', function () {
      if (drawerOpen) close(); else open();
    });
    var closeBtn = $('brainClose');
    if (closeBtn) closeBtn.addEventListener('click', close);
    var tabs = document.querySelectorAll('#brainDrawer [data-brain-tab]');
    for (var i = 0; i < tabs.length; i++) {
      (function (el) {
        el.addEventListener('click', function () { setTab(el.getAttribute('data-brain-tab')); });
      })(tabs[i]);
    }
    var body = $('brainBody');
    if (body) {
      body.addEventListener('click', function (e) {
        var provider = providers[activeTab];
        if (provider && provider.click && provider.click(e, ctx())) return;
        // tag editor is re-rendered on every panel update -> delegate
        if (e.target && e.target.id === 'brainTagAdd') {
          var tin = $('brainTagInput');
          if (tin) appendTag(tin.value);
          return;
        }
        var openEl = e.target.closest ? e.target.closest('[data-open]') : null;
        if (openEl) { openDoc(openEl.getAttribute('data-open')); return; }
        var tagEl = e.target.closest ? e.target.closest('[data-tag]') : null;
        if (tagEl) { selectedTag = tagEl.getAttribute('data-tag'); renderPanel(); return; }
        var linkEl = e.target.closest ? e.target.closest('[data-brain-link]') : null;
        if (linkEl) {
          var id = linkEl.getAttribute('data-brain-id');
          if (id) openDoc(id); else if (hooks.toast) hooks.toast(t('brainMissingLink'));
        }
      });
    }
    var preview = $('preview');
    if (preview) {
      preview.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('[data-brain-link]') : null;
        if (!a) return;
        e.preventDefault();
        var id = a.getAttribute('data-brain-id');
        if (id) openDoc(id); else if (hooks.toast) hooks.toast(t('brainMissingLink'));
      });
    }
  }

  function init(h) {
    hooks = h || {};
    index = buildIndex(hooks.getState ? (hooks.getState().docs || []) : []);
    bindUI();
    return index;
  }

  window.UnoBrain = {
    init: init,
    refresh: refresh,
    open: open,
    close: close,
    setTab: setTab,
    decorateHtml: decorateHtml,
    decoratePreview: decoratePreview,
    /* pure helpers, exposed for tests */
    parseFrontMatter: parseFrontMatter,
    splitList: splitList,
    getTags: getTags,
    getParent: getParent,
    extractLinks: extractLinks,
    buildIndex: buildIndex,
    search: search,
    graphDataFor: graphDataFor,
    appendTag: appendTag,
    setTags: setTags,
    registerProvider: function (id, provider) { providers[id] = provider; },
    getHooks: function () { return hooks; },
    currentTab: function () { return activeTab; }
  };
})();
