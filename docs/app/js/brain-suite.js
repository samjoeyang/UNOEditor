/* UNOEditor — second-brain suite: page tree, block editor, structured views,
   templates, trash/history and cross-page AI. ES5, opt-in, no dependencies. */
(function () {
  'use strict';

  var D = window.UnoBrainData, B = window.UnoBrain;
  var h = {}, store = null, viewCfg = { type: 'table', groupBy: 'status', sortBy: 'updated', sortDir: 'desc', filter: { key: '', value: '' } };
  var collapsed = {}, blockDraft = null, blockDocId = '', aiSelected = {}, aiScope = null, aiResult = '';
  var workspaceOn = false, dragPageId = '';

  function t(k) { return window.UnoI18n ? window.UnoI18n.t(k) : k; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function docs() { return (h.getState && h.getState().docs) || []; }
  function activeDoc() { return h.getActiveDoc ? h.getActiveDoc() : null; }
  function changed() { if (h.onChanged) h.onChanged(); }
  function toast(msg) { if (h.toast) h.toast(msg); }
  function getPage(id) {
    var list = docs(), i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) return D.toPage(list[i]);
    return null;
  }
  function savePage(page) {
    var list = docs(), i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === page.id) {
        var back = D.fromPage(page);
        for (var k in back) if (Object.prototype.hasOwnProperty.call(back, k)) list[i][k] = back[k];
        // rollback() strips workspace fields; write them back explicitly on save.
        list[i].parent = page.parentId || '';
        list[i].order = page.order || 0;
        list[i].props = page.props || {};
        changed();
        return true;
      }
    }
    return false;
  }

  /* ---------------- page tree ---------------- */
  function treeHtml() {
    var pages = D.migrate(docs()).pages, out = [], i;
    function walk(parentId, depth, seen) {
      var kids = D.childrenOf(pages, parentId);
      for (var k = 0; k < kids.length; k++) {
        var p = kids[k], key = p.id, hasKids = D.childrenOf(pages, p.id).length > 0;
        var isActive = activeDoc() && activeDoc().id === p.id;
        out.push('<div class="brain-tree-row' + (isActive ? ' active' : '') + '" data-page="' + esc(p.id) + '" draggable="true" style="padding-left:' + (8 + depth * 14) + 'px">' +
          (hasKids ? '<button class="brain-tree-toggle" data-toggle="' + esc(p.id) + '">' + (collapsed[key] ? '▸' : '▾') + '</button>' : '<span class="brain-tree-spacer"></span>') +
          '<button class="brain-tree-open" data-open="' + esc(p.id) + '">' + esc(p.title || t('untitled')) + '</button>' +
          '<button class="brain-tree-add" data-addchild="' + esc(p.id) + '" title="' + esc(t('brainAddChild')) + '">+</button>' +
          '<button class="brain-tree-menu" data-delpage="' + esc(p.id) + '" title="' + esc(t('deleteDoc')) + '">×</button>' +
          '</div>');
        if (hasKids && !collapsed[key]) walk(p.id, depth + 1, seen);
      }
    }
    walk('', 0, {});
    if (!out.length) return '<p class="brain-empty">' + esc(t('brainNoDoc')) + '</p>';
    return '<div class="brain-tree">' + out.join('') + '</div>' +
      '<button class="ghost-btn small" id="brainNewRoot">' + esc(t('brainNewPage')) + '</button>' +
      '<p class="brain-graph-note">' + esc(t('brainTreeHint')) + '</p>';
  }

  /* ---------------- block editor ---------------- */
  function blocksForActive() {
    var d = activeDoc();
    if (!d) return null;
    if (blockDocId !== d.id || !blockDraft) {
      blockDocId = d.id;
      blockDraft = D.parseBlocks(d.content);
    }
    return blockDraft;
  }
  function blocksHtml() {
    var d = activeDoc();
    if (!d) return '<p class="brain-empty">' + esc(t('brainNoDoc')) + '</p>';
    var blocks = blocksForActive(), out = [], i;
    for (i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      out.push('<div class="brain-block" data-block="' + i + '">' +
        '<div class="brain-block-head"><span class="brain-block-type">' + esc(b.type) + '</span>' +
        '<button class="mini-btn" data-bmove="' + i + ':-1" title="↑">↑</button>' +
        '<button class="mini-btn" data-bmove="' + i + ':1" title="↓">↓</button>' +
        '<button class="mini-btn" data-bdel="' + i + '" title="' + esc(t('remove')) + '">×</button></div>' +
        '<textarea class="brain-block-input" data-binput="' + i + '" rows="' + Math.min(8, Math.max(2, b.lines.length)) + '">' + esc(D.toBlockText(b)) + '</textarea>' +
        '</div>');
    }
    out.push('<div class="brain-block-tools">' +
      '<input id="brainSlash" class="brain-search" placeholder="' + esc(t('brainSlashHint')) + '">' +
      '<button class="mini-btn" id="brainAddBlock">' + esc(t('brainAddBlock')) + '</button>' +
      '<div id="brainSlashList"></div></div>');
    out.push('<div class="brain-block-foot"><button class="primary-btn small" id="brainApplyBlocks">' + esc(t('brainApplyBlocks')) + '</button>' +
      '<button class="ghost-btn small" id="brainResetBlocks">' + esc(t('reset')) + '</button></div>');
    return out.join('');
  }
  function applyBlocks() {
    var d = activeDoc(), blocks = blocksForActive();
    if (!d || !blocks) return;
    d.content = D.serializeBlocks(blocks);
    blockDraft = null;
    changed();
    toast(t('brainBlocksApplied'));
  }

  /* ---------------- structured views ---------------- */
  function viewHtml() {
    var v = D.applyView(docs(), viewCfg), out = [], i, j;
    out.push('<div class="brain-view-tools">');
    ['table', 'board', 'calendar'].forEach(function (kind) {
      out.push('<button class="mini-btn' + (viewCfg.type === kind ? ' active' : '') + '" data-viewtype="' + kind + '">' + esc(t('brainView' + kind)) + '</button>');
    });
    out.push('</div><div class="brain-view-tools">');
    out.push('<select id="brainGroupBy" title="' + esc(t('brainGroupBy')) + '">' + D.viewKeys().map(function (k) {
      return '<option value="' + esc(k) + '"' + (viewCfg.groupBy === k ? ' selected' : '') + '>' + esc(k) + '</option>';
    }).join('') + '</select>');
    out.push('<select id="brainSortBy" title="' + esc(t('brainSortBy')) + '">' + ['updated', 'title', 'status', 'date', 'priority'].map(function (k) {
      return '<option value="' + esc(k) + '"' + (viewCfg.sortBy === k ? ' selected' : '') + '>' + esc(k) + '</option>';
    }).join('') + '</select>');
    out.push('<button class="mini-btn" data-sortdir="' + (viewCfg.sortDir === 'desc' ? 'asc' : 'desc') + '">' + (viewCfg.sortDir === 'desc' ? '↓' : '↑') + '</button>');
    out.push('</div>');
    out.push('<div class="brain-view-tools"><input id="brainFilterKey" value="' + esc(viewCfg.filter.key) + '" placeholder="' + esc(t('brainFilterKey')) + '">' +
      '<input id="brainFilterValue" value="' + esc(viewCfg.filter.value) + '" placeholder="' + esc(t('brainFilterValue')) + '"></div>');
    var d = activeDoc();
    if (d) {
      var props = D.getProps(d);
      out.push('<div class="brain-props-editor"><b>' + esc(t('brainProps')) + '</b>' +
        ['status', 'date', 'priority'].map(function (k) {
          return '<label>' + esc(k) + '<input data-prop="' + k + '" value="' + esc(props[k] || '') + '"></label>';
        }).join('') + '</div>');
    }
    if (!v.groups.length) return out.join('') + '<p class="brain-empty">' + esc(t('brainEmpty')) + '</p>';
    for (i = 0; i < v.groups.length; i++) {
      var g = v.groups[i];
      out.push('<div class="brain-view-group"><div class="brain-view-group-title">' + esc(g.name) + ' <small>' + g.docs.length + '</small></div>');
      if (viewCfg.type === 'table') {
        out.push('<table class="brain-table"><thead><tr><th>' + esc(t('brainTitleCol')) + '</th><th>status</th><th>date</th><th>priority</th></tr></thead><tbody>');
        for (j = 0; j < g.docs.length; j++) {
          var row = g.docs[j], rp = D.getProps(row);
          out.push('<tr data-open="' + esc(row.id) + '"><td>' + esc(row.title || t('untitled')) + '</td><td>' + esc(rp.status || '') + '</td><td>' + esc(rp.date || '') + '</td><td>' + esc(rp.priority || '') + '</td></tr>');
        }
        out.push('</tbody></table>');
      } else {
        out.push('<div class="brain-doc-list">');
        for (j = 0; j < g.docs.length; j++) {
          var card = g.docs[j], cp = D.getProps(card);
          out.push('<button class="brain-doc" data-open="' + esc(card.id) + '"><b>' + esc(card.title || t('untitled')) + '</b>' +
            (cp.date ? '<small>' + esc(cp.date) + '</small>' : '') + '</button>');
        }
        out.push('</div>');
      }
      out.push('</div>');
    }
    return out.join('');
  }

  /* ---------------- templates / trash / history ---------------- */
  function templatesHtml() {
    var list = D.templates(), d = activeDoc(), out = [];
    out.push('<button class="primary-btn small" id="brainSaveTemplate">' + esc(t('brainSaveAsTemplate')) + '</button>');
    if (!list.length) return out.join('') + '<p class="brain-empty">' + esc(t('brainNoTemplates')) + '</p>';
    out.push('<div class="brain-doc-list">');
    for (var i = 0; i < list.length; i++) {
      out.push('<div class="brain-template"><button class="brain-doc" data-usetemplate="' + esc(list[i].id) + '"><b>' + esc(list[i].name) + '</b></button>' +
        '<button class="mini-btn" data-deltemplate="' + esc(list[i].id) + '">×</button></div>');
    }
    out.push('</div>');
    return out.join('');
  }
  function trashHtml() {
    var trash = D.trashDocs(docs()), d = activeDoc(), hist = d ? D.historyFor(d.id) : [], out = [];
    out.push('<div class="brain-section-title">' + esc(t('brainHistory')) + '</div>');
    if (!hist.length) out.push('<p class="brain-empty">' + esc(t('brainEmpty')) + '</p>');
    for (var i = hist.length - 1; i >= 0; i--) {
      out.push('<button class="brain-doc" data-restorehist="' + i + '"><b>' + new Date(hist[i].at).toLocaleString() + '</b><small>' + esc(hist[i].title || '') + '</small></button>');
    }
    out.push('<div class="brain-section-title">' + esc(t('brainTrash')) + '</div>');
    if (!trash.length) out.push('<p class="brain-empty">' + esc(t('brainEmpty')) + '</p>');
    for (var j = 0; j < trash.length; j++) {
      out.push('<button class="brain-doc" data-restoretrash="' + esc(trash[j].id) + '">' + esc(trash[j].title || t('untitled')) + '</button>');
    }
    return out.join('');
  }

  /* ---------------- cross-page AI ---------------- */
  function aiHtml() {
    var list = [], i;
    for (i = 0; i < docs().length; i++) if (!docs()[i].deleted) list.push(docs()[i]);
    var out = ['<p class="brain-graph-note">' + esc(t('brainAIPrivacy')) + '</p>'];
    for (i = 0; i < list.length; i++) {
      var d = list[i];
      out.push('<label class="brain-ai-doc"><input type="checkbox" data-aidoc="' + esc(d.id) + '"' + (aiSelected[d.id] ? ' checked' : '') + '> ' +
        esc(d.title || t('untitled')) + ' <small>' + String(d.content || '').length + '</small></label>');
    }
    out.push('<button class="primary-btn small" id="brainAIScope">' + esc(t('brainAIBuildScope')) + '</button>');
    if (aiScope) {
      out.push('<div class="brain-scope"><b>' + esc(t('brainAIScope')) + '</b>: ' + aiScope.included.length + ' / ' + aiScope.totalChars + ' ' + esc(t('brainAIChars')) +
        (aiScope.excluded.length ? ' · ' + esc(t('brainAIExcluded')) + ': ' + aiScope.excluded.length : '') + '</div>');
      out.push('<button class="primary-btn small" id="brainAISend">' + esc(t('brainAISend')) + '</button>');
    }
    if (aiResult) out.push('<div class="brain-ai-result">' + esc(aiResult) + '</div>');
    return out.join('');
  }
  function buildScope() {
    var ids = [], k;
    for (k in aiSelected) if (Object.prototype.hasOwnProperty.call(aiSelected, k) && aiSelected[k]) ids.push(k);
    if (!ids.length) { toast(t('brainAINoDoc')); return; }
    aiScope = D.buildScope(docs(), ids, 12000);
    aiResult = '';
  }
  function sendScope() {
    if (!aiScope || !aiScope.included.length) return;
    if (!window.UnoAI || !UnoAI.available || !UnoAI.available()) { toast(t('aiNeedEnable')); return; }
    if (!window.confirm(t('brainAIConfirm').replace('{n}', aiScope.included.length).replace('{c}', String(aiScope.totalChars)))) return;
    var question = window.prompt(t('brainAIQuestion'), '');
    if (!question || !question.trim()) return;
    var messages = [
      { role: 'system', content: t('brainAISystem') },
      { role: 'user', content: question + '\n\n' + aiScope.text }
    ];
    var p = UnoAI.currentProfile ? UnoAI.currentProfile() : null;
    if (!UnoAI.chat) { toast(t('aiNeedEnable')); return; }
    UnoAI.chat(messages, p && p.id, false).then(function (answer) {
      aiResult = UnoAI.cleanOutput ? UnoAI.cleanOutput(answer || '') : String(answer || '');
      if (h.onChanged) h.onChanged();
      toast(t('aiDone'));
    }).catch(function (e) { toast(t('aiFail') + ' ' + (e && e.message ? e.message : '')); });
  }

  /* ---------------- provider registration ---------------- */
  function register() {
    if (!B || !D) return;
    B.registerProvider('pages', { render: treeHtml, click: treeClick });
    B.registerProvider('blocks', { render: blocksHtml, click: blocksClick });
    B.registerProvider('views', { render: viewHtml, click: viewsClick });
    B.registerProvider('templates', { render: templatesHtml, click: templatesClick });
    B.registerProvider('trash', { render: trashHtml, click: trashClick });
    B.registerProvider('ai', { render: aiHtml, click: aiClick });
    addTabs();
  }
  function addTabs() {
    var bar = document.querySelector('.brain-tabs');
    if (!bar || document.getElementById('brainTabPages')) return;
    var defs = [
      ['pages', 'brainPages', 'i-file'], ['blocks', 'brainBlocks', 'i-list'],
      ['views', 'brainViews', 'i-grid'], ['templates', 'brainTemplates', 'i-type'],
      ['trash', 'brainTrash', 'i-trash'], ['ai', 'brainAI', 'i-sparkles']
    ];
    for (var i = 0; i < defs.length; i++) {
      var b = document.createElement('button');
      b.setAttribute('data-brain-tab', defs[i][0]);
      b.id = 'brainTab' + defs[i][0].charAt(0).toUpperCase() + defs[i][0].slice(1);
      b.innerHTML = '<svg class="icon sm"><use href="#' + defs[i][2] + '"/></svg><span>' + esc(t(defs[i][1])) + '</span>';
      b.addEventListener('click', function () { B.setTab(this.getAttribute('data-brain-tab')); });
      bar.appendChild(b);
    }
  }

  /* ---------------- click handlers ---------------- */
  function closest(el, attr) { return el && el.closest ? el.closest('[' + attr + ']') : null; }
  function treeClick(e) {
    var el;
    if ((el = closest(e.target, 'data-open'))) { B.close(); h.openDoc(el.getAttribute('data-open')); return true; }
    if ((el = closest(e.target, 'data-toggle'))) { var id = el.getAttribute('data-toggle'); collapsed[id] = !collapsed[id]; B.refresh(docs()); return true; }
    if ((el = closest(e.target, 'data-addchild'))) {
      var parent = el.getAttribute('data-addchild');
      if (h.createChild) h.createChild(parent);
      return true;
    }
    if ((el = closest(e.target, 'data-delpage'))) {
      var pid = el.getAttribute('data-delpage');
      if (h.deleteDoc) h.deleteDoc(pid);
      return true;
    }
    if (e.target && e.target.id === 'brainNewRoot') { if (h.createChild) h.createChild(''); return true; }
    return false;
  }
  function blocksClick(e) {
    var el;
    if ((el = closest(e.target, 'data-slash'))) {
      var types = blocksForActive();
      if (types) {
        var target = -1, k;
        for (k = 0; k < types.length; k++) if (D.toBlockText(types[k]) === '') { target = k; break; }
        if (target < 0) {
          types.push({ id: 'new-' + Date.now(), type: 'paragraph', lines: [''] });
          target = types.length - 1;
        }
        blockDraft = types.slice();
        blockDraft[target] = D.convertBlock(blockDraft[target], el.getAttribute('data-slash'));
        B.refresh(docs());
      }
      return true;
    }
    if (e.target && e.target.id === 'brainAddBlock') {
      var fresh = blocksForActive();
      if (fresh) {
        fresh.push({ id: 'new-' + Date.now(), type: 'paragraph', lines: [''] });
        blockDraft = fresh;
        B.refresh(docs());
      }
      return true;
    }
    if ((el = closest(e.target, 'data-bmove'))) {
      var p = el.getAttribute('data-bmove').split(':');
      var blocks = blocksForActive();
      if (blocks) { blockDraft = D.moveBlock(blocks, Number(p[0]), Number(p[0]) + Number(p[1])); B.refresh(docs()); }
      return true;
    }
    if ((el = closest(e.target, 'data-bdel'))) {
      var blocks2 = blocksForActive();
      if (blocks2) { blockDraft = blocks2.slice(); blockDraft.splice(Number(el.getAttribute('data-bdel')), 1); B.refresh(docs()); }
      return true;
    }
    if (e.target && e.target.id === 'brainApplyBlocks') { applyBlocks(); B.refresh(docs()); return true; }
    if (e.target && e.target.id === 'brainResetBlocks') { blockDraft = null; blockDocId = ''; B.refresh(docs()); return true; }
    return false;
  }
  function viewsClick(e) {
    var el;
    if ((el = closest(e.target, 'data-viewtype'))) { viewCfg.type = el.getAttribute('data-viewtype'); store.write(viewCfg); B.refresh(docs()); return true; }
    if ((el = closest(e.target, 'data-sortdir'))) { viewCfg.sortDir = el.getAttribute('data-sortdir'); store.write(viewCfg); B.refresh(docs()); return true; }
    if ((el = closest(e.target, 'data-open'))) { B.close(); h.openDoc(el.getAttribute('data-open')); return true; }
    if (e.target && (e.target.id === 'brainGroupBy' || e.target.id === 'brainSortBy' || e.target.id === 'brainFilterKey' || e.target.id === 'brainFilterValue')) {
      if (e.type === 'change' || e.type === 'input') {
        viewCfg.groupBy = (document.getElementById('brainGroupBy') || {}).value || viewCfg.groupBy;
        viewCfg.sortBy = (document.getElementById('brainSortBy') || {}).value || viewCfg.sortBy;
        viewCfg.filter = { key: (document.getElementById('brainFilterKey') || {}).value || '', value: (document.getElementById('brainFilterValue') || {}).value || '' };
        store.write(viewCfg); B.refresh(docs());
      }
      return true;
    }
    if (e.target && /^brainProp/.test(e.target.getAttribute('data-prop') || '')) return true;
    return false;
  }
  function templatesClick(e) {
    var el;
    if (e.target && e.target.id === 'brainSaveTemplate') {
      var d = activeDoc();
      if (d) { D.saveTemplate(d.title || t('untitled'), d.content, D.getProps(d)); toast(t('brainTemplateSaved')); B.refresh(docs()); }
      return true;
    }
    if ((el = closest(e.target, 'data-usetemplate'))) {
      var tpl = null, list = D.templates(), i;
      for (i = 0; i < list.length; i++) if (list[i].id === el.getAttribute('data-usetemplate')) tpl = list[i];
      if (tpl && h.createFromTemplate) h.createFromTemplate(tpl);
      return true;
    }
    if ((el = closest(e.target, 'data-deltemplate'))) { D.removeTemplate(el.getAttribute('data-deltemplate')); B.refresh(docs()); return true; }
    return false;
  }
  function trashClick(e) {
    var el;
    if ((el = closest(e.target, 'data-restorehist'))) {
      var d = activeDoc();
      if (d) {
        var snap = D.historyFor(d.id)[Number(el.getAttribute('data-restorehist'))];
        if (snap) { d.content = snap.content; d.title = snap.title; changed(); B.refresh(docs()); }
      }
      return true;
    }
    if ((el = closest(e.target, 'data-restoretrash'))) {
      var list = docs(), id = el.getAttribute('data-restoretrash'), i;
      for (i = 0; i < list.length; i++) if (list[i].id === id) { D.restoreDoc(list[i]); changed(); B.refresh(docs()); }
      return true;
    }
    return false;
  }
  function aiClick(e) {
    var el;
    if ((el = closest(e.target, 'data-aidoc'))) { aiSelected[el.getAttribute('data-aidoc')] = !!el.checked; return false; }
    if (e.target && e.target.id === 'brainAIScope') { buildScope(); B.refresh(docs()); return true; }
    if (e.target && e.target.id === 'brainAISend') { sendScope(); B.refresh(docs()); return true; }
    return false;
  }

  function inputHandler(e) {
    if (!e.target) return;
    // Block textareas and property inputs are identified by data-* only.
    var dataKey = e.target.getAttribute ? e.target.getAttribute('data-binput') : null;
    var propKey = e.target.getAttribute ? e.target.getAttribute('data-prop') : null;
    if (!e.target.id && dataKey == null && !propKey) return;
    if (e.target.id === 'brainSlash') {
      var box = document.getElementById('brainSlashList');
      if (!box) return;
      var matches = D.slashMatches(e.target.value);
      box.innerHTML = matches.slice(0, 8).map(function (m) {
        return '<button class="mini-btn" data-slash="' + esc(m.type) + '">' + esc(m.label) + '</button>';
      }).join('');
      return;
    }
    if (/^brainBlock/.test(e.target.id) || e.target.getAttribute('data-binput') != null) {
      var blocks = blocksForActive(), idx = Number(e.target.getAttribute('data-binput'));
      if (blocks && blocks[idx]) D.setBlockText(blocks[idx], e.target.value);
      return;
    }
    if (/^brain(Filter|Group|Sort)/.test(e.target.id)) {
      viewCfg.filter = {
        key: (document.getElementById('brainFilterKey') || {}).value || '',
        value: (document.getElementById('brainFilterValue') || {}).value || ''
      };
      B.refresh(docs());
      return;
    }
    if (e.target.getAttribute && e.target.getAttribute('data-prop')) {
      var d = activeDoc();
      if (d) {
        var props = D.getProps(d);
        props[e.target.getAttribute('data-prop')] = e.target.value;
        d.props = props;
        changed();
      }
    }
  }
  function changeHandler(e) {
    if (!e.target || !e.target.id) return;
    if (e.target.id === 'brainGroupBy') { viewCfg.groupBy = e.target.value; store.write(viewCfg); B.refresh(docs()); }
    if (e.target.id === 'brainSortBy') { viewCfg.sortBy = e.target.value; store.write(viewCfg); B.refresh(docs()); }
  }

  function dragStart(e) {
    var row = closest(e.target, 'data-page');
    if (!row) return;
    dragPageId = row.getAttribute('data-page');
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragPageId); } catch (x) { } }
  }
  function dragOver(e) { if (closest(e.target, 'data-page')) e.preventDefault(); }
  function dropHandler(e) {
    var row = closest(e.target, 'data-page');
    if (!row || !dragPageId) return;
    e.preventDefault();
    var targetId = row.getAttribute('data-page'), pages = D.migrate(docs()).pages, i, target = null;
    for (i = 0; i < pages.length; i++) if (pages[i].id === targetId) target = pages[i];
    if (target && D.setParent(pages, dragPageId, targetId)) {
      // sibling order: place dragged page immediately before the drop target
      var dragged = null, order = 0;
      for (i = 0; i < pages.length; i++) if (pages[i].id === dragPageId) dragged = pages[i];
      if (dragged && target) {
        order = (target.order || 0) - 1;
        dragged.order = order;
        savePage(dragged);
        toast(t('brainTreeMoved'));
      }
    } else if (target) toast(t('brainTreeInvalid'));
    dragPageId = '';
    B.refresh(docs());
  }

  function init(hooks) {
    h = hooks || {};
    store = D.createStore('uno-brain-views-v1');
    var saved = store.read();
    if (saved && saved.type) viewCfg = saved;
    workspaceOn = true;
    register();
    var body = document.getElementById('brainBody');
    if (body) {
      body.addEventListener('input', inputHandler);
      body.addEventListener('change', changeHandler);
      body.addEventListener('dragstart', dragStart);
      body.addEventListener('dragover', dragOver);
      body.addEventListener('drop', dropHandler);
    }
    return { viewCfg: viewCfg, workspaceOn: workspaceOn };
  }

  window.UnoBrainSuite = {
    init: init,
    /* exposed for tests */
    treeHtml: treeHtml, blocksHtml: blocksHtml, viewHtml: viewHtml,
    templatesHtml: templatesHtml, trashHtml: trashHtml, aiHtml: aiHtml,
    buildScope: buildScope, getViewCfg: function () { return viewCfg; },
    setViewCfg: function (c) { viewCfg = c; },
    setHooks: function (x) { h = x; }
  };
})();
