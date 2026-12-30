// Works at the range with no signal. Bump APP when app files change, VENDOR when vendor/ changes.
const APP = 'golf-app-1', VENDOR = 'golf-vendor-1';
const app = ['./', 'app.css', 'manifest.webmanifest', 'icon-180.png', ...['app', 'analyze', 'physics', 'pose', 'store', 'swing', 'track', 'video'].map(f => `js/${f}.js`)];
const vendor = ['mediabunny.js', 'vision_bundle.js', 'vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'pose_landmarker_full.task'].map(f => 'vendor/' + f);
self.addEventListener('install', e => e.waitUntil((async () => {
  await (await caches.open(APP)).addAll(app.map(u => new Request(u, { cache: 'reload' })));
  const v = await caches.open(VENDOR);
  for (const u of vendor) if (!(await v.match(u))) await v.add(u);
  self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('golf-') && k !== APP && k !== VENDOR) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
