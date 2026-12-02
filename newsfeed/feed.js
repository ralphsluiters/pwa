// Fetching (direct + CORS proxies), RSS/Atom/OPML parsing and HTML sanitising.

export const PUBLIC_PROXIES = [
  { id: 'p0', build: (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}` },
  { id: 'p1', build: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}` },
  { id: 'p2', build: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}` },
];

function methods(url, settings, hint) {
  const list = [{ id: 'direct', url }];
  const own = (settings.proxyUrl || '').trim();
  if (own) list.push({ id: 'own', url: own + (own.includes('?') ? '' : '?url=') + encodeURIComponent(url) });
  if (settings.publicProxies !== false) PUBLIC_PROXIES.forEach((p) => list.push({ id: p.id, url: p.build(url) }));
  const i = hint ? list.findIndex((m) => m.id === hint) : -1;
  if (i > 0) list.unshift(list.splice(i, 1)[0]);
  return list;
}

async function timeoutFetch(url, ms = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } finally {
    clearTimeout(t);
  }
}

function decode(buf, contentType) {
  let cs = /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1];
  if (!cs) {
    const head = new TextDecoder('latin1').decode(buf.slice(0, 300));
    cs = /encoding=["']([\w-]+)["']/i.exec(head)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(cs || 'utf-8').decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

/**
 * Tries direct fetch first, then the own proxy, then public proxies.
 * `accept(text)` must return a value or throw; a throw moves on to the next method
 * (so proxy error pages are not mistaken for feeds).
 */
export async function fetchAccepted(url, settings, hint, accept) {
  const errors = [];
  for (const m of methods(url, settings, hint)) {
    try {
      const res = await timeoutFetch(m.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = decode(await res.arrayBuffer(), res.headers.get('content-type'));
      return { value: accept(text), method: m.id, text };
    } catch (e) {
      errors.push(`${m.id}: ${e.name === 'AbortError' ? 'Zeitüberschreitung' : e.message}`);
    }
  }
  throw new Error(`Abruf fehlgeschlagen (${errors.join('; ')})`);
}

const child = (el, name) => Array.from(el.children).find((c) => c.localName === name);
const kids = (el, name) => Array.from(el.children).filter((c) => c.localName === name);
const txt = (el, ...names) => {
  for (const n of names) {
    const c = child(el, n);
    if (c && c.textContent.trim()) return c.textContent.trim();
  }
  return '';
};

const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|bmp)(\?|#|$)/i;
const TRACKER = /(pixel|tracker|tracking|beacon|\/1x1|counter|doubleclick|feedburner\.com\/~r)/i;

function abs(url, base) {
  try {
    return new URL(url, base).href;
  } catch {
    return '';
  }
}

export function htmlToText(html) {
  const d = new DOMParser().parseFromString(html || '', 'text/html');
  d.querySelectorAll('script,style').forEach((n) => n.remove());
  return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
}

const ALLOWED = new Set('a abbr b blockquote br code dd div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img li ol p pre q s small span strong sub sup table tbody td tfoot th thead tr u ul'.split(' '));
const DROP = new Set('script style iframe object embed form noscript svg math head template video audio canvas link meta button input select textarea'.split(' '));

export function sanitize(html, base) {
  const src = document.implementation.createHTMLDocument('');
  src.body.innerHTML = html || '';
  const out = document.createElement('div');

  const walk = (node, target) => {
    for (const n of Array.from(node.childNodes)) {
      if (n.nodeType === 3) {
        target.appendChild(document.createTextNode(n.nodeValue));
      } else if (n.nodeType === 1) {
        const tag = n.localName;
        if (DROP.has(tag)) continue;
        if (!ALLOWED.has(tag)) {
          walk(n, target);
          continue;
        }
        if (tag === 'img') {
          const s = abs(n.getAttribute('src') || n.getAttribute('data-src') || '', base);
          const w = Number(n.getAttribute('width')), hgt = Number(n.getAttribute('height'));
          if (!/^https?:/.test(s) || TRACKER.test(s) || (w && w <= 2) || (hgt && hgt <= 2)) continue;
          const img = document.createElement('img');
          img.src = s;
          img.alt = n.getAttribute('alt') || '';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          target.appendChild(img);
          continue;
        }
        const el = document.createElement(tag);
        if (tag === 'a') {
          const href = abs(n.getAttribute('href') || '', base);
          if (/^(https?|mailto):/.test(href)) {
            el.href = href;
            el.target = '_blank';
            el.rel = 'noopener noreferrer';
          }
        }
        if (tag === 'td' || tag === 'th') {
          ['colspan', 'rowspan'].forEach((a) => n.hasAttribute(a) && el.setAttribute(a, n.getAttribute(a)));
        }
        walk(n, el);
        target.appendChild(el);
      }
    }
  };
  walk(src.body, out);
  return out.innerHTML;
}

function parseDate(s) {
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

function itemImage(e, html, base) {
  for (const x of e.getElementsByTagNameNS('*', 'enclosure')) {
    const u = x.getAttribute('url');
    if (u && ((x.getAttribute('type') || '').startsWith('image/') || IMG_EXT.test(u))) return abs(u, base);
  }
  for (const x of e.getElementsByTagNameNS('*', 'content')) {
    const u = x.getAttribute('url');
    if (u && (x.getAttribute('medium') === 'image' || (x.getAttribute('type') || '').startsWith('image/') || IMG_EXT.test(u))) return abs(u, base);
  }
  const th = e.getElementsByTagNameNS('*', 'thumbnail')[0]?.getAttribute('url');
  if (th) return abs(th, base);
  return html.match(/<img[^>]+src="([^"]+)"/i)?.[1] || '';
}

function toHtml(raw) {
  if (!raw) return '';
  if (/<[a-z][\s\S]*>/i.test(raw)) return raw;
  return raw.split(/\n{2,}/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\n/g, '<br>')}</p>`).join('');
}

export function looksLikeHtml(text) {
  return /<html[\s>]|<!doctype html/i.test(text.slice(0, 2000));
}

export function parseFeed(text, baseUrl) {
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, '').trim(), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Ungültiges XML');
  const root = doc.documentElement;
  const kind = root.localName.toLowerCase();
  let title = '', els = [];
  if (kind === 'feed') {
    title = txt(root, 'title');
    els = kids(root, 'entry');
  } else if (kind === 'rss' || kind === 'rdf') {
    const ch = child(root, 'channel');
    title = ch ? txt(ch, 'title') : '';
    els = kind === 'rss' && ch ? kids(ch, 'item') : kids(root, 'item');
  } else {
    throw new Error('Kein RSS-/Atom-Feed');
  }
  const items = els.map((e) => {
    let link = '', raw = '';
    if (kind === 'feed') {
      const l = kids(e, 'link').find((x) => !x.getAttribute('rel') || x.getAttribute('rel') === 'alternate');
      link = l?.getAttribute('href') || '';
      const c = child(e, 'content') || child(e, 'summary');
      raw = c ? (c.getAttribute('type') === 'xhtml' ? c.innerHTML : c.textContent) : '';
    } else {
      link = kids(e, 'link').map((x) => x.textContent.trim() || x.getAttribute('href')).find(Boolean) || '';
      raw = txt(e, 'encoded') || txt(e, 'description');
    }
    link = abs(link, baseUrl);
    const html = sanitize(toHtml(raw), link || baseUrl);
    const itTitle = htmlToText(txt(e, 'title')) || '(ohne Titel)';
    const published = parseDate(txt(e, 'pubDate', 'published', 'date', 'updated', 'created'));
    const author = htmlToText(kind === 'feed' ? (child(e, 'author') ? txt(child(e, 'author'), 'name') : '') : txt(e, 'creator', 'author'));
    const guid = txt(e, 'guid', 'id') || link || `${itTitle}|${published || ''}`;
    const image = itemImage(e, html, link || baseUrl);
    return { guid, title: itTitle, link, author, published, image: image ? abs(image, link || baseUrl) : '', html, summary: htmlToText(html).slice(0, 400) };
  });
  return { title: htmlToText(title), items };
}

export function discoverFeedUrl(html, base) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  const l = Array.from(d.querySelectorAll('link[rel~="alternate"]')).find((x) => /(rss|atom)\+xml/i.test(x.getAttribute('type') || ''));
  return l ? abs(l.getAttribute('href') || '', base) : '';
}

export function parseOpml(text) {
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, '').trim(), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement.localName.toLowerCase() !== 'opml') throw new Error('Keine gültige OPML-Datei');
  const out = [];
  const walk = (el, group) => {
    for (const o of kids(el, 'outline')) {
      const name = (o.getAttribute('text') || o.getAttribute('title') || '').trim();
      const url = o.getAttribute('xmlUrl');
      if (url) out.push({ title: name || url, url: url.trim(), group });
      else walk(o, name || group);
    }
  };
  const body = child(doc.documentElement, 'body');
  if (body) walk(body, '');
  return out;
}

export function buildOpml(groups, feeds) {
  const x = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const line = (f) => `<outline type="rss" text="${x(f.title)}" title="${x(f.title)}" xmlUrl="${x(f.url)}"/>`;
  let body = feeds.filter((f) => !f.groupId).map(line).join('\n    ');
  for (const g of groups) {
    const fs = feeds.filter((f) => f.groupId === g.id);
    body += `\n    <outline text="${x(g.name)}" title="${x(g.name)}">\n      ${fs.map(line).join('\n      ')}\n    </outline>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Newsfeed</title></head>\n  <body>\n    ${body.trim()}\n  </body>\n</opml>\n`;
}

export const normUrl = (u) => u.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[#].*$/, '').replace(/\/+$/, '').toLowerCase();
