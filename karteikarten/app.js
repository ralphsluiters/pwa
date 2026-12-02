import {
  DEFAULT_SETTINGS, dayStr, addDays, newCardStats, enabledDirs, applyAnswer, buildQueue,
  countDue, countNew, progress, streakInfo, daysBetween, boxDistribution, directionTotals, dueForecast, estimateCompletion, parseImport, parseBackup, mergeCards,
} from './srs.js';

// ---------- storage (IndexedDB, single document) ----------
const DB_NAME = 'karteikarten';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function dbGet() {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction('kv').objectStore('kv').get('data');
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
async function dbSet(v) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction('kv', 'readwrite');
    t.objectStore('kv').put(v, 'data');
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}

let state;
const save = () => dbSet(JSON.parse(JSON.stringify(state)));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const app = $('#app');
const DIR_LABEL = { both: 'A↔B (beide)', aToB: 'Nur A→B', bToA: 'Nur B→A' };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 3500);
}

// ---------- helpers ----------
function newToday() {
  const t = dayStr();
  return state.newToday && state.newToday.date === t ? state.newToday.count : 0;
}
const findSet = (id) => state.sets.find((s) => s.id === id);

const fmtDate = (str) => {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

function relDay(due, today) {
  if (!due) return 'noch nie';
  const diff = daysBetween(today, due);
  if (diff < 0) return `überfällig (seit ${-diff} T.)`;
  if (diff === 0) return 'heute';
  if (diff === 1) return 'morgen';
  return `in ${diff} Tagen (${fmtDate(due).slice(0, 6)})`;
}

// Each action runs directly from a tap so that mobile browsers allow sharing/downloading.
function download(name, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const d = $('#dialog');
  d.innerHTML = `<form method="dialog"><h3>Export bereit</h3>
    <p class="muted">${esc(name)} · ${(blob.size / 1024).toFixed(1)} KB</p>
    <div class="menu">${canShare ? '<button type="button" class="primary" id="ex-share">Teilen / In Dateien speichern</button>' : ''}
    <button type="button" id="ex-file">Als Datei herunterladen</button></div>
    <button value="" formnovalidate>Schließen</button></form>`;
  d.returnValue = '';
  d.onclose = null;
  const fileDownload = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Datei "${name}" wird heruntergeladen (Ordner Downloads).`);
  };
  $('#ex-file').onclick = () => {
    d.close();
    fileDownload();
  };
  if (canShare) {
    $('#ex-share').onclick = async () => {
      d.close();
      try {
        await navigator.share({ files: [file], title: name });
        toast('Export geteilt bzw. gespeichert.');
      } catch (e) {
        if (e.name === 'AbortError') return toast('Export abgebrochen.');
        toast('Teilen nicht möglich – lade stattdessen herunter.');
        fileDownload();
      }
    };
  }
  d.showModal();
}

function exportSets(sets, name, extra = {}) {
  download(name, {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...extra,
    sets: sets.map((s) => ({
      name: s.name,
      direction: s.direction,
      cards: s.cards.map((c) => ({ a: c.a, b: c.b, stats: c.stats })),
    })),
  });
}

function pickFile(accept) {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.style.display = 'none';
    document.body.appendChild(i);
    const done = (f) => {
      i.remove();
      res(f);
    };
    i.onchange = () => done(i.files[0] || null);
    i.oncancel = () => done(null);
    i.click();
  });
}

// ---------- dialog ----------
function dialog(title, fields, okLabel = 'Speichern') {
  return new Promise((res) => {
    const d = $('#dialog');
    d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3>${fields
      .map((f) =>
        f.type === 'select'
          ? `<label>${esc(f.label)}<select name="${f.name}">${f.options
              .map(([v, l]) => `<option value="${v}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`)
              .join('')}</select></label>`
          : f.type === 'text'
          ? `<p>${esc(f.label)}</p>`
          : `<label>${esc(f.label)}<input name="${f.name}" value="${esc(f.value ?? '')}" ${f.required ? 'required' : ''} autocomplete="off"></label>`
      )
      .join('')}<div class="row"><button value="cancel" formnovalidate>Abbrechen</button><button class="primary" value="ok">${esc(okLabel)}</button></div></form>`;
    d.onclose = () => {
      if (d.returnValue !== 'ok') return res(null);
      const out = {};
      new FormData(d.querySelector('form')).forEach((v, k) => (out[k] = v));
      res(out);
    };
    d.returnValue = '';
    d.showModal();
  });
}
function menu(title, items) {
  return new Promise((res) => {
    const d = $('#dialog');
    d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3><div class="menu">${items
      .map(([k, l]) => `<button value="${k}">${esc(l)}</button>`)
      .join('')}</div><button value="" formnovalidate>Schließen</button></form>`;
    d.onclose = () => res(d.returnValue || null);
    d.returnValue = '';
    d.showModal();
  });
}
const confirmDlg = async (msg, label = 'Ja') => !!(await dialog(msg, [], label));

// ---------- routing ----------
window.addEventListener('hashchange', render);
function go(h) {
  location.hash = h;
}

function render() {
  const [route, id] = location.hash.replace('#', '').split('/');
  if (route === 'set') return viewSet(id);
  if (route === 'train') return viewTrain(id);
  if (route === 'settings') return viewSettings();
  if (route === 'calendar') return viewCalendar();
  if (route === 'stats') return viewStats(id);
  return viewHome();
}

// ---------- home ----------
function viewHome() {
  sess = null;
  cal = null;
  delete app.dataset.setId;
  const today = dayStr();
  const st = streakInfo(state.activity, today);
  const rem = reminderDue();
  app.innerHTML = `
    <header><h1>Karteikarten</h1><button class="icon" data-a="menu" data-ctx="home" aria-label="Menü">⋮</button><a href="#settings" class="icon" aria-label="Einstellungen">⚙️</a></header>
    <a href="#calendar" class="streak ${st.doneToday ? 'done' : ''}" aria-label="Kalender anzeigen">
      <div class="flame">🔥 ${st.current}</div>
      <div><strong>${st.current === 1 ? '1 Tag' : st.current + ' Tage'} Streak</strong>
      <div class="muted">Längste: ${st.longest} · Heute: ${st.doneToday ? '✅ gelernt' : '⏳ noch offen'}</div></div>
      <div class="muted">📅</div>
    </a>
    ${!st.doneToday && rem ? `<div class="banner">Zeit zum Lernen! Heute hast du noch nicht geübt.</div>` : ''}
    <ul class="list">${
      state.sets.length
        ? state.sets
            .map((s) => {
              const p = progress(s, state.settings);
              const due = countDue(s, today);
              const nw = Math.min(countNew(s), Math.max(0, state.settings.newPerDay - newToday()));
              return `<li><a href="#set/${s.id}"><div class="grow"><strong>${esc(s.name)}</strong>
                <div class="muted">${s.cards.length} Karten · ${p.pct}% gelernt</div>
                <div class="bar"><span style="width:${p.pct}%"></span></div></div>
                <div class="badge ${due + nw ? 'on' : ''}" title="Heute fällig">${due + nw}</div></a></li>`;
            })
            .join('')
        : '<li class="empty">Noch keine Sets. Lege ein Set an oder importiere eine Datei.</li>'
    }</ul>
    <div class="row">
      <button class="primary" data-a="newset">+ Neues Set</button>
    </div>`;
}

// ---------- set detail ----------
function viewSet(id) {
  const s = findSet(id);
  if (!s) return go('');
  const today = dayStr();
  const p = progress(s, state.settings);
  const due = countDue(s, today);
  const nw = Math.min(countNew(s), Math.max(0, state.settings.newPerDay - newToday()));
  const extraNew = countNew(s) - nw;
  app.innerHTML = `
    <header><a href="#" class="icon" aria-label="Zurück">←</a><h1>${esc(s.name)}</h1><button class="icon" data-a="menu" data-ctx="set" aria-label="Menü">⋮</button></header>
    <section class="card-info">
      <div>${s.cards.length} Karten · ${p.learned}/${p.total} Richtungen gelernt (${p.pct}%)</div>
      <div class="bar"><span style="width:${p.pct}%"></span></div>
      <div class="muted">Heute fällig: ${due} · Neue Karten verfügbar: ${nw}</div>
    </section>
    <div class="row">
      <button class="primary big" data-a="train" ${due + nw > 0 ? '' : 'disabled'}>Training starten (${Math.min(state.settings.sessionSize, due + nw)})</button>
    </div>
    ${extraNew > 0 ? `<div class="row"><button data-a="extra">Zusätzlich neue Karten lernen (${extraNew} weitere)</button></div>` : ''}
    ${due + nw + extraNew === 0 && s.cards.length ? '<div class="row"><button data-a="ahead">Vorab üben (nichts fällig)</button></div>' : ''}
    <div class="row wrap">
      <button data-a="stats-open">📊 Statistik</button>
      <button data-a="addcard">+ Karte</button>
      <button data-a="rename">Umbenennen</button>
    </div>
    <details><summary>Einstellungen &amp; Zurücksetzen</summary>
      <div class="row wrap">
        <button data-a="direction">Richtung: ${DIR_LABEL[s.direction]}</button>
        <button data-a="reset-both">Status zurücksetzen</button>
        <button data-a="reset-aToB">Nur A→B</button>
        <button data-a="reset-bToA">Nur B→A</button>
        <button class="danger" data-a="delset">Set löschen</button>
      </div>
    </details>
    <h2>Karten</h2>
    <ul class="list cards">${s.cards
      .map(
        (c) => `<li data-id="${c.id}" data-a="editcard"><div class="grow"><div>${esc(c.a)}</div><div class="muted">${esc(c.b)}</div></div>
        <div class="boxes" title="Box A→B / B→A"><span>A→B ${c.stats.aToB.box}</span><span>B→A ${c.stats.bToA.box}</span></div></li>`
      )
      .join('') || '<li class="empty">Noch keine Karten.</li>'}</ul>`;
  app.dataset.setId = id;
}

// ---------- training ----------
let sess = null;

function startSession(id, mode = 'normal') {
  const s = findSet(id);
  if (!s) return false;
  const newLeft = mode === 'extra' ? Infinity : Math.max(0, state.settings.newPerDay - newToday());
  const queue = buildQueue(s, state.settings, dayStr(), newLeft, mode === 'ahead');
  if (mode === 'ahead') queue.forEach((i) => (i.early = true));
  if (!queue.length) {
    toast('Keine passenden Karten verfügbar.');
    return false;
  }
  sess = { setId: id, queue, idx: 0, revealed: false, right: 0, wrong: 0, total: queue.length, answered: 0 };
  return true;
}

function openTrain(id, mode) {
  sess = null;
  if (!startSession(id, mode)) return;
  if (location.hash === '#train/' + id) renderTrain();
  else go('train/' + id);
}

function viewTrain(id) {
  if (!findSet(id)) return go('');
  if (!sess || sess.setId !== id) {
    if (!startSession(id)) return go('set/' + id);
  }
  renderTrain();
}

function renderTrain() {
  const s = findSet(sess.setId);
  if (sess.idx >= sess.queue.length) return renderSummary(s);
  const item = sess.queue[sess.idx];
  const card = s.cards.find((c) => c.id === item.cardId);
  if (!card) {
    sess.idx++;
    return renderTrain();
  }
  const today = dayStr();
  const q = item.dir === 'aToB' ? card.a : card.b;
  const a = item.dir === 'aToB' ? card.b : card.a;
  const label = (d) => (d === 'aToB' ? 'A→B' : 'B→A');
  let stats = '';
  if (sess.revealed) {
    const st = card.stats[item.dir];
    const ifRight = item.early ? st.due : applyAnswer(st, true, state.settings, today).due;
    const ifWrong = applyAnswer(st, false, state.settings, today).due;
    stats = `<div class="cardstats">${enabledDirs(s)
      .map((d) => {
        const x = card.stats[d];
        return `<div class="${d === item.dir ? 'cur' : ''}"><strong>${label(d)}</strong>: ✓ ${x.correct} · ✗ ${x.wrong} · Box ${x.box} · ${x.box === 0 ? 'neu' : 'fällig ' + relDay(x.due, today)}</div>`;
      })
      .join('')}<div class="muted">Gewusst → wieder ${relDay(ifRight, today)} · Nicht gewusst → ${relDay(ifWrong, today)}</div></div>`;
  }
  app.innerHTML = `
    <header><button class="icon" data-a="abort" aria-label="Abbrechen">✕</button>
    <div class="grow center">${Math.min(sess.idx + 1, sess.total)} / ${sess.queue.length}${item.retry ? ' · Wiederholung' : ''}${item.early ? ' · Vorab' : ''}</div>
    <div class="icon"></div></header>
    <div class="bar"><span style="width:${(sess.idx / sess.queue.length) * 100}%"></span></div>
    <p class="hint center muted">${sess.revealed ? 'Hast du es gewusst?' : 'Antwort im Kopf überlegen, dann tippen'}</p>
    <div class="flash ${sess.revealed ? 'revealed' : ''}" data-a="reveal" role="button" tabindex="0">
      <div class="corner">${item.dir === 'aToB' ? '<b>A</b> → B' : '<b>B</b> → A'}</div>
      <div class="text">${esc(q)}</div>
      ${sess.revealed ? `<hr><div class="text answer">${esc(a)}</div>` : ''}
    </div>
    ${stats}
    <div class="row answers">${
      sess.revealed
        ? '<button class="bad" data-a="wrong">✗ Nicht gewusst</button><button class="good" data-a="right">✓ Gewusst</button>'
        : '<button class="primary big" data-a="reveal">Antwort zeigen</button>'
    }</div>`;
}

async function answer(known) {
  const s = findSet(sess.setId);
  const item = sess.queue[sess.idx];
  const card = s.cards.find((c) => c.id === item.cardId);
  const today = dayStr();
  if (card && !item.retry) {
    const old = card.stats[item.dir];
    if (old.box === 0 && !old.lastAnswered) {
      state.newToday = { date: today, count: newToday() + 1 };
    }
    // Practising ahead of schedule must not promote a card early; mistakes still count.
    card.stats[item.dir] = item.early && known ? { ...old, correct: old.correct + 1 } : applyAnswer(old, known, state.settings, today);
  }
  if (!item.retry && !known) sess.queue.push({ ...item, retry: true });
  known ? sess.right++ : sess.wrong++;
  if (!state.activity.includes(today)) {
    state.activity.push(today);
    afterFirstActivity();
  }
  sess.answered++;
  sess.idx++;
  sess.revealed = false;
  renderTrain();
  await save();
}

function renderSummary(s) {
  const st = streakInfo(state.activity, dayStr());
  const r = sess;
  sess = null;
  const p = progress(s, state.settings);
  const today = dayStr();
  const nw = Math.min(countNew(s), Math.max(0, state.settings.newPerDay - newToday()));
  const more = countDue(s, today) + nw > 0;
  const extra = countNew(s) - nw > 0;
  app.innerHTML = `
    <header><h1>Fertig! 🎉</h1></header>
    <section class="summary">
      <div class="big">${r.right} ✓ &nbsp; ${r.wrong} ✗</div>
      <p>Set "${esc(s.name)}": ${p.pct}% gelernt</p>
      <p>🔥 Streak: ${st.current} ${st.current === 1 ? 'Tag' : 'Tage'}</p>
    </section>
    <div class="row wrap">${more ? `<button class="primary" data-a="again" data-id="${s.id}">Noch eine Runde</button>` : extra ? `<button class="primary" data-a="extra" data-id="${s.id}">Weitere neue Karten lernen</button>` : '<p class="muted">Für heute ist nichts mehr fällig. 👏</p>'}<button data-a="home">Zu den Sets</button></div>`;
}

// ---------- statistics ----------
function viewStats(id) {
  const s = findSet(id);
  if (!s) return go('');
  const st = state.settings;
  const today = dayStr();
  const p = progress(s, st);
  const dist = boxDistribution(s);
  const label = (d) => (d === 'aToB' ? 'A→B' : 'B→A');
  const total = s.cards.length || 1;
  const sections = Object.entries(dist)
    .map(([d, arr]) => {
      const t = directionTotals(s, d);
      const q = t.correct + t.wrong ? Math.round((t.correct / (t.correct + t.wrong)) * 100) : null;
      return `<h2>${label(d)}</h2>
      <div class="muted">✓ ${t.correct} · ✗ ${t.wrong}${q === null ? '' : ` · Trefferquote ${q}%`}</div>
      <div class="dist">${arr
        .map(
          (n, b) => `<div class="drow"><span class="dl">${b === 0 ? 'Neu' : `Box ${b} · ${st.intervals[b]} T`}</span>
          <span class="dbar"><span class="${b >= st.learnedBox ? 'ok' : ''}" style="width:${(n / total) * 100}%"></span></span><span class="dn">${n}</span></div>`
        )
        .join('')}</div>`;
    })
    .join('');
  const fc = dueForecast(s, today, 7);
  const names = ['Heute', 'Morgen'];
  const est = estimateCompletion(s, st, today, Math.max(0, st.newPerDay - newToday()));
  let forecast;
  if (est.error) forecast = 'Keine Prognose möglich: „Neue Karten pro Tag" steht auf 0.';
  else if (est.done) forecast = '🎉 Alle Karten sind gelernt.';
  else
    forecast = `Voraussichtlich komplett gelernt: <strong>ca. ${fmtDate(est.date)}</strong> (in ${est.median} Tagen), mit 90 % Sicherheit bis ${fmtDate(est.date90)}.
      <div class="muted">Noch offen: ${est.remaining} Richtungen. Annahmen: du lernst täglich alles Fällige, ${st.newPerDay} neue Karten pro Tag, Trefferquote ${Math.round(est.accuracy * 100)}% ${est.assumed ? '(angenommen, noch zu wenig Antworten)' : '(bisheriger Durchschnitt)'}. „Gelernt" = ab Box ${st.learnedBox}.</div>`;
  app.innerHTML = `
    <header><a href="#set/${id}" class="icon" aria-label="Zurück">←</a><h1>Statistik: ${esc(s.name)}</h1></header>
    <section class="card-info">
      <div>${s.cards.length} Karten · ${p.learned}/${p.total} Richtungen gelernt (${p.pct}%)</div>
      <div class="bar"><span style="width:${p.pct}%"></span></div>
      <div class="muted">Heute fällig: ${countDue(s, today)} · Neu: ${countNew(s)}</div>
    </section>
    <h2>Prognose</h2><div class="forecast">${forecast}</div>
    ${sections}
    <h2>Fällig in den nächsten 7 Tagen</h2>
    <div class="dist">${fc
      .map((n, i) => {
        const date = addDays(today, i);
        return `<div class="drow"><span class="dl">${names[i] || fmtDate(date).slice(0, 6)}</span><span class="dbar"><span style="width:${(n / Math.max(1, ...fc)) * 100}%"></span></span><span class="dn">${n}</span></div>`;
      })
      .join('')}</div>`;
}

// ---------- calendar ----------
let cal = null;
function viewCalendar() {
  const now = new Date();
  if (!cal) cal = { y: now.getFullYear(), m: now.getMonth() };
  const first = new Date(cal.y, cal.m, 1);
  const offset = (first.getDay() + 6) % 7;
  const count = new Date(cal.y, cal.m + 1, 0).getDate();
  const learned = new Set(state.activity);
  const today = dayStr();
  const st = streakInfo(state.activity, today);
  let cells = '<div class="day blank"></div>'.repeat(offset);
  let monthDays = 0;
  for (let d = 1; d <= count; d++) {
    const key = dayStr(new Date(cal.y, cal.m, d));
    const on = learned.has(key);
    if (on) monthDays++;
    cells += `<div class="day ${on ? 'on' : ''} ${key === today ? 'today' : ''}" ${on ? 'aria-label="gelernt"' : ''}>${d}</div>`;
  }
  app.innerHTML = `
    <header><a href="#" class="icon" aria-label="Zurück">←</a><h1>Lernkalender</h1></header>
    <section class="streak"><div class="flame">🔥 ${st.current}</div><div><strong>Streak: ${st.current} ${st.current === 1 ? 'Tag' : 'Tage'}</strong><div class="muted">Längste: ${st.longest} · Gelernte Tage gesamt: ${learned.size}</div></div></section>
    <div class="calnav"><button class="icon" data-a="calprev" aria-label="Voriger Monat">‹</button>
      <strong class="grow center">${first.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}</strong>
      <button class="icon" data-a="calnext" aria-label="Nächster Monat">›</button></div>
    <div class="calendar">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => `<div class="wd">${w}</div>`).join('')}${cells}</div>
    <p class="muted center">${monthDays} gelernte Tage in diesem Monat</p>`;
}

// ---------- settings ----------
function viewSettings() {
  const t = state.settings;
  const perm = 'Notification' in window ? Notification.permission : 'nicht unterstützt';
  app.innerHTML = `
    <header><a href="#" class="icon">←</a><h1>Einstellungen</h1></header>
    <form id="settings">
      <h2>Tägliche Erinnerung</h2>
      <label class="check"><input type="checkbox" name="reminderOn" ${t.reminderOn ? 'checked' : ''}> Erinnerung aktivieren</label>
      <label>Uhrzeit<input type="time" name="reminderTime" value="${t.reminderTime}"></label>
      <p class="muted">Benachrichtigungen: ${perm}. Die Erinnerung erscheint als System-Benachrichtigung (z. B. auf dem Android-Sperr-/Startbildschirm). Ohne Server hängt die Zustellung bei geschlossener App vom Browser ab (Chrome Android: installierte App nötig, Zeitpunkt kann um einige Minuten bis Stunden abweichen). Zusätzlich gibt es den Hinweis in der App.</p>
      <h2>Lernen</h2>
      <label>Karten pro Runde<input type="number" name="sessionSize" min="1" max="100" value="${t.sessionSize}"></label>
      <label>Neue Karten pro Tag<input type="number" name="newPerDay" min="0" max="500" value="${t.newPerDay}"></label>
      <label>"Gelernt" ab Box (1–7)<input type="number" name="learnedBox" min="1" max="7" value="${t.learnedBox}"></label>
      <label>Bei falscher Antwort<select name="wrongMode"><option value="box1" ${t.wrongMode === 'box1' ? 'selected' : ''}>zurück zu Box 1 (morgen)</option><option value="down" ${t.wrongMode === 'down' ? 'selected' : ''}>eine Box zurück</option></select></label>
      <label>Intervalle in Tagen für Box 1–7<input name="intervals" value="${t.intervals.slice(1).join(', ')}"></label>
      <div class="row"><button class="primary" type="submit">Speichern</button></div>
    </form>
    <p class="muted">Import, Export und Backup findest du im Menü (⋮) auf der Startseite. Alle Daten liegen nur auf diesem Gerät.</p>`;
  $('#settings').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const iv = String(f.get('intervals')).split(',').map((x) => parseInt(x.trim(), 10));
    if (iv.length !== 7 || iv.some((x) => !(x >= 1))) return toast('Intervalle: 7 Zahlen ≥ 1, durch Komma getrennt');
    const wasOn = state.settings.reminderOn;
    state.settings = {
      ...state.settings,
      reminderOn: f.get('reminderOn') === 'on',
      reminderTime: f.get('reminderTime') || '19:00',
      sessionSize: Math.max(1, +f.get('sessionSize') || 10),
      newPerDay: Math.max(0, +f.get('newPerDay') || 0),
      learnedBox: Math.min(7, Math.max(1, +f.get('learnedBox') || 5)),
      wrongMode: f.get('wrongMode'),
      intervals: [0, ...iv],
    };
    if (state.settings.reminderOn && !wasOn && 'Notification' in window && Notification.permission === 'default') {
      const r = await Notification.requestPermission();
      if (r !== 'granted') toast('Benachrichtigungen nicht erlaubt – es gibt nur den Hinweis in der App.');
    }
    await save();
    scheduleReminder();
    toast('Gespeichert');
    viewSettings();
  };
}

// ---------- reminder ----------
function reminderDue() {
  const t = state.settings;
  if (!t.reminderOn) return false;
  const now = new Date();
  const [h, m] = t.reminderTime.split(':').map(Number);
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
}

async function notify() {
  const today = dayStr();
  if (!reminderDue() || state.activity.includes(today) || state.lastNotified === today) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  state.lastNotified = today;
  await save();
  const opts = { body: 'Zeit für deine Karteikarten! Halte deinen Streak am Leben.', icon: 'icons/icon-192.png', tag: 'daily' };
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) return reg.showNotification('Karteikarten', opts);
    new Notification('Karteikarten', opts);
  } catch {}
}

// After the first training of the day: drop a shown reminder and move the scheduled one to tomorrow.
async function afterFirstActivity() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) (await reg.getNotifications({ tag: 'daily' })).forEach((n) => n.close());
  } catch {}
  scheduleReminder();
}

// Best effort: schedule a trigger notification where the browser supports it.
async function scheduleReminder() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const on = state.settings.reminderOn && Notification.permission === 'granted';
    // Periodic background sync lets the service worker show the reminder while the app is closed (Chrome, installed PWA).
    if (reg.periodicSync) {
      if (on) await reg.periodicSync.register('daily-reminder', { minInterval: 60 * 60 * 1000 }).catch(() => {});
      else await reg.periodicSync.unregister('daily-reminder').catch(() => {});
    }
    if (!on || !('TimestampTrigger' in window)) return;
    const [h, m] = state.settings.reminderTime.split(':').map(Number);
    const when = new Date();
    when.setHours(h, m, 0, 0);
    if (when <= new Date() || state.activity.includes(dayStr())) when.setDate(when.getDate() + 1);
    const old = await reg.getNotifications({ tag: 'daily-trigger', includeTriggered: true });
    old.forEach((n) => n.close());
    await reg.showNotification('Karteikarten', {
      body: 'Zeit für deine Karteikarten!',
      icon: 'icons/icon-192.png',
      tag: 'daily-trigger',
      showTrigger: new TimestampTrigger(+when),
    });
  } catch {}
}

// ---------- actions ----------
function importDialog(targetSetId) {
  return new Promise((res) => {
    const d = $('#dialog');
    d.innerHTML = `<form method="dialog"><h3>Karten importieren</h3>
      <div class="hint-box"><strong>So müssen die Daten aussehen:</strong>
        <p><b>Text / CSV:</b> eine Karte pro Zeile als <code>Seite A;Seite B</code> (Tab oder Komma gehen auch).<br>Beispiel:<br><code>casa;Haus<br>perro;Hund</code></p>
        <p><b>JSON:</b> <code>{"name":"Mein Set","cards":[{"a":"casa","b":"Haus"}]}</code><br>Mehrere Sets: <code>{"sets":[…]}</code>. Optional: <code>"direction"</code> (<code>both</code>, <code>aToB</code>, <code>bToA</code>) und <code>"stats"</code>.</p>
        <p>Leere Seiten sind nicht erlaubt; doppelte Karten werden übersprungen.</p></div>
      ${targetSetId ? '' : '<label>Name des neuen Sets<input name="name" placeholder="z. B. Spanisch Basics" autocomplete="off"></label>'}
      <label>Karten hier einfügen (Text/CSV oder JSON)<textarea name="text" rows="6" placeholder="casa;Haus&#10;perro;Hund"></textarea></label>
      <div class="row wrap"><button value="cancel" formnovalidate>Abbrechen</button><button value="file" formnovalidate>Datei wählen…</button><button class="primary" value="ok">Importieren</button></div></form>`;
    d.onclose = () => {
      if (d.returnValue !== 'ok' && d.returnValue !== 'file') return res(null);
      const out = { action: d.returnValue };
      new FormData(d.querySelector('form')).forEach((v, k) => (out[k] = v));
      res(out);
    };
    d.returnValue = '';
    d.showModal();
  });
}

async function importFlow(targetSetId) {
  const r = await importDialog(targetSetId);
  if (!r) return;
  let sets;
  try {
    if (r.action === 'file') {
      const file = await pickFile('.json,.csv,.txt,application/json');
      if (!file) return;
      sets = parseImport(await file.text(), file.name);
    } else {
      const text = (r.text || '').trim();
      if (!text) return toast('Bitte Karten einfügen oder eine Datei wählen.');
      const name = (r.name || '').trim() || 'Neues Set';
      sets = parseImport(text, /^[\[{]/.test(text) ? name + '.json' : name + '.csv');
      if (/^[\[{]/.test(text) && r.name && r.name.trim() && sets.length === 1) sets[0].name = name;
    }
  } catch (e) {
    return toast('Import fehlgeschlagen: ' + e.message);
  }
  let added = 0, skipped = 0;
  for (const inc of sets) {
    let target = targetSetId ? findSet(targetSetId) : null;
    if (!target && !targetSetId) {
      const existing = state.sets.find((s) => s.name === inc.name);
      if (existing) {
        const r = await dialog(`Set "${inc.name}" existiert bereits`, [
          { name: 'mode', label: 'Vorgehen', type: 'select', value: 'merge', options: [['merge', 'In bestehendes Set zusammenführen'], ['new', 'Als neues Set anlegen']] },
        ], 'OK');
        if (!r) continue;
        if (r.mode === 'merge') target = existing;
      }
    }
    if (!target) {
      target = { id: uid(), name: inc.name, direction: inc.direction, cards: [] };
      state.sets.push(target);
    }
    const r = mergeCards(target.cards, inc.cards, uid);
    added += r.added;
    skipped += r.skipped;
  }
  await save();
  toast(`${added} Karten hinzugefügt, ${skipped} Duplikate übersprungen`);
  render();
}

function cardForm(card) {
  return dialog(card ? 'Karte bearbeiten' : 'Neue Karte', [
    { name: 'a', label: 'Seite A', value: card?.a, required: true },
    { name: 'b', label: 'Seite B', value: card?.b, required: true },
  ]);
}

const actions = {
  async newset() {
    const r = await dialog('Neues Set', [{ name: 'name', label: 'Name', required: true }], 'Anlegen');
    if (!r || !r.name.trim()) return;
    const s = { id: uid(), name: r.name.trim(), direction: 'both', cards: [] };
    state.sets.push(s);
    await save();
    go('set/' + s.id);
  },
  import: () => importFlow(null),
  async menu(el) {
    const inSet = el.dataset.ctx === 'set';
    const items = [];
    if (inSet) items.push(['export', 'Dieses Set exportieren'], ['import-into', 'Karten in dieses Set importieren']);
    items.push(
      ['import', 'Neue Karten / Sets importieren'],
      ['restore', 'Status importieren (Backup wiederherstellen)'],
      ['export-all', 'Alles exportieren (Backup inkl. Status)'],
      ['about', 'Über die App']
    );
    const k = await menu(inSet ? 'Set-Menü' : 'Menü', items);
    if (k) actions[k]();
  },
  about: showAbout,
  async restore() {
    const file = await pickFile('.json,application/json');
    if (!file) return;
    let b;
    try {
      b = parseBackup(await file.text());
    } catch (e) {
      return toast('Wiederherstellung fehlgeschlagen: ' + e.message);
    }
    const n = b.sets.reduce((a, x) => a + x.cards.length, 0);
    if (!(await confirmDlg(`Alle aktuellen Daten durch das Backup ersetzen? (${b.sets.length} Sets, ${n} Karten, ${b.activity.length} Lerntage)`, 'Ersetzen'))) return;
    state.sets = b.sets.map((s) => ({ id: uid(), name: s.name, direction: s.direction, cards: s.cards.map((c) => ({ id: uid(), ...c })) }));
    state.activity = b.activity;
    state.settings = { ...DEFAULT_SETTINGS, ...b.settings };
    state.newToday = null;
    state.lastNotified = null;
    await save();
    toast('Backup wiederhergestellt');
    go('');
    render();
  },
  calprev() {
    cal.m--;
    if (cal.m < 0) { cal.m = 11; cal.y--; }
    viewCalendar();
  },
  calnext() {
    cal.m++;
    if (cal.m > 11) { cal.m = 0; cal.y++; }
    viewCalendar();
  },
  'import-into': () => importFlow(app.dataset.setId),
  'export-all': () => exportSets(state.sets, 'karteikarten-backup.json', { type: 'backup', settings: state.settings, activity: state.activity }),
  export() {
    const s = findSet(app.dataset.setId);
    exportSets([s], `karteikarten-${s.name.replace(/[^\w-]+/g, '_')}.json`);
  },
  train: () => openTrain(app.dataset.setId),
  extra: (el) => openTrain(el.dataset.id || app.dataset.setId, 'extra'),
  'stats-open': () => go('stats/' + app.dataset.setId),
  ahead: () => openTrain(app.dataset.setId, 'ahead'),
  reveal() {
    if (sess && !sess.revealed) {
      sess.revealed = true;
      renderTrain();
    }
  },
  right: () => answer(true),
  wrong: () => answer(false),
  async abort() {
    const id = sess?.setId;
    sess = null;
    go(id ? 'set/' + id : '');
  },
  again: (el) => openTrain(el.dataset.id),
  home() {
    go('');
    render();
  },
  async addcard() {
    const s = findSet(app.dataset.setId);
    const r = await cardForm();
    if (!r) return;
    s.cards.push({ id: uid(), a: r.a.trim(), b: r.b.trim(), stats: newCardStats() });
    await save();
    viewSet(s.id);
  },
  async editcard(el) {
    const s = findSet(app.dataset.setId);
    const c = s.cards.find((x) => x.id === el.dataset.id);
    const d = $('#dialog');
    const r = await dialog('Karte bearbeiten', [
      { name: 'a', label: 'Seite A', value: c.a, required: true },
      { name: 'b', label: 'Seite B', value: c.b, required: true },
      { name: 'del', label: 'Aktion', type: 'select', value: 'save', options: [['save', 'Speichern'], ['delete', 'Karte löschen']] },
    ]);
    if (!r) return;
    if (r.del === 'delete') s.cards = s.cards.filter((x) => x !== c);
    else {
      c.a = r.a.trim();
      c.b = r.b.trim();
    }
    await save();
    viewSet(s.id);
  },
  async rename() {
    const s = findSet(app.dataset.setId);
    const r = await dialog('Set umbenennen', [{ name: 'name', label: 'Name', value: s.name, required: true }]);
    if (!r || !r.name.trim()) return;
    s.name = r.name.trim();
    await save();
    viewSet(s.id);
  },
  async direction() {
    const s = findSet(app.dataset.setId);
    const r = await dialog('Lernrichtung', [
      { name: 'd', label: 'Richtung', type: 'select', value: s.direction, options: Object.entries(DIR_LABEL) },
    ]);
    if (!r) return;
    s.direction = r.d;
    await save();
    viewSet(s.id);
  },
  async delset() {
    const s = findSet(app.dataset.setId);
    if (!(await confirmDlg(`Set "${s.name}" mit allen Karten löschen?`, 'Löschen'))) return;
    state.sets = state.sets.filter((x) => x !== s);
    await save();
    go('');
  },
};
for (const dir of ['both', 'aToB', 'bToA']) {
  actions['reset-' + dir] = async () => {
    const s = findSet(app.dataset.setId);
    if (!(await confirmDlg('Lernstatus zurücksetzen?', 'Zurücksetzen'))) return;
    const dirs = dir === 'both' ? ['aToB', 'bToA'] : [dir];
    const fresh = newCardStats();
    s.cards.forEach((c) => dirs.forEach((d) => (c.stats[d] = { ...fresh[d] })));
    await save();
    viewSet(s.id);
  };
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (el && actions[el.dataset.a]) actions[el.dataset.a](el);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.flash')) {
    e.preventDefault();
    actions.reveal();
  }
});

// ---------- splash / about ----------
const splash = $('#splash');
$('#ver').textContent = 'v' + (self.APP_VERSION || '?');
function hideSplash() {
  splash.classList.add('hidden');
}
let shownAt = 0;
splash.addEventListener('click', () => { if (Date.now() - shownAt > 500) hideSplash(); });
function showAbout() {
  shownAt = Date.now();
  splash.classList.remove('hidden');
}

// ---------- init ----------
async function init() {
  setTimeout(hideSplash, 1000);
  const stored = await dbGet();
  state = stored || { version: 1, settings: {}, sets: [], activity: [], newToday: null, lastNotified: null };
  state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
  state.activity ||= [];
  if (navigator.storage?.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
  notify();
  scheduleReminder();
  setInterval(notify, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      notify();
      if (!location.hash || location.hash === '#') render();
    }
  });
}
init();
