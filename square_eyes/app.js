const DB_NAME = 'square-eyes';
const DB_VERSION = 1;
const STORE = 'state';
const BACKUP_VERSION = 4;
const $ = (selector, root = document) => root.querySelector(selector);
const app = $('#app');
const modal = $('#dialog');
const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const localDateTime = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};
const defaultState = () => ({
  schemaVersion: 2,
  profiles: [],
  providers: [
    { id: uid(), name: 'Netflix', appUrl: '', webUrl: 'https://www.netflix.com/' },
    { id: uid(), name: 'Amazon', appUrl: '', webUrl: 'https://www.primevideo.com/' },
    { id: uid(), name: 'Disney+', appUrl: '', webUrl: 'https://www.disneyplus.com/' },
    { id: uid(), name: 'TV', appUrl: '', webUrl: '' },
    { id: uid(), name: 'Festplatte', appUrl: '', webUrl: '' },
    { id: uid(), name: 'Anders', appUrl: '', webUrl: '' },
  ],
  titles: [],
  wishlist: [],
  wishlistInbox: '',
  watchEvents: [],
  settings: { omdbKey: '' },
});
let state;
let candidateMap = new Map();
let searchDestination = 'library';
let searchContext = { query: '', kind: '' };

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function loadState() {
  const db = await openDb();
  const value = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get('data');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!value) return defaultState();
  const defaults = defaultState();
  const upgraded = {
    ...defaults,
    ...value,
    schemaVersion: 2,
    wishlist: Array.isArray(value.wishlist) ? value.wishlist : [],
    wishlistInbox: typeof value.wishlistInbox === 'string' ? value.wishlistInbox : '',
    settings: { ...defaults.settings, ...value.settings },
  };
  if (value.schemaVersion !== 2 || !Array.isArray(value.wishlist) || typeof value.wishlistInbox !== 'string') {
    const previous = state;
    state = upgraded;
    try { await saveState(); } catch (error) { state = previous; throw error; }
  }
  return upgraded;
}
async function saveState() {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(state, 'data');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Speichern abgebrochen.'));
  });
}
function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 3500);
}
function setDialog(title, body, submit = 'Speichern', cancel = 'Abbrechen') {
  return new Promise((resolve) => {
    modal.innerHTML = `<form id="modal-form"><h2>${esc(title)}</h2>${body}<div class="actions"><button type="button" value="cancel" data-modal-cancel>${esc(cancel)}</button><button type="submit" class="primary">${esc(submit)}</button></div></form>`;
    modal.showModal();
    const form = $('#modal-form', modal);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      resolve(new FormData(form));
      modal.close();
    }, { once: true });
    $('[data-modal-cancel]', modal).addEventListener('click', () => {
      resolve(null);
      modal.close();
    }, { once: true });
    modal.addEventListener('cancel', () => resolve(null), { once: true });
  });
}
async function confirmAction(message, yes = 'Bestätigen') {
  const result = await setDialog('Bitte bestätigen', `<p>${esc(message)}</p>`, yes);
  return !!result;
}
function titleById(id) { return state.titles.find((title) => title.id === id); }
function profileById(id) { return state.profiles.find((profile) => profile.id === id); }
function providerById(id) { return state.providers.find((provider) => provider.id === id); }
function eventsFor(id) { return state.watchEvents.filter((event) => event.titleId === id); }
function normalizeImdbId(value) {
  const input = String(value || '').trim();
  if (/^tt\d+$/i.test(input)) return input.toLowerCase();
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || !/(^|\.)imdb\.com$/i.test(url.hostname)) return '';
    return url.pathname.match(/\/title\/(tt\d+)(?:\/|$)/i)?.[1]?.toLowerCase() || '';
  } catch {
    return '';
  }
}
function normalizedTitle(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}
function existingSeriesMatch(candidate) {
  if (candidate.Type !== 'series') return null;
  const imdbId = normalizeImdbId(candidate.imdbID);
  const idMatch = state.titles.find((title) => title.kind === 'series' && imdbId && normalizeImdbId(title.imdbId) === imdbId);
  if (idMatch) return { title: idMatch, matchType: 'IMDb-ID' };
  const candidateName = normalizedTitle(candidate.Title);
  if (!candidateName) return null;
  const nameMatch = state.titles.find((title) => title.kind === 'series' &&
    [title.title, title.germanTitle, title.originalTitle].some((name) => normalizedTitle(name) === candidateName));
  return nameMatch ? { title: nameMatch, matchType: 'Name' } : null;
}
function hasEpisodeWatch(titleId, seasonNumber, episodeNumber) {
  return state.watchEvents.some((event) => event.titleId === titleId && event.seasonNumber === seasonNumber && event.episodeNumber === episodeNumber);
}
function posterMarkup(src, title, className = 'poster') {
  if (src) return `<img class="${className}" src="${esc(src)}" alt="Poster: ${esc(title)}" loading="lazy" data-poster-fallback="${esc(title)}">`;
  return `<div class="${className} placeholder">${esc(title)}</div>`;
}
function titleKind(title) { return title.kind === 'series' ? 'Serie' : 'Film'; }
function displayTitle(title) { return String(title.germanTitle || '').trim() || title.title; }
function latestWatchEvent(title) {
  return eventsFor(title.id).reduce((latest, event) => !latest || event.watchedAt > latest.watchedAt ? event : latest, null);
}
function latestWatchedEpisode(title) {
  return eventsFor(title.id).filter((event) => event.seasonNumber != null).reduce((latest, event) => {
    if (!latest || event.seasonNumber > latest.seasonNumber ||
      event.seasonNumber === latest.seasonNumber && event.episodeNumber > latest.episodeNumber) return event;
    return latest;
  }, null);
}
function nextEpisode(title) {
  for (const season of [...(title.seasons || [])].sort((a, b) => a.number - b.number)) {
    for (const episode of [...season.episodes].sort((a, b) => a.number - b.number)) {
      if (!hasEpisodeWatch(title.id, season.number, episode.number)) {
        return `Next: S${String(season.number).padStart(2, '0')}E${String(episode.number).padStart(2, '0')}`;
      }
    }
  }
  return (title.seasons || []).some((season) => season.episodes.length) ? 'Alle bekannten Folgen gesehen' : 'Noch keine Folgen erfasst';
}
function titleIsComplete(title) {
  if (title.status === 'abandoned' || title.status === 'started') return false;
  if (title.kind === 'movie') return eventsFor(title.id).some((event) => event.seasonNumber == null);
  return (title.seasons || []).length > 0 && title.seasons.every((season) => seasonIsComplete(title, season));
}
function imdbHref(title) {
  if (title.imdbId && /^tt\d+$/.test(title.imdbId)) return `https://www.imdb.com/title/${encodeURIComponent(title.imdbId)}/`;
  if (title.imdbUrl && /^https:\/\/www\.imdb\.com\/title\/tt\d+\/?$/i.test(title.imdbUrl)) return title.imdbUrl;
  return '';
}
function profileNames(ids = []) {
  return ids.map((id) => profileById(id)?.name).filter(Boolean).join(', ') || 'Keine Profile';
}
function ratedSummary(events) {
  const latest = new Map();
  for (const event of [...events].sort((a, b) => a.watchedAt.localeCompare(b.watchedAt))) {
    if (event.rating) latest.set(event.seasonNumber == null ? 'movie' : `${event.seasonNumber}:${event.episodeNumber}`, event.rating);
  }
  const values = [...latest.values()];
  return { count: values.length, avg: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0 };
}
function stars(rating) { return rating ? `<span class="star" aria-label="${rating} von 5 Sternen">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</span>` : '<span class="muted">Unbewertet</span>'; }
function statusLabel(title) {
  if (title.status === 'abandoned') return 'Abgebrochen';
  if (title.status === 'started') return 'Angefangen';
  if (title.kind === 'movie' && eventsFor(title.id).length) return 'Geschaut';
  if (title.kind === 'series') {
    const seasons = title.seasons || [];
    if (seasons.length && seasons.every((season) => seasonIsComplete(title, season))) return 'Serie geschaut';
    if (eventsFor(title.id).length) return 'In Bearbeitung';
  }
  return 'Offen';
}
function providerMarkup(title) {
  const provider = providerById(title.providerId);
  if (!provider) return '';
  const url = provider.appUrl || provider.webUrl;
  return url ? `<a class="provider" href="${esc(url)}" target="_blank" rel="noopener noreferrer">▶ ${esc(provider.name)}</a>` : `<span class="provider">${esc(provider.name)}</span>`;
}
function titleCard(title, quick = true) {
  const summary = ratedSummary(eventsFor(title.id));
  const ratingText = summary.count ? `★ ${summary.avg.toFixed(1)} · ${summary.count}` : statusLabel(title);
  return `<article class="title-card">
    <a href="#/title/${encodeURIComponent(title.id)}">${posterMarkup(title.poster, displayTitle(title))}
      <div class="card-body"><strong>${esc(displayTitle(title))}${title.year ? ` (${esc(title.year)})` : ''}</strong>
      <span class="meta">${titleKind(title)} · ${esc(ratingText)}</span>
      ${title.kind === 'series' ? `<span class="meta next-episode">${esc(nextEpisode(title))}</span>` : ''}</div>
    </a>${quick ? `<button class="quick primary" data-action="quick-watch" data-id="${esc(title.id)}">${title.kind === 'movie' ? '+ Geschaut' : '+ Folge abhaken'}</button>` : ''}
  </article>`;
}
function getRoute() {
  const hashPath = location.hash.replace(/^#\/?/, '').split('?')[0];
  const parts = hashPath.split('/').filter(Boolean).map(decodeURIComponent);
  return { page: parts[0] || 'home', id: parts[1] || '' };
}
function nav(page) {
  const { page: current } = getRoute();
  return `<nav class="bottom-nav" aria-label="Hauptnavigation">
    <a class="${['home', 'title'].includes(current) ? 'active' : ''}" href="#/home"><span>▦</span>Bibliothek</a>
    <a class="${current === 'wishlist' ? 'active' : ''}" href="#/wishlist"><span>♡</span>Wunschliste</a>
    <a class="${current === 'history' ? 'active' : ''}" href="#/history"><span>◷</span>Verlauf</a>
    <a class="${current === 'status' ? 'active' : ''}" href="#/status"><span>✓</span>Status</a>
    <a class="${['more', 'profiles', 'providers', 'match', 'settings', 'import'].includes(current) ? 'active' : ''}" href="#/more"><span>•••</span>Mehr</a>
  </nav>`;
}
function header(title, back = '#/home') {
  return `<header><a class="icon" href="${back}" aria-label="Zurück">‹</a><h1>${esc(title)}</h1><a class="icon" href="#/more" aria-label="Menü">⋯</a></header>`;
}
function render() {
  const expandedSeasons = [...app.querySelectorAll('.season-panel[open]')].map((season) => season.dataset.seasonId);
  const { page, id } = getRoute();
  let content = '';
  if (page === 'home') content = renderHome();
  else if (page === 'title') content = renderTitle(id);
  else if (page === 'wishlist') content = renderWishlist();
  else if (page === 'history') content = renderHistory();
  else if (page === 'status') content = renderStatus();
  else if (page === 'more') content = renderMore();
  else if (page === 'profiles') content = renderProfiles();
  else if (page === 'providers') content = renderProviders();
  else if (page === 'match') content = renderMatch();
  else if (page === 'settings') content = renderSettings();
  else if (page === 'import') content = renderImport();
  else content = renderHome();
  app.innerHTML = `${content}${nav(page)}`;
  for (const seasonId of expandedSeasons) {
    const season = [...app.querySelectorAll('.season-panel')].find((entry) => entry.dataset.seasonId === seasonId);
    if (season) season.open = true;
  }
}
function renderHome() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const query = params.get('q') || '';
  const type = params.get('type') || 'all';
  const status = params.get('status') || 'all';
  const year = params.get('year') || 'all';
  const sort = params.get('sort') || 'added';
  const filtered = state.titles.filter((title) => {
    const matchesText = `${displayTitle(title)} ${title.title} ${title.originalTitle || ''}`.toLowerCase().includes(query.toLowerCase());
    const matchesStatus = status === 'all' || (status === 'complete' ? titleIsComplete(title) : !titleIsComplete(title));
    const matchesYear = year === 'all' || eventsFor(title.id).some((event) => event.watchedAt.startsWith(`${year}-`));
    return matchesText && (type === 'all' || title.kind === type) && matchesStatus && matchesYear;
  });
  filtered.sort((a, b) => {
    if (sort === 'name') return displayTitle(a).localeCompare(displayTitle(b), 'de');
    if (sort === 'episode') {
      const episodeA = latestWatchedEpisode(a);
      const episodeB = latestWatchedEpisode(b);
      return (episodeB?.seasonNumber || 0) - (episodeA?.seasonNumber || 0) ||
        (episodeB?.episodeNumber || 0) - (episodeA?.episodeNumber || 0) ||
        displayTitle(a).localeCompare(displayTitle(b), 'de');
    }
    if (sort === 'date') return (latestWatchEvent(b)?.watchedAt || '').localeCompare(latestWatchEvent(a)?.watchedAt || '');
    return (b.addedAt || '').localeCompare(a.addedAt || '');
  });
  const recentEvents = [...state.watchEvents].sort((a, b) => b.watchedAt.localeCompare(a.watchedAt)).slice(0, 5);
  const wishPreview = [...state.wishlist].sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || '')).slice(0, 4);
  return `<header><h1>Square Eyes</h1><button class="icon" data-action="add-title" aria-label="Titel hinzufügen">＋</button></header>
    <section class="hero"><strong>Was hast du zuletzt gesehen?</strong><div>Filme und Folgen abhaken – deine Daten bleiben auf diesem Gerät.</div>
      <div class="row"><button class="primary" data-action="add-title">Titel hinzufügen</button><a class="provider" href="#/history">Verlauf ansehen</a></div>
    </section>
    <section class="panel wishlist-summary"><div class="section-head"><div><strong>♡ Wunschliste</strong><div class="meta">${state.wishlist.length} Titel, die du noch sehen willst</div></div><a class="provider" href="#/wishlist">Öffnen</a></div>
      ${wishPreview.length ? `<div class="wishlist-preview">${wishPreview.map((item) => `<button class="wishlist-preview-item" data-action="wish-details" data-id="${esc(item.id)}">${item.poster ? `<img class="thumb" src="${esc(item.poster)}" alt="">` : '<span class="thumb"></span>'}<span>${esc(displayTitle(item))}</span></button>`).join('')}</div>` : '<p class="muted">Merke dir hier Filme und Serien für später.</p>'}
      <button data-action="add-wish">＋ Zur Wunschliste</button>
    </section>
    <label>Bibliothek durchsuchen<input id="library-search" value="${esc(query)}" placeholder="Titel suchen…" autocomplete="off"></label>
    <div class="tabs">
      ${[['all','Alle'],['movie','Filme'],['series','Serien']].map(([value,label]) => {
        const next = new URLSearchParams(params);
        if (value === 'all') next.delete('type'); else next.set('type', value);
        return `<a class="${type === value ? 'active' : ''}" href="#/home?${next.toString()}">${label}</a>`;
      }).join('')}
    </div>
    <div class="library-filters">
      <label>Status<select id="library-status"><option value="all" ${status === 'all' ? 'selected' : ''}>Alle</option><option value="complete" ${status === 'complete' ? 'selected' : ''}>Fertig</option><option value="incomplete" ${status === 'incomplete' ? 'selected' : ''}>Nicht fertig</option></select></label>
      <label>Gesehen im Jahr<select id="library-year"><option value="all">Alle Jahre</option>${[2023, 2024, 2025, 2026].map((value) => `<option value="${value}" ${year === String(value) ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <label>Sortieren nach<select id="library-sort"><option value="added" ${sort === 'added' ? 'selected' : ''}>Zuletzt hinzugefügt</option><option value="name" ${sort === 'name' ? 'selected' : ''}>Name</option><option value="episode" ${sort === 'episode' ? 'selected' : ''}>Letzte gesehene Folge</option><option value="date" ${sort === 'date' ? 'selected' : ''}>Datum letzte Folge</option></select></label>
    </div>
    <div class="section-head"><h2>Deine Titel (${filtered.length})</h2><button data-action="search-metadata">Online suchen</button></div>
    ${filtered.length ? `<div class="grid">${filtered.map((title) => titleCard(title)).join('')}</div>` : `<div class="empty">${state.titles.length ? 'Keine passenden Titel gefunden.' : 'Deine Bibliothek ist noch leer. Füge einen Film oder eine Serie hinzu.'}</div>`}
    ${recentEvents.length ? `<h2>Zuletzt abgehakt</h2><ul class="list">${recentEvents.map((event) => `<li>${eventRow(event, false)}<button class="quick primary" data-action="repeat-event" data-id="${esc(event.id)}">Erneut abhaken</button></li>`).join('')}</ul>` : ''}`;
}
function wishCard(item) {
  return `<article class="title-card wish-card">
    <button class="wish-open" data-action="wish-details" data-id="${esc(item.id)}" aria-label="Details zu ${esc(displayTitle(item))} öffnen">
      ${item.poster ? `<img class="poster" src="${esc(item.poster)}" alt="" loading="lazy" data-poster-fallback="${esc(displayTitle(item))}">` : `<span class="poster placeholder">${esc(displayTitle(item))}</span>`}
      <span class="card-body"><strong>${esc(displayTitle(item))}${item.year ? ` (${esc(item.year)})` : ''}</strong><span class="meta">${item.kind === 'series' ? 'Serie' : 'Film'}</span>${item.notes ? `<span class="meta wish-note-preview">${esc(item.notes)}</span>` : ''}</span>
    </button>
  </article>`;
}
function renderWishlist() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const query = params.get('q') || '';
  const kind = params.get('kind') || 'all';
  const items = state.wishlist.filter((item) =>
    (kind === 'all' || item.kind === kind) &&
    `${displayTitle(item)} ${item.title} ${item.originalTitle || ''}`.toLowerCase().includes(query.toLowerCase())
  ).sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
  const inboxCard = `<article class="title-card quick-wishlist-card"><button class="quick-wishlist-entry" data-action="edit-wishlist-inbox" aria-label="Wunschlisten-Schnellnotiz öffnen">
    <span class="quick-wishlist-icon" aria-hidden="true">＋</span><strong>Schnell notieren</strong>
    <span>Film- und Serienideen direkt sammeln</span>
    <span class="meta">${state.wishlistInbox.trim() ? 'Notiz vorhanden' : 'Freitext öffnen'}</span>
  </button></article>`;
  return `${header('Wunschliste')}
    <section class="hero"><strong>Was möchtest du als Nächstes sehen?</strong><div>Merke dir Filme und Serien für später.</div>
      <div class="row"><button class="primary" data-action="add-wish">＋ Manuell hinzufügen</button><button data-action="search-wish">IMDb / OMDb Suche</button></div>
    </section>
    <label>Wunschliste durchsuchen<input id="wishlist-search" value="${esc(query)}" placeholder="Titel suchen…" autocomplete="off"></label>
    <div class="tabs">${[['all','Alle'],['movie','Filme'],['series','Serien']].map(([value,label]) => `<a class="${kind === value ? 'active' : ''}" href="#/wishlist?kind=${value}${query ? `&q=${encodeURIComponent(query)}` : ''}">${label}</a>`).join('')}</div>
    <h2>${items.length} ${items.length === 1 ? 'Wunsch' : 'Wünsche'}</h2>
    <div class="grid">${inboxCard}${items.map(wishCard).join('')}</div>
    ${items.length ? '' : `<div class="empty">${state.wishlist.length ? 'Keine passenden Wünsche gefunden.' : 'Noch leer. Füge Filme und Serien hinzu, die du später sehen möchtest.'}</div>`}`;
}
function episodeRows(title, season) {
  return season.episodes.map((episode) => {
    const watched = hasEpisodeWatch(title.id, season.number, episode.number);
    const matching = eventsFor(title.id).filter((event) => event.seasonNumber === season.number && event.episodeNumber === episode.number);
    const rating = ratedSummary(matching);
    return `<article class="episode ${watched ? 'episode-watched' : 'episode-unwatched'}">
      <div class="grow"><strong>${esc(episode.number)}. ${esc(episode.title || `Folge ${episode.number}`)}</strong>
        <div class="meta">${watched ? 'Geschaut' : 'Offen'} · ${rating.count ? `★ ${rating.avg.toFixed(1)}` : 'Keine Bewertung'}${episode.imdbRating ? ` · IMDb ${esc(episode.imdbRating)}` : ''}</div></div>
      <button data-action="watch-episode" data-id="${esc(title.id)}" data-season="${season.number}" data-episode="${episode.number}" aria-label="${watched ? 'Folge erneut schauen' : 'Folge als geschaut markieren'}">${watched ? '↻' : '✓'}</button>
      <button class="icon" data-action="rate-episode" data-id="${esc(title.id)}" data-season="${season.number}" data-episode="${episode.number}" aria-label="Folge bewerten">★</button>
    </article>`;
  }).join('');
}
function renderTitle(id) {
  const title = titleById(id);
  if (!title) return `${header('Titel nicht gefunden')}<p class="empty">Dieser Titel existiert nicht mehr.</p>`;
  const events = eventsFor(id).sort((a, b) => b.watchedAt.localeCompare(a.watchedAt));
  const summary = ratedSummary(events);
  const imdb = imdbHref(title);
  const ratingUnit = title.kind === 'movie' ? (summary.count === 1 ? 'Bewertung' : 'Bewertungen') : (summary.count === 1 ? 'Folge' : 'Folgen');
  const seasons = title.kind === 'series' ? (title.seasons || []).slice().sort((a, b) => a.number - b.number) : [];
  return `${header(displayTitle(title))}
    <section class="panel">
      <div class="title-detail">${posterMarkup(title.poster, displayTitle(title), 'thumb detail-poster')}<div><span class="badge">${titleKind(title)}</span>
      <h2>${esc(displayTitle(title))}</h2>${title.originalTitle && title.originalTitle !== title.title ? `<div class="muted">Originaltitel: ${esc(title.originalTitle)}</div>` : ''}
      <div class="muted">${title.year ? esc(title.year) : 'Jahr unbekannt'}${title.imdbId ? ` · ${esc(title.imdbId)}` : ''}</div>
      <div class="muted">${esc(statusLabel(title))}</div>${summary.count ? `<div>Deine Bewertung: ★ ${summary.avg.toFixed(1)} (${summary.count} ${ratingUnit})</div>` : ''}
      ${title.imdbRating ? `<div>IMDb: ${esc(title.imdbRating)}${title.imdbVotes ? ` · ${esc(title.imdbVotes)} Stimmen` : ''}</div>` : ''}
      ${providerMarkup(title)}${imdb ? `<p><a href="${esc(imdb)}" target="_blank" rel="noopener noreferrer">Bei IMDb ansehen ↗</a></p>` : ''}
      </div></div>
      ${title.plot ? `<p>${esc(title.plot)}</p>` : ''}${title.notes ? `<p><strong>Weitere Infos</strong><br>${esc(title.notes)}</p>` : ''}
      ${title.imdbId ? `<button data-action="refresh-metadata" data-id="${esc(id)}">IMDb-/OMDb-Daten nachladen</button>` : ''}
      <div class="row"><button class="primary" data-action="quick-watch" data-id="${esc(id)}">${title.kind === 'movie' ? 'Als geschaut markieren' : 'Folge abhaken'}</button><button data-action="edit-title" data-id="${esc(id)}">Bearbeiten</button></div>
      <div class="row"><button data-action="change-status" data-id="${esc(id)}">Status: ${esc(statusLabel(title))}</button><button class="danger" data-action="delete-title" data-id="${esc(id)}">Titel löschen</button></div>
    </section>
    ${title.kind === 'series' ? `<section><div class="section-head"><h2>Staffeln</h2><button data-action="add-season" data-id="${esc(id)}">＋ Staffel</button></div>
      ${seasons.length ? seasons.map((season) => {
        const watched = season.episodes.filter((episode) => hasEpisodeWatch(id, season.number, episode.number)).length;
        const complete = seasonIsComplete(title, season);
        const progress = season.episodeCountKnown === false
          ? `${watched}/${season.episodes.length} bekannte Folgen · Gesamtzahl unbekannt`
          : `${watched}/${season.episodes.length} Folgen`;
        const seasonEvents = events.filter((event) => event.seasonNumber === season.number);
        const rating = ratedSummary(seasonEvents);
        const seasonClass = complete ? 'season-complete' : watched ? 'season-in-progress' : 'season-unwatched';
        return `<details class="season-panel panel ${seasonClass}" data-season-id="${esc(id)}-${esc(season.number)}"><summary>
          <span><strong>Staffel ${esc(season.number)}</strong> <span class="badge">${complete ? 'Komplett' : progress}</span>
          <span class="meta season-rating">${rating.count ? `Ø ★ ${rating.avg.toFixed(1)} · ${rating.count} bewertete Folgen` : 'Noch keine bewerteten Folgen'}</span></span>
          <span class="season-chevron" aria-hidden="true">⌄</span>
        </summary><div class="season-content"><div class="season-actions"><button data-action="mark-season" data-id="${esc(id)}" data-season="${esc(season.number)}">Staffel abhaken</button></div>
          ${season.episodes.length ? episodeRows(title, season) : '<p class="muted">Für diese Staffel sind noch keine Folgen angelegt.</p>'}
          <button data-action="add-episode" data-id="${esc(id)}" data-season="${esc(season.number)}">＋ Folge hinzufügen</button>
          ${season.episodeCountKnown === false && !complete ? `<button class="quiet" data-action="confirm-season-complete" data-id="${esc(id)}" data-season="${esc(season.number)}">Als vollständig markieren</button>` : ''}
        </div></details>`;
      }).join('') : '<div class="empty">Noch keine Staffeln angelegt.</div>'}</section>` : ''}
    <h2>Watch-Historie (${events.length})</h2>
    ${events.length ? `<div class="panel">${events.map((event) => eventRow(event, true)).join('')}</div>` : '<div class="empty">Noch kein Watch-Event gespeichert.</div>'}`;
}
function eventRow(event, actions = true) {
  const title = titleById(event.titleId);
  if (!title) return '';
  const when = new Date(event.watchedAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const episode = event.seasonNumber != null ? ` · S${String(event.seasonNumber).padStart(2, '0')}E${String(event.episodeNumber).padStart(2, '0')}` : '';
  const viewers = profileNames(event.profileIds);
  return `<article class="history-item"><div><a href="#/title/${encodeURIComponent(title.id)}"><strong>${esc(displayTitle(title))}</strong></a>${esc(episode)}</div>
    <div class="meta">${esc(when)} · ${esc(viewers)} ${event.rating ? `· ${stars(event.rating)}` : ''}</div>
    ${actions ? `<details class="context-menu"><summary aria-label="Aktionen für diesen Verlaufseintrag">⋯</summary><div><button data-action="edit-event" data-id="${esc(event.id)}">Bearbeiten</button><button class="danger" data-action="delete-event" data-id="${esc(event.id)}">Löschen</button></div></details>` : ''}</article>`;
}
function renderHistory() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const viewer = params.get('viewer') || '';
  const kind = params.get('kind') || 'all';
  const search = params.get('q') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const events = [...state.watchEvents].filter((event) => {
    const title = titleById(event.titleId);
    const eventDate = event.watchedAt.slice(0, 10);
    return title && (!viewer || event.profileIds?.includes(viewer)) && (kind === 'all' || title.kind === kind) &&
      (!from || eventDate >= from) && (!to || eventDate <= to) &&
      `${displayTitle(title)} ${title.title} ${event.seasonNumber || ''} ${event.episodeNumber || ''}`.toLowerCase().includes(search.toLowerCase());
  }).sort((a, b) => b.watchedAt.localeCompare(a.watchedAt));
  return `${header('Watch-Verlauf')}
    <section class="panel">
      <label>Titel suchen<input id="history-search" value="${esc(search)}" placeholder="Film, Serie oder Folge"></label>
      <label>Person<select id="history-viewer"><option value="">Alle Profile</option>${state.profiles.map((profile) => `<option value="${esc(profile.id)}" ${viewer === profile.id ? 'selected' : ''}>${esc(profile.name)}</option>`).join('')}</select></label>
      <label>Typ<select id="history-kind"><option value="all">Alle</option><option value="movie" ${kind === 'movie' ? 'selected' : ''}>Filme</option><option value="series" ${kind === 'series' ? 'selected' : ''}>Serien</option></select></label>
      <div class="row"><label>Von<input id="history-from" type="date" value="${esc(from)}"></label><label>Bis<input id="history-to" type="date" value="${esc(to)}"></label></div>
    </section>
    <h2>${events.length} ${events.length === 1 ? 'Eintrag' : 'Einträge'}</h2>
    ${events.length ? `<div class="panel">${events.map((event) => eventRow(event)).join('')}</div>` : '<div class="empty">Keine passenden Watch-Events.</div>'}`;
}
function seasonIsComplete(title, season) {
  if ((title.completedSeasonNumbers || []).includes(season.number)) return true;
  return season.episodes.length > 0 && season.episodes.every((episode) => hasEpisodeWatch(title.id, season.number, episode.number));
}
function renderStatus() {
  const category = new URLSearchParams(location.hash.split('?')[1] || '').get('list') || 'incomplete';
  const complete = [];
  const incomplete = [];
  for (const title of state.titles.filter((entry) => entry.kind === 'series')) {
    for (const season of title.seasons || []) (seasonIsComplete(title, season) ? complete : incomplete).push({ title, season });
  }
  const started = state.titles.filter((title) => title.kind === 'movie' && title.status === 'started');
  const abandoned = state.titles.filter((title) => title.status === 'abandoned');
  const sets = { complete, incomplete, started, abandoned };
  const items = sets[category] || incomplete;
  const names = { complete: 'Komplette Staffeln', incomplete: 'Nicht abgeschlossene Staffeln', started: 'Angefangene Filme', abandoned: 'Abgebrochene Titel' };
  return `${header('Statuslisten')}
    <div class="tabs">${Object.entries(names).map(([key, name]) => `<a class="${key === category ? 'active' : ''}" href="#/status?list=${key}">${esc(name)}</a>`).join('')}</div>
    <h2>${esc(names[category] || names.incomplete)} (${items.length})</h2>
    ${items.length ? `<ul class="list">${items.map((item) => {
      if (item.title) {
        const watched = item.season.episodes.filter((ep) => hasEpisodeWatch(item.title.id, item.season.number, ep.number)).length;
        const progress = item.season.episodeCountKnown === false
          ? `${watched}/${item.season.episodes.length} bekannte Folgen · Gesamtzahl unbekannt`
          : `${watched}/${item.season.episodes.length} Folgen`;
        return `<li><a class="list-link" href="#/title/${encodeURIComponent(item.title.id)}">${item.title.poster ? `<img class="thumb" src="${esc(item.title.poster)}" alt="">` : '<span class="thumb"></span>'}<span class="grow"><strong>${esc(displayTitle(item.title))} · Staffel ${esc(item.season.number)}</strong><span class="meta">${progress}</span></span></a></li>`;
      }
      return `<li><a class="list-link" href="#/title/${encodeURIComponent(item.id)}"><span class="grow"><strong>${esc(item.title)}</strong><span class="meta">${esc(statusLabel(item))}</span></span></a></li>`;
    }).join('')}</ul>` : '<div class="empty">Hier gibt es gerade nichts.</div>'}`;
}
function renderMore() {
  return `${header('Mehr')}
    <ul class="list">
      <li><a class="list-link" href="#/profiles"><span class="grow"><strong>Personen</strong><span class="meta">Profile und Bilder verwalten</span></span>›</a></li>
      <li><a class="list-link" href="#/providers"><span class="grow"><strong>Wo gesehen</strong><span class="meta">Dienste, Apps und Links</span></span>›</a></li>
      <li><a class="list-link" href="#/match"><span class="grow"><strong>Titel ohne IMDb-ID</strong><span class="meta">Bearbeiten, ergänzen oder löschen</span></span>›</a></li>
      <li><a class="list-link" href="#/import"><span class="grow"><strong>Import und Backup</strong><span class="meta">Daten exportieren oder einlesen</span></span>›</a></li>
      <li><a class="list-link" href="#/settings"><span class="grow"><strong>Einstellungen</strong><span class="meta">OMDb-API-Key, Datenschutz, Version</span></span>›</a></li>
    </ul>
    <section class="panel"><strong>Square Eyes</strong><div class="meta">Version ${esc(self.APP_VERSION)} · Daten werden lokal auf diesem Gerät gespeichert.</div><button data-action="show-splash">Titelscreen anzeigen</button></section>`;
}
function renderProfiles() {
  return `${header('Personen', '#/more')}<div class="section-head"><h2>Profile (${state.profiles.length})</h2><button data-action="add-profile">＋ Person</button></div>
    ${state.profiles.length ? `<ul class="list">${state.profiles.map((profile) => `<li><div class="row tight">${profile.image ? `<img class="avatar" src="${esc(profile.image)}" alt="">` : '<span class="avatar"></span>'}<div class="grow"><strong>${esc(profile.name)}</strong></div><button data-action="edit-profile" data-id="${esc(profile.id)}">Bearbeiten</button><button class="danger" data-action="delete-profile" data-id="${esc(profile.id)}">×</button></div></li>`).join('')}</ul>` : '<div class="empty">Füge Personen hinzu, um festzuhalten, wer mitgeschaut hat.</div>'}`;
}
function renderProviders() {
  return `${header('Wo gesehen', '#/more')}<div class="section-head"><h2>Dienste und Orte</h2><button data-action="add-provider">＋ Dienst</button></div>
    <p class="muted">Web-Links werden im Browser geöffnet. Ob ein Link eine installierte App öffnet, entscheidet das Gerät.</p>
    <ul class="list">${state.providers.map((provider) => `<li><div class="section-head"><div><strong>${esc(provider.name)}</strong><div class="meta">${esc(provider.webUrl || provider.appUrl || 'Kein Link hinterlegt')}</div></div><div><button data-action="edit-provider" data-id="${esc(provider.id)}">Bearbeiten</button><button class="danger" data-action="delete-provider" data-id="${esc(provider.id)}">×</button></div></div></li>`).join('') || '<li class="empty">Noch keine Dienste angelegt.</li>'}</ul>`;
}
function renderMatch() {
  const pending = state.titles.filter((title) => !normalizeImdbId(title.imdbId || title.imdbUrl));
  return `${header('Titel zuordnen', '#/more')}
    <div class="notice">Vorschläge werden über die OMDb-API gesucht. Ein Vorschlag verändert deinen Titel erst, wenn du ihn übernimmst.</div>
    ${pending.length ? `<ul class="list">${pending.map((title) => `<li><div class="match-entry-actions">
      <button class="list-link match-title" data-action="edit-title" data-id="${esc(title.id)}"><span class="grow"><strong>${esc(displayTitle(title))}</strong><span class="meta">${titleKind(title)}${title.year ? ` · ${esc(title.year)}` : ''} · IMDb-ID fehlt</span></span></button>
      <button data-action="find-match" data-id="${esc(title.id)}">Vorschläge</button>
      <button class="danger" data-action="delete-title" data-id="${esc(title.id)}" aria-label="${esc(displayTitle(title))} löschen">Löschen</button>
    </div><div id="matches-${esc(title.id)}"></div></li>`).join('')}</ul>` : '<div class="empty">Alle Titel haben bereits eine IMDb-ID.</div>'}`;
}
function renderSettings() {
  return `${header('Einstellungen', '#/more')}
    <section class="panel"><h2>Metadatensuche</h2>
      <p class="muted">Die Suche sendet nur den eingegebenen Titel oder die IMDb-ID an OMDb. Der API-Key wird lokal auf diesem Gerät gespeichert und nicht in die App eingebaut.</p>
      <label>OMDb API-Key<span class="password-field"><input id="omdb-key" type="password" value="${esc(state.settings.omdbKey || '')}" autocomplete="off" placeholder="Optionaler OMDb-Key"><button type="button" class="password-toggle" data-action="toggle-password" data-target="omdb-key" aria-label="API-Key anzeigen" aria-pressed="false">${eyeIcon()}</button></span></label>
      <button class="primary" data-action="save-settings">Einstellungen speichern</button>
    </section>
    <section class="panel"><h2>Datenschutz und Speicher</h2><p class="muted">Watch-Historie und Profile verlassen dieses Gerät nicht. Browserdaten können dennoch gelöscht werden. Exportiere regelmäßig ein Backup.</p><button data-action="request-storage">Persistenten Speicher anfragen</button><div id="storage-result" class="meta"></div></section>
    <section class="panel"><h2>Über Square Eyes</h2><p>Version ${esc(self.APP_VERSION)}</p><p class="muted">Vibe-Coded by Ralph Sluiters</p><button data-action="show-splash">Titelscreen anzeigen</button></section>`;
}
function eyeIcon(visible = false) {
  return visible
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.2A10.7 10.7 0 0112 5c5.5 0 9 5.5 9 7a8.8 8.8 0 01-2.1 3.2M6.2 6.2C3.9 7.8 3 10.3 3 12c0 1.5 3.5 7 9 7 1.1 0 2.1-.2 3-.6"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/></svg>';
}
function renderImport() {
  return `${header('Import und Backup', '#/more')}
    <section class="panel"><h2>Komplettes Backup</h2><p class="muted">JSON-Backup enthält Titel, deutsche Titel, Zusatzinfos, Wunschliste und Schnellnotiz, Watch-Events, Profile samt Bildern, Dienste und Einstellungen. Der OMDb-API-Key wird aus Sicherheitsgründen nicht exportiert.</p><div class="row"><button class="primary" data-action="export-backup">Backup exportieren</button><button data-action="import-backup">Backup importieren</button></div></section>
    <section class="panel"><h2>TV Time / Trakt</h2><p class="muted">Importiere TV-Time-CSV-Exporte (beide unterstützten Tracking-Formate), XML oder Trakt-JSON. Vor dem Ergänzen deiner Bibliothek und Watch-Historie wird eine Vorschau angezeigt.</p><button data-action="external-import">Exportdatei auswählen</button></section>
    <div class="notice">IMDb-/OMDb-Suche benötigt eine Internetverbindung. IMDb-Webseiten werden nicht ausgelesen.</div>`;
}

function currentProfileFields(selected = []) {
  if (!state.profiles.length) return '<p class="muted">Noch kein Personenprofil angelegt. Dieses Event wird ohne Profil gespeichert.</p>';
  return `<fieldset><legend>Wer hat mitgeschaut?</legend><div class="check-grid">${state.profiles.map((profile) => `<label><input type="checkbox" name="profileIds" value="${esc(profile.id)}" ${selected.includes(profile.id) ? 'checked' : ''}>${profile.image ? `<img class="avatar" src="${esc(profile.image)}" alt="">` : ''}${esc(profile.name)}</label>`).join('')}</div></fieldset>`;
}
async function recordWatch(title, seasonNumber = null, episodeNumber = null, oldEvent = null) {
  const body = `<label>Gesehen am<input name="watchedAt" type="datetime-local" value="${esc((oldEvent?.watchedAt || localDateTime()).slice(0, 16))}" required></label>
    ${currentProfileFields(oldEvent?.profileIds || [])}
    <label>Bewertung (optional)<select name="rating"><option value="">Keine Bewertung</option>${[1,2,3,4,5].map((n) => `<option value="${n}" ${oldEvent?.rating === n ? 'selected' : ''}>${n} von 5 Sternen</option>`).join('')}</select></label>`;
  const form = await setDialog(oldEvent ? 'Watch-Event bearbeiten' : `Als geschaut markieren · ${displayTitle(title)}`, body, oldEvent ? 'Änderungen speichern' : 'Speichern');
  if (!form) return null;
  const profileIds = form.getAll('profileIds').map(String);
  const watchedAt = new Date(String(form.get('watchedAt'))).toISOString();
  const rating = form.get('rating') ? Number(form.get('rating')) : null;
  if (oldEvent) Object.assign(oldEvent, { watchedAt, profileIds, rating });
  else state.watchEvents.push({ id: uid(), titleId: title.id, seasonNumber, episodeNumber, watchedAt, profileIds, rating });
  await saveState();
  render();
  return true;
}
function seasonTemplate(number, episodeCount = 0) {
  return {
    number,
    episodeCountKnown: episodeCount > 0,
    episodes: Array.from({ length: episodeCount }, (_, index) => ({ number: index + 1, title: '' })),
  };
}
async function loadSeriesEpisodes(title, requestedSeasons = title.totalSeasons || 0) {
  const existingMax = Math.max(0, ...(title.seasons || []).map((season) => season.number));
  const seasonLimit = Math.min(50, Math.max(Number(requestedSeasons) || 0, existingMax));
  const result = { loaded: 0, failed: 0, capped: Math.max(Number(requestedSeasons) || 0, existingMax) > seasonLimit };
  title.totalSeasons = Number(requestedSeasons) || existingMax;
  title.seasons ||= [];
  for (let number = 1; number <= seasonLimit; number++) {
    if (!title.seasons.some((season) => season.number === number)) title.seasons.push(seasonTemplate(number));
  }
  const queue = Array.from({ length: seasonLimit }, (_, index) => index + 1);
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const number = queue.shift();
      try {
        const seasonData = await omdbRequest({ i: title.imdbId, Season: String(number) });
        const season = title.seasons.find((entry) => entry.number === number);
        for (const remoteEpisode of seasonData.Episodes || []) {
          const episodeNumber = Number(remoteEpisode.Episode);
          if (!Number.isInteger(episodeNumber) || episodeNumber < 1) continue;
          let episode = season.episodes.find((entry) => entry.number === episodeNumber);
          if (!episode) {
            episode = { number: episodeNumber, title: '' };
            season.episodes.push(episode);
            title.completedSeasonNumbers = (title.completedSeasonNumbers || []).filter((entry) => entry !== season.number);
          }
          if (!episode.title && remoteEpisode.Title && remoteEpisode.Title !== 'N/A') episode.title = remoteEpisode.Title;
          if (!episode.imdbRating && remoteEpisode.imdbRating && remoteEpisode.imdbRating !== 'N/A') episode.imdbRating = remoteEpisode.imdbRating;
        }
        season.episodeCountKnown = true;
        season.episodes.sort((a, b) => a.number - b.number);
        result.loaded++;
      } catch (error) {
        if (error.code === 'invalid-key') throw error;
        result.failed++;
      }
    }
  });
  await Promise.all(workers);
  title.seasons.sort((a, b) => a.number - b.number);
  return result;
}
async function addTitleForm(preset = {}, fromMetadata = false) {
  const body = `<label>Titel<input name="title" value="${esc(preset.title || '')}" required></label>
    <label>Typ<select name="kind"><option value="movie" ${preset.kind === 'series' ? '' : 'selected'}>Film</option><option value="series" ${preset.kind === 'series' ? 'selected' : ''}>Serie</option></select></label>
    <label>Deutscher Titel (optional)<input name="germanTitle" value="${esc(preset.germanTitle || '')}"></label>
    <div class="row"><label>Jahr<input name="year" type="number" min="1888" max="2200" value="${esc(preset.year || '')}"></label><label>IMDb-ID oder URL<input name="imdbId" value="${esc(preset.imdbId || '')}" placeholder="tt1234567 oder IMDb-Link"></label></div>
    <label>Poster-URL<input name="poster" type="url" value="${esc(preset.poster || '')}" placeholder="https://…"></label>
    <label>IMDb-Bewertung<input name="imdbRating" value="${esc(preset.imdbRating || '')}" placeholder="z. B. 8.2"></label>
    <label>Beschreibung<textarea name="plot">${esc(preset.plot || '')}</textarea></label>
    <fieldset class="series-fields" ${preset.kind === 'series' ? '' : 'hidden'}><legend>Staffeln und Folgen (optional)</legend>
      <div class="season-counts">${seasonCountInputs(preset)}</div>
      <button type="button" data-action="add-season-count">＋ Staffel hinzufügen</button>
      <p class="muted">Trage für jede bekannte Staffel die Folgenzahl ein. Staffeln mit unbekannter Folgenzahl leer lassen.</p>
    </fieldset>
    <label>Wo gesehen<select name="providerId"><option value="">Noch nicht ausgewählt</option>${state.providers.map((provider) => `<option value="${esc(provider.id)}">${esc(provider.name)}</option>`).join('')}</select></label>`;
  const form = await setDialog(preset.imdbId ? 'Titel übernehmen' : 'Titel anlegen', body, 'Titel speichern');
  if (!form) return null;
  const title = {
    id: uid(), kind: String(form.get('kind')), title: String(form.get('title')).trim(),
    originalTitle: String(preset.originalTitle || '').trim(), germanTitle: String(form.get('germanTitle') || '').trim(),
    notes: String(preset.notes || '').trim(), year: Number(form.get('year')) || null,
    imdbId: normalizeImdbId(form.get('imdbId')), imdbUrl: '',
    poster: String(form.get('poster') || '').trim(),
    totalSeasons: Number(preset.totalSeasons) || 0,
    imdbRating: String(form.get('imdbRating') || '').trim(), plot: String(form.get('plot') || '').trim(),
    providerId: String(form.get('providerId') || ''), status: 'active', localOverrides: [],
    addedAt: new Date().toISOString(), seasons: [], completedSeasonNumbers: [], rejectedMatches: [],
  };
  const imdbInput = String(form.get('imdbId') || '').trim();
  if (imdbInput && !title.imdbId) { toast('Bitte eine IMDb-ID (tt1234567) oder eine gültige IMDb-Titelseite eintragen.'); return null; }
  if (title.imdbId) title.imdbUrl = `https://www.imdb.com/title/${title.imdbId}/`;
  const metadataFields = ['title', 'originalTitle', 'year', 'poster', 'imdbRating', 'plot'];
  title.localOverrides = metadataFields.filter((key) => {
    const value = title[key];
    if (!fromMetadata) return value != null && value !== '';
    return String(value ?? '') !== String(preset[key] ?? '');
  });
  if (title.kind === 'series') {
    const seasonNumbers = form.getAll('seasonNumber').map((value) => Number(value));
    const episodeCounts = form.getAll('episodeCount').map((value) => Number(value) || 0);
    const seenSeasons = new Set();
    title.seasons = seasonNumbers
      .map((number, index) => ({ number, count: episodeCounts[index] || 0 }))
      .filter(({ number }) => Number.isInteger(number) && number >= 0 && !seenSeasons.has(number) && seenSeasons.add(number))
      .map(({ number, count }) => seasonTemplate(number, Math.min(100, Math.max(0, count))));
  }
  state.titles.push(title);
  await saveState();
  location.hash = `#/title/${encodeURIComponent(title.id)}`;
  toast('Titel gespeichert.');
  return title;
}
function seasonCountInputs(preset = {}) {
  const seasons = preset.seasons?.length
    ? preset.seasons.map((season) => ({ number: season.number, count: season.episodes?.length || 0 }))
    : Array.from({ length: Math.min(50, Number(preset.totalSeasons) || 1) }, (_, index) => ({
      number: index + 1,
      count: preset.episodeCounts?.[index] ?? 0,
    }));
  return seasons.map(({ number, count }) => `<div class="season-count-row"><label>Staffel<input name="seasonNumber" type="number" min="0" value="${esc(number)}" required></label><label>Folgen<input name="episodeCount" type="number" min="0" max="100" value="${esc(count || '')}" placeholder="Unbekannt"></label><button type="button" class="icon" data-action="remove-season-count" aria-label="Staffel entfernen">×</button></div>`).join('');
}
async function addWishForm(preset = {}) {
  const body = `<label>Titel<input name="title" value="${esc(preset.title || '')}" required></label>
    <label>Typ<select name="kind"><option value="movie" ${preset.kind === 'series' ? '' : 'selected'}>Film</option><option value="series" ${preset.kind === 'series' ? 'selected' : ''}>Serie</option></select></label>
    <label>Deutscher Titel (optional)<input name="germanTitle" value="${esc(preset.germanTitle || '')}"></label>
    <div class="row"><label>Jahr<input name="year" type="number" min="1888" max="2200" value="${esc(preset.year || '')}"></label><label>IMDb-ID oder URL<input name="imdbId" value="${esc(preset.imdbId || '')}" placeholder="tt1234567 oder IMDb-Link"></label></div>
    <label>Poster-URL<input name="poster" type="url" value="${esc(preset.poster || '')}" placeholder="https://…"></label>`;
  const form = await setDialog('Zur Wunschliste hinzufügen', body, 'Wunsch speichern');
  if (!form) return;
  const item = {
    id: uid(), title: String(form.get('title')).trim(), kind: String(form.get('kind')),
    originalTitle: String(preset.originalTitle || '').trim(), germanTitle: String(form.get('germanTitle') || '').trim(),
    notes: String(preset.notes || '').trim(), year: Number(form.get('year')) || null,
    imdbId: normalizeImdbId(form.get('imdbId')), poster: String(form.get('poster') || '').trim(),
    addedAt: new Date().toISOString(),
  };
  const imdbInput = String(form.get('imdbId') || '').trim();
  if (imdbInput && !item.imdbId) { toast('Bitte eine IMDb-ID (tt1234567) oder eine gültige IMDb-Titelseite eintragen.'); return; }
  const duplicate = state.wishlist.find((entry) => item.imdbId ? entry.imdbId === item.imdbId : entry.kind === item.kind && entry.title.toLowerCase() === item.title.toLowerCase() && entry.year === item.year);
  if (duplicate) { toast('Dieser Titel steht bereits auf deiner Wunschliste.'); return; }
  state.wishlist.push(item);
  await saveState();
  if (getRoute().page === 'wishlist') render();
  else location.hash = '#/wishlist';
  toast('Zur Wunschliste hinzugefügt.');
}
async function editWishDetails(id) {
  const item = state.wishlist.find((entry) => entry.id === id);
  if (!item) return;
  const body = `<p class="muted">${esc(item.kind === 'series' ? 'Serie' : 'Film')}${item.year ? ` · ${esc(item.year)}` : ''}</p>
    <label>Weitere Infos<textarea id="wish-notes" name="notes" placeholder="Notizen oder weitere Informationen">${esc(item.notes || '')}</textarea></label>
    <div class="wish-dialog-actions"><button type="button" class="primary" data-action="wish-to-library" data-id="${esc(id)}">In Bibliothek</button><button type="button" class="danger" data-action="remove-wish" data-id="${esc(id)}">Von Wunschliste entfernen</button></div>`;
  const form = await setDialog(displayTitle(item), body, 'Infos speichern');
  if (!form) return;
  item.notes = String(form.get('notes') || '').trim();
  await saveState();
  render();
  toast('Wunsch aktualisiert.');
}
async function editWishlistInbox() {
  const form = await setDialog(
    'Wunschlisten-Schnellnotiz',
    `<p>Notiere mehrere Film- oder Serienideen einfach als Freitext. Es werden keine einzelnen Titel angelegt.</p>
      <label>Ideen<textarea name="wishlistInbox" rows="10" placeholder="Filme oder Serien hier sammeln …">${esc(state.wishlistInbox)}</textarea></label>`,
    'Notiz speichern',
  );
  if (!form) return;
  state.wishlistInbox = String(form.get('wishlistInbox') || '');
  await saveState();
  render();
  toast('Schnellnotiz gespeichert.');
}
async function moveWishToLibrary(id) {
  const item = state.wishlist.find((entry) => entry.id === id);
  if (!item) return;
  let title = state.titles.find((entry) => item.imdbId
    ? entry.imdbId === item.imdbId
    : entry.kind === item.kind && entry.title.toLowerCase() === item.title.toLowerCase() && entry.year === item.year);
  if (!title) {
    title = {
      id: uid(), kind: item.kind, title: item.title, originalTitle: item.originalTitle || '',
      germanTitle: item.germanTitle || '', notes: item.notes || '',
      year: item.year || null, imdbId: item.imdbId || '', poster: item.poster || '',
      status: 'active', localOverrides: [], addedAt: new Date().toISOString(),
      seasons: [], completedSeasonNumbers: [], rejectedMatches: [],
    };
    if (item.kind === 'series' && Number(item.totalSeasons) > 0) {
      title.seasons = Array.from({ length: Math.min(100, Number(item.totalSeasons)) }, (_, index) => seasonTemplate(index + 1));
    }
    state.titles.push(title);
  } else {
    if (!title.germanTitle && item.germanTitle) title.germanTitle = item.germanTitle;
    if (!title.notes && item.notes) title.notes = item.notes;
  }
  state.wishlist = state.wishlist.filter((entry) => entry.id !== id);
  await saveState();
  location.hash = `#/title/${encodeURIComponent(title.id)}`;
  toast('In die Bibliothek übernommen.');
}
async function editTitle(title) {
  const body = `<label>Titel<input name="title" value="${esc(title.title)}" required></label>
    <label>Deutscher Titel (optional)<input name="germanTitle" value="${esc(title.germanTitle || '')}"></label>
    <div class="row"><label>Jahr<input name="year" type="number" value="${esc(title.year || '')}"></label>    <label>IMDb-ID oder URL<input name="imdbId" value="${esc(title.imdbId || '')}" placeholder="tt1234567 oder IMDb-Link"></label></div>
    <label>Poster-URL<input name="poster" value="${esc(title.poster || '')}"></label><label>IMDb-Bewertung<input name="imdbRating" value="${esc(title.imdbRating || '')}"></label>
    <label>IMDb-Stimmen<input name="imdbVotes" value="${esc(title.imdbVotes || '')}"></label><label>Beschreibung<textarea name="plot">${esc(title.plot || '')}</textarea></label>
    <label>Weitere Infos<textarea name="notes">${esc(title.notes || '')}</textarea></label>
    <label>Wo gesehen<select name="providerId"><option value="">Nicht ausgewählt</option>${state.providers.map((provider) => `<option value="${esc(provider.id)}" ${title.providerId === provider.id ? 'selected' : ''}>${esc(provider.name)}</option>`).join('')}</select></label>`;
  const form = await setDialog('Titel bearbeiten', body);
  if (!form) return;
  for (const key of ['title','germanTitle','notes','year','imdbId','poster','imdbRating','imdbVotes','plot']) {
    const value = key === 'imdbId'
      ? normalizeImdbId(form.get(key))
      : String(form.get(key) || '').trim();
    if (key === 'imdbId' && String(form.get(key) || '').trim() && !value) {
      toast('Bitte eine IMDb-ID (tt1234567) oder eine gültige IMDb-Titelseite eintragen.');
      return;
    }
    if (String(title[key] ?? '') !== value) {
      title[key] = key === 'year' ? Number(value) || null : value;
      title.localOverrides ||= [];
      if (!title.localOverrides.includes(key)) title.localOverrides.push(key);
    }
  }
  title.providerId = String(form.get('providerId') || '');
  await saveState();
  render();
  toast('Titel aktualisiert.');
}
async function searchOmdb(query, kind = '') {
  if (!state.settings.omdbKey?.trim()) {
    throw omdbError('OMDb-API-Key fehlt. Bitte hinterlege ihn in den Einstellungen.', 'invalid-key');
  }
  if (!navigator.onLine) throw new Error('Für die Metadatensuche wird eine Internetverbindung benötigt.');
  if (/^tt\d+$/i.test(query)) {
    const data = await omdbRequest({ i: query.toLowerCase(), plot: 'full' });
    const actualKind = data.Type === 'series' ? 'series' : 'movie';
    if (kind && actualKind !== kind) return [];
    return [{
      Title: data.Title, Year: data.Year, Type: actualKind, imdbID: data.imdbID,
      Poster: data.Poster,
    }];
  }
  const params = { s: query };
  if (kind) params.type = kind === 'series' ? 'series' : 'movie';
  const data = await omdbRequest(params, true);
  return data.Search || [];
}
async function omdbRequest(query, allowNoResults = false) {
  const key = state.settings.omdbKey?.trim();
  if (!key) throw omdbError('OMDb-API-Key fehlt. Bitte hinterlege ihn in den Einstellungen.', 'invalid-key');
  const params = new URLSearchParams({ ...query, apikey: key });
  let response;
  try {
    response = await fetch(`https://www.omdbapi.com/?${params}`);
  } catch (error) {
    throw omdbError(`OMDb ist nicht erreichbar: ${error.message}`, 'network');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    if (!response.ok) throw omdbError(`OMDb antwortet mit HTTP ${response.status}.`, 'network');
    throw omdbError('OMDb hat eine ungültige Antwort zurückgegeben.', 'network');
  }
  if (data.Response === 'False') {
    const message = data.Error || 'OMDb-Anfrage fehlgeschlagen.';
    if (/invalid api key|no api key|api key.*(invalid|not valid)/i.test(message)) {
      throw omdbError(`Der OMDb-API-Key wurde nicht erkannt: ${message}`, 'invalid-key');
    }
    if (/not found|incorrect imdb id/i.test(message)) {
      if (allowNoResults) return { Response: 'True', Search: [] };
      throw omdbError(message, 'not-found');
    }
    throw omdbError(message, /request limit/i.test(message) ? 'quota' : 'api');
  }
  if (!response.ok) throw omdbError(`OMDb antwortet mit HTTP ${response.status}.`, 'network');
  return data;
}
function omdbError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}
async function omdbDetails(candidate) {
  return omdbRequest({ i: candidate.imdbID, plot: 'full' });
}
function candidateToPreset(candidate, details = {}) {
  return {
    title: details.Title || candidate.Title,
    originalTitle: details.originalTitle && details.originalTitle !== 'N/A' ? details.originalTitle : '',
    kind: candidate.Type === 'series' ? 'series' : 'movie',
    year: Number((details.Year || candidate.Year || '').match(/\d{4}/)?.[0]) || null,
    imdbId: candidate.imdbID,
    poster: details.Poster && details.Poster !== 'N/A' ? details.Poster : candidate.Poster !== 'N/A' ? candidate.Poster : '',
    imdbRating: details.imdbRating && details.imdbRating !== 'N/A' ? details.imdbRating : '',
    imdbVotes: details.imdbVotes && details.imdbVotes !== 'N/A' ? details.imdbVotes : '',
    totalSeasons: Number(details.totalSeasons) || 0,
    plot: details.Plot && details.Plot !== 'N/A' ? details.Plot : '',
  };
}
async function metadataSearchDialog(destination = 'library') {
  searchDestination = destination;
  const body = `<label>Titel oder IMDb-ID suchen<input name="query" required placeholder="Titel oder IMDb-ID (tt1234567)"></label><label>Typ<select name="kind"><option value="">Alle</option><option value="movie">Film</option><option value="series">Serie</option></select></label><p class="muted">Die Suchanfrage wird an OMDb übertragen. Ein API-Key kann unter Einstellungen hinterlegt werden.</p>`;
  const form = await setDialog('IMDb / OMDb Suche', body, 'Suchen');
  if (!form) return;
  const query = String(form.get('query')).trim();
  const kind = String(form.get('kind'));
  searchContext = { query, kind };
  try {
    const results = await searchOmdb(query, kind);
    candidateMap = new Map(results.map((result) => [result.imdbID, result]));
    const choices = results.map((item, index) => {
      const existing = existingSeriesMatch(item);
      const duplicateInfo = existing
        ? `<span class="match-warning">Bereits in der Bibliothek: ${esc(displayTitle(existing.title))} · Übereinstimmung über ${existing.matchType}</span>`
        : '';
      return `<li><button class="list-link" data-action="choose-search-result" data-index="${index}">${item.Poster && item.Poster !== 'N/A' ? `<img class="thumb" src="${esc(item.Poster)}" alt="">` : '<span class="thumb"></span>'}<span class="grow"><strong>${esc(item.Title)}</strong><span class="meta">${esc(item.Year)} · ${esc(item.Type)} · ${esc(item.imdbID)}</span>${duplicateInfo}</span><span>＋</span></button></li>`;
    }).join('');
    modal.innerHTML = `<h2>Suchergebnisse</h2><ul class="list">${choices || `<li class="empty">Keine Treffer bei OMDb. Du kannst den Titel lokal anlegen.</li>`}</ul><div class="actions"><button data-modal-cancel>Schließen</button><button class="primary" data-action="manual-from-search">Manuell anlegen</button></div>`;
    modal.showModal();
  } catch (error) {
    if (error.code === 'invalid-key') {
      modal.close();
      location.hash = '#/settings';
      toast(`${error.message} Einstellungen wurden geöffnet.`);
      return;
    }
    candidateMap = new Map();
    modal.innerHTML = `<h2>OMDb-Suche fehlgeschlagen</h2><p class="notice">${esc(error.message)}</p><p>Du kannst den Titel trotzdem lokal anlegen.</p><div class="actions"><button data-modal-cancel>Schließen</button><button class="primary" data-action="manual-from-search">Manuell anlegen</button></div>`;
    modal.showModal();
  }
}
async function refreshTitleMetadata(title) {
  if (!title?.imdbId || !/^tt\d+$/.test(title.imdbId)) {
    toast('Bitte zuerst eine gültige IMDb-ID beim Titel eintragen.');
    return;
  }
  try {
    const details = await omdbDetails({ imdbID: title.imdbId });
    const remoteKind = details.Type === 'series' ? 'series' : 'movie';
    if (remoteKind !== title.kind) {
      toast(`Die IMDb-ID gehört zu ${remoteKind === 'series' ? 'einer Serie' : 'einem Film'} und passt nicht zum gespeicherten Titel.`);
      return;
    }
    const overrides = title.localOverrides || [];
    const values = {
      title: details.Title,
      year: Number(String(details.Year || '').match(/\d{4}/)?.[0]) || null,
      poster: details.Poster,
      imdbRating: details.imdbRating,
      imdbVotes: details.imdbVotes,
      plot: details.Plot,
    };
    for (const [field, value] of Object.entries(values)) {
      if (overrides.includes(field) || value == null || value === '' || value === 'N/A') continue;
      title[field] = field === 'year' ? value : String(value);
    }
    title.imdbUrl = `https://www.imdb.com/title/${title.imdbId}/`;
    if (title.kind === 'series') {
      const requestedSeasons = Number(details.totalSeasons) || 0;
      const result = await loadSeriesEpisodes(title, requestedSeasons);
      if (result.failed || result.capped) {
        toast(`Metadaten geladen; Staffeldaten teilweise unvollständig (${result.failed} Fehler${result.capped ? ', Anzeige auf 50 Staffeln begrenzt' : ''}).`);
      } else {
        toast('Metadaten wurden geladen.');
      }
    }
    await saveState();
    render();
    if (title.kind !== 'series') toast('Metadaten wurden geladen.');
  } catch (error) {
    if (error.code === 'invalid-key') {
      location.hash = '#/settings';
      toast(`${error.message} Einstellungen wurden geöffnet.`);
    } else {
      toast(`Metadaten konnten nicht geladen werden: ${error.message}`);
    }
  }
}
async function addSearchResult(index, targetTitle = null) {
  const result = [...candidateMap.values()][Number(index)];
  if (!result) return;
  try {
    const details = await omdbDetails(result);
    const preset = candidateToPreset(result, details);
    if (!targetTitle && searchDestination === 'wishlist') {
      const item = {
        id: uid(), title: preset.title, originalTitle: preset.originalTitle || '',
        germanTitle: '', notes: '', kind: preset.kind, year: preset.year, imdbId: preset.imdbId,
        poster: preset.poster, totalSeasons: preset.totalSeasons || 0, addedAt: new Date().toISOString(),
      };
      const duplicate = state.wishlist.find((entry) => entry.imdbId === item.imdbId);
      if (duplicate) { modal.close(); toast('Dieser Titel steht bereits auf deiner Wunschliste.'); return; }
      state.wishlist.push(item);
      await saveState();
      modal.close();
      if (getRoute().page === 'wishlist') render();
      else location.hash = '#/wishlist';
      toast('Zur Wunschliste hinzugefügt.');
      return;
    }
    if (targetTitle) {
      if (targetTitle.rejectedMatches?.includes(preset.imdbId)) {
        if (!await confirmAction('Diesen Kandidaten hast du bereits abgelehnt. Trotzdem übernehmen?')) return;
      }
      const overridden = targetTitle.localOverrides || [];
      for (const key of ['title','originalTitle','year','poster','imdbRating','imdbVotes','plot']) {
        if (!overridden.includes(key) && preset[key]) targetTitle[key] = preset[key];
      }
      targetTitle.imdbId = preset.imdbId;
      targetTitle.imdbUrl = `https://www.imdb.com/title/${preset.imdbId}/`;
      targetTitle.kind = preset.kind;
      if (targetTitle.kind === 'series' && !targetTitle.seasons?.length && Number(details.totalSeasons) > 0) {
        targetTitle.seasons = Array.from({ length: Math.min(100, Number(details.totalSeasons)) }, (_, i) => seasonTemplate(i + 1));
      }
      await saveState();
      modal.close();
      render();
      toast('IMDb/OMDb-Titel wurde zugeordnet.');
    } else {
      const added = await addTitleForm(preset, true);
      if (added) {
        added.imdbUrl = `https://www.imdb.com/title/${preset.imdbId}/`;
        let seasonResult = null;
        if (added.kind === 'series' && added.imdbId) {
          toast('Staffeln und Folgen werden von OMDb geladen …');
          seasonResult = await loadSeriesEpisodes(added, preset.totalSeasons);
        }
        await saveState();
        render();
        if (seasonResult) {
          toast(seasonResult.failed || seasonResult.capped
            ? `Serie hinzugefügt. Staffeldaten teilweise unvollständig (${seasonResult.failed} Fehler${seasonResult.capped ? ', Anzeige auf 50 Staffeln begrenzt' : ''}).`
            : 'Serie mit Staffeln und Folgen hinzugefügt.');
        }
      }
      modal.close();
    }
  } catch (error) { toast(error.message); }
}
async function findMatches(title, includeRejected = false) {
  if (!title) return;
  const container = $(`#matches-${CSS.escape(title.id)}`);
  const imdbSearchLink = `<a class="list-link" href="https://www.imdb.com/de/find/?q=${encodeURIComponent(title.title)}" target="_blank" rel="noopener noreferrer">IMDb-Suche für „${esc(title.title)}“ öffnen ↗</a>`;
  if (container) container.innerHTML = '<p class="muted">Suche läuft…</p>';
  try {
    const candidates = await searchOmdb(title.title, title.kind);
    const acceptable = includeRejected ? candidates : candidates.filter((candidate) => !(title.rejectedMatches || []).includes(candidate.imdbID));
    if (!container) return;
    if (!acceptable.length) { container.innerHTML = `${imdbSearchLink}<p class="muted">Keine neuen OMDb-Vorschläge. Abgelehnte Vorschläge sind ausgeblendet.</p>`; return; }
    const indexes = new Map();
    acceptable.forEach((candidate) => { const index = candidateMap.size; candidateMap.set(candidate.imdbID, candidate); indexes.set(candidate.imdbID, index); });
    container.innerHTML = `${acceptable.map((candidate) => `<div class="panel"><strong>${esc(candidate.Title)}</strong><div class="meta">${esc(candidate.Year)} · ${esc(candidate.Type)} · ${esc(candidate.imdbID)}</div>
      <div class="row"><button class="primary" data-action="accept-match" data-id="${esc(title.id)}" data-index="${indexes.get(candidate.imdbID)}">Übernehmen</button><button data-action="reject-match" data-id="${esc(title.id)}" data-imdb="${esc(candidate.imdbID)}">Ablehnen</button></div></div>`).join('')}
      ${(title.rejectedMatches || []).length && !includeRejected ? `<button data-action="find-match-all" data-id="${esc(title.id)}">Abgelehnte Vorschläge erneut anzeigen</button>` : ''}
      ${imdbSearchLink}`;
  } catch (error) { if (container) container.innerHTML = `<p class="muted">${esc(error.message)}</p>${imdbSearchLink}`; }
}
function safeUrl(value) {
  if (!value) return '';
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
}
async function resizeImage(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Bitte eine Bilddatei auswählen.');
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 512 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}
async function profileForm(profile = null) {
  const body = `<label>Name<input name="name" required value="${esc(profile?.name || '')}"></label><label>Bild (optional)<input name="image" type="file" accept="image/*"></label>${profile?.image ? `<img class="avatar" src="${esc(profile.image)}" alt="Aktuelles Profilbild">` : ''}`;
  const form = await setDialog(profile ? 'Person bearbeiten' : 'Person hinzufügen', body);
  if (!form) return;
  let image = profile?.image || '';
  const file = form.get('image');
  if (file?.size) {
    try { image = await resizeImage(file); } catch (error) { toast(error.message); return; }
  }
  if (profile) Object.assign(profile, { name: String(form.get('name')).trim(), image });
  else state.profiles.push({ id: uid(), name: String(form.get('name')).trim(), image });
  await saveState(); render();
}
async function providerForm(provider = null) {
  const body = `<label>Name<input name="name" required value="${esc(provider?.name || '')}"></label>
    <label>App-/Universal-Link<input name="appUrl" type="url" value="${esc(provider?.appUrl || '')}" placeholder="https://…"></label>
    <label>Web-Fallback<input name="webUrl" type="url" value="${esc(provider?.webUrl || '')}" placeholder="https://…"></label>
    <p class="muted">Aus Sicherheitsgründen werden nur HTTP(S)-Links gespeichert. Apps lassen sich nicht auf jedem Gerät zuverlässig direkt starten.</p>`;
  const form = await setDialog(provider ? 'Dienst bearbeiten' : 'Dienst hinzufügen', body);
  if (!form) return;
  const name = String(form.get('name')).trim();
  const appUrl = safeUrl(String(form.get('appUrl') || '').trim());
  const webUrl = safeUrl(String(form.get('webUrl') || '').trim());
  if (provider) Object.assign(provider, { name, appUrl, webUrl });
  else state.providers.push({ id: uid(), name, appUrl, webUrl });
  await saveState(); render();
}
async function addSeason(title) {
  const form = await setDialog('Staffel hinzufügen', '<label>Staffelnummer<input name="number" type="number" min="0" required></label><label>Bekannte Anzahl Folgen (optional)<input name="count" type="number" min="0" value="0"></label>');
  if (!form) return;
  const number = Number(form.get('number'));
  if (title.seasons.some((season) => season.number === number)) { toast('Diese Staffel existiert bereits.'); return; }
  title.seasons.push(seasonTemplate(number, Math.min(100, Number(form.get('count')) || 0)));
  title.seasons.sort((a, b) => a.number - b.number);
  await saveState(); render();
}
async function addEpisode(title, seasonNumber) {
  const season = title.seasons.find((entry) => entry.number === Number(seasonNumber));
  const next = Math.max(0, ...season.episodes.map((entry) => entry.number)) + 1;
  const form = await setDialog('Folge hinzufügen', `<label>Folgenummer<input name="number" type="number" min="1" value="${next}" required></label><label>Folgentitel<input name="title"></label><label>IMDb-Bewertung<input name="imdbRating" type="number" step="0.1" min="0" max="10"></label>`);
  if (!form) return;
  const number = Number(form.get('number'));
  if (season.episodes.some((episode) => episode.number === number)) { toast('Diese Folge existiert bereits.'); return; }
  season.episodes.push({ number, title: String(form.get('title') || '').trim(), imdbRating: Number(form.get('imdbRating')) || null });
  title.completedSeasonNumbers = (title.completedSeasonNumbers || []).filter((entry) => entry !== season.number);
  season.episodes.sort((a, b) => a.number - b.number);
  await saveState(); render();
}
async function markSeason(title, seasonNumber) {
  const season = title.seasons.find((entry) => entry.number === Number(seasonNumber));
  if (!season.episodes.length) return confirmSeason(title, season);
  const pending = season.episodes.filter((episode) => !hasEpisodeWatch(title.id, season.number, episode.number));
  if (!pending.length) {
    if (!await confirmAction('Alle bekannten Folgen dieser Staffel wurden bereits gesehen. Eine erneute Markierung zeichnet eine Wiederholung für jede Folge auf.', 'Wiederholung speichern')) return;
    pending.push(...season.episodes);
  }
  const body = `<p>${pending.length} Folge(n) aus Staffel ${season.number} werden eingetragen.</p>
    <label>Gesehen am<input name="watchedAt" type="datetime-local" value="${localDateTime()}" required></label>${currentProfileFields()}`;
  const form = await setDialog(`Staffel ${season.number} abhaken`, body, 'Alle abhaken');
  if (!form) return;
  const watchedAt = new Date(String(form.get('watchedAt'))).toISOString();
  const profileIds = form.getAll('profileIds').map(String);
  for (const episode of pending) state.watchEvents.push({ id: uid(), titleId: title.id, seasonNumber: season.number, episodeNumber: episode.number, watchedAt, profileIds, rating: null });
  if (!season.episodes.length) title.completedSeasonNumbers.push(season.number);
  await saveState(); render(); toast(`${pending.length} Folge(n) eingetragen.`);
}
async function confirmSeason(title, season) {
  if (!await confirmAction('Für diese Staffel sind keine Episoden angelegt. Sie wird als vollständig markiert; du kannst später Folgen ergänzen.')) return;
  title.completedSeasonNumbers ||= [];
  if (!title.completedSeasonNumbers.includes(season.number)) title.completedSeasonNumbers.push(season.number);
  await saveState(); render();
}
function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.hidden = true;
    document.body.append(input);
    input.onchange = () => { const file = input.files?.[0] || null; input.remove(); resolve(file); };
    input.click();
  });
}
function downloadJson(filename, object) {
  const blob = new Blob([JSON.stringify(object, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast('Backup wird heruntergeladen.');
}
function createBackup() {
  const safeSettings = { ...state.settings };
  delete safeSettings.omdbKey;
  return { type: 'square-eyes-backup', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), ...state, schemaVersion: 2, settings: safeSettings };
}
const BACKUP_MIGRATIONS = {
  1: (backup) => ({
    ...backup,
    version: 2,
    schemaVersion: 2,
    wishlist: Array.isArray(backup.wishlist) ? backup.wishlist : [],
  }),
  2: (backup) => ({
    ...backup,
    version: 3,
    titles: Array.isArray(backup.titles) ? backup.titles.map((title) => title && typeof title === 'object'
      ? { ...title, germanTitle: title.germanTitle || '', notes: title.notes || '' }
      : title) : backup.titles,
    wishlist: Array.isArray(backup.wishlist) ? backup.wishlist.map((item) => item && typeof item === 'object'
      ? { ...item, germanTitle: item.germanTitle || '', notes: item.notes || '' }
      : item) : backup.wishlist,
  }),
  3: (backup) => ({
    ...backup,
    version: 4,
    wishlistInbox: typeof backup.wishlistInbox === 'string' ? backup.wishlistInbox : '',
  }),
};
function migrateBackup(backup) {
  if (!backup || backup.type !== 'square-eyes-backup' || !Number.isInteger(backup.version) || backup.version < 1) {
    throw new Error('Das ist kein gültiges Square-Eyes-Backup mit Formatversion.');
  }
  if (backup.version > BACKUP_VERSION) throw new Error(`Backup-Version ${backup.version} ist neuer als diese App (unterstützt bis ${BACKUP_VERSION}). Aktualisiere die App.`);
  let current = backup;
  while (current.version < BACKUP_VERSION) {
    const migration = BACKUP_MIGRATIONS[current.version];
    if (!migration) throw new Error(`Für Backup-Version ${current.version} gibt es keinen sicheren Migrationsschritt.`);
    current = migration(current);
  }
  return current;
}
function validateBackup(value) {
  value = migrateBackup(value);
  if (value.version !== BACKUP_VERSION) throw new Error(`Backup-Version ${value.version} wird nicht unterstützt.`);
  if (typeof value.wishlistInbox !== 'string') throw new Error('Das Backup-Feld für die Wunschlisten-Schnellnotiz fehlt oder ist ungültig.');
  for (const key of ['profiles', 'providers', 'titles', 'wishlist', 'watchEvents']) if (!Array.isArray(value[key])) throw new Error(`Backup-Feld "${key}" fehlt oder ist ungültig.`);
  const titleIds = new Set(value.titles.map((title) => title.id));
  const profileIds = new Set(value.profiles.map((profile) => profile.id));
  const providerIds = new Set(value.providers.map((provider) => provider.id));
  const wishlistIds = new Set(value.wishlist.map((item) => item.id));
  if (titleIds.size !== value.titles.length || profileIds.size !== value.profiles.length || providerIds.size !== value.providers.length || wishlistIds.size !== value.wishlist.length) throw new Error('Das Backup enthält doppelte Datensatz-IDs.');
  if (value.profiles.some((profile) => !profile.id || !profile.name) || value.providers.some((provider) => !provider.id || !provider.name)) throw new Error('Ein Profil oder Dienst im Backup ist unvollständig.');
  if (value.wishlist.some((item) =>
    !item.id || !item.title || !['movie', 'series'].includes(item.kind) ||
    (item.imdbId && !/^tt\d+$/.test(item.imdbId)) ||
    (item.germanTitle != null && typeof item.germanTitle !== 'string') ||
    (item.notes != null && typeof item.notes !== 'string') ||
    (item.year != null && (!Number.isInteger(item.year) || item.year < 1888 || item.year > 2200))
  )) throw new Error('Ein Eintrag auf der Wunschliste ist unvollständig oder ungültig.');
  for (const title of value.titles) {
    if (!title.id || !title.title || !['movie', 'series'].includes(title.kind)) throw new Error('Ein Titel im Backup ist unvollständig.');
    if ((title.germanTitle != null && typeof title.germanTitle !== 'string') || (title.notes != null && typeof title.notes !== 'string')) throw new Error(`Ungültiger deutscher Titel oder Zusatztext bei "${title.title}".`);
    if (!Array.isArray(title.seasons || []) || title.providerId && !providerIds.has(title.providerId)) throw new Error(`Ungültige Staffeln oder Dienstzuordnung bei "${title.title}".`);
    for (const season of title.seasons || []) {
      if (!Number.isInteger(season.number) || !Array.isArray(season.episodes)) throw new Error(`Ungültige Staffel bei "${title.title}".`);
      if (season.episodes.some((episode) => !Number.isInteger(episode.number) || episode.number < 1)) throw new Error(`Ungültige Folge bei "${title.title}".`);
    }
  }
  for (const event of value.watchEvents) {
    if (!titleIds.has(event.titleId) || !event.id || !Number.isFinite(Date.parse(event.watchedAt))) throw new Error('Ein Watch-Event verweist auf einen ungültigen Titel oder ein ungültiges Datum.');
    if (!Array.isArray(event.profileIds || []) || (event.rating != null && (!Number.isInteger(event.rating) || event.rating < 1 || event.rating > 5)) || (event.profileIds || []).some((id) => !profileIds.has(id))) throw new Error('Ungültige Bewertung oder ungültiges Profil in einem Watch-Event.');
    if ((event.seasonNumber == null) !== (event.episodeNumber == null)) throw new Error('Ein Watch-Event hat eine unvollständige Episodenreferenz.');
  }
  return value;
}
function parseTraktJson(value) {
  const items = Array.isArray(value) ? value : Array.isArray(value?.history) ? value.history : Array.isArray(value?.items) ? value.items : null;
  if (!items) throw new Error('Unbekanntes JSON-Exportformat. Erwartet wird eine Trakt-History-Liste oder ein Square-Eyes-Backup.');
  const records = [];
  for (const item of items) {
    const date = item.watched_at || item.watchedAt || item.date || new Date().toISOString();
    const media = item.movie || item.show || item.series || item.episode || item;
    const parent = item.show || item.series || null;
    const titleName = media.title || item.title;
    if (!titleName) continue;
    const isEpisode = !!item.episode || !!media.season || !!item.season;
    const kind = isEpisode || parent ? 'series' : (media.type === 'show' ? 'series' : 'movie');
    const metadata = media.ids || item.ids || {};
    const title = { title: parent?.title || titleName, kind, year: Number(media.year || parent?.year || item.year) || null, imdbId: metadata.imdb || '', poster: '', status: 'active', seasons: [] };
    records.push({ title, watchedAt: date, seasonNumber: isEpisode ? Number(item.episode?.season ?? item.season ?? media.season) || 1 : null, episodeNumber: isEpisode ? Number(item.episode?.number ?? item.number ?? media.number) || 1 : null });
  }
  return records;
}
function parseGenericXml(xmlText) {
  const documentXml = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (documentXml.querySelector('parsererror')) throw new Error('Die XML-Datei ist ungültig.');
  const candidates = [...documentXml.querySelectorAll('movie, film, show, series, episode, item, entry')];
  if (!candidates.length) throw new Error('Keine unterstützten Titel-/Episoden-Elemente im XML gefunden.');
  const records = [];
  for (const node of candidates) {
    const read = (names) => {
      for (const name of names) {
        const child = node.querySelector(name);
        if (child?.textContent?.trim()) return child.textContent.trim();
        const attr = node.getAttribute(name);
        if (attr) return attr;
      }
      return '';
    };
    const title = read(['title', 'name', 'show_title', 'series_title']);
    if (!title) continue;
    const type = node.tagName.toLowerCase();
    const season = Number(read(['season', 'season_number'])) || null;
    const episode = Number(read(['episode', 'episode_number'])) || null;
    const isSeries = ['show', 'series', 'episode'].includes(type) || !!season;
    records.push({
      title: { title: read(['show_title', 'series_title']) || title, kind: isSeries ? 'series' : 'movie', year: Number(read(['year'])) || null, status: 'active', imdbId: read(['imdb_id', 'imdbid']), poster: '', seasons: [] },
      watchedAt: read(['watched_at', 'watchedAt', 'date', 'last_watched']) || new Date().toISOString(),
      seasonNumber: isSeries ? season : null, episodeNumber: isSeries ? episode : null,
    });
  }
  if (!records.length) throw new Error('Keine lesbaren Titel im XML gefunden.');
  return records;
}
function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(field);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('Die CSV-Datei enthält ein nicht geschlossenes Anführungszeichen.');
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}
function parseTvTimeDate(value, rowNumber) {
  const text = String(value || '').trim();
  if (!text) throw new Error(`TV-Time-CSV-Zeile ${rowNumber}: Watch-Datum fehlt.`);
  if (/^\d{9,19}$/.test(text)) {
    let milliseconds = Number(text);
    if (text.length <= 10) milliseconds *= 1000;
    else if (text.length > 13) milliseconds /= 10 ** (text.length - 13);
    const date = new Date(milliseconds);
    if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  const localDate = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (localDate) {
    const [, year, month, day, hour, minute, second, fraction = '0'] = localDate;
    const date = new Date(
      Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute),
      Number(second), Number((fraction + '00').slice(0, 3)),
    );
    if (date.getFullYear() === Number(year) && date.getMonth() === Number(month) - 1 && date.getDate() === Number(day)) {
      return date.toISOString();
    }
  }
  const date = new Date(text);
  if (Number.isFinite(date.getTime())) return date.toISOString();
  throw new Error(`TV-Time-CSV-Zeile ${rowNumber}: Watch-Datum "${text}" ist ungültig.`);
}
function parseTvTimeCsv(text) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''));
  if (rows.length < 2) throw new Error('Die CSV-Datei enthält keine Watch-Einträge.');
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const columns = new Map(headers.map((header, index) => [header, index]));
  const hasLegacyType = columns.has('type') && columns.has('entity_type');
  const hasV2Key = columns.has('key') && columns.has('series_name');
  if ((!hasLegacyType && !hasV2Key) || !columns.has('created_at') ||
      (!columns.has('movie_name') && !columns.has('series_name'))) {
    throw new Error('Unbekanntes TV-Time-CSV-Format. Erwartet werden die unterstützten tracking-prod-records-Exporte.');
  }
  const records = [];
  let ignoredRows = 0;
  for (let index = 1; index < rows.length; index++) {
    const values = rows[index];
    const read = (...names) => {
      for (const name of names) {
        const column = columns.get(name);
        if (column != null && values[column] != null && values[column].trim()) return values[column].trim();
      }
      return '';
    };
    const isWatch = hasLegacyType
      ? read('type').toLowerCase() === 'watch'
      : ['watch', 'rewatch'].includes(read('key').split('-', 1)[0].toLowerCase());
    if (!isWatch) {
      ignoredRows++;
      continue;
    }
    const entityType = read('entity_type').toLowerCase();
    const movieName = read('movie_name');
    const seriesName = read('series_name');
    const kind = entityType === 'movie' || movieName ? 'movie' : seriesName ? 'series' : '';
    const titleName = kind === 'movie' ? movieName : seriesName;
    if (!kind || !titleName) {
      ignoredRows++;
      continue;
    }
    let seasonNumber = null;
    let episodeNumber = null;
    if (kind === 'series') {
      const seasonValue = read('season_number', 's_no');
      const episodeValue = read('episode_number', 'ep_no');
      seasonNumber = seasonValue === '' ? null : Number(seasonValue);
      episodeNumber = episodeValue === '' ? null : Number(episodeValue);
      if (!Number.isInteger(seasonNumber) || seasonNumber < 0 ||
          !Number.isInteger(episodeNumber) || episodeNumber < 1) {
        ignoredRows++;
        continue;
      }
    }
    const watchedAt = parseTvTimeDate(read('watch_date', 'created_at'), index + 1);
    const releaseYear = Number(read('release_date').match(/^\d{4}/)?.[0]) || null;
    records.push({
      title: {
        title: titleName,
        kind,
        year: releaseYear,
        status: 'active',
        imdbId: '',
        poster: '',
        seasons: [],
      },
      watchedAt,
      seasonNumber,
      episodeNumber,
    });
  }
  return { records, ignoredRows };
}
function importTitleKey(title) {
  return title.imdbId
    ? `id:${title.imdbId}`
    : `name:${title.kind}|${title.title.toLowerCase()}|${title.year || ''}`;
}
function findImportedTitle(candidate) {
  return state.titles.find((title) => {
    if (title.imdbId && candidate.imdbId) return title.imdbId === candidate.imdbId;
    return title.kind === candidate.kind &&
      title.title.toLowerCase() === candidate.title.toLowerCase() &&
      (!title.year || !candidate.year || title.year === candidate.year);
  });
}
async function importExternalFile() {
  const file = await pickFile('.csv,.xml,.json,text/csv,application/json,application/xml,text/xml');
  if (!file) return;
  try {
    const text = await file.text();
    const extension = file.name.toLowerCase();
    const parsed = extension.endsWith('.csv')
      ? parseTvTimeCsv(text)
      : { records: extension.endsWith('.xml') ? parseGenericXml(text) : parseTraktJson(JSON.parse(text)), ignoredRows: 0 };
    const { records, ignoredRows } = parsed;
    if (!records.length) throw new Error('Die Datei enthält keine unterstützten Watch-Einträge.');
    if (records.some((record) => !Number.isFinite(Date.parse(record.watchedAt)))) throw new Error('Mindestens ein Watch-Eintrag hat ein ungültiges Datum. Es wurden keine Daten geändert.');
    const newTitleKeys = new Set();
    const matchedTitleKeys = new Set();
    const possibleDuplicates = new Set();
    const importEvents = new Set();
    for (const record of records) {
      const existing = findImportedTitle(record.title);
      const titleKey = importTitleKey(record.title);
      if (!existing) newTitleKeys.add(titleKey);
      else {
        matchedTitleKeys.add(existing.id);
        const timestamp = new Date(record.watchedAt).toISOString();
        const duplicate = state.watchEvents.some((event) =>
          event.titleId === existing.id && event.watchedAt === timestamp &&
          event.seasonNumber === record.seasonNumber && event.episodeNumber === record.episodeNumber
        );
        if (duplicate) possibleDuplicates.add(`${existing.id}|${timestamp}|${record.seasonNumber}|${record.episodeNumber}`);
      }
      importEvents.add(`${titleKey}|${new Date(record.watchedAt).toISOString()}|${record.seasonNumber}|${record.episodeNumber}`);
    }
    const duplicateCount = possibleDuplicates.size;
    const preview = `<p>Datei: <strong>${esc(file.name)}</strong></p><ul><li>${records.length} erkannte Watch-Einträge (${importEvents.size} unterschiedliche Einträge)</li><li>${newTitleKeys.size} neue Titel</li><li>${matchedTitleKeys.size} vorhandene Titel werden ergänzt</li><li>${duplicateCount} bereits vorhandene Watch-Einträge</li>${ignoredRows ? `<li>${ignoredRows} Nicht-Watch- oder unvollständige Zeilen werden übersprungen</li>` : ''}</ul><p class="muted">Der Import ergänzt bestehende Daten; er ersetzt sie nicht. TV-Time-CSV-Exporte enthalten nur gesehene Episoden, nicht die vollständige Episodenzahl einer Staffel. Importierte Staffeln werden daher nicht automatisch als vollständig markiert.</p>`;
    if (!await setDialog('Import prüfen', preview, 'Importieren')) return;
    const titleMap = new Map();
    const importedEvents = new Set();
    for (const record of records) {
      const key = importTitleKey(record.title);
      let found = findImportedTitle(record.title) || titleMap.get(key);
      if (!found) {
        found = { id: uid(), ...record.title, addedAt: new Date().toISOString(), completedSeasonNumbers: [], rejectedMatches: [], localOverrides: [] };
        state.titles.push(found);
        titleMap.set(key, found);
      }
      if (record.seasonNumber != null && found.kind === 'series') {
        found.seasons ||= [];
        let season = found.seasons.find((entry) => entry.number === record.seasonNumber);
        if (!season) { season = seasonTemplate(record.seasonNumber); found.seasons.push(season); }
        season.episodeCountKnown = false;
        if (record.episodeNumber && !season.episodes.some((episode) => episode.number === record.episodeNumber)) {
          season.episodes.push({ number: record.episodeNumber, title: '' });
          found.completedSeasonNumbers = (found.completedSeasonNumbers || []).filter((entry) => entry !== season.number);
        }
      }
      const watchedAt = new Date(record.watchedAt);
      const timestamp = watchedAt.toISOString();
      const eventKey = `${found.id}|${timestamp}|${record.seasonNumber}|${record.episodeNumber}`;
      const duplicate = state.watchEvents.some((event) =>
        event.titleId === found.id && event.watchedAt === timestamp &&
        event.seasonNumber === record.seasonNumber && event.episodeNumber === record.episodeNumber
      );
      if (!duplicate && !importedEvents.has(eventKey)) {
        state.watchEvents.push({ id: uid(), titleId: found.id, seasonNumber: record.seasonNumber, episodeNumber: record.episodeNumber, watchedAt: timestamp, profileIds: [], rating: null });
        importedEvents.add(eventKey);
      }
    }
    await saveState(); render(); toast(`${importedEvents.size} Watch-Einträge importiert; ${duplicateCount} vorhandene Einträge übersprungen.`);
  } catch (error) { toast(`Import fehlgeschlagen: ${error.message}`); }
}
async function restoreBackup() {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  try {
    const rawBackup = JSON.parse(await file.text());
    const sourceVersion = rawBackup.version;
    const backup = validateBackup(rawBackup);
    const migrationNote = sourceVersion < BACKUP_VERSION ? ` (wird von v${sourceVersion} auf v${BACKUP_VERSION} migriert)` : '';
    if (!await confirmAction(`Backup v${backup.version}${migrationNote} mit ${backup.titles.length} Titeln, ${backup.wishlist.length} Wünschen, ${backup.watchEvents.length} Watch-Events und ${backup.profiles.length} Profilen ersetzt die aktuellen Daten. Fortfahren?`, 'Daten ersetzen')) return;
    const previousState = state;
    state = { ...defaultState(), ...backup, settings: { ...defaultState().settings, ...backup.settings, omdbKey: previousState.settings.omdbKey || '' } };
    try { await saveState(); } catch (error) { state = previousState; throw error; }
    render(); toast('Backup wiederhergestellt.');
  } catch (error) { toast(`Backup nicht importiert: ${error.message}`); }
}
async function handleAction(button) {
  const action = button.dataset.action;
  const id = button.dataset.id;
  const title = titleById(id);
  if (action === 'toggle-password') {
    const input = document.getElementById(button.dataset.target);
    if (!input || input.type !== 'password' && input.type !== 'text') return;
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(visible));
    button.setAttribute('aria-label', visible ? 'API-Key verbergen' : 'API-Key anzeigen');
    button.innerHTML = eyeIcon(visible);
    input.focus();
    return;
  }
  if (action === 'add-title') {
    const choice = await setDialog('Titel hinzufügen', '<label>Vorgehen<select name="mode"><option value="search">IMDb / OMDb suchen</option><option value="manual">Manuell anlegen</option></select></label>', 'Weiter');
    if (choice?.get('mode') === 'search') return metadataSearchDialog();
    if (choice?.get('mode') === 'manual') return addTitleForm();
    return;
  }
  if (action === 'add-wish') return addWishForm();
  if (action === 'search-wish') return metadataSearchDialog('wishlist');
  if (action === 'edit-wishlist-inbox') return editWishlistInbox();
  if (action === 'wish-details') return editWishDetails(id);
  if (action === 'wish-to-library') {
    const item = state.wishlist.find((entry) => entry.id === id);
    const notes = $('#wish-notes', modal);
    if (item && notes) {
      item.notes = notes.value.trim();
      await saveState();
      modal.close();
    }
    return moveWishToLibrary(id);
  }
  if (action === 'remove-wish') {
    const item = state.wishlist.find((entry) => entry.id === id);
    const notes = $('#wish-notes', modal);
    if (item && notes) {
      item.notes = notes.value.trim();
      await saveState();
    }
    if (modal.open) modal.close();
    if (item) render();
    if (item && await confirmAction(`"${displayTitle(item)}" von der Wunschliste entfernen?`, 'Entfernen')) {
      state.wishlist = state.wishlist.filter((entry) => entry.id !== id);
      await saveState(); render(); toast('Von der Wunschliste entfernt.');
    }
    return;
  }
  if (action === 'search-metadata') return metadataSearchDialog();
  if (action === 'choose-search-result') return addSearchResult(button.dataset.index);
  if (action === 'manual-from-search') {
    modal.close();
    const preset = {
      title: /^tt\d+$/i.test(searchContext.query) ? '' : searchContext.query,
      kind: searchContext.kind || 'movie',
      imdbId: /^tt\d+$/i.test(searchContext.query) ? searchContext.query.toLowerCase() : '',
    };
    return searchDestination === 'wishlist' ? addWishForm(preset) : addTitleForm(preset);
  }
  if (action === 'refresh-metadata') return refreshTitleMetadata(title);
  if (action === 'add-season-count') {
    const rows = $('.season-counts', modal);
    if (!rows) return;
    const existing = Array.from(rows.querySelectorAll('input[name="seasonNumber"]')).map((input) => Number(input.value)).filter(Number.isFinite);
    const next = Math.max(0, ...existing) + 1;
    rows.insertAdjacentHTML('beforeend', `<div class="season-count-row"><label>Staffel<input name="seasonNumber" type="number" min="0" value="${next}" required></label><label>Folgen<input name="episodeCount" type="number" min="0" max="100" placeholder="Unbekannt"></label><button type="button" class="icon" data-action="remove-season-count" aria-label="Staffel entfernen">×</button></div>`);
    return;
  }
  if (action === 'remove-season-count') {
    button.closest('.season-count-row')?.remove();
    return;
  }
  if (action === 'quick-watch') {
    if (title.kind === 'movie') return recordWatch(title);
    const seasons = title.seasons || [];
    if (!seasons.length) return addSeason(title);
    const body = `<label>Staffel<select name="season">${seasons.map((season) => `<option value="${season.number}">Staffel ${season.number}</option>`).join('')}</select></label>
      <label>Folge<input name="episode" type="number" min="1" value="1" required></label>
      <label>Gesehen am<input name="watchedAt" type="datetime-local" value="${localDateTime()}" required></label>${currentProfileFields()}`;
    const form = await setDialog(`Folge abhaken · ${displayTitle(title)}`, body);
    if (!form) return;
    const sn = Number(form.get('season')); const en = Number(form.get('episode'));
    let season = title.seasons.find((entry) => entry.number === sn);
    if (!season) { season = seasonTemplate(sn); title.seasons.push(season); }
    if (!season.episodes.some((ep) => ep.number === en)) {
      season.episodes.push({ number: en, title: '' });
      title.completedSeasonNumbers = (title.completedSeasonNumbers || []).filter((entry) => entry !== sn);
    }
    state.watchEvents.push({ id: uid(), titleId: title.id, seasonNumber: sn, episodeNumber: en, watchedAt: new Date(String(form.get('watchedAt'))).toISOString(), profileIds: form.getAll('profileIds').map(String), rating: null });
    title.status = 'active';
    await saveState(); render(); return toast('Folge abgehakt.');
  }
  if (action === 'repeat-event') {
    const event = state.watchEvents.find((entry) => entry.id === id);
    if (event) return recordWatch(titleById(event.titleId), event.seasonNumber, event.episodeNumber);
    return;
  }
  if (action === 'watch-episode') {
    const seasonNumber = Number(button.dataset.season); const episodeNumber = Number(button.dataset.episode);
    const episodeTitle = title.seasons.find((season) => season.number === seasonNumber)?.episodes.find((episode) => episode.number === episodeNumber)?.title;
    return recordWatch(title, seasonNumber, episodeNumber, null, episodeTitle);
  }
  if (action === 'rate-episode') {
    const sn = Number(button.dataset.season); const en = Number(button.dataset.episode);
    const existing = [...state.watchEvents].filter((event) => event.titleId === id && event.seasonNumber === sn && event.episodeNumber === en).sort((a,b) => b.watchedAt.localeCompare(a.watchedAt))[0];
    if (existing) return recordWatch(title, sn, en, existing);
    const body = `<p>Bewertung für S${String(sn).padStart(2,'0')}E${String(en).padStart(2,'0')}</p><label>1–5 Sterne<select name="rating" required>${[1,2,3,4,5].map((n) => `<option value="${n}">${n} Sterne</option>`).join('')}</select></label>`;
    const form = await setDialog('Folge bewerten', body);
    if (!form) return;
    state.watchEvents.push({ id: uid(), titleId: id, seasonNumber: sn, episodeNumber: en, watchedAt: new Date().toISOString(), profileIds: [], rating: Number(form.get('rating')) });
    await saveState(); render(); return;
  }
  if (action === 'edit-title') return editTitle(title);
  if (action === 'delete-title') {
    if (!await confirmAction(`"${displayTitle(title)}" und alle ${eventsFor(id).length} zugehörigen Watch-Events löschen?`, 'Titel und Verlauf löschen')) return;
    state.titles = state.titles.filter((entry) => entry.id !== id); state.watchEvents = state.watchEvents.filter((event) => event.titleId !== id);
    await saveState(); location.hash = '#/home'; toast('Titel und Verlauf gelöscht.'); return;
  }
  if (action === 'change-status') {
    const body = `<label>Status<select name="status"><option value="active" ${title.status === 'active' ? 'selected' : ''}>Offen / aktiv</option><option value="started" ${title.status === 'started' ? 'selected' : ''}>Angefangen</option><option value="abandoned" ${title.status === 'abandoned' ? 'selected' : ''}>Abgebrochen</option></select></label>`;
    const form = await setDialog('Titelstatus ändern', body);
    if (form) { title.status = String(form.get('status')); await saveState(); render(); }
    return;
  }
  if (action === 'add-season') return addSeason(title);
  if (action === 'add-episode') return addEpisode(title, button.dataset.season);
  if (action === 'mark-season') return markSeason(title, button.dataset.season);
  if (action === 'confirm-season-complete') return confirmSeason(title, { number: Number(button.dataset.season) });
  if (action === 'edit-event') {
    const event = state.watchEvents.find((entry) => entry.id === id);
    if (event) return recordWatch(titleById(event.titleId), event.seasonNumber, event.episodeNumber, event);
  }
  if (action === 'delete-event') {
    const event = state.watchEvents.find((entry) => entry.id === id);
    if (event && await confirmAction('Dieses Watch-Event löschen?')) { state.watchEvents = state.watchEvents.filter((entry) => entry.id !== id); await saveState(); render(); }
    return;
  }
  if (action === 'add-profile') return profileForm();
  if (action === 'edit-profile') return profileForm(profileById(id));
  if (action === 'delete-profile') {
    const profile = profileById(id);
    if (profile && await confirmAction(`Profil "${profile.name}" löschen? Frühere Events behalten den Eintrag nicht mehr als Person zugeordnet.`, 'Profil löschen')) {
      state.profiles = state.profiles.filter((entry) => entry.id !== id);
      state.watchEvents.forEach((event) => { event.profileIds = (event.profileIds || []).filter((profileId) => profileId !== id); });
      await saveState(); render();
    }
    return;
  }
  if (action === 'add-provider') return providerForm();
  if (action === 'edit-provider') return providerForm(providerById(id));
  if (action === 'delete-provider') {
    if (await confirmAction('Diesen Dienst löschen? Verknüpfungen auf Titeln werden entfernt.', 'Dienst löschen')) {
      state.providers = state.providers.filter((entry) => entry.id !== id);
      state.titles.forEach((entry) => { if (entry.providerId === id) entry.providerId = ''; });
      await saveState(); render();
    }
    return;
  }
  if (action === 'find-match') return findMatches(title);
  if (action === 'find-match-all') return findMatches(title, true);
  if (action === 'accept-match') return addSearchResult(button.dataset.index, titleById(id));
  if (action === 'reject-match') {
    const target = titleById(id); target.rejectedMatches ||= [];
    if (!target.rejectedMatches.includes(button.dataset.imdb)) target.rejectedMatches.push(button.dataset.imdb);
    await saveState(); render(); toast('Vorschlag abgelehnt.'); return;
  }
  if (action === 'save-settings') {
    state.settings.omdbKey = $('#omdb-key').value.trim();
    await saveState(); toast('Einstellungen gespeichert.'); return;
  }
  if (action === 'request-storage') {
    const result = $('#storage-result');
    try {
      if (!navigator.storage?.persist) { result.textContent = 'Persistenter Speicher wird von diesem Browser nicht unterstützt.'; return; }
      const persisted = await navigator.storage.persist();
      result.textContent = persisted ? 'Persistenter Speicher wurde aktiviert.' : 'Der Browser hat persistenten Speicher nicht zugesagt.';
    } catch (error) { result.textContent = `Speicheranfrage fehlgeschlagen: ${error.message}`; }
    return;
  }
  if (action === 'export-backup') return downloadJson(`square-eyes-backup-${new Date().toISOString().slice(0,10)}.json`, createBackup());
  if (action === 'import-backup') return restoreBackup();
  if (action === 'external-import') return importExternalFile();
  if (action === 'show-splash') return showSplash();
}

function showSplash() {
  const splash = $('#splash');
  splash.hidden = false;
  splash.style.opacity = '1';
  clearTimeout(showSplash.timer);
  showSplash.timer = setTimeout(() => { splash.style.opacity = '0'; setTimeout(() => { splash.hidden = true; }, 260); }, 1300);
}
function bindEvents() {
  app.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (button) { event.preventDefault(); try { await handleAction(button); } catch (error) { console.error(error); toast(`Aktion fehlgeschlagen: ${error.message}`); } }
  });
  app.addEventListener('input', (event) => {
    if (event.target.id === 'library-search') {
      const query = event.target.value;
      const params = new URLSearchParams(location.hash.split('?')[1] || '');
      if (query) params.set('q', query); else params.delete('q');
      history.replaceState(null, '', `#/home?${params.toString()}`);
      const selection = [event.target.selectionStart, event.target.selectionEnd];
      render();
      const input = $('#library-search'); input?.focus(); input?.setSelectionRange(...selection);
    }
    if (event.target.id === 'history-search') applyHistoryFilters();
    if (event.target.id === 'wishlist-search') {
      const params = new URLSearchParams(location.hash.split('?')[1] || '');
      const query = event.target.value;
      if (query) params.set('q', query); else params.delete('q');
      history.replaceState(null, '', `#/wishlist?${params.toString()}`);
      const selection = [event.target.selectionStart, event.target.selectionEnd];
      render();
      const input = $('#wishlist-search'); input?.focus(); input?.setSelectionRange(...selection);
    }
  });
  app.addEventListener('change', (event) => {
    if (['library-status', 'library-year', 'library-sort'].includes(event.target.id)) applyLibraryFilters();
    if (['history-viewer', 'history-kind', 'history-from', 'history-to'].includes(event.target.id)) applyHistoryFilters();
  });
}
function applyLibraryFilters() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const status = $('#library-status')?.value || 'all';
  const year = $('#library-year')?.value || 'all';
  const sort = $('#library-sort')?.value || 'added';
  for (const [key, value, fallback] of [['status', status, 'all'], ['year', year, 'all'], ['sort', sort, 'added']]) {
    if (value === fallback) params.delete(key); else params.set(key, value);
  }
  history.replaceState(null, '', `#/home?${params.toString()}`);
  render();
}
function applyHistoryFilters() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const search = $('#history-search')?.value || '';
  const viewer = $('#history-viewer')?.value || '';
  const kind = $('#history-kind')?.value || 'all';
  const from = $('#history-from')?.value || '';
  const to = $('#history-to')?.value || '';
  for (const [key, value] of [['q', search], ['viewer', viewer], ['kind', kind === 'all' ? '' : kind], ['from', from], ['to', to]]) value ? params.set(key, value) : params.delete(key);
  history.replaceState(null, '', `#/history?${params.toString()}`);
  render();
}
window.addEventListener('hashchange', render);
$('#splash-close').addEventListener('click', () => { $('#splash').style.opacity = '0'; setTimeout(() => { $('#splash').hidden = true; }, 260); });
modal.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action], [data-modal-cancel]');
  if (!button) return;
  if (button.dataset.action) handleAction(button).catch((error) => toast(error.message));
  else modal.close();
});
modal.addEventListener('change', (event) => {
  if (event.target.name === 'kind') {
    const fields = $('.series-fields', modal);
    if (fields) fields.hidden = event.target.value !== 'series';
  }
});
document.addEventListener('error', (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.dataset.posterFallback) return;
  const fallback = document.createElement('div');
  fallback.className = image.classList.contains('thumb') ? 'thumb poster placeholder' : 'poster placeholder';
  fallback.textContent = image.dataset.posterFallback;
  image.replaceWith(fallback);
}, true);

try {
  state = await loadState();
  $('#version').textContent = `v${self.APP_VERSION}`;
  bindEvents();
  render();
  if (!sessionStorage.getItem('square-eyes-intro')) {
    sessionStorage.setItem('square-eyes-intro', '1');
    showSplash();
  } else $('#splash').hidden = true;
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch((error) => console.error('Service Worker konnte nicht registriert werden:', error));
} catch (error) {
  console.error(error);
  app.innerHTML = `<section class="panel"><h1>Square Eyes konnte nicht starten</h1><p>${esc(error.message)}</p><p>Bitte öffne die App über einen lokalen Webserver oder HTTPS und prüfe, ob IndexedDB verfügbar ist.</p></section>`;
}
