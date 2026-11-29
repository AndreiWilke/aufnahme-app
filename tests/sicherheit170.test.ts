// 1.7.0: Datenbankverbindung, Nachspeichern, Fotos, Weiterarbeiten nach Absturz, ein Fenster, Service Worker.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import beispiel from '../data/beispiel.objekt.json';
import { projektdateiLesen } from '../src/projekt';
import { fotosAbgleichen } from '../src/fotoabgleich';
import { platzFuerFoto, speicherWarnungen } from '../src/speicher';
import { fensterSperren } from '../src/fenster';

vi.mock('../src/fotos', async (original) => ({
  ...(await original<typeof import('../src/fotos')>()),
  fotoVerarbeiten: vi.fn(async () => ({ blob: new Blob(['gross']), thumb: new Blob(['klein']), breite: 10, hoehe: 8 })),
}));

type App = { store: typeof import('../src/store'); db: typeof import('../src/db'); sich: typeof import('../src/sicherung') };

/** Startet die App wie nach einem Neustart: leerer Arbeitsspeicher, gleiche Datenbank. */
async function neustart(): Promise<App> {
  vi.resetModules();
  const db = await import('../src/db');
  db.ZEITEN.pausen = [1, 2, 3];
  const sich = await import('../src/sicherung');
  const store = await import('../src/store');
  await store.starten();
  return { store, db, sich };
}

async function mitProjekt(): Promise<App> {
  const app = await neustart();
  await app.store.projektImportieren(projektdateiLesen(structuredClone(beispiel)));
  return app;
}

const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
function fehler(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}
/** Die nächsten n Schreibversuche in den genannten Speicher scheitern. */
function schreibenScheitert(speicher: string, n: number, name = 'UnknownError') {
  const echt = IDBObjectStore.prototype.put;
  let rest = n;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof echt>) {
    if (this.name === speicher && rest-- > 0) throw fehler(name);
    return echt.apply(this, args);
  });
}
const gespeichert = async (app: App, eid = 'EH013') => (await app.db.aufnahmenLaden('beispiel')).find((a) => a.einheit_id === eid)!;

const speicherApi = { estimate: vi.fn(), persisted: vi.fn(), persist: vi.fn() };

beforeEach(async () => {
  speicherApi.estimate.mockResolvedValue({ quota: 50e9, usage: 1e9 });
  speicherApi.persisted.mockResolvedValue(true);
  speicherApi.persist.mockResolvedValue(true);
  vi.stubGlobal('navigator', { storage: speicherApi });
  vi.stubGlobal('window', { scrollTo() {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Nr. 1: Datenbankverbindung', () => {
  it('öffnet nach Abbruch der Verbindung neu und speichert trotzdem', async () => {
    const app = await mitProjekt();
    (await app.db.db()).close(); // wie nach dem Sperren des iPads
    app.store.aendern('EH013', (a) => (a.notiz = 'nach dem Sperren'));
    expect(await app.sich.allesGespeichert()).toBe(true);
    expect((await gespeichert(app)).notiz).toBe('nach dem Sperren');
  });

  it('liest auch nach Abbruch der Verbindung', async () => {
    const app = await mitProjekt();
    (await app.db.db()).close();
    expect((await app.db.aufnahmenLaden('beispiel')).length).toBeGreaterThan(0);
  });

  it('Ereignis „close“ (terminated): die alte Verbindung wird vergessen', async () => {
    const app = await mitProjekt();
    app.db._dbZuruecksetzen();
    const spion = vi.spyOn(IDBDatabase.prototype, 'addEventListener');
    const alt = await app.db.db();
    const beiClose = spion.mock.calls.filter(([n]) => n === 'close').map(([, h]) => h as () => void);
    expect(beiClose.length).toBeGreaterThan(0);
    for (const h of beiClose) h();
    expect(await app.db.db()).not.toBe(alt);
  });

  it('merkt sich ein gescheitertes Öffnen nicht', async () => {
    const app = await neustart();
    app.db._dbZuruecksetzen();
    const spion = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw fehler('UnknownError');
    });
    expect(await app.db.projekteLaden()).toEqual([]);
    expect(spion).toHaveBeenCalledTimes(2);
  });

  it('eine hängende Transaktion wird nach der Frist abgebrochen und wiederholt', async () => {
    const app = await mitProjekt();
    app.db.ZEITEN.schreiben = 80;
    const echt = IDBObjectStore.prototype.put;
    let haengt = true;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof echt>) {
      if (!haengt) return echt.apply(this, args);
      haengt = false;
      // Anfrage, die nie beantwortet wird
      const r = echt.apply(this, args);
      Object.defineProperty(r, 'addEventListener', { value: () => undefined });
      return r;
    });
    app.store.aendern('EH013', (a) => (a.notiz = 'hängt'));
    expect(await app.sich.allesGespeichert()).toBe(true);
    expect((await gespeichert(app)).notiz).toBe('hängt');
  });

  it('wiederholt ein gescheitertes Schreiben sofort (vier Versuche)', async () => {
    const app = await mitProjekt();
    const spion = schreibenScheitert('einheiten', 3);
    app.store.aendern('EH013', (a) => (a.notiz = 'vierter Versuch'));
    expect(await app.sich.allesGespeichert()).toBe(true);
    expect(spion.mock.calls.filter(([v]) => (v as { einheit_id?: string }).einheit_id === 'EH013')).toHaveLength(4);
    expect((await gespeichert(app)).notiz).toBe('vierter Versuch');
  });

  it('gescheiterte Einheit bleibt in der Menge, auch wenn eine andere gespeichert wird, und wird nachgespeichert', async () => {
    const app = await mitProjekt();
    const echt = IDBObjectStore.prototype.put;
    let kaputt = true;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof echt>) {
      if (kaputt && (args[0] as { einheit_id?: string }).einheit_id === 'EH013') throw fehler('UnknownError');
      return echt.apply(this, args);
    });
    app.store.aendern('EH013', (a) => (a.notiz = 'A'));
    await schlaf(60);
    app.store.aendern('EH020', (a) => (a.notiz = 'B'));
    await schlaf(60);
    expect((await gespeichert(app, 'EH020')).notiz).toBe('B');
    expect(app.sich.hatUngespeichertes()).toBe(true);
    expect(app.sich.ungespeicherteNamen().map((x) => x.name)).toEqual([expect.stringContaining('EH013')]);
    // Projekt bleibt offen, Projektdatei wird nicht eingespielt, solange etwas ungespeichert ist.
    app.store.projektSchliessen();
    expect(app.store.S.projekt).not.toBeNull();
    await expect(app.store.projektImportieren(projektdateiLesen(structuredClone(beispiel)))).rejects.toThrow(/noch nicht alles gespeichert/);
    kaputt = false;
    // Wie das Nachspeichern alle 3 s
    expect(await app.sich.allesGespeichert()).toBe(true);
    expect(app.sich.ungespeicherteNamen()).toEqual([]);
    expect((await gespeichert(app)).notiz).toBe('A');
  });

  it('speichert von selbst alle 3 s nach', async () => {
    const app = await mitProjekt();
    const spion = schreibenScheitert('einheiten', 4);
    app.store.aendern('EH013', (a) => (a.notiz = 'später'));
    await schlaf(100);
    expect(app.sich.hatUngespeichertes()).toBe(true);
    await schlaf(app.sich.NACHSPEICHERN_MS + 200);
    expect(app.sich.hatUngespeichertes()).toBe(false);
    spion.mockRestore();
    expect((await gespeichert(app)).notiz).toBe('später');
  });

  it('schreibt beim Verlassen (pagehide, visibilitychange) sofort', async () => {
    const app = await mitProjekt();
    const ziel: Record<string, (() => void)[]> = {};
    const anmelden = (n: string, f: () => void) => (ziel[n] ??= []).push(f);
    vi.stubGlobal('document', { addEventListener: anmelden, visibilityState: 'hidden' });
    vi.stubGlobal('window', { scrollTo() {}, addEventListener: anmelden });
    app.store.ereignisseAnmelden();
    schreibenScheitert('einheiten', 4);
    app.store.aendern('EH013', (a) => (a.notiz = 'weg'));
    await schlaf(100);
    expect(app.sich.hatUngespeichertes()).toBe(true);
    for (const f of ziel['pagehide']) f();
    await schlaf(50);
    expect(app.sich.hatUngespeichertes()).toBe(false);
    expect(Object.keys(ziel)).toEqual(expect.arrayContaining(['visibilitychange', 'pagehide', 'focus']));
  });

  it('Projekt mit ungespeicherten Änderungen neu öffnen verliert sie nicht', async () => {
    const app = await mitProjekt();
    const spion = schreibenScheitert('einheiten', 1000);
    app.store.aendern('EH013', (a) => (a.notiz = 'nur im Arbeitsspeicher'));
    await app.store.projektOeffnen('beispiel', false);
    expect(app.store.S.aufnahmen.get('EH013')!.notiz).toBe('nur im Arbeitsspeicher');
    spion.mockRestore();
    expect(await app.sich.allesGespeichert()).toBe(true);
  });

  it('vorhandenes Projekt wird nie als neu überschrieben, auch wenn die Liste leer geladen wurde', async () => {
    const app = await mitProjekt();
    app.store.aendern('EH013', (a) => (a.notiz = 'bleibt'));
    await app.sich.allesGespeichert();
    app.store.S.projekte = [];
    await app.store.projektImportieren(projektdateiLesen(structuredClone(beispiel)), false);
    expect(app.store.S.aufnahmen.get('EH013')!.notiz).toBe('bleibt');
  });

  it('öffnet sich die Datenbank beim Start nicht, erscheint ein Fehler statt der leeren Projektliste', async () => {
    await mitProjekt();
    const spion = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw fehler('UnknownError');
    });
    const app = await neustart();
    expect(app.store.S.startFehler).toBeTruthy();
    spion.mockRestore();
    await app.store.starten();
    expect(app.store.S.startFehler).toBeNull();
    expect(app.store.S.projekt?.projekt_id).toBe('beispiel');
  });
});

/** Heizfläche in EH013-R03 anlegen und Fotoziel dafür liefern. */
async function mitHeizflaeche(app: App) {
  app.store.aendern('EH013', (a, jetzt) => {
    a.raeume[2].heizflaechen.push({
      hf_id: 'h1', nr: 1, art: null, typ: null, bauhoehe_mm: { wert: null, status: null }, baulaenge_mm: { wert: null, status: null },
      bautiefe_mm: { wert: null, status: null }, gliederzahl: null, anschluss: null,
      ventil: { hersteller_text: '', voreinstellung_ablesbar: null, voreinstellung_wert: '', thermostatkopf: null },
      lage: null, nische_mm: { breite: null, hoehe: null, status: null }, notiz: '', fotos: [], geaendert_am: jetzt,
    });
  });
  await app.sich.allesGespeichert();
  return {
    eid: 'EH013', praefix: 'EH013_HK1_Front', rolle: 'Front' as const, bezug_id: 'h1',
    eintragen: (a: import('../src/model').EinheitAufnahme, name: string, jetzt: string) => {
      const h = a.raeume[2].heizflaechen.find((x) => x.hf_id === 'h1')!;
      h.fotos.push(name);
      h.geaendert_am = jetzt;
    },
  };
}

describe('Nr. 8: Fotos', () => {
  const bild = new Blob(['x']);

  it('Bild, Metadaten und Dateiname sind nach der Aufnahme gespeichert', async () => {
    const app = await mitProjekt();
    const meta = await app.store.fotoAufnehmen(bild, await mitHeizflaeche(app));
    expect(meta!.dateiname).toBe('EH013_HK1_Front_01.jpg');
    await app.sich.allesGespeichert();
    expect((await gespeichert(app)).raeume[2].heizflaechen[0].fotos).toEqual([meta!.dateiname]);
    expect(await app.db.fotoBlobIds()).toEqual([meta!.foto_id]);
  });

  it('scheitert das Speichern, steht kein Dateiname in der Aufnahme; das Foto wird nachgespeichert', async () => {
    const app = await mitProjekt();
    const ziel = await mitHeizflaeche(app);
    const spion = schreibenScheitert('fotometa', 1000);
    expect(await app.store.fotoAufnehmen(bild, ziel)).toBeNull();
    expect(app.store.S.aufnahmen.get('EH013')!.raeume[2].heizflaechen[0].fotos).toEqual([]);
    expect(app.store.S.fotos.size).toBe(0);
    // Nichts halb gespeichert
    expect(await app.db.fotoBlobIds()).toEqual([]);
    expect((await gespeichert(app)).raeume[2].heizflaechen[0].fotos).toEqual([]);
    expect(app.sich.ungespeicherteNamen()).toEqual([expect.objectContaining({ name: 'Foto EH013_HK1_Front_01.jpg', foto: true })]);
    spion.mockRestore();
    expect(await app.sich.allesGespeichert()).toBe(true);
    expect(app.store.S.aufnahmen.get('EH013')!.raeume[2].heizflaechen[0].fotos).toEqual(['EH013_HK1_Front_01.jpg']);
    expect((await gespeichert(app)).raeume[2].heizflaechen[0].fotos).toEqual(['EH013_HK1_Front_01.jpg']);
    expect(await app.db.fotoBlobIds()).toHaveLength(1);
  });

  it('Speicher voll: bleibt als „Speicher voll“ im Balken', async () => {
    const app = await mitProjekt();
    const ziel = await mitHeizflaeche(app);
    schreibenScheitert('fotoblob', 1000, 'QuotaExceededError');
    expect(await app.store.fotoAufnehmen(bild, ziel)).toBeNull();
    expect(app.sich.ungespeicherteNamen()[0].fehler).toBe('Speicher voll');
    app.sich.vorgaengeVerwerfen();
    expect(app.sich.hatUngespeichertes()).toBe(false);
  });

  it('wird die Heizfläche während der Umwandlung gelöscht, erscheint eine Meldung in der Kopfzeile', async () => {
    const app = await mitProjekt();
    const ziel = await mitHeizflaeche(app);
    const { fotoVerarbeiten } = await import('../src/fotos');
    vi.mocked(fotoVerarbeiten).mockImplementationOnce(async () => {
      app.store.aendern('EH013', (a) => (a.raeume[2].heizflaechen = []));
      return { blob: bild, thumb: bild, breite: 1, hoehe: 1 };
    });
    expect(await app.store.fotoAufnehmen(bild, ziel)).toBeNull();
    expect(app.store.S.meldungen[0].text).toMatch(/Foto nicht gespeichert: .*gelöscht/);
    await app.sich.allesGespeichert();
    expect(await app.db.fotoBlobIds()).toEqual([]);
  });

  it('Eingaben während des Speicherns gehen nicht verloren, zwei Fotos bekommen verschiedene Namen', async () => {
    const app = await mitProjekt();
    const ziel = await mitHeizflaeche(app);
    const f1 = app.store.fotoAufnehmen(bild, ziel);
    const f2 = app.store.fotoAufnehmen(bild, ziel);
    app.store.aendern('EH013', (a) => (a.notiz = 'dazwischen'));
    await Promise.all([f1, f2]);
    await app.sich.allesGespeichert();
    const a = await gespeichert(app);
    expect(a.notiz).toBe('dazwischen');
    expect([...a.raeume[2].heizflaechen[0].fotos].sort()).toEqual(['EH013_HK1_Front_01.jpg', 'EH013_HK1_Front_02.jpg']);
  });

  it('unter 1 GB frei Warnung, unter 300 MB kein Foto', async () => {
    const app = await mitProjekt();
    const ziel = await mitHeizflaeche(app);
    speicherApi.estimate.mockResolvedValue({ quota: 10e9, usage: 9.5e9 });
    expect(await app.store.fotoAufnehmen(bild, ziel)).not.toBeNull();
    expect(app.store.S.meldungen).toEqual([expect.objectContaining({ art: 'warn', id: 'platz' })]);
    speicherApi.estimate.mockResolvedValue({ quota: 10e9, usage: 9.9e9 });
    expect(await app.store.fotoAufnehmen(bild, ziel)).toBeNull();
    expect(app.store.S.meldungen.some((m) => /Kein Foto möglich/.test(m.text))).toBe(true);
    expect(app.store.fotoGesperrt()).toMatch(/Kein Foto möglich/);
    expect(platzFuerFoto(null)).toEqual({ art: 'ok' });
  });

  it('Löschen scheitert: Foto und Dateiname bleiben', async () => {
    const app = await mitProjekt();
    const meta = (await app.store.fotoAufnehmen(bild, await mitHeizflaeche(app)))!;
    const spion = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw fehler('UnknownError');
    });
    await expect(app.store.fotosEntfernen('EH013', [meta.foto_id])).rejects.toThrow();
    expect(app.store.S.aufnahmen.get('EH013')!.raeume[2].heizflaechen[0].fotos).toEqual([meta.dateiname]);
    spion.mockRestore();
    await app.store.fotosEntfernen('EH013', [meta.foto_id]);
    expect(app.store.S.aufnahmen.get('EH013')!.raeume[2].heizflaechen[0].fotos).toEqual([]);
    expect(await app.db.fotoBlobIds()).toEqual([]);
  });

  it('Abgleich meldet Abweichungen; fehlender Eintrag wird beim Öffnen nachgetragen', async () => {
    const app = await mitProjekt();
    const meta = (await app.store.fotoAufnehmen(bild, await mitHeizflaeche(app)))!;
    await app.sich.allesGespeichert();
    const a = structuredClone(app.store.S.aufnahmen.get('EH013')!);
    expect(fotosAbgleichen([a], [meta], new Set([meta.foto_id]))).toEqual({ ohneFoto: [], ohneEintrag: [], ohneDatei: [] });
    a.raeume[2].heizflaechen[0].fotos = ['gibtsnicht.jpg'];
    expect(fotosAbgleichen([a], [meta], new Set())).toEqual({ ohneFoto: ['gibtsnicht.jpg'], ohneEintrag: [meta.dateiname], ohneDatei: [meta.dateiname] });
    a.raeume[2].heizflaechen[0].fotos = [];
    await app.db.aufnahmeSpeichern(a);
    const neu = await neustart();
    expect(neu.store.S.aufnahmen.get('EH013')!.raeume[2].heizflaechen[0].fotos).toEqual([meta.dateiname]);
  });
});

describe('Nr. 13: Speicher schützen', () => {
  it('fordert beim Start dauerhaften Speicher an', async () => {
    speicherApi.persisted.mockResolvedValue(false);
    speicherApi.persist.mockClear();
    const app = await neustart();
    await schlaf(10);
    expect(speicherApi.persist).toHaveBeenCalled();
    expect(app.store.S.speicher.persistent).toBe(true);
  });

  it('gelber Balken: nicht Home-Bildschirm, nicht persistent, unter 2 GB frei', () => {
    const gut = { frei: 5e9, belegt: 0, gesamt: 5e9, persistent: true };
    expect(speicherWarnungen(gut, true)).toEqual([]);
    expect(speicherWarnungen({ ...gut, frei: 1e9, persistent: false }, false)).toHaveLength(3);
  });
});

describe('Weiterarbeiten nach Absturz', () => {
  it('öffnet Projekt und Heizfläche wieder, alle Eingaben sind da', async () => {
    const app = await mitProjekt();
    await mitHeizflaeche(app);
    app.store.gehe({ name: 'hf', eid: 'EH013', rid: 'EH013-R03', hfid: 'h1' });
    app.store.aendern('EH013', (a) => (a.raeume[2].heizflaechen[0].notiz = 'letzte Eingabe'));
    await schlaf(30); // App wird beendet
    const neu = await neustart();
    expect(neu.store.S.projekt?.projekt_id).toBe('beispiel');
    expect(neu.store.S.route).toEqual({ name: 'hf', eid: 'EH013', rid: 'EH013-R03', hfid: 'h1' });
    expect(neu.store.S.aufnahmen.get('EH013')!.raeume[2].heizflaechen[0].notiz).toBe('letzte Eingabe');
  });

  it('gibt es die Heizfläche nicht mehr, öffnet der Raum; gibt es die Einheit nicht, das Projekt', async () => {
    const app = await mitProjekt();
    expect(app.store.routeWiederherstellen({ name: 'hf', eid: 'EH013', rid: 'EH013-R03', hfid: 'weg' })).toEqual({ name: 'raum', eid: 'EH013', rid: 'EH013-R03' });
    expect(app.store.routeWiederherstellen({ name: 'raum', eid: 'EH013', rid: 'weg' })).toEqual({ name: 'einheit', eid: 'EH013' });
    expect(app.store.routeWiederherstellen({ name: 'einheit', eid: 'weg' })).toEqual({ name: 'projekt' });
  });

  it('nach dem Schließen des Projekts beginnt die App auf der Startseite', async () => {
    const app = await mitProjekt();
    await app.sich.allesGespeichert();
    app.store.projektSchliessen();
    await schlaf(30);
    const neu = await neustart();
    expect(neu.store.S.route).toEqual({ name: 'start' });
    expect(neu.store.S.projekt).toBeNull();
  });
});

describe('Nur ein Fenster', () => {
  it('Web Locks: zweites Fenster ist gesperrt und startet, wenn das erste schließt', async () => {
    let frei: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (_n: string, fn: () => Promise<unknown>) => {
        const p = frei.then(fn);
        frei = p;
        return p;
      },
    } as unknown as LockManager;
    const gesperrt = vi.fn();
    const ersteFrei = await fensterSperren(gesperrt, { locks, geduld: 20 });
    expect(gesperrt).not.toHaveBeenCalled();
    let zweitesAktiv = false;
    const zweites = fensterSperren(gesperrt, { locks, geduld: 20 }).then((f) => {
      zweitesAktiv = true;
      return f;
    });
    await schlaf(60);
    expect(gesperrt).toHaveBeenCalledTimes(1);
    expect(zweitesAktiv).toBe(false);
    ersteFrei();
    (await zweites)();
    expect(zweitesAktiv).toBe(true);
  });

  it('ohne Web Locks über BroadcastChannel', async () => {
    const gesperrt = vi.fn();
    const ersteFrei = await fensterSperren(gesperrt, { Kanal: BroadcastChannel, abstand: 40 });
    const zweites = fensterSperren(gesperrt, { Kanal: BroadcastChannel, abstand: 40 });
    await schlaf(150);
    expect(gesperrt).toHaveBeenCalledTimes(1);
    ersteFrei();
    (await zweites)();
  });

  it('ohne beide Verfahren startet die App normal', async () => {
    await expect(fensterSperren(vi.fn(), {})).resolves.toBeTypeOf('function');
  });
});

describe('Service Worker: Updates nur auf Knopfdruck', () => {
  class CacheAttrappe {
    inhalt = new Map<string, string>();
    async addAll(l: { url: string }[]) {
      for (const r of l) this.inhalt.set(r.url, await netz(r.url));
    }
    async put(k: string, r: Response) {
      this.inhalt.set(k, await r.text());
    }
    async match(k: string | { url: string }) {
      const url = typeof k === 'string' ? k : './' + new URL(k.url).pathname.slice(1);
      const t = this.inhalt.get(url);
      return t === undefined ? undefined : new Response(t);
    }
  }
  let netz: (url: string) => Promise<string>;
  let speicher: Map<string, CacheAttrappe>;
  const caches = {
    open: async (n: string) => {
      if (!speicher.has(n)) speicher.set(n, new CacheAttrappe());
      return speicher.get(n)!;
    },
    has: async (n: string) => speicher.has(n),
    keys: async () => [...speicher.keys()],
    delete: async (n: string) => speicher.delete(n),
  };
  const vorlage = readFileSync(join(__dirname, '../src/sw-vorlage.js'), 'utf-8');

  function worker(version: string) {
    const h: Record<string, (e: unknown) => void> = {};
    const skipWaiting = vi.fn(async () => undefined);
    const self = { addEventListener: (n: string, f: (e: unknown) => void) => (h[n] = f), skipWaiting, clients: { claim: async () => undefined }, location: { origin: 'https://app' } };
    class Anfrage {
      constructor(public url: string) {}
    }
    vm.runInNewContext(vorlage.replace('__VERSION__', version).replace('__DATEIEN__', '["./", "./index.html"]'), {
      self, caches, Response, URL, Request: Anfrage,
      fetch: async () => {
        throw new Error('offline');
      },
    });
    const ereignis = async (n: string, zusatz: object = {}) => {
      let p: Promise<unknown> = Promise.resolve();
      h[n]({ waitUntil: (x: Promise<unknown>) => (p = x), ...zusatz });
      await p;
    };
    return {
      skipWaiting,
      install: () => ereignis('install'),
      activate: () => ereignis('activate'),
      nachricht: async (data: string) => {
        let antwort: unknown;
        await ereignis('message', { data, ports: [{ postMessage: (d: unknown) => (antwort = d) }] });
        return antwort as { eigene?: string; laufend?: string; ok?: boolean };
      },
      start: async () => {
        let p!: Promise<Response>;
        h['fetch']({ request: { method: 'GET', mode: 'navigate', url: 'https://app/index.html' }, respondWith: (x: Promise<Response>) => (p = x) });
        return (await p).text();
      },
    };
  }

  it('neue Version wird geladen, aber erst nach dem Knopf benutzt; Offline-Start geht immer', async () => {
    speicher = new Map();
    netz = async () => 'v1';
    const w1 = worker('1');
    await w1.install();
    await w1.activate();
    expect(await w1.start()).toBe('v1');

    netz = async () => 'v2';
    const w2 = worker('2');
    await w2.install();
    expect(w2.skipWaiting).not.toHaveBeenCalled();
    expect(await w1.start()).toBe('v1');
    // Der Browser aktiviert den neuen Worker nach dem Beenden der App von selbst: weiter alte Version.
    await w2.activate();
    expect(await w2.start()).toBe('v1');
    expect(await w2.nachricht('stand')).toEqual({ eigene: 'aufnahme-2', laufend: 'aufnahme-1' });

    expect(await w2.nachricht('uebernehmen')).toEqual({ ok: true });
    expect(await w2.start()).toBe('v2');
    expect(await w2.nachricht('stand')).toEqual({ eigene: 'aufnahme-2', laufend: 'aufnahme-2' });
  });

  it('Wechsel von einer Version vor 1.7.0 und geräumter Cache: eigene Version', async () => {
    speicher = new Map([['aufnahme-alt', new CacheAttrappe()]]);
    netz = async () => 'v3';
    const w = worker('3');
    await w.install();
    await w.activate();
    expect(await w.start()).toBe('v3');
    expect(speicher.has('aufnahme-alt')).toBe(false);
    speicher.delete('aufnahme-3');
    netz = async () => 'v4';
    const w4 = worker('4');
    await w4.install();
    expect(await w4.start()).toBe('v4');
  });
});
