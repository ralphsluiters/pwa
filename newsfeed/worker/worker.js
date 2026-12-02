// Cloudflare Worker: CORS proxy for the Newsfeed PWA.
// Usage: https://<worker>.workers.dev/?url=<encoded feed url>
const ALLOWED_ORIGINS = ['https://DEIN-USER.github.io', 'http://localhost:8000'];
const MAX_BYTES = 5 * 1024 * 1024;

function isPrivateHost(host) {
  return /^(localhost|.*\.local|.*\.internal)$/i.test(host)
    || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host)
    || host.includes(':') || host === '[::1]';
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Expose-Headers': 'X-Final-Url',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET' || !allowed) return new Response('Forbidden', { status: 403, headers: cors });

    let target;
    try { target = new URL(new URL(request.url).searchParams.get('url')); } catch { target = null; }
    if (!target || !/^https?:$/.test(target.protocol) || isPrivateHost(target.hostname)) {
      return new Response('Bad url', { status: 400, headers: cors });
    }

    const upstream = await fetch(target.toString(), {
      headers: { 'User-Agent': 'NewsfeedPWA/1.0', 'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5' },
      redirect: 'follow',
      cf: { cacheTtl: 120 },
    });
    const len = Number(upstream.headers.get('content-length') || 0);
    if (len > MAX_BYTES) return new Response('Too large', { status: 413, headers: cors });

    const headers = new Headers(cors);
    headers.set('Content-Type', upstream.headers.get('content-type') || 'application/xml');
    headers.set('X-Final-Url', upstream.url);
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
