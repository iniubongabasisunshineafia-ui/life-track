// Life Track's service worker exists so browsers treat the site as an installable app.
// It deliberately does NOT cache anything: this is health data, and a cached copy could show
// someone else's readings on a shared phone or an out-of-date page after an update.
// Every request goes straight to the network, exactly as if this file were not here.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* no respondWith: the browser handles the request normally */ });
