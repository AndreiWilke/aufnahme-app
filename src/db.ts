// IndexedDB: Projekte, Aufnahmen je Einheit, Foto-Metadaten und Foto-Blobs getrennt.
// Seit 1.7.0: Die Verbindung wird bei Abbruch (iPad gesperrt, App im Hintergrund) neu geöffnet, jeder Zugriff
// wird bei Verbindungsfehlern wiederholt.
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type { EinheitAufnahme, FotoBlob, FotoMeta, Projekt } from './model';

interface AufnahmeDB extends DBSchema {
  projekte: { key: string; value: Projekt };
  einheiten: {
    key: [string, string];
    value: EinheitAufnahme;
    indexes: { projekt: string };
  };
  fotometa: {
    key: string;
    value: FotoMeta;
    indexes: { projekt: string; einheit: [string, string] };
  };
  fotoblob: { key: string; value: FotoBlob };
  einstellungen: { key: string; value: unknown };
  plaene: { key: string; value: PlanBild; indexes: { projekt: string } };
}

/** Grundriss als Bild, nur lokal auf dem Gerät (nicht im Export). */
export interface PlanBild {
  plan_id: string;
  /** Projekt (bis 1.7) oder PLAN_GERAET: gilt für alle Projekte (seit 1.8.0). */
  projekt_id: string;
  /** Gerätepläne: Dateiname mit Endung. Pläne bis 1.7: Dateiname ohne Endung. */
  name: string;
  blob: Blob;
}
export type PlanMeta = Pick<PlanBild, 'plan_id' | 'projekt_id' | 'name'> & { groesse: number };

/** Kennung der Gerätepläne im Index „projekt“. Als projekt.id nicht zulässig, deshalb nie mit einem Projekt verwechselbar. */
export const PLAN_GERAET = '*';

type Verbindung = IDBPDatabase<AufnahmeDB>;
type Speicher = StoreNames<AufnahmeDB>;

// ---------------- Verbindung ----------------

/** Pausen zwischen den (vier) Versuchen und Fristen in ms. Für Tests veränderbar. */
export const ZEITEN = { pausen: [150, 400, 1000], oeffnen: 8000, schreiben: 10000, schreibenGross: 45000, lesen: 20000 };

let dbPromise: Promise<Verbindung> | null = null;

/** Bricht nach ms mit TimeoutError ab. Unter iPadOS bleiben IndexedDB-Anfragen nach dem Sperren manchmal unbeantwortet. */
function mitFrist<T>(p: Promise<T>, ms: number, text: string, beiFrist?: () => void): Promise<T> {
  return new Promise<T>((ok, nein) => {
    const t = setTimeout(() => {
      beiFrist?.();
      const e = new Error(text);
      e.name = 'TimeoutError';
      nein(e);
    }, ms);
    p.then(
      (w) => {
        clearTimeout(t);
        ok(w);
      },
      (e) => {
        clearTimeout(t);
        nein(e);
      },
    );
  });
}

export function db(): Promise<Verbindung> {
  if (dbPromise) return dbPromise;
  let verbindung: Verbindung | null = null;
  let aufgegeben = false;
  const vergessen = () => {
    if (dbPromise === p) dbPromise = null;
  };
  const offen = openDB<AufnahmeDB>('aufnahme-app', 2, {
    upgrade(d, alt) {
      if (alt < 2) d.createObjectStore('plaene', { keyPath: 'plan_id' }).createIndex('projekt', 'projekt_id');
      if (alt >= 1) return;
      d.createObjectStore('projekte', { keyPath: 'projekt_id' });
      const e = d.createObjectStore('einheiten', { keyPath: ['projekt_id', 'einheit_id'] });
      e.createIndex('projekt', 'projekt_id');
      const fm = d.createObjectStore('fotometa', { keyPath: 'foto_id' });
      fm.createIndex('projekt', 'projekt_id');
      fm.createIndex('einheit', ['projekt_id', 'einheit_id']);
      d.createObjectStore('fotoblob', { keyPath: 'foto_id' });
      d.createObjectStore('einstellungen');
    },
    // Ein anderes Fenster will die Datenbank aktualisieren: hier schließen, beim nächsten Zugriff neu öffnen.
    blocking() {
      vergessen();
      verbindung?.close();
    },
    // Der Browser hat die Verbindung beendet (Ereignis „close“).
    terminated: vergessen,
  }).then((d) => {
    verbindung = d;
    if (aufgegeben) d.close();
    return d;
  });
  const p: Promise<Verbindung> = mitFrist(offen, ZEITEN.oeffnen, 'Der Speicher antwortet nicht.', () => {
    aufgegeben = true;
  });
  dbPromise = p;
  // Ein fehlgeschlagenes Öffnen nicht merken, sonst scheitert jeder weitere Zugriff.
  p.catch(vergessen);
  return p;
}

/** Nur für Tests: Verbindung zurücksetzen. */
export function _dbZuruecksetzen(): void {
  dbPromise = null;
}

function verwerfen(p: Promise<Verbindung> | null, d: Verbindung | null): void {
  if (p && dbPromise === p) dbPromise = null;
  try {
    // Laufende Transaktionen werden noch beendet, neue laufen über die neue Verbindung.
    d?.close();
  } catch {
    /* schon geschlossen */
  }
}

/** Fehler, bei denen ein sofortiger neuer Versuch nichts ändert. */
const ENDGUELTIG = new Set(['QuotaExceededError', 'DataCloneError', 'DataError', 'ConstraintError', 'VersionError', 'ReadOnlyError', 'TypeError', 'EndgueltigerFehler']);

function wiederholbar(e: unknown): boolean {
  return !ENDGUELTIG.has((e as Error | null)?.name ?? '');
}

/** Führt fn mit einer Verbindung aus. Bei Verbindungsfehlern neu öffnen und wiederholen. */
async function mitVerbindung<T>(fn: (d: Verbindung) => Promise<T>): Promise<T> {
  for (let versuch = 0; ; versuch++) {
    let p: Promise<Verbindung> | null = null;
    let d: Verbindung | null = null;
    try {
      p = db();
      d = await p;
      return await fn(d);
    } catch (e) {
      if (!wiederholbar(e)) throw e;
      verwerfen(p, d);
      if (versuch >= ZEITEN.pausen.length) throw e;
      await new Promise((r) => setTimeout(r, ZEITEN.pausen[versuch]));
    }
  }
}

function lesen<T>(fn: (d: Verbindung) => Promise<T>): Promise<T> {
  return mitVerbindung((d) => mitFrist(fn(d), ZEITEN.lesen, 'Lesen dauert zu lange.'));
}

/**
 * Schreibt in einer Transaktion (alles oder nichts, bis auf den Datenträger). fn wird bei jedem Versuch neu
 * aufgerufen und muss deshalb den jeweils aktuellen Stand liefern.
 */
function schreiben<N extends Speicher>(
  stores: N[],
  fn: (tx: IDBPTransaction<AufnahmeDB, N[], 'readwrite'>) => Promise<unknown>,
  frist = ZEITEN.schreiben,
): Promise<void> {
  return mitVerbindung(async (d) => {
    const tx = d.transaction(stores, 'readwrite', { durability: 'strict' });
    tx.done.catch(() => undefined); // Der Fehler kommt unten an.
    const abbrechen = () => {
      try {
        tx.abort();
      } catch {
        /* schon beendet */
      }
    };
    const lauf = (async () => {
      try {
        await fn(tx);
      } catch (e) {
        abbrechen();
        throw e;
      }
      await tx.done;
    })();
    await mitFrist(lauf, frist, 'Speichern dauert zu lange.', abbrechen);
  });
}

// ---------------- Projekte und Aufnahmen ----------------

export function projekteLaden(): Promise<Projekt[]> {
  return lesen((d) => d.getAll('projekte'));
}

export function projektSpeichern(p: Projekt): Promise<void> {
  return schreiben(['projekte'], (tx) => tx.objectStore('projekte').put(p));
}

export function aufnahmenLaden(projekt_id: string): Promise<EinheitAufnahme[]> {
  return lesen((d) => d.getAllFromIndex('einheiten', 'projekt', projekt_id));
}

export function aufnahmeSpeichern(a: EinheitAufnahme): Promise<void> {
  return schreiben(['einheiten'], (tx) => tx.objectStore('einheiten').put(a));
}

export function projektMitAufnahmenSpeichern(p: Projekt, aufnahmen: EinheitAufnahme[]): Promise<void> {
  return schreiben(
    ['projekte', 'einheiten'],
    async (tx) => {
      await tx.objectStore('projekte').put(p);
      const st = tx.objectStore('einheiten');
      // Einheiten, die es nicht mehr gibt (ohne Aufnahmen), entfernen
      const vorhanden = await st.index('projekt').getAllKeys(p.projekt_id);
      const neu = new Set(aufnahmen.map((a) => a.einheit_id));
      for (const k of vorhanden) if (!neu.has(k[1])) await st.delete(k);
      for (const a of aufnahmen) await st.put(a);
    },
    ZEITEN.schreibenGross,
  );
}

// ---------------- Fotos ----------------

export function fotoMetaLaden(projekt_id: string): Promise<FotoMeta[]> {
  return lesen((d) => d.getAllFromIndex('fotometa', 'projekt', projekt_id));
}

/**
 * Foto, Metadaten und Aufnahme in einer Transaktion. aufnahme() wird bei jedem Versuch neu gerufen und liefert eine
 * Kopie des aktuellen Stands mit eingetragenem Dateinamen.
 */
export function fotoSpeichern(meta: FotoMeta, blob: FotoBlob, aufnahme: () => EinheitAufnahme): Promise<void> {
  return schreiben(
    ['fotometa', 'fotoblob', 'einheiten'],
    async (tx) => {
      await tx.objectStore('fotoblob').put(blob);
      await tx.objectStore('fotometa').put(meta);
      await tx.objectStore('einheiten').put(aufnahme());
    },
    ZEITEN.schreibenGross,
  );
}

export function fotosLoeschen(ids: string[], aufnahme: () => EinheitAufnahme): Promise<void> {
  return schreiben(['fotometa', 'fotoblob', 'einheiten'], async (tx) => {
    for (const id of ids) {
      await tx.objectStore('fotometa').delete(id);
      await tx.objectStore('fotoblob').delete(id);
    }
    await tx.objectStore('einheiten').put(aufnahme());
  });
}

export function fotoBlobLaden(foto_id: string): Promise<FotoBlob | undefined> {
  return lesen((d) => d.get('fotoblob', foto_id));
}

/** IDs aller gespeicherten Fotodateien (ohne die Dateien zu laden). */
export function fotoBlobIds(): Promise<string[]> {
  return lesen((d) => d.getAllKeys('fotoblob'));
}

/** Exportstand speichern. liefern() wird bei jedem Versuch neu gerufen. */
export function exportMarkieren(liefern: () => { aufnahmen: EinheitAufnahme[]; metas: FotoMeta[] }): Promise<void> {
  return schreiben(['einheiten', 'fotometa'], async (tx) => {
    const stand = liefern();
    for (const a of stand.aufnahmen) await tx.objectStore('einheiten').put(a);
    for (const m of stand.metas) await tx.objectStore('fotometa').put(m);
  });
}

export function projektLoeschen(projekt_id: string): Promise<void> {
  return schreiben(
    // Pläne bleiben auf dem Gerät (seit 1.8.0).
    ['projekte', 'einheiten', 'fotometa', 'fotoblob'],
    async (tx) => {
      await tx.objectStore('projekte').delete(projekt_id);
      const eKeys = await tx.objectStore('einheiten').index('projekt').getAllKeys(projekt_id);
      for (const k of eKeys) await tx.objectStore('einheiten').delete(k);
      const fotoIds = await tx.objectStore('fotometa').index('projekt').getAllKeys(projekt_id);
      for (const id of fotoIds) {
        await tx.objectStore('fotometa').delete(id);
        await tx.objectStore('fotoblob').delete(id);
      }
    },
    ZEITEN.schreibenGross,
  );
}

// ---------------- Einstellungen ----------------

export async function einstellungLesen<T>(key: string): Promise<T | undefined> {
  return (await lesen((d) => d.get('einstellungen', key))) as T | undefined;
}

export function einstellungSchreiben(key: string, value: unknown): Promise<void> {
  return schreiben(['einstellungen'], (tx) => tx.objectStore('einstellungen').put(value, key));
}

/** Wie einstellungSchreiben, der Wert wird bei jedem Versuch neu geholt (immer der neueste Stand). */
export function einstellungSchreibenAktuell(key: string, wert: () => unknown): Promise<void> {
  return schreiben(['einstellungen'], (tx) => tx.objectStore('einstellungen').put(wert(), key));
}

// ---------------- Pläne (Grundrisse als Bilder) ----------------

const planMeta = (p: PlanBild): PlanMeta => ({ plan_id: p.plan_id, projekt_id: p.projekt_id, name: p.name, groesse: p.blob?.size ?? 0 });

/** Alle Pläne auf dem Gerät (Gerätepläne und Pläne aller Projekte bis 1.7). */
export async function allePlaeneListen(): Promise<PlanMeta[]> {
  return (await lesen((d) => d.getAll('plaene'))).map(planMeta);
}

export function allePlaeneLoeschen(): Promise<void> {
  return schreiben(['plaene'], (tx) => tx.objectStore('plaene').clear());
}

export async function plaeneListen(projekt_id: string): Promise<PlanMeta[]> {
  const alle = await lesen((d) => d.getAllFromIndex('plaene', 'projekt', projekt_id));
  return alle.map(planMeta).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
}

export function planLaden(plan_id: string): Promise<PlanBild | undefined> {
  return lesen((d) => d.get('plaene', plan_id));
}

export function planSpeichern(p: PlanBild): Promise<void> {
  return schreiben(['plaene'], (tx) => tx.objectStore('plaene').put(p), ZEITEN.schreibenGross);
}

export function planLoeschen(plan_id: string): Promise<void> {
  return schreiben(['plaene'], (tx) => tx.objectStore('plaene').delete(plan_id));
}
