// App state, rules, refresh, undo, search and versioned backup.
import * as db from './db.js';
import { fetchAccepted, parseFeed, looksLikeHtml, discoverFeedUrl, normUrl } from './feed.js';

export const SCHEMA_VERSION = 1;

export const DEFAULTS = {
  refreshMinutes: 30,
  sort: 'newest',
  swipeRight: 'read',
  defaultRetentionDays: 30,
  defaultExpiryDays: 0,
  proxyUrl: '',
  publicProxies: true,
  theme: 'system',
  showEmptyFeeds: false,
  fontScale: 1,
  snippetLines: 3,
};

export const state = {
  groups: [], feeds: [], articles: new Map(), settings: { ...DEFAULTS }, meta: {},
};

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((f) => f());

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
const STATE_KEYS = ['read', 'readAt', 'readReason', 'opened', 'openedAt', 'readLater', 'readLaterAt', 'pinned'];
const pickState = (a) => Object.fromEntries(STATE_KEYS.map((k) => [k, a[k] ?? null]));
const DAY = 864e5;

export const feedById = (id) => state.feeds.find((f) => f.id === id);

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// ---- keyword muting -------------------------------------------------------
function compileMute(feed) {
  const words = (feed.mutedWords || []).map((w) => w.trim()).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return (feed._re = null);
  const alt = `(?:${words.join('|')})`;
  feed._re = feed.mutedWhole === false
    ? new RegExp(alt, 'iu')
    : new RegExp(`(?:^|[^\\p{L}\\p{N}])${alt}(?=$|[^\\p{L}\\p{N}])`, 'iu');
  return feed._re;
}

function computeMuted(a) {
  const f = feedById(a.feedId);
  a._muted = !!(f && f._re && f._re.test(a.title));
}

export function recomputeMuted(feed) {
  compileMute(feed);
  for (const a of state.articles.values()) if (a.feedId === feed.id) computeMuted(a);
}

// ---- persistence ----------------------------------------------------------
const persistArticles = (list) => db.putMany('articles', list.map(clean));
const persistFeed = (f) => db.putMany('feeds', [clean(f)]);
const persistGroups = () => db.putMany('groups', state.groups.map(clean));

export async function load() {
  const [groups, feeds, arts, settings, meta] = await Promise.all([
    db.getAll('groups'), db.getAll('feeds'), db.getAll('articles'), db.getMeta('settings'), db.getMeta('state'),
  ]);
  state.groups = groups.sort((a, b) => a.order - b.order);
  state.feeds = feeds;
  state.settings = { ...DEFAULTS, ...(settings || {}) };
  state.meta = meta || {};
  state.feeds.forEach(compileMute);
  state.articles = new Map(arts.map((a) => [a.id, a]));
  state.articles.forEach(computeMuted);
}

export async function saveSettings(patch) {
  Object.assign(state.settings, patch);
  await db.setMeta('settings', state.settings);
  emit();
}

async function saveMeta(patch) {
  Object.assign(state.meta, patch);
  await db.setMeta('state', state.meta);
}

// ---- groups ---------------------------------------------------------------
export async function addGroup(name) {
  const g = { id: uid(), name: name.trim(), order: state.groups.length };
  state.groups.push(g);
  await persistGroups();
  emit();
  return g;
}

export async function renameGroup(id, name) {
  state.groups.find((g) => g.id === id).name = name.trim();
  await persistGroups();
  emit();
}

export async function moveGroup(id, dir) {
  const i = state.groups.findIndex((g) => g.id === id);
  const j = i + dir;
  if (j < 0 || j >= state.groups.length) return;
  [state.groups[i], state.groups[j]] = [state.groups[j], state.groups[i]];
  state.groups.forEach((g, n) => { g.order = n; });
  await persistGroups();
  emit();
}

export async function deleteGroup(id, deleteFeeds) {
  for (const f of state.feeds.filter((x) => x.groupId === id)) {
    if (deleteFeeds) await deleteFeed(f.id, true);
    else { f.groupId = null; await persistFeed(f); }
  }
  state.groups = state.groups.filter((g) => g.id !== id);
  state.groups.forEach((g, n) => { g.order = n; });
  await db.deleteMany('groups', [id]);
  await persistGroups();
  emit();
}

// ---- feeds ----------------------------------------------------------------
export async function deleteFeed(id, silent) {
  const ids = [...state.articles.values()].filter((a) => a.feedId === id).map((a) => a.id);
  ids.forEach((i) => state.articles.delete(i));
  state.feeds = state.feeds.filter((f) => f.id !== id);
  await db.deleteMany('articles', ids);
  await db.deleteMany('content', ids);
  await db.deleteMany('feeds', [id]);
  if (!silent) emit();
}

export async function saveFeed(feed) {
  recomputeMuted(feed);
  await persistFeed(feed);
  emit();
}

export const findFeedByUrl = (url) => state.feeds.find((f) => normUrl(f.url) === normUrl(url));

export function createFeedRecord({ url, title, groupId }) {
  const f = {
    id: uid(), url, title: title || url, groupId: groupId || null, customTitle: false,
    expiryDays: null, retentionDays: null, mutedWords: [], mutedAction: 'grey', mutedWhole: true,
    seenIds: [], via: null, error: null, lastFetched: null,
  };
  state.feeds.push(f);
  return f;
}

/** Validates the URL (with auto-discovery), creates the feed and imports its articles. */
export async function addFeed(rawUrl, groupId) {
  let url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (findFeedByUrl(url)) throw new Error('Dieser Feed ist bereits abonniert.');
  const accept = (text) => {
    try {
      return { feed: parseFeed(text, url) };
    } catch (e) {
      if (!looksLikeHtml(text)) throw e;
      const found = discoverFeedUrl(text, url);
      if (!found) throw new Error('Kein Feed auf dieser Seite gefunden');
      return { discovered: found };
    }
  };
  let r = await fetchAccepted(url, state.settings, null, accept);
  if (r.value.discovered) {
    url = r.value.discovered;
    if (findFeedByUrl(url)) throw new Error('Dieser Feed ist bereits abonniert.');
    r = await fetchAccepted(url, state.settings, null, (t) => ({ feed: parseFeed(t, url) }));
  }
  const feed = createFeedRecord({ url, title: r.value.feed.title, groupId });
  feed.via = r.method;
  await applyParsed(feed, r.value.feed);
  emit();
  return feed;
}

async function applyParsed(feed, parsed) {
  const now = Date.now();
  if (!feed.customTitle && parsed.title) feed.title = parsed.title;
  const seen = new Set(feed.seenIds || []);
  const fresh = [], contents = [];
  for (const it of parsed.items) {
    const id = `${feed.id}:${it.guid}`;
    const existing = state.articles.get(id);
    if (existing) {
      if (!existing.hc && it.html) {
        existing.hc = 1;
        existing.summary = existing.summary || it.summary;
        existing.image = existing.image || it.image;
        contents.push({ id, html: it.html });
        fresh.push(existing);
      }
      continue;
    }
    if (seen.has(id)) continue;
    const a = {
      id, feedId: feed.id, guid: it.guid, title: it.title, link: it.link, author: it.author,
      published: it.published || now, fetched: now, image: it.image, summary: it.summary, hc: it.html ? 1 : 0,
      read: 0, readAt: null, readReason: null, opened: 0, openedAt: null, readLater: 0, readLaterAt: null, pinned: 0,
    };
    state.articles.set(id, a);
    computeMuted(a);
    fresh.push(a);
    if (it.html) contents.push({ id, html: it.html });
  }
  feed.seenIds = parsed.items.map((it) => `${feed.id}:${it.guid}`);
  feed.error = null;
  feed.lastFetched = now;
  await persistArticles(fresh);
  await db.putMany('content', contents);
  await persistFeed(feed);
  return fresh.filter((a) => !a.read && a.fetched === now).length;
}

export async function refreshFeed(feed) {
  try {
    const r = await fetchAccepted(feed.url, state.settings, feed.via, (t) => parseFeed(t, feed.url));
    feed.via = r.method;
    return await applyParsed(feed, r.value);
  } catch (e) {
    feed.error = { message: e.message, at: Date.now() };
    await persistFeed(feed);
    throw e;
  }
}

let refreshing = false;
export const isRefreshing = () => refreshing;

export async function refreshAll(onProgress, only) {
  if (refreshing) return null;
  refreshing = true;
  try {
    const feeds = only ? [...only] : [...state.feeds];
    let i = 0, finished = 0, added = 0, failed = 0;
    const worker = async () => {
      while (i < feeds.length) {
        const f = feeds[i++];
        try { added += await refreshFeed(f); } catch { failed++; }
        finished++;
        onProgress?.(finished, feeds.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, feeds.length) }, worker));
    await maintenance();
    await saveMeta({ lastRefresh: Date.now() });
    emit();
    return { added, failed, total: feeds.length };
  } finally {
    refreshing = false;
  }
}

/** Expiry, auto-read muting and retention. */
export async function maintenance() {
  const now = Date.now();
  const changed = [], removed = [];
  for (const a of [...state.articles.values()]) {
    const f = feedById(a.feedId);
    if (!f) { removed.push(a.id); state.articles.delete(a.id); continue; }
    if (!a.read) {
      if (a.pinned) continue;
      const exp = f.expiryDays ?? state.settings.defaultExpiryDays;
      let reason = null;
      if (exp > 0 && !a.readLater && now - a.published > exp * DAY) reason = 'expired';
      else if (a._muted && f.mutedAction === 'read' && !a.readLater) reason = 'muted';
      if (reason) {
        Object.assign(a, { read: 1, readAt: now, readReason: reason });
        changed.push(a);
      }
    } else if (!a.readLater) {
      const ret = f.retentionDays ?? state.settings.defaultRetentionDays;
      if (ret > 0 && now - a.readAt > ret * DAY) { removed.push(a.id); state.articles.delete(a.id); }
    }
  }
  await persistArticles(changed);
  await db.deleteMany('articles', removed);
  await db.deleteMany('content', removed);
  if (changed.length || removed.length) emit();
  return { changed: changed.length, removed: removed.length };
}

// ---- article state with undo ----------------------------------------------
const undoStack = [];
export const canUndo = () => undoStack.length > 0;

function change(ids, mutate, label) {
  const items = [], touched = [];
  for (const id of ids) {
    const a = state.articles.get(id);
    if (!a) continue;
    items.push({ id, prev: pickState(a) });
    mutate(a);
    touched.push(a);
  }
  if (!touched.length) return null;
  persistArticles(touched);
  if (label) {
    undoStack.push({ label, items });
    if (undoStack.length > 50) undoStack.shift();
  }
  emit();
  return label;
}

export function undo() {
  const u = undoStack.pop();
  if (!u) return null;
  const touched = [];
  for (const { id, prev } of u.items) {
    const a = state.articles.get(id);
    if (a) { Object.assign(a, prev); touched.push(a); }
  }
  persistArticles(touched);
  emit();
  return u.label;
}

export const markRead = (ids, reason = 'swipe') => change(ids, (a) => {
  a.read = 1; a.readAt = Date.now(); a.readReason = reason; a.readLater = 0; a.readLaterAt = null;
}, 'Als gelesen markiert');

export const markUnread = (ids) => change(ids, (a) => {
  a.read = 0; a.readAt = null; a.readReason = null; a.pinned = 1;
}, 'Als ungelesen markiert');

export const setLater = (ids, on) => change(ids, (a) => {
  a.readLater = on ? 1 : 0;
  a.readLaterAt = on ? Date.now() : null;
  if (on) { a.read = 0; a.readAt = null; a.readReason = null; }
  else a.pinned = 1;
}, on ? 'Für später gemerkt' : 'Merkung entfernt');

export const markOpened = (id) => change([id], (a) => {
  a.opened = 1; a.openedAt = Date.now();
  if (!a.read) { a.read = 1; a.readAt = a.openedAt; a.readReason = 'opened'; }
  a.readLater = 0; a.readLaterAt = null;
}, null);

export const getContent = async (id) => (await db.get('content', id))?.html || '';

// ---- queries ---------------------------------------------------------------
export const inGroup = (feed, group) => group == null || (group === 'none' ? !feed.groupId : feed.groupId === group);

export function unreadList({ group = null, feed = null } = {}) {
  const dir = state.settings.sort === 'oldest' ? 1 : -1;
  const out = [];
  for (const a of state.articles.values()) {
    if (a.read || a.readLater) continue;
    const f = feedById(a.feedId);
    if (!f || !inGroup(f, group) || (feed && a.feedId !== feed)) continue;
    out.push(a);
  }
  return out.sort((x, y) => dir * (x.published - y.published));
}

export const laterList = () => [...state.articles.values()].filter((a) => a.readLater).sort((x, y) => y.readLaterAt - x.readLaterAt);
export const recentList = (onlyOpened) => [...state.articles.values()]
  .filter((a) => a.read && (!onlyOpened || a.opened)).sort((x, y) => y.readAt - x.readAt);

export function counts() {
  const byFeed = new Map();
  let later = 0;
  for (const a of state.articles.values()) {
    if (a.readLater) later++;
    if (!a.read && !a.readLater) byFeed.set(a.feedId, (byFeed.get(a.feedId) || 0) + 1);
  }
  return { byFeed, later };
}

// ---- search ----------------------------------------------------------------
let textCache = null;

async function loadTexts() {
  if (textCache) return textCache;
  const m = new Map();
  await db.eachContent((c) => m.set(c.id, norm(c.html.replace(/<[^>]+>/g, ' ').slice(0, 30000))));
  textCache = m;
  return m;
}

export const invalidateSearchCache = () => { textCache = null; };

export function parseQuery(q) {
  const tokens = [];
  q.replace(/"([^"]+)"|(\S+)/g, (_, p, w) => { tokens.push(norm(p || w)); return ''; });
  return tokens.filter(Boolean);
}

export async function search(q, { status = 'all', group = null } = {}) {
  const tokens = parseQuery(q);
  if (!tokens.length) return [];
  const texts = await loadTexts();
  const out = [];
  for (const a of state.articles.values()) {
    const f = feedById(a.feedId);
    if (!f || !inGroup(f, group)) continue;
    if (status === 'unread' && (a.read || a.readLater)) continue;
    if (status === 'later' && !a.readLater) continue;
    if (status === 'read' && !a.read) continue;
    const hay = `${norm(a.title)} ${norm(f.title)} ${norm(a.author)} ${norm(a.summary)} ${texts.get(a.id) || ''}`;
    if (tokens.every((t) => hay.includes(t))) out.push(a);
  }
  return out.sort((x, y) => y.published - x.published);
}

// ---- cleanup ---------------------------------------------------------------
export async function purgeRead() {
  const ids = [...state.articles.values()].filter((a) => a.read && !a.readLater).map((a) => a.id);
  ids.forEach((i) => state.articles.delete(i));
  await db.deleteMany('articles', ids);
  await db.deleteMany('content', ids);
  invalidateSearchCache();
  emit();
  return ids.length;
}

// ---- backup ----------------------------------------------------------------
export async function exportBackup(withContent) {
  const contents = withContent ? new Map((await db.getAll('content')).map((c) => [c.id, c.html])) : null;
  return {
    type: 'newsfeed-backup',
    version: SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    settings: state.settings,
    groups: state.groups.map(clean),
    feeds: state.feeds.map(clean),
    articles: [...state.articles.values()].map((a) => {
      const { read, readAt, readReason, opened, openedAt, readLater, readLaterAt, pinned, ...rest } = clean(a);
      const o = {
        ...rest,
        state: { read: !!read, readAt, readReason, opened: !!opened, openedAt, readLater: !!readLater, readLaterAt, pinned: !!pinned },
      };
      if (withContent && contents.get(a.id)) o.content = contents.get(a.id);
      return o;
    }),
  };
}

// Each entry upgrades a backup from version N to N+1.
const MIGRATIONS = {};

export function migrateBackup(obj) {
  if (!obj || obj.type !== 'newsfeed-backup' || typeof obj.version !== 'number') throw new Error('Keine Newsfeed-Backup-Datei');
  if (obj.version > SCHEMA_VERSION) throw new Error(`Das Backup stammt aus einer neueren App-Version (v${obj.version}). Bitte die App aktualisieren.`);
  let o = obj;
  for (let v = o.version; v < SCHEMA_VERSION; v++) {
    if (!MIGRATIONS[v]) throw new Error(`Keine Migration von Version ${v} verfügbar`);
    o = MIGRATIONS[v](o);
  }
  ['groups', 'feeds', 'articles'].forEach((k) => {
    if (!Array.isArray(o[k])) throw new Error(`Backup ungültig: "${k}" fehlt`);
  });
  if (o.feeds.some((f) => !f.id || !f.url) || o.groups.some((g) => !g.id) || o.articles.some((a) => !a.id || !a.feedId || !a.state)) {
    throw new Error('Backup ungültig: unvollständige Einträge');
  }
  return o;
}

export function backupSummary(o) {
  const read = o.articles.filter((a) => a.state.read).length;
  return {
    date: o.createdAt, version: o.version, groups: o.groups.length, feeds: o.feeds.length,
    articles: o.articles.length, read, unread: o.articles.length - read,
    withContent: o.articles.filter((a) => a.content).length,
  };
}

const flatten = (a) => {
  const { state: s, content, ...rest } = a;
  return {
    ...rest, hc: content || rest.hc ? 1 : 0,
    read: s.read ? 1 : 0, readAt: s.readAt ?? null, readReason: s.readReason ?? null,
    opened: s.opened ? 1 : 0, openedAt: s.openedAt ?? null,
    readLater: s.readLater ? 1 : 0, readLaterAt: s.readLaterAt ?? null, pinned: s.pinned ? 1 : 0,
  };
};

export async function restoreBackup(o, merge) {
  if (!merge) {
    await db.clearStores(['groups', 'feeds', 'articles', 'content']);
    state.groups = []; state.feeds = []; state.articles = new Map();
    state.settings = { ...DEFAULTS, ...(o.settings || {}) };
    await db.setMeta('settings', state.settings);
  }
  for (const g of o.groups) if (!state.groups.some((x) => x.id === g.id)) state.groups.push({ ...g });
  state.groups.forEach((g, n) => { g.order = n; });
  for (const f of o.feeds) {
    if (state.feeds.some((x) => x.id === f.id || normUrl(x.url) === normUrl(f.url))) continue;
    state.feeds.push({ ...f });
  }
  state.feeds.forEach(compileMute);
  const stamp = (a) => Math.max(a.readAt || 0, a.openedAt || 0, a.readLaterAt || 0);
  const arts = [], contents = [];
  for (const b of o.articles) {
    if (!state.feeds.some((f) => f.id === b.feedId)) continue;
    const incoming = flatten(b);
    const cur = state.articles.get(b.id);
    if (b.content) contents.push({ id: b.id, html: b.content });
    if (cur) {
      if (stamp(incoming) > stamp(cur)) Object.assign(cur, pickState(incoming));
      arts.push(cur);
    } else {
      state.articles.set(b.id, incoming);
      arts.push(incoming);
    }
  }
  state.articles.forEach(computeMuted);
  await persistGroups();
  await db.putMany('feeds', state.feeds.map(clean));
  await persistArticles(arts);
  await db.putMany('content', contents);
  invalidateSearchCache();
  await saveMeta({ lastRestore: Date.now() });
  emit();
}

export const markBackupDone = () => saveMeta({ lastBackup: Date.now() });
