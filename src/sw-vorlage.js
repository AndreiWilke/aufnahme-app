// Service Worker der Aufnahme-App (wird beim Build erzeugt). Offline-first: alles aus dem Cache.
// Seit 1.7.0: Eine neue Version wird nur geladen, aber nie von selbst benutzt. Welche Version läuft, steht in einem
// Zeiger. Nur der Knopf in den Einstellungen (Nachricht „uebernehmen“) stellt den Zeiger um. Auch wenn der Browser
// einen neuen Service Worker nach dem Beenden der App von selbst aktiviert, liefert dieser weiter die alte Version aus.
const VERSION = '__VERSION__';
const CACHE = `aufnahme-${VERSION}`;
const DATEIEN = __DATEIEN__;
const ZEIGER_CACHE = 'zeiger-aufnahme-app';
const ZEIGER = './__laufende-version';

async function zeigerLesen() {
  const c = await caches.open(ZEIGER_CACHE);
  const r = await c.match(ZEIGER);
  const name = r ? await r.text() : null;
  // Fehlt der Cache der laufenden Version (vom System geräumt), gilt die eigene.
  return name && (await caches.has(name)) ? name : null;
}

async function zeigerSetzen(name) {
  const c = await caches.open(ZEIGER_CACHE);
  await c.put(ZEIGER, new Response(name));
}

async function aufraeumen() {
  const laufend = await zeigerLesen();
  for (const k of await caches.keys()) if (k.startsWith('aufnahme-') && k !== CACHE && k !== laufend) await caches.delete(k);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(DATEIEN.map((d) => new Request(d, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Erste Installation oder Wechsel von einer Version vor 1.7.0: eigene Version benutzen.
      if (!(await zeigerLesen())) await zeigerSetzen(CACHE);
      await aufraeumen();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const antwort = (daten) => event.ports && event.ports[0] && event.ports[0].postMessage(daten);
  if (event.data === 'stand') {
    event.waitUntil(zeigerLesen().then((laufend) => antwort({ eigene: CACHE, laufend: laufend || CACHE })));
  } else if (event.data === 'uebernehmen' || event.data === 'skipWaiting') {
    // „skipWaiting“ schickt der Update-Knopf der Versionen vor 1.7.0.
    event.waitUntil(
      (async () => {
        if (!(await caches.has(CACHE))) return;
        await zeigerSetzen(CACHE);
        antwort({ ok: true });
        await self.skipWaiting();
      })(),
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open((await zeigerLesen()) || CACHE);
      if (req.mode === 'navigate') {
        const index = await cache.match('./index.html', { ignoreVary: true });
        if (index) return index;
      }
      const treffer = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
      if (treffer) return treffer;
      try {
        return await fetch(req);
      } catch {
        const index = await cache.match('./index.html', { ignoreVary: true });
        return index ?? new Response('Offline', { status: 503 });
      }
    })(),
  );
});
