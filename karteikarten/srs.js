// Pure logic: Leitner scheduling, queue building, streaks, import parsing.
export const MAX_BOX = 7;

export const DEFAULT_SETTINGS = {
  reminderOn: false,
  reminderTime: '19:00',
  sessionSize: 10,
  newPerDay: 10,
  learnedBox: 5,
  wrongMode: 'box1', // 'box1' | 'down'
  intervals: [0, 1, 2, 4, 7, 14, 30, 90],
};

const pad = (n) => String(n).padStart(2, '0');

export function dayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return dayStr(new Date(y, m - 1, d + n));
}

export function newStats() {
  return { box: 0, correct: 0, wrong: 0, lastAnswered: null, due: null };
}

export function newCardStats() {
  return { aToB: newStats(), bToA: newStats() };
}

export function enabledDirs(set) {
  if (set.direction === 'aToB') return ['aToB'];
  if (set.direction === 'bToA') return ['bToA'];
  return ['aToB', 'bToA'];
}

export function isDue(st, today) {
  return st.box > 0 && !!st.due && st.due <= today;
}

export function applyAnswer(st, known, settings, today) {
  const next = { ...st };
  if (known) {
    next.box = Math.min(MAX_BOX, st.box + 1);
    next.correct = st.correct + 1;
  } else {
    next.box = settings.wrongMode === 'down' ? Math.max(1, st.box - 1) : 1;
    next.wrong = st.wrong + 1;
  }
  next.due = addDays(today, settings.intervals[next.box] ?? 1);
  next.lastAnswered = new Date().toISOString();
  return next;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Avoid showing the two directions of the same card back-to-back.
function spread(items) {
  for (let i = 1; i < items.length; i++) {
    if (items[i].cardId === items[i - 1].cardId) {
      const j = items.findIndex((x, k) => k > i && x.cardId !== items[i - 1].cardId);
      if (j > -1) [items[i], items[j]] = [items[j], items[i]];
    }
  }
  return items;
}

export function countDue(set, today) {
  let n = 0;
  for (const c of set.cards) for (const d of enabledDirs(set)) if (isDue(c.stats[d], today)) n++;
  return n;
}

export function countNew(set) {
  let n = 0;
  for (const c of set.cards) for (const d of enabledDirs(set)) if (c.stats[d].box === 0) n++;
  return n;
}

export function progress(set, settings) {
  const dirs = enabledDirs(set);
  const total = set.cards.length * dirs.length;
  let learned = 0;
  for (const c of set.cards) for (const d of dirs) if (c.stats[d].box >= settings.learnedBox) learned++;
  return { learned, total, pct: total ? Math.round((learned / total) * 100) : 0 };
}

export function buildQueue(set, settings, today, newLeft, ahead = false) {
  const dirs = enabledDirs(set);
  const due = [];
  const fresh = [];
  const later = [];
  for (const c of set.cards) {
    for (const d of dirs) {
      const st = c.stats[d];
      const item = { cardId: c.id, dir: d, due: st.due, box: st.box };
      if (st.box === 0) fresh.push(item);
      else if (isDue(st, today)) due.push(item);
      else later.push(item);
    }
  }
  const size = settings.sessionSize;
  // Best-learned directions first; random order within the same box (sort is stable).
  shuffle(due).sort((x, y) => y.box - x.box);
  let queue = due.slice(0, size);
  if (queue.length < size) {
    queue = queue.concat(shuffle(fresh).slice(0, Math.max(0, Math.min(newLeft, size - queue.length))));
  }
  if (!queue.length && ahead) {
    later.sort((x, y) => (x.due < y.due ? -1 : 1));
    queue = later.slice(0, size);
  }
  return spread(queue);
}

export function streakInfo(days, today) {
  const set = new Set(days);
  const doneToday = set.has(today);
  let cur = 0;
  let cursor = doneToday ? today : addDays(today, -1);
  while (set.has(cursor)) {
    cur++;
    cursor = addDays(cursor, -1);
  }
  const sorted = [...set].sort();
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of sorted) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  return { current: cur, longest, doneToday };
}

function validStats(s) {
  return (
    s &&
    Number.isInteger(s.box) &&
    s.box >= 0 &&
    s.box <= MAX_BOX &&
    (s.due === null || s.due === undefined || /^\d{4}-\d{2}-\d{2}$/.test(s.due))
  );
}

function normStats(s) {
  return {
    box: s.box,
    correct: Number.isInteger(s.correct) ? s.correct : 0,
    wrong: Number.isInteger(s.wrong) ? s.wrong : 0,
    lastAnswered: typeof s.lastAnswered === 'string' ? s.lastAnswered : null,
    due: s.due || null,
  };
}

function normCard(c, where) {
  if (!c || typeof c !== 'object') throw new Error(`${where}: Karte ist kein Objekt`);
  const a = c.a == null ? '' : String(c.a).trim();
  const b = c.b == null ? '' : String(c.b).trim();
  if (!a || !b) throw new Error(`${where}: Seite A und B dürfen nicht leer sein`);
  const stats = newCardStats();
  if (c.stats) {
    for (const d of ['aToB', 'bToA']) {
      if (c.stats[d] !== undefined) {
        if (!validStats(c.stats[d])) throw new Error(`${where}: ungültiger Lernstatus (${d})`);
        stats[d] = normStats(c.stats[d]);
      }
    }
  }
  return { a, b, stats };
}

function normSet(s, i, fallbackName) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.cards)) {
    throw new Error(`Set ${i + 1}: "cards" fehlt oder ist keine Liste`);
  }
  const direction = ['both', 'aToB', 'bToA'].includes(s.direction) ? s.direction : 'both';
  return {
    name: String(s.name || fallbackName || `Set ${i + 1}`).trim(),
    direction,
    cards: s.cards.map((c, k) => normCard(c, `Set ${i + 1}, Karte ${k + 1}`)),
  };
}

export function parseImport(text, filename = 'Import') {
  const base = filename.replace(/\.[^.]+$/, '');
  if (/\.csv$|\.txt$/i.test(filename)) {
    const cards = [];
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const sep = line.includes(';') ? ';' : line.includes('\t') ? '\t' : ',';
      const idx = line.indexOf(sep);
      if (idx < 0) throw new Error(`Zeile ${i + 1}: Trennzeichen (; Tab ,) fehlt`);
      cards.push({ a: line.slice(0, idx), b: line.slice(idx + 1) });
    });
    return [normSet({ name: base, cards }, 0, base)];
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Datei ist kein gültiges JSON');
  }
  if (Array.isArray(data)) data = { name: base, cards: data };
  if (data && data.version !== undefined && data.version !== 1) {
    throw new Error(`Nicht unterstützte Version: ${data.version}`);
  }
  const sets = Array.isArray(data?.sets) ? data.sets : data && data.cards ? [data] : null;
  if (!sets) throw new Error('Format nicht erkannt: erwartet { "name", "cards": [...] } oder { "sets": [...] }');
  return sets.map((s, i) => normSet(s, i, base));
}

export function mergeCards(existing, incoming, uid) {
  const key = (c) => `${c.a}\u0000${c.b}`;
  const seen = new Set(existing.map(key));
  let added = 0;
  let skipped = 0;
  for (const c of incoming) {
    if (seen.has(key(c))) {
      skipped++;
      continue;
    }
    seen.add(key(c));
    existing.push({ id: uid(), a: c.a, b: c.b, stats: c.stats });
    added++;
  }
  return { added, skipped };
}

const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Datei ist kein gültiges JSON');
  }
  if (!data || data.version !== 1 || !Array.isArray(data.sets)) {
    throw new Error('Kein gültiges Backup (version 1 mit "sets" erwartet)');
  }
  const sets = data.sets.map((s, i) => normSet(s, i));
  const activity = Array.isArray(data.activity) ? [...new Set(data.activity.filter(isDay))] : [];
  const settings = {};
  const raw = data.settings && typeof data.settings === 'object' ? data.settings : {};
  for (const [k, def] of Object.entries(DEFAULT_SETTINGS)) {
    const v = raw[k];
    if (Array.isArray(def)) {
      if (Array.isArray(v) && v.length === def.length && v.every((n) => Number.isInteger(n) && n >= 0)) settings[k] = v;
    } else if (typeof v === typeof def) settings[k] = v;
  }
  return { sets, activity, settings };
}

export function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function boxDistribution(set) {
  const out = {};
  for (const d of enabledDirs(set)) {
    const arr = Array(MAX_BOX + 1).fill(0);
    for (const c of set.cards) arr[c.stats[d].box]++;
    out[d] = arr;
  }
  return out;
}

export function directionTotals(set, d) {
  let correct = 0;
  let wrong = 0;
  for (const c of set.cards) {
    correct += c.stats[d].correct;
    wrong += c.stats[d].wrong;
  }
  return { correct, wrong };
}

// Index 0 = due today or overdue, index i = due in i days.
export function dueForecast(set, today, days = 7) {
  const out = Array(days).fill(0);
  for (const c of set.cards) {
    for (const d of enabledDirs(set)) {
      const st = c.stats[d];
      if (st.box === 0 || !st.due) continue;
      const diff = Math.max(0, daysBetween(today, st.due));
      if (diff < days) out[diff]++;
    }
  }
  return out;
}

// Monte Carlo forecast: the user learns every day, answers with the observed accuracy,
// and new cards are introduced at the daily limit.
export function estimateCompletion(set, settings, today, newLeftToday, runs = 150) {
  const dirs = enabledDirs(set);
  let correct = 0;
  let wrong = 0;
  for (const d of dirs) {
    const t = directionTotals(set, d);
    correct += t.correct;
    wrong += t.wrong;
  }
  const assumed = correct + wrong < 10;
  const accuracy = assumed ? 0.8 : correct / (correct + wrong);
  const items = [];
  let newIdx = 0;
  const npd = settings.newPerDay;
  for (const c of set.cards) {
    for (const d of dirs) {
      const st = c.stats[d];
      if (st.box >= settings.learnedBox) continue;
      if (st.box === 0) {
        if (npd <= 0 && newIdx >= newLeftToday) return { error: 'newPerDay' };
        const start = newIdx < newLeftToday ? 0 : 1 + Math.floor((newIdx - newLeftToday) / npd);
        items.push({ box: 0, start });
        newIdx++;
      } else {
        items.push({ box: st.box, start: Math.max(0, daysBetween(today, st.due || today)) });
      }
    }
  }
  if (!items.length) return { done: true };
  const n = accuracy >= 1 ? 1 : runs;
  const results = [];
  for (let r = 0; r < n; r++) {
    let latest = 0;
    for (const it of items) {
      let day = it.start;
      let box = it.box;
      while (day < 3650) {
        const ok = accuracy >= 1 || Math.random() < accuracy;
        const nb = ok ? box + 1 : settings.wrongMode === 'down' ? Math.max(1, box - 1) : 1;
        if (nb >= settings.learnedBox) break;
        day += settings.intervals[nb] ?? 1;
        box = nb;
      }
      latest = Math.max(latest, day);
    }
    results.push(latest);
  }
  results.sort((a, b) => a - b);
  const median = results[Math.floor(results.length / 2)];
  const p90 = results[Math.min(results.length - 1, Math.floor(results.length * 0.9))];
  return {
    done: false, remaining: items.length, accuracy, assumed,
    median, p90, date: addDays(today, median), date90: addDays(today, p90),
  };
}
