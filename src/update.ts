// Updates nur auf Knopfdruck (seit 1.7.0). Siehe src/sw-vorlage.js.

function fragen<T>(sw: ServiceWorker, nachricht: string, ms: number): Promise<T | null> {
  return new Promise((ok) => {
    const k = new MessageChannel();
    const t = setTimeout(() => ok(null), ms);
    k.port1.onmessage = (e) => {
      clearTimeout(t);
      ok(e.data as T);
    };
    sw.postMessage(nachricht, [k.port2]);
  });
}

/** Service Worker mit einer neueren als der laufenden Version, sonst null. */
async function neuerWorker(reg: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
  if (reg.waiting) return reg.waiting;
  if (!reg.active) return null;
  // Vom Browser schon aktivierter neuer Worker, der noch die alte Version ausliefert
  const s = await fragen<{ eigene: string; laufend: string }>(reg.active, 'stand', 2000);
  return s && s.eigene !== s.laufend ? reg.active : null;
}

async function installiert(sw: ServiceWorker): Promise<void> {
  if (sw.state !== 'installing') return;
  await new Promise<void>((ok, nein) => {
    const t = setTimeout(() => nein(new Error('Das Laden der neuen Version dauert zu lange.')), 60_000);
    sw.addEventListener('statechange', () => {
      if (sw.state === 'installing') return;
      clearTimeout(t);
      if (sw.state === 'redundant') nein(new Error('Die neue Version konnte nicht geladen werden.'));
      else ok();
    });
  });
}

/** Liegt eine neue Version bereit? Lädt nichts neu und schaltet nichts um. */
export async function neueVersionDa(): Promise<boolean> {
  const reg = await navigator.serviceWorker?.getRegistration();
  return reg ? (await neuerWorker(reg)) !== null : false;
}

/** Im Internet nach einer neuen Version suchen und sie herunterladen (ohne sie zu benutzen). */
export async function neueVersionSuchen(): Promise<boolean> {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return false;
  await reg.update();
  if (reg.installing) await installiert(reg.installing);
  return (await neuerWorker(reg)) !== null;
}

/** Nur auf Knopfdruck: neue Version benutzen und die App neu laden. */
export async function neueVersionUebernehmen(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration();
  const neu = reg ? await neuerWorker(reg) : null;
  if (!neu) throw new Error('Keine neue Version vorhanden.');
  if (!(await fragen(neu, 'uebernehmen', 10_000))) throw new Error('Die neue Version hat nicht geantwortet. Bitte noch einmal versuchen.');
  location.reload();
}
