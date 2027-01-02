const SHELL_CACHE = 'lengyan-shell-v10';
const AUDIO_CACHE = 'lengyan-audio-v6';
const ROOT = new URL('./', self.location.href);
const SHELL = ['./', 'index.html', 'style.css?v=10', 'app.mjs?v=10', 'core.mjs?v=10', 'content.json?v=10',
  'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'].map(path => new URL(path, ROOT).href);
const PRELUDE_AUDIO = ['pre-01.m4a', 'pre-02.m4a', 'pre-03.m4a', 'pre-04.m4a'];
const audioURLs = () => [
  ...PRELUDE_AUDIO.map(name => new URL(`audio/${name}`, ROOT).href),
  ...Array.from({ length: 141 }, (_, index) => new URL(`audio/${String(index + 1).padStart(3, '0')}.m4a`, ROOT).href),
];

async function migrateAudio() {
  const names = await caches.keys();
  const previous = ['lengyan-audio-v5', 'lengyan-audio-v4', 'lengyan-audio-v3', 'lengyan-audio-v2', 'lengyan-audio-v1'].find(name => names.includes(name));
  if (!previous) return;
  const old = await caches.open(previous);
  const oldKeys = await old.keys();
  if (!oldKeys.length) return;
  const hadFullMantra = oldKeys.length >= 141;
  const cache = await caches.open(AUDIO_CACHE);
  const changed = previous === 'lengyan-audio-v5' ? [] :
    ['lengyan-audio-v4', 'lengyan-audio-v3'].includes(previous) ? ['140.m4a', '141.m4a'] :
    previous === 'lengyan-audio-v2' ? ['028.m4a', '029.m4a', '140.m4a', '141.m4a'] :
    ['028.m4a', '029.m4a', '052.m4a', '053.m4a', '070.m4a', '071.m4a', '100.m4a', '101.m4a', '140.m4a', '141.m4a'];
  for (const url of audioURLs()) {
    if (await cache.match(url)) continue;
    const isPreludeClip = PRELUDE_AUDIO.some(name => url.endsWith(`/${name}`));
    const saved = await old.match(url);
    if (!saved && !(isPreludeClip && hadFullMantra)) continue;
    if ((isPreludeClip && !saved) || changed.some(name => url.endsWith(`/${name}`))) {
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok || response.status === 206) throw new Error(`更新音频失败：HTTP ${response.status}`);
      await cache.put(url, response);
    } else await cache.put(url, saved);
  }
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));
    await migrateAudio();
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const oldShells = names.filter(name => name.startsWith('lengyan-shell-') && name !== SHELL_CACHE);
    const hadOldShell = oldShells.length > 0;
    await Promise.all(oldShells.map(name => caches.delete(name)));
    await self.clients.claim();
    if (hadOldShell) {
      setTimeout(() => {
        self.clients.matchAll({ type: 'window' }).then(clients => {
          for (const client of clients) client.navigate(client.url).catch(() => {});
        });
      }, 0);
    }
  })());
});

async function rangedResponse(response, range) {
  const bytes = await response.arrayBuffer();
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const invalid = () => new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
  if (!match || (!match[1] && !match[2])) return invalid();
  const start = match[1] ? Number(match[1]) : Math.max(0, bytes.byteLength - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1;
  if (start > end || start >= bytes.byteLength) return invalid();
  return new Response(bytes.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': response.headers.get('Content-Type') || 'audio/mp4',
    'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
    'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes',
  } });
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  if (url.pathname === new URL('sw.js', ROOT).pathname) return;
  const isAudio = url.pathname.startsWith(new URL('audio/', ROOT).pathname);
  if (isAudio) {
    event.respondWith((async () => {
      const cache = await caches.open(AUDIO_CACHE);
      const cached = await cache.match(event.request.url);
      if (cached) {
        const range = event.request.headers.get('Range');
        return range ? rangedResponse(cached, range) : cached;
      }
      try { return await fetch(event.request); }
      catch {
        return new Response('离线资料不可用，请联网后完成下载。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const response = await fetch(event.request);
      if (response && response.status === 200) {
        await cache.put(event.request.url, response.clone());
      }
      return response;
    } catch {
      const exact = await cache.match(event.request.url);
      if (exact) return exact;
      if (event.request.mode === 'navigate') {
        const fallback = await cache.match(new URL('./', ROOT).href) || await cache.match(new URL('index.html', ROOT).href);
        if (fallback) return fallback;
      }
      const byPath = await cache.match(url.href, { ignoreSearch: true });
      if (byPath) return byPath;
      return new Response('离线资料不可用，请联网后完成下载。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});

let downloading = null;
async function downloadAll(progress) {
  const cache = await caches.open(AUDIO_CACHE);
  let count = 0;
  for (const url of audioURLs()) {
    if (!await cache.match(url)) {
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok || response.status === 206) throw new Error(`音频下载失败：HTTP ${response.status}`);
      await cache.put(url, response);
    }
    progress(++count);
  }
  return count;
}
self.addEventListener('message', event => {
  const port = event.ports[0];
  if (!port) return;
  event.waitUntil((async () => {
    try {
      if (event.data.type === 'status') {
        const cache = await caches.open(AUDIO_CACHE);
        const found = await Promise.all(audioURLs().map(url => cache.match(url)));
        port.postMessage({ type: 'done', count: found.filter(Boolean).length });
      } else if (event.data.type === 'download') {
        if (downloading) throw new Error('另一个页面正在下载，请稍后检查进度');
        downloading = downloadAll(count => port.postMessage({ type: 'progress', count }));
        try { port.postMessage({ type: 'done', count: await downloading }); }
        finally { downloading = null; }
      } else throw new Error('未知离线请求');
    } catch (error) { port.postMessage({ type: 'error', message: error.message }); }
  })());
});
