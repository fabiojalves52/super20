const CACHE = 'super20-painel-v2-mp3';

const APP_FILES = [
    '/painel',
    '/painel.html',
    '/style.css',
    '/transicao.css?v=tv-mp3-20261127',
    '/config-painel.js?v=tv-mp3-20261127',
    '/painel.js?v=tv-mp3-20261127',
    '/logo.png',
    '/assets/mascote-super20.png',
    '/super20-192.png',
    '/super20-512.png'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE)
            .then(cache => cache.addAll(APP_FILES))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys
                    .filter(key =>
                        key.startsWith('super20-painel-') &&
                        key !== CACHE
                    )
                    .map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const request = event.request;

    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    if (url.origin !== self.location.origin) return;

    // Áudio e vídeo usam a reprodução nativa do navegador.
    if (
        request.headers.has('range') ||
        /^\/(videos|api|socket\.io)\//.test(url.pathname) ||
        url.pathname.startsWith('/assets/audios/') ||
        url.pathname === '/ding.mp3'
    ) {
        return;
    }

    const buscarAtualizado =
        request.mode === 'navigate' ||
        /\.(html|js|css)$/.test(url.pathname);

    event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(request);

        if (!buscarAtualizado && cached) {
            return cached;
        }

        try {
            const response = await fetch(request);

            if (buscarAtualizado && response.ok) {
                await cache.put(
                    request,
                    response.clone()
                ).catch(() => {});
            }

            return !response.ok && cached
                ? cached
                : response;
        } catch (error) {
            if (cached) return cached;
            throw error;
        }
    })());
});
