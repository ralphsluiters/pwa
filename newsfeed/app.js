import * as S from './store.js';
import { parseOpml, buildOpml, normUrl } from './feed.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app'), dlg = $('#dialog'), toastEl = $('#toast'), reader = $('#reader');

const ui = {
  view: 'home', group: null, feed: null, onlyOpened: false,
  snapshot: [], ids: [], keep: new Set(), shown: 0, sel: -1,
  q: '', qStatus: 'all', qGroup: '', tokens: [],
};
const BATCH = 40;
const REASONS = { swipe: 'Gewischt', opened: 'Geöffnet', expired: 'Abgelaufen', muted: 'Stichwort' };
const TITLES = { home: 'Ungelesen', later: 'Später lesen', recent: 'Gelesen', search: 'Suche', feeds: 'Feeds', settings: 'Einstellungen' };

// ---- helpers -----------------------------------------------------------------
function relTime(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  if (m < 1440) return `vor ${Math.round(m / 60)} Std.`;
  if (m < 10080) return `vor ${Math.round(m / 1440)} Tg.`;
  return new Date(ms).toLocaleDateString('de-DE');
}
const fullDate = (ms) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
const host = (u) => { try { return new URL(u).hostname; } catch { return u; } };

let toastTimer;
function toast(msg, actionLabel, action, ms = 5000) {
  clearTimeout(toastTimer);
  toastEl.innerHTML = `<span class="grow">${esc(msg)}</span>${actionLabel ? `<button id="tAct">${esc(actionLabel)}</button>` : ''}`;
  toastEl.hidden = false;
  if (actionLabel) {
    $('#tAct', toastEl).onclick = () => { toastEl.hidden = true; action(); };
  }
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
}

function showDialog(html) {
  if (dlg.open) dlg.close();
  dlg.onclose = null;
  dlg.innerHTML = html;
  dlg.showModal();
  return dlg;
}

function ask(msg, ok = 'OK', danger = false) {
  return new Promise((res) => {
    showDialog(`<p>${msg}</p><div class="actions"><button id="dN">Abbrechen</button><button id="dY" class="${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div>`);
    let r = false;
    $('#dY', dlg).onclick = () => { r = true; dlg.close(); };
    $('#dN', dlg).onclick = () => dlg.close();
    dlg.onclose = () => res(r);
  });
}

function saveFile(name, text, mime) {
  return new Promise((res) => {
    const file = new File([text], name, { type: mime });
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    showDialog(`<h2>Exportieren</h2><p class="muted">${esc(name)}</p><div class="actions">
      ${canShare ? '<button id="dShare" class="primary">Teilen / In Dateien speichern</button>' : ''}
      <button id="dDl" class="${canShare ? '' : 'primary'}">Als Datei herunterladen</button><button id="dX">Schließen</button></div>`);
    let ok = false;
    dlg.onclose = () => res(ok);
    $('#dX', dlg).onclick = () => dlg.close();
    $('#dShare', dlg)?.addEventListener('click', async () => {
      try { await navigator.share({ files: [file] }); ok = true; toast('Exportiert'); dlg.close(); } catch (e) { if (e.name !== 'AbortError') toast('Teilen fehlgeschlagen'); }
    });
    $('#dDl', dlg).onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      ok = true;
      toast('Datei heruntergeladen');
      dlg.close();
    };
  });
}

function pickFile(accept) {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = async () => res(i.files[0] ? await i.files[0].text() : null);
    i.click();
  });
}

function applySettings() {
  const s = S.state.settings;
  document.documentElement.dataset.theme = s.theme === 'system' ? '' : s.theme;
  document.documentElement.style.setProperty('--lines', s.snippetLines);
  reader.style.setProperty('--fs', s.fontScale);
}

// ---- shell -------------------------------------------------------------------
function shell() {
  app.innerHTML = `
    <div class="progress" id="prog"></div>
    <header class="top"><h1 class="grow" id="title"></h1>
      <button class="icon" id="bReload" aria-label="Neu laden">🔄</button>
      <button class="icon" id="bUndo" aria-label="Rückgängig">↩️</button>
      <button class="icon" id="bSearch" aria-label="Suche">🔍</button>
      <button class="icon" id="bMenu" aria-label="Menü">⋮</button></header>
    <div class="ptr" id="ptr">↓ Loslassen zum Neuladen</div>
    <div class="chips" id="chips"></div>
    <main id="main"></main>
    <nav class="bottom">
      <button data-v="home"><span class="i">📰</span>Ungelesen<span class="cnt hidden" id="cHome"></span></button>
      <button data-v="later"><span class="i">🔖</span>Später<span class="cnt hidden" id="cLater"></span></button>
      <button data-v="recent"><span class="i">✅</span>Gelesen</button>
      <button data-v="feeds"><span class="i">📡</span>Feeds</button>
    </nav>`;
  $('#bReload').onclick = doReload;
  $('#bUndo').onclick = () => { const l = S.undo(); if (l) { toast(`Rückgängig: ${l}`); refreshList(); } };
  $('#bSearch').onclick = () => go('search');
  $('#bMenu').onclick = openMenu;
  $$('.bottom button').forEach((b) => { b.onclick = () => go(b.dataset.v); });
}

function go(view) {
  ui.view = view;
  ui.sel = -1;
  if (view === 'home') rebuildSnapshot();
  window.scrollTo(0, 0);
  render();
}

function rebuildSnapshot() {
  const groups = S.state.groups;
  if (ui.group && ui.group !== 'none' && !groups.some((g) => g.id === ui.group)) ui.group = null;
  if (ui.feed && !S.feedById(ui.feed)) ui.feed = null;
  ui.snapshot = S.unreadList({ group: ui.group, feed: ui.feed }).map((a) => a.id);
}

function render() {
  $('#title').textContent = TITLES[ui.view];
  $$('.bottom button').forEach((b) => b.classList.toggle('on', b.dataset.v === ui.view));
  $('#bSearch').classList.toggle('hidden', ui.view === 'search');
  const main = $('#main');
  $('#chips').innerHTML = '';
  if (ui.view === 'home') { renderChips(); main.innerHTML = '<div class="list" id="list"></div>'; refreshList(false); }
  else if (ui.view === 'later' || ui.view === 'recent') {
    main.innerHTML = `${ui.view === 'recent' ? `<div class="chips"><button class="chip ${ui.onlyOpened ? '' : 'on'}" data-o="0">Alle gelesenen</button><button class="chip ${ui.onlyOpened ? 'on' : ''}" data-o="1">Nur geöffnete</button></div>` : ''}<div class="list" id="list"></div>`;
    $$('[data-o]', main).forEach((b) => { b.onclick = () => { ui.onlyOpened = b.dataset.o === '1'; render(); }; });
    refreshList(false);
  } else if (ui.view === 'search') renderSearch();
  else if (ui.view === 'feeds') renderFeeds();
  else if (ui.view === 'settings') renderSettings();
  renderChrome();
}

function renderChrome() {
  $('#bUndo').disabled = !S.canUndo();
  const c = S.counts();
  const total = [...c.byFeed.values()].reduce((a, b) => a + b, 0);
  const set = (id, n) => { const e = $(id); e.textContent = n > 999 ? '999+' : n; e.classList.toggle('hidden', !n); };
  set('#cHome', total);
  set('#cLater', c.later);
  if (ui.view === 'home') renderChips();
}

function renderChips() {
  const { byFeed } = S.counts();
  const st = S.state;
  const showEmpty = st.settings.showEmptyFeeds;
  const cnt = (fs) => fs.reduce((n, f) => n + (byFeed.get(f.id) || 0), 0);
  const total = [...byFeed.values()].reduce((a, b) => a + b, 0);
  const chip = (label, n, on, attr) => `<button class="chip ${on ? 'on' : ''}" ${attr}>${esc(label)}${n ? `<b>${n}</b>` : ''}</button>`;
  let html = chip('Alle', total, ui.group == null, 'data-g=""');
  for (const g of st.groups) {
    const fs = st.feeds.filter((f) => f.groupId === g.id);
    const n = cnt(fs);
    if (n || showEmpty || ui.group === g.id) html += chip(g.name, n, ui.group === g.id, `data-g="${esc(g.id)}"`);
  }
  const loose = st.feeds.filter((f) => !f.groupId);
  if (st.groups.length && (cnt(loose) || (showEmpty && loose.length) || ui.group === 'none')) html += chip('Ohne Gruppe', cnt(loose), ui.group === 'none', 'data-g="none"');
  let sub = '';
  if (ui.group != null) {
    for (const f of st.feeds.filter((x) => S.inGroup(x, ui.group))) {
      const n = byFeed.get(f.id) || 0;
      if (n || showEmpty || ui.feed === f.id) sub += `<button class="chip sub ${ui.feed === f.id ? 'on' : ''}" data-f="${esc(f.id)}">${esc(f.title)}${n ? `<b>${n}</b>` : ''}</button>`;
    }
  }
  const box = $('#chips');
  box.innerHTML = html;
  if (sub) box.insertAdjacentHTML('afterend', '');
  let subBox = $('#subchips');
  if (sub) {
    if (!subBox) { box.insertAdjacentHTML('afterend', '<div class="chips" id="subchips"></div>'); subBox = $('#subchips'); }
    subBox.innerHTML = sub;
  } else subBox?.remove();
  $$('[data-g]', box).forEach((b) => { b.onclick = () => { ui.group = b.dataset.g === '' ? null : b.dataset.g; ui.feed = null; ui.keep.clear(); rebuildSnapshot(); renderChips(); refreshList(false); window.scrollTo(0, 0); }; });
  $$('[data-f]', subBox || document.createElement('div')).forEach((b) => { b.onclick = () => { ui.feed = ui.feed === b.dataset.f ? null : b.dataset.f; ui.keep.clear(); rebuildSnapshot(); renderChips(); refreshList(false); window.scrollTo(0, 0); }; });
}

// ---- article lists -----------------------------------------------------------
const ACT = {
  read: { icon: '✓', run: (id) => S.markRead([id], 'swipe') },
  later: { icon: '🔖', run: (id) => S.setLater([id], true) },
  unflag: { icon: '↩', run: (id) => S.setLater([id], false) },
  unread: { icon: '↩', run: (id) => S.markUnread([id]) },
};

function swipeActions(mode) {
  if (mode === 'home') {
    const r = S.state.settings.swipeRight === 'later' ? 'later' : 'read';
    return { right: ACT[r], left: ACT[r === 'read' ? 'later' : 'read'] };
  }
  if (mode === 'later') return { right: ACT.read, left: ACT.unflag };
  if (mode === 'recent') return { right: ACT.unread, left: ACT.unread };
  return null;
}

function viewIds() {
  if (ui.view === 'home') {
    return ui.snapshot.filter((id) => {
      const a = S.state.articles.get(id);
      return a && ((!a.read && !a.readLater) || ui.keep.has(id));
    });
  }
  if (ui.view === 'later') return S.laterList().map((a) => a.id);
  if (ui.view === 'recent') return S.recentList(ui.onlyOpened).map((a) => a.id);
  return ui.ids;
}

function refreshList(keepScroll = true) {
  const y = window.scrollY;
  if (ui.view !== 'search') ui.ids = viewIds();
  const list = $('#list');
  if (!list) return;
  mountList(list, ui.view);
  if (keepScroll) window.scrollTo(0, y);
}

function emptyHtml() {
  if (ui.view === 'home') {
    if (!S.state.feeds.length) {
      return `<div class="empty"><div class="big">📡</div><p>Noch keine Feeds.</p>
        <button class="primary" id="eAdd">Feed hinzufügen</button>
        <p><button id="eDemo">Beispiel: Golem.de</button></p></div>`;
    }
    return '<div class="empty"><div class="big">🎉</div><p>Alles gelesen</p><p class="muted">Mit 🔄 Feeds neu laden.</p></div>';
  }
  if (ui.view === 'later') return '<div class="empty"><div class="big">🔖</div><p>Nichts zum Später-Lesen vorgemerkt.</p></div>';
  if (ui.view === 'recent') return '<div class="empty"><div class="big">📭</div><p>Keine gelesenen Artikel.</p></div>';
  return '<div class="empty"><p>Keine Treffer.</p></div>';
}

function mountList(list, mode) {
  list.innerHTML = '';
  ui.shown = 0;
  ui.sel = -1;
  if (!ui.ids.length) {
    list.innerHTML = emptyHtml();
    $('#eAdd', list)?.addEventListener('click', () => addFeedDialog());
    $('#eDemo', list)?.addEventListener('click', () => addFeedDialog('https://rss.golem.de/rss.php?feed=RSS2.0'));
    return;
  }
  const more = () => {
    const slice = ui.ids.slice(ui.shown, ui.shown + BATCH);
    ui.shown += slice.length;
    list.querySelector('.more')?.remove();
    for (const id of slice) {
      const a = S.state.articles.get(id);
      if (a) list.appendChild(cardEl(a, mode));
    }
    if (ui.shown < ui.ids.length) {
      const s = document.createElement('div');
      s.className = 'more muted';
      s.textContent = 'Lade mehr…';
      list.appendChild(s);
      new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { ob.disconnect(); more(); } }, { rootMargin: '800px' }).observe(s);
    }
  };
  more();
}

function highlight(text, tokens) {
  let out = esc(text);
  for (const t of tokens) out = out.replace(new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  return out;
}

function cardEl(a, mode) {
  const f = S.feedById(a.feedId);
  const acts = swipeActions(mode);
  const wrap = document.createElement('div');
  wrap.className = 'swipe';
  wrap.dataset.id = a.id;
  const hl = (t) => (mode === 'search' ? highlight(t, ui.tokens) : esc(t));
  let badge = '';
  if (mode === 'recent') badge = `<span class="badge">${esc(REASONS[a.readReason] || 'Gelesen')}</span>${a.opened ? '<span class="badge">geöffnet</span>' : ''}`;
  if (mode === 'search') badge = a.readLater ? '<span class="badge">später</span>' : a.read ? '<span class="badge">gelesen</span>' : '<span class="badge">neu</span>';
  const cls = ['card'];
  if (a._muted && !a.read) cls.push('muted-art');
  if (a.read && (mode === 'home' || mode === 'search')) cls.push('is-read');
  wrap.innerHTML = `${acts ? `<div class="bg l"><span>${acts.right.icon}</span></div><div class="bg r"><span>${acts.left.icon}</span></div>` : ''}
    <article class="${cls.join(' ')}"><div class="txt"><h3>${hl(a.title)}</h3>
      <p class="snip">${hl(a.summary || '')}</p>
      <div class="meta">${esc(f ? f.title : '')} · ${relTime(a.published)}${badge}</div></div>
      ${a.image ? `<img class="thumb" loading="lazy" referrerpolicy="no-referrer" alt="" src="${esc(a.image)}">` : ''}</article>`;
  const card = $('.card', wrap);
  $('img.thumb', card)?.addEventListener('error', (e) => e.target.remove());
  card.addEventListener('click', () => { if (!card._drag) openReader(a.id); });
  if (acts) attachSwipe(wrap, card, acts, a.id);
  return wrap;
}

function attachSwipe(wrap, card, acts, id) {
  let sx = 0, sy = 0, dx = 0, st = 0, pid = 0;
  const lIcon = $('.bg.l span', wrap), rIcon = $('.bg.r span', wrap);
  card.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    sx = e.clientX; sy = e.clientY; dx = 0; st = 1; pid = e.pointerId;
    card.classList.remove('snap');
  });
  card.addEventListener('pointermove', (e) => {
    if (!st) return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (st === 1) {
      if (Math.abs(mx) > 12 && Math.abs(mx) > Math.abs(my) * 1.4) {
        st = 2;
        try { card.setPointerCapture(pid); } catch { /* ignore */ }
      } else {
        if (Math.abs(my) > 12) st = 0;
        return;
      }
    }
    dx = mx;
    card.style.transform = `translateX(${dx}px)`;
    lIcon.style.opacity = dx > 0 ? Math.min(1, dx / 80) : 0;
    rIcon.style.opacity = dx < 0 ? Math.min(1, -dx / 80) : 0;
  });
  card.addEventListener('pointerup', () => {
    if (st !== 2) { st = 0; return; }
    st = 0;
    card._drag = true;
    setTimeout(() => { card._drag = false; }, 60);
    const w = wrap.offsetWidth;
    card.classList.add('snap');
    if (Math.abs(dx) > Math.min(110, w * 0.3)) {
      const act = dx > 0 ? acts.right : acts.left;
      card.style.transform = `translateX(${dx > 0 ? w : -w}px)`;
      setTimeout(() => collapse(wrap, () => perform(act, id)), 150);
    } else card.style.transform = '';
  });
  card.addEventListener('pointercancel', () => {
    if (st === 2) { card.classList.add('snap'); card.style.transform = ''; }
    st = 0;
  });
}

function collapse(wrap, cb) {
  wrap.style.height = `${wrap.offsetHeight}px`;
  requestAnimationFrame(() => { wrap.style.height = '0'; wrap.style.marginBottom = '0'; wrap.style.opacity = '0'; });
  setTimeout(() => {
    wrap.remove();
    cb();
    const list = $('#list');
    if (list && !$('.swipe', list)) { ui.ids = []; mountList(list, ui.view); }
  }, 200);
}

function perform(act, id) {
  const label = act.run(id);
  ui.ids = ui.ids.filter((x) => x !== id);
  if (label) toast(label, 'Rückgängig', () => { S.undo(); refreshList(); });
}

// ---- reader ------------------------------------------------------------------
const rd = { open: false, ids: [], i: 0 };

async function openReader(id) {
  rd.ids = ui.ids.includes(id) ? [...ui.ids] : [id];
  rd.i = rd.ids.indexOf(id);
  rd.open = true;
  reader.hidden = false;
  document.body.classList.add('noscroll');
  history.pushState({ reader: 1 }, '');
  await showArticle();
}

async function showArticle() {
  const id = rd.ids[rd.i];
  const a = S.state.articles.get(id);
  if (!a) return hideReader();
  const wasUnread = !a.read;
  S.markOpened(id);
  if (wasUnread && ui.view === 'home') ui.keep.add(id);
  const f = S.feedById(a.feedId);
  const html = await S.getContent(id);
  if (rd.ids[rd.i] !== id) return;
  const hero = a.image && !html.includes(a.image) ? `<img class="hero" referrerpolicy="no-referrer" alt="" src="${esc(a.image)}">` : '';
  reader.innerHTML = `<div class="bar">
      <button class="icon" id="rBack" aria-label="Zurück">←</button><span class="grow"></span>
      <button class="icon" id="rPrev" aria-label="Vorheriger" ${rd.i === 0 ? 'disabled' : ''}>‹</button>
      <button class="icon" id="rNext" aria-label="Nächster" ${rd.i >= rd.ids.length - 1 ? 'disabled' : ''}>›</button>
      <button class="icon ${a.readLater ? 'on' : ''}" id="rLater" aria-label="Später lesen">🔖</button>
      <button class="icon" id="rUnread" aria-label="Als ungelesen markieren">◉</button>
      ${a.link ? '<button class="icon" id="rShare" aria-label="Teilen">⤴</button>' : ''}
      <button class="icon" id="rFont" aria-label="Schriftgröße">Aa</button></div>
    <article><h1>${esc(a.title)}</h1>
      <div class="muted">${esc(f ? f.title : '')}${a.author ? ` · ${esc(a.author)}` : ''} · ${fullDate(a.published)}</div>
      ${hero}<div class="body">${html || `<p>${esc(a.summary || 'Kein Inhalt im Feed enthalten.')}</p>`}</div>
      ${a.link ? `<a class="btn primary cta" href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">Im Browser öffnen</a>` : ''}
    </article>`;
  reader.scrollTop = 0;
  $('#rBack').onclick = closeReader;
  $('#rPrev').onclick = () => step(-1);
  $('#rNext').onclick = () => step(1);
  $('#rLater').onclick = () => { S.setLater([id], !S.state.articles.get(id).readLater); showArticleBar(id); };
  $('#rUnread').onclick = () => { S.markUnread([id]); toast('Als ungelesen markiert'); };
  $('#rShare')?.addEventListener('click', () => {
    if (navigator.share) navigator.share({ title: a.title, url: a.link }).catch(() => {});
    else navigator.clipboard?.writeText(a.link).then(() => toast('Link kopiert'));
  });
  $('#rFont').onclick = () => {
    const sizes = [0.9, 1, 1.15, 1.3];
    const next = sizes[(sizes.indexOf(S.state.settings.fontScale) + 1) % sizes.length] || 1;
    S.saveSettings({ fontScale: next });
    applySettings();
  };
}

function showArticleBar(id) {
  $('#rLater')?.classList.toggle('on', !!S.state.articles.get(id)?.readLater);
}

function step(d) {
  const j = rd.i + d;
  if (j < 0 || j >= rd.ids.length) return;
  rd.i = j;
  showArticle();
}

function closeReader() {
  if (!rd.open) return;
  if (history.state?.reader) history.back();
  else hideReader();
}

function hideReader() {
  rd.open = false;
  reader.hidden = true;
  document.body.classList.remove('noscroll');
  if (ui.view !== 'search') refreshList();
  else renderChrome();
}

window.addEventListener('popstate', () => { if (rd.open) hideReader(); });

let tx = 0, ty = 0;
reader.addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
reader.addEventListener('touchend', (e) => {
  const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
  if (Math.abs(dx) > 120 && Math.abs(dy) < 50) step(dx < 0 ? 1 : -1);
}, { passive: true });

// ---- search ------------------------------------------------------------------
function renderSearch() {
  const groups = S.state.groups.map((g) => `<option value="${esc(g.id)}" ${ui.qGroup === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
  $('#main').innerHTML = `<div class="panel"><div class="field"><input id="qIn" type="search" placeholder="Wörter in Artikeln suchen…" value="${esc(ui.q)}" autocomplete="off"></div>
    <div class="actions"><select id="qSt" class="grow"><option value="all">Alle</option><option value="unread">Ungelesen</option><option value="later">Später lesen</option><option value="read">Gelesen</option></select>
    <select id="qGr" class="grow"><option value="">Alle Gruppen</option>${groups}</select></div>
    <div class="muted" id="qInfo"></div></div><div class="list" id="list"></div>`;
  $('#qSt').value = ui.qStatus;
  let t;
  const run = () => { clearTimeout(t); t = setTimeout(doSearch, 250); };
  $('#qIn').oninput = (e) => { ui.q = e.target.value; run(); };
  $('#qSt').onchange = (e) => { ui.qStatus = e.target.value; doSearch(); };
  $('#qGr').onchange = (e) => { ui.qGroup = e.target.value; doSearch(); };
  if (ui.q) doSearch(); else ui.ids = [];
  $('#qIn').focus();
}

async function doSearch() {
  const list = $('#list');
  if (!list) return;
  ui.tokens = S.parseQuery(ui.q);
  if (!ui.tokens.length) { ui.ids = []; list.innerHTML = ''; $('#qInfo').textContent = ''; return; }
  $('#qInfo').textContent = 'Suche…';
  const res = await S.search(ui.q, { status: ui.qStatus, group: ui.qGroup || null });
  if (!$('#list')) return;
  ui.ids = res.map((a) => a.id);
  $('#qInfo').textContent = `${res.length} Treffer`;
  mountList($('#list'), 'search');
}

// ---- feeds & groups ----------------------------------------------------------
function groupOptions(sel) {
  return `<option value="">Ohne Gruppe</option>${S.state.groups.map((g) => `<option value="${esc(g.id)}" ${g.id === sel ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}`;
}

function renderFeeds() {
  const { byFeed } = S.counts();
  const feedRow = (f) => `<div class="row tap" data-fid="${esc(f.id)}"><div class="grow"><div>${esc(f.title)}</div>
    <div class="muted">${esc(host(f.url))}${f.expiryDays ? ` · Ablauf ${f.expiryDays} Tg.` : ''}${(f.mutedWords || []).length ? ` · ${f.mutedWords.length} Stichwörter` : ''}</div>
    ${f.error ? `<div class="err">⚠ ${esc(f.error.message.slice(0, 120))}</div>` : ''}</div>
    <span class="muted">${byFeed.get(f.id) || 0} ungelesen</span></div>`;
  let html = `<div class="panel"><div class="actions"><button class="primary" id="fAdd">+ Feed</button><button id="fGroup">+ Gruppe</button>
    <button id="fImp">OPML importieren</button><button id="fExp">OPML exportieren</button></div>`;
  S.state.groups.forEach((g, i) => {
    html += `<div class="group-head"><h2>${esc(g.name)}</h2>
      <button class="icon" data-up="${esc(g.id)}" ${i === 0 ? 'disabled' : ''} aria-label="Nach oben">▲</button>
      <button class="icon" data-down="${esc(g.id)}" ${i === S.state.groups.length - 1 ? 'disabled' : ''} aria-label="Nach unten">▼</button>
      <button class="icon" data-ren="${esc(g.id)}" aria-label="Umbenennen">✎</button>
      <button class="icon" data-delg="${esc(g.id)}" aria-label="Gruppe löschen">🗑</button></div>`;
    const fs = S.state.feeds.filter((f) => f.groupId === g.id);
    html += fs.length ? fs.map(feedRow).join('') : '<p class="muted">Keine Feeds in dieser Gruppe.</p>';
  });
  const loose = S.state.feeds.filter((f) => !f.groupId);
  if (loose.length || !S.state.groups.length) {
    html += `<div class="group-head"><h2>Ohne Gruppe</h2></div>${loose.length ? loose.map(feedRow).join('') : '<p class="muted">Noch keine Feeds.</p>'}`;
  }
  $('#main').innerHTML = `${html}</div>`;
  $('#fAdd').onclick = () => addFeedDialog();
  $('#fGroup').onclick = newGroupDialog;
  $('#fImp').onclick = opmlDialog;
  $('#fExp').onclick = exportOpml;
  $$('[data-fid]').forEach((r) => { r.onclick = () => editFeed(r.dataset.fid); });
  $$('[data-up]').forEach((b) => { b.onclick = async () => { await S.moveGroup(b.dataset.up, -1); renderFeeds(); }; });
  $$('[data-down]').forEach((b) => { b.onclick = async () => { await S.moveGroup(b.dataset.down, 1); renderFeeds(); }; });
  $$('[data-ren]').forEach((b) => { b.onclick = () => renameGroupDialog(b.dataset.ren); });
  $$('[data-delg]').forEach((b) => { b.onclick = () => deleteGroupDialog(b.dataset.delg); });
}

function textDialog(title, label, value, ok) {
  return new Promise((res) => {
    showDialog(`<h2>${esc(title)}</h2><div class="field"><label>${esc(label)}</label><input id="tIn" value="${esc(value)}"></div>
      <div class="actions"><button id="tN">Abbrechen</button><button id="tY" class="primary">${esc(ok)}</button></div>`);
    let r = null;
    const done = () => { const v = $('#tIn', dlg).value.trim(); if (v) { r = v; dlg.close(); } };
    $('#tY', dlg).onclick = done;
    $('#tIn', dlg).onkeydown = (e) => { if (e.key === 'Enter') done(); };
    $('#tN', dlg).onclick = () => dlg.close();
    dlg.onclose = () => res(r);
  });
}

async function newGroupDialog() {
  const n = await textDialog('Neue Gruppe', 'Name', '', 'Anlegen');
  if (n) { await S.addGroup(n); renderFeeds(); }
}

async function renameGroupDialog(id) {
  const g = S.state.groups.find((x) => x.id === id);
  const n = await textDialog('Gruppe umbenennen', 'Name', g.name, 'Speichern');
  if (n) { await S.renameGroup(id, n); renderFeeds(); }
}

function deleteGroupDialog(id) {
  const g = S.state.groups.find((x) => x.id === id);
  const n = S.state.feeds.filter((f) => f.groupId === id).length;
  showDialog(`<h2>Gruppe „${esc(g.name)}“ löschen</h2><p>${n ? `Die Gruppe enthält ${n} Feed(s).` : 'Die Gruppe ist leer.'}</p>
    <div class="actions"><button id="gN">Abbrechen</button>${n ? '<button id="gMove">Feeds behalten</button>' : ''}
    <button id="gDel" class="danger">${n ? 'Feeds löschen' : 'Löschen'}</button></div>`);
  $('#gN', dlg).onclick = () => dlg.close();
  $('#gMove', dlg)?.addEventListener('click', async () => { dlg.close(); await S.deleteGroup(id, false); renderFeeds(); });
  $('#gDel', dlg).onclick = async () => {
    if (n && !(await ask(`${n} Feed(s) mit allen Artikeln wirklich löschen?`, 'Löschen', true))) return;
    dlg.close();
    await S.deleteGroup(id, true);
    ui.keep.clear();
    renderFeeds();
  };
}

function addFeedDialog(prefill = '') {
  const pre = ui.group && ui.group !== 'none' ? ui.group : '';
  showDialog(`<h2>Feed hinzufügen</h2>
    <div class="field"><label>Feed- oder Website-URL</label><input id="aUrl" type="url" inputmode="url" placeholder="https://…" value="${esc(prefill)}" autocomplete="off"></div>
    <div class="field"><label>Gruppe</label><select id="aGroup">${groupOptions(pre)}<option value="__new">＋ Neue Gruppe…</option></select></div>
    <div class="field hidden" id="aNewWrap"><label>Name der neuen Gruppe</label><input id="aNew"></div>
    <p class="err" id="aErr"></p>
    <div class="actions"><button id="aN">Abbrechen</button><button id="aY" class="primary">Hinzufügen</button></div>`);
  $('#aGroup', dlg).onchange = (e) => $('#aNewWrap', dlg).classList.toggle('hidden', e.target.value !== '__new');
  $('#aN', dlg).onclick = () => dlg.close();
  $('#aY', dlg).onclick = async () => {
    const url = $('#aUrl', dlg).value.trim();
    if (!url) return;
    const btn = $('#aY', dlg);
    btn.disabled = true;
    btn.textContent = 'Lade…';
    $('#aErr', dlg).textContent = '';
    try {
      let gid = $('#aGroup', dlg).value;
      if (gid === '__new') {
        const name = $('#aNew', dlg).value.trim();
        gid = name ? (S.state.groups.find((g) => g.name === name) || await S.addGroup(name)).id : '';
      }
      const f = await S.addFeed(url, gid || null);
      dlg.close();
      toast(`„${f.title}“ hinzugefügt`);
      ui.keep.clear();
      if (ui.view === 'feeds') renderFeeds(); else go('home');
    } catch (e) {
      $('#aErr', dlg).textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Hinzufügen';
    }
  };
}

function editFeed(fid) {
  const f = S.feedById(fid);
  showDialog(`<h2>Feed bearbeiten</h2>
    <div class="field"><label>Titel</label><input id="eTitle" value="${esc(f.title)}"></div>
    <div class="field"><label>URL</label><input id="eUrl" value="${esc(f.url)}"></div>
    <div class="field"><label>Gruppe</label><select id="eGroup">${groupOptions(f.groupId)}</select></div>
    <div class="field"><label>Ablauf: ungelesene Artikel nach N Tagen automatisch als gelesen markieren (leer = Standard, 0 = aus)</label><input id="eExp" type="number" min="0" value="${f.expiryDays ?? ''}"></div>
    <div class="field"><label>Gelesene Artikel nach N Tagen entfernen (leer = Standard, 0 = nie)</label><input id="eRet" type="number" min="0" value="${f.retentionDays ?? ''}"></div>
    <div class="field"><label>Stichwörter im Titel (eins pro Zeile oder mit Komma getrennt)</label><textarea id="eWords">${esc((f.mutedWords || []).join('\n'))}</textarea></div>
    <div class="field"><label>Bei Treffer</label><select id="eAct"><option value="grey">Nur ausgrauen</option><option value="read">Ausgrauen und als gelesen markieren</option></select></div>
    <div class="check"><input type="checkbox" id="eWhole" ${f.mutedWhole === false ? '' : 'checked'}><label for="eWhole">Nur ganze Wörter</label></div>
    ${f.error ? `<p class="err">${esc(f.error.message)}</p>` : ''}
    <div class="actions"><button class="danger" id="eDel">Löschen</button><button id="eN">Abbrechen</button><button class="primary" id="eY">Speichern</button></div>`);
  $('#eAct', dlg).value = f.mutedAction || 'grey';
  $('#eN', dlg).onclick = () => dlg.close();
  $('#eDel', dlg).onclick = async () => {
    if (!(await ask(`Feed „${esc(f.title)}“ und alle seine Artikel löschen?`, 'Löschen', true))) return;
    await S.deleteFeed(f.id);
    ui.keep.clear();
    renderFeeds();
  };
  $('#eY', dlg).onclick = async () => {
    const num = (id) => { const v = $(id, dlg).value.trim(); return v === '' ? null : Math.max(0, parseInt(v, 10) || 0); };
    const url = $('#eUrl', dlg).value.trim();
    const other = S.findFeedByUrl(url);
    if (!url || (other && other.id !== f.id)) { toast('URL ungültig oder bereits vorhanden'); return; }
    const title = $('#eTitle', dlg).value.trim() || f.title;
    if (title !== f.title) f.customTitle = true;
    Object.assign(f, {
      title, url, groupId: $('#eGroup', dlg).value || null, expiryDays: num('#eExp'), retentionDays: num('#eRet'),
      mutedWords: $('#eWords', dlg).value.split(/[\n,]/).map((w) => w.trim()).filter(Boolean),
      mutedAction: $('#eAct', dlg).value, mutedWhole: $('#eWhole', dlg).checked,
    });
    await S.saveFeed(f);
    await S.maintenance();
    dlg.close();
    ui.keep.clear();
    renderFeeds();
  };
}

function opmlDialog() {
  showDialog(`<h2>OPML importieren</h2><div class="actions" style="justify-content:flex-start"><button id="oFile">Datei wählen…</button></div>
    <div class="field"><label>oder OPML-Text einfügen</label><textarea id="oText"></textarea></div><p class="err" id="oErr"></p>
    <div class="actions"><button id="oN">Abbrechen</button><button id="oY" class="primary">Weiter</button></div>`);
  $('#oN', dlg).onclick = () => dlg.close();
  $('#oFile', dlg).onclick = async () => { const t = await pickFile('.opml,.xml,text/xml'); if (t != null) $('#oText', dlg).value = t; };
  $('#oY', dlg).onclick = () => {
    try {
      const list = parseOpml($('#oText', dlg).value);
      if (!list.length) throw new Error('Keine Feeds in der Datei gefunden');
      opmlPreview(list);
    } catch (e) { $('#oErr', dlg).textContent = e.message; }
  };
}

function opmlPreview(list) {
  const seen = new Set();
  const items = list.map((x, i) => {
    const dup = !!S.findFeedByUrl(x.url) || seen.has(normUrl(x.url));
    seen.add(normUrl(x.url));
    return { ...x, i, dup };
  });
  showDialog(`<h2>${items.filter((x) => !x.dup).length} neue Feeds</h2><div style="max-height:50vh;overflow:auto">
    ${items.map((x) => `<div class="check"><input type="checkbox" id="o${x.i}" ${x.dup ? 'disabled' : 'checked'}><label for="o${x.i}">${esc(x.title)}<div class="muted">${esc(x.group || 'Ohne Gruppe')}${x.dup ? ' · bereits vorhanden' : ''}</div></label></div>`).join('')}</div>
    <div class="actions"><button id="oN">Abbrechen</button><button id="oY" class="primary">Importieren</button></div>`);
  $('#oN', dlg).onclick = () => dlg.close();
  $('#oY', dlg).onclick = async () => {
    const chosen = items.filter((x) => !x.dup && $(`#o${x.i}`, dlg).checked);
    dlg.close();
    const created = [];
    for (const x of chosen) {
      let gid = null;
      if (x.group) gid = (S.state.groups.find((g) => g.name === x.group) || await S.addGroup(x.group)).id;
      const f = S.createFeedRecord({ url: x.url, title: x.title, groupId: gid });
      f.customTitle = false;
      await S.saveFeed(f);
      created.push(f);
    }
    toast(`${created.length} Feeds importiert – lade Artikel…`);
    await runRefresh(created);
    go('home');
  };
}

function exportOpml() {
  saveFile('newsfeed.opml', buildOpml(S.state.groups, S.state.feeds), 'text/x-opml');
}

// ---- refresh -----------------------------------------------------------------
function setProgress(d, t) {
  const p = $('#prog');
  if (p) p.style.width = `${Math.round((d / t) * 100)}%`;
}

async function runRefresh(only) {
  const btn = $('#bReload');
  btn?.classList.add('spin');
  try {
    return await S.refreshAll(setProgress, only);
  } finally {
    btn?.classList.remove('spin');
    setTimeout(() => setProgress(0, 1), 400);
  }
}

// Reload: fetch all feeds, then rebuild the list so that read articles drop out.
async function doReload() {
  if (S.isRefreshing()) return;
  let msg = '';
  if (navigator.onLine === false) msg = 'Offline – Liste wurde aktualisiert';
  else {
    const r = await runRefresh();
    if (r) msg = `${r.added} neue Artikel${r.failed ? `, ${r.failed} Feed(s) fehlgeschlagen` : ''}`;
  }
  ui.keep.clear();
  if (ui.view === 'home') { rebuildSnapshot(); refreshList(false); window.scrollTo(0, 0); }
  else if (ui.view === 'feeds') renderFeeds();
  else if (ui.view !== 'search' && ui.view !== 'settings') refreshList(false);
  if (msg) toast(msg);
}

async function backgroundRefresh() {
  if (S.isRefreshing() || navigator.onLine === false || !S.state.feeds.length) return;
  const r = await runRefresh();
  if (r && r.added && ui.view === 'home' && !rd.open) {
    if (!ui.ids.length) { rebuildSnapshot(); refreshList(false); } else {
      toast(`${r.added} neue Artikel`, 'Anzeigen', () => { ui.keep.clear(); rebuildSnapshot(); refreshList(false); window.scrollTo(0, 0); }, 8000);
    }
  }
}

function maybeAutoRefresh() {
  const min = S.state.settings.refreshMinutes;
  if (min > 0 && Date.now() - (S.state.meta.lastRefresh || 0) > min * 60000) backgroundRefresh();
}

// ---- settings & backup -------------------------------------------------------
function renderSettings() {
  const s = S.state.settings;
  const days = S.state.meta.lastBackup ? Math.floor((Date.now() - S.state.meta.lastBackup) / 864e5) : null;
  const sel = (id, opts, val) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  $('#main').innerHTML = `<div class="panel">
    <h2>Anzeige</h2>
    <div class="field"><label>Sortierung</label>${sel('sSort', [['newest', 'Neueste zuerst'], ['oldest', 'Älteste zuerst']], s.sort)}</div>
    <div class="field"><label>Rechtswisch</label>${sel('sSwipe', [['read', 'Gelesen (Linkswisch: Später lesen)'], ['later', 'Später lesen (Linkswisch: Gelesen)']], s.swipeRight)}</div>
    <div class="field"><label>Textzeilen in der Vorschau</label>${sel('sLines', [[2, '2'], [3, '3'], [4, '4']], s.snippetLines)}</div>
    <div class="field"><label>Design</label>${sel('sTheme', [['system', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']], s.theme)}</div>
    <div class="check"><input type="checkbox" id="sEmpty" ${s.showEmptyFeeds ? 'checked' : ''}><label for="sEmpty">Feeds ohne ungelesene Artikel anzeigen</label></div>
    <h2>Aktualisierung & Regeln</h2>
    <div class="field"><label>Automatisch aktualisieren alle N Minuten (0 = aus)</label><input id="sRef" type="number" min="0" value="${s.refreshMinutes}"></div>
    <div class="field"><label>Standard: gelesene Artikel entfernen nach N Tagen (0 = nie)</label><input id="sRet" type="number" min="0" value="${s.defaultRetentionDays}"></div>
    <div class="field"><label>Standard: ungelesene Artikel nach N Tagen als gelesen markieren (0 = aus)</label><input id="sExp" type="number" min="0" value="${s.defaultExpiryDays}"></div>
    <h2>Netzwerk</h2>
    <p class="muted">Viele Feeds erlauben keinen direkten Browser-Zugriff (CORS). Die App versucht zuerst den direkten Abruf, dann deinen eigenen Proxy, dann öffentliche Proxys.</p>
    <div class="field"><label>Eigener Proxy (z. B. https://newsfeed-proxy.name.workers.dev/?url=)</label><input id="sProxy" type="url" value="${esc(s.proxyUrl)}" placeholder="optional"></div>
    <div class="check"><input type="checkbox" id="sPub" ${s.publicProxies ? 'checked' : ''}><label for="sPub">Öffentliche CORS-Proxys als Fallback (die Betreiber sehen die abgerufenen Feed-URLs)</label></div>
    <h2>Backup</h2>
    <p class="muted">${days == null ? 'Noch kein Backup erstellt.' : `Letztes Backup vor ${days} Tag(en).`}${days != null && days > 30 ? ' ⚠ Zeit für ein neues Backup.' : ''}</p>
    <div class="actions"><button class="primary" id="bkMake">Backup erstellen</button><button id="bkLoad">Backup laden</button></div>
    <h2>Daten</h2>
    <p class="muted" id="sStore"></p>
    <div class="actions"><button class="danger" id="sPurge">Alle gelesenen Artikel entfernen</button></div>
    <h2>Über</h2><div class="actions"><button id="sAbout">Über die App</button></div></div>`;
  const num = (e) => Math.max(0, parseInt(e.target.value, 10) || 0);
  $('#sSort').onchange = (e) => { S.saveSettings({ sort: e.target.value }); };
  $('#sSwipe').onchange = (e) => { S.saveSettings({ swipeRight: e.target.value }); };
  $('#sLines').onchange = (e) => { S.saveSettings({ snippetLines: Number(e.target.value) }); applySettings(); };
  $('#sTheme').onchange = (e) => { S.saveSettings({ theme: e.target.value }); applySettings(); };
  $('#sEmpty').onchange = (e) => { S.saveSettings({ showEmptyFeeds: e.target.checked }); };
  $('#sRef').onchange = (e) => { S.saveSettings({ refreshMinutes: num(e) }); };
  $('#sRet').onchange = (e) => { S.saveSettings({ defaultRetentionDays: num(e) }); };
  $('#sExp').onchange = (e) => { S.saveSettings({ defaultExpiryDays: num(e) }); };
  $('#sProxy').onchange = (e) => { S.saveSettings({ proxyUrl: e.target.value.trim() }); };
  $('#sPub').onchange = (e) => { S.saveSettings({ publicProxies: e.target.checked }); };
  $('#bkMake').onclick = backupDialog;
  $('#bkLoad').onclick = restoreFlow;
  $('#sAbout').onclick = () => showSplash(false);
  $('#sPurge').onclick = async () => {
    if (!(await ask('Alle gelesenen Artikel (außer „Später lesen“) endgültig entfernen?', 'Entfernen', true))) return;
    toast(`${await S.purgeRead()} Artikel entfernt`);
  };
  navigator.storage?.estimate?.().then((e) => {
    const el = $('#sStore');
    if (el) el.textContent = `${S.state.articles.size} Artikel · ${S.state.feeds.length} Feeds · Speicher ${(e.usage / 1048576).toFixed(1)} MB`;
  });
}

function backupDialog() {
  showDialog(`<h2>Backup erstellen</h2><p class="muted">Enthält Gruppen, Feeds, Einstellungen, Regeln und den Lesestatus aller Artikel.</p>
    <div class="check"><input type="checkbox" id="bContent"><label for="bContent">Artikelinhalte einschließen (größere Datei, offline wiederherstellbar)</label></div>
    <div class="actions"><button id="bN">Abbrechen</button><button id="bY" class="primary">Erstellen</button></div>`);
  $('#bN', dlg).onclick = () => dlg.close();
  $('#bY', dlg).onclick = async () => {
    const withContent = $('#bContent', dlg).checked;
    const data = await S.exportBackup(withContent);
    const ok = await saveFile(`newsfeed-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1), 'application/json');
    if (ok) { await S.markBackupDone(); if (ui.view === 'settings') renderSettings(); }
  };
}

async function restoreFlow() {
  const text = await pickFile('.json,application/json');
  if (text == null) return;
  let o;
  try {
    o = S.migrateBackup(JSON.parse(text));
  } catch (e) {
    toast(e instanceof SyntaxError ? 'Datei ist kein gültiges JSON' : e.message, null, null, 8000);
    return;
  }
  const m = S.backupSummary(o);
  showDialog(`<h2>Backup laden</h2><p>Erstellt: ${esc(fullDate(Date.parse(m.date) || Date.now()))} (Version ${m.version})</p>
    <p>${m.groups} Gruppen · ${m.feeds} Feeds · ${m.articles} Artikel (${m.unread} ungelesen, ${m.read} gelesen${m.withContent ? `, ${m.withContent} mit Inhalt` : ''})</p>
    <p class="muted"><b>Ersetzen</b> überschreibt alle aktuellen Daten. <b>Zusammenführen</b> ergänzt fehlende Daten und übernimmt neuere Lesestände.</p>
    <div class="actions"><button id="rN">Abbrechen</button><button id="rM">Zusammenführen</button><button id="rY" class="danger">Ersetzen</button></div>`);
  $('#rN', dlg).onclick = () => dlg.close();
  const run = (merge) => async () => {
    dlg.close();
    try {
      await S.restoreBackup(o, merge);
      applySettings();
      ui.keep.clear();
      ui.group = null; ui.feed = null;
      toast('Backup wiederhergestellt');
      go('home');
      if (!m.withContent && S.state.feeds.length) backgroundRefresh();
    } catch (e) { toast(`Wiederherstellung fehlgeschlagen: ${e.message}`, null, null, 8000); }
  };
  $('#rM', dlg).onclick = run(true);
  $('#rY', dlg).onclick = run(false);
}

function openMenu() {
  showDialog(`<h2>Menü</h2>
    <button class="menu-item" data-m="add">＋ Feed hinzufügen</button>
    <button class="menu-item" data-m="imp">OPML importieren</button>
    <button class="menu-item" data-m="exp">OPML exportieren</button>
    <button class="menu-item" data-m="bk">Backup erstellen</button>
    <button class="menu-item" data-m="rs">Backup laden</button>
    <button class="menu-item" data-m="set">Einstellungen</button>
    <button class="menu-item" data-m="about">Über die App</button>`);
  const acts = {
    add: () => addFeedDialog(), imp: opmlDialog, exp: exportOpml, bk: backupDialog, rs: restoreFlow,
    set: () => { dlg.close(); go('settings'); }, about: () => { dlg.close(); showSplash(false); },
  };
  $$('[data-m]', dlg).forEach((b) => { b.onclick = () => acts[b.dataset.m](); });
}

// ---- splash ------------------------------------------------------------------
function showSplash(auto) {
  const sp = $('#splash');
  $('#ver').textContent = `v${self.APP_VERSION}`;
  sp.classList.remove('out');
  const hide = () => sp.classList.add('out');
  sp.onclick = hide;
  if (auto) setTimeout(hide, 1000);
}

// ---- keyboard & pull-to-refresh ---------------------------------------------
document.addEventListener('keydown', (e) => {
  if (dlg.open || e.ctrlKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (rd.open) {
    if (e.key === 'Escape') closeReader();
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    return;
  }
  const cards = $$('#list .swipe');
  if (!cards.length || ui.view === 'search') return;
  if (e.key === 'j' || e.key === 'k') {
    ui.sel = Math.max(0, Math.min(cards.length - 1, ui.sel + (e.key === 'j' ? 1 : -1)));
    $$('.card.sel').forEach((c) => c.classList.remove('sel'));
    const c = $('.card', cards[ui.sel]);
    c.classList.add('sel');
    c.scrollIntoView({ block: 'nearest' });
  } else if (ui.sel >= 0 && cards[ui.sel]) {
    const w = cards[ui.sel], id = w.dataset.id, acts = swipeActions(ui.view);
    if (e.key === 'o' || e.key === 'Enter') openReader(id);
    else if (e.key === 'm' && acts) collapse(w, () => perform(ui.view === 'recent' ? ACT.unread : ACT.read, id));
    else if (e.key === 'l' && ui.view === 'home') collapse(w, () => perform(ACT.later, id));
  }
});

let pullY = null, pulled = false;
window.addEventListener('touchstart', (e) => { pullY = window.scrollY === 0 && !rd.open && !dlg.open ? e.touches[0].clientY : null; pulled = false; }, { passive: true });
window.addEventListener('touchmove', (e) => {
  if (pullY == null) return;
  const dy = e.touches[0].clientY - pullY;
  pulled = dy > 110;
  $('#ptr')?.classList.toggle('on', pulled);
}, { passive: true });
window.addEventListener('touchend', () => {
  $('#ptr')?.classList.remove('on');
  if (pulled && ['home', 'later', 'recent', 'feeds'].includes(ui.view)) doReload();
  pullY = null; pulled = false;
});

// ---- start -------------------------------------------------------------------
S.onChange(renderChrome);

(async function init() {
  showSplash(true);
  navigator.storage?.persist?.();
  await S.load();
  applySettings();
  shell();
  await S.maintenance();
  rebuildSnapshot();
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  backgroundRefresh();
  setInterval(() => { if (!document.hidden) maybeAutoRefresh(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { maybeAutoRefresh(); S.maintenance(); } });
})();
