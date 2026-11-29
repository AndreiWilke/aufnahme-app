// Autosave mit Nachspeichern (seit 1.7.0): Alles, was noch nicht sicher in der Datenbank steht, wird hier geführt und so
// lange erneut gespeichert, bis es gelungen ist. Solange die Menge nicht leer ist, zeigt die App den roten Balken.
import * as DB from './db';
import type { EinheitAufnahme } from './model';

/** Abstand des Nachspeicherns in ms. */
export const NACHSPEICHERN_MS = 3000;
/** So lange darf ein Speichervorgang dauern, bevor der Balken erscheint (sonst flackert er bei jeder Eingabe). */
const GEDULD_MS = 1500;

interface OffeneEinheit {
  a: EinheitAufnahme;
  version: number;
  laufend: number;
  seit: number;
  fehler: string | null;
}

/** Ein Vorgang außerhalb der Einheiten, z. B. ein Foto, das noch nicht gespeichert werden konnte. */
interface OffenerVorgang {
  name: string;
  ausfuehren: () => Promise<void>;
  laeuft: boolean;
  fertig: boolean;
  seit: number;
  fehler: string | null;
}

/** Wirft ausfuehren() diesen Fehler, ist ein neuer Versuch sinnlos: Der Vorgang wird beendet und gemeldet. */
export class EndgueltigerFehler extends Error {
  name = 'EndgueltigerFehler';
}

const einheiten = new Map<string, OffeneEinheit>();
const vorgaenge = new Map<string, OffenerVorgang>();
const unterwegs = new Set<Promise<unknown>>();
let uhr: ReturnType<typeof setInterval> | null = null;
let beiAenderung: () => void = () => undefined;
let beiEndgueltig: (text: string) => void = () => undefined;

export function sicherungVerbinden(h: { aenderung: () => void; endgueltig: (text: string) => void }): void {
  beiAenderung = h.aenderung;
  beiEndgueltig = h.endgueltig;
}

const schluessel = (a: { projekt_id: string; einheit_id: string }) => `${a.projekt_id}|${a.einheit_id}`;

export function fehlerText(e: unknown): string {
  const f = e as Error | null;
  if (f?.name === 'QuotaExceededError') return 'Speicher voll';
  return f?.message || f?.name || 'unbekannter Fehler';
}

function verfolgen<T>(p: Promise<T>): Promise<T> {
  unterwegs.add(p);
  const weg = () => {
    unterwegs.delete(p);
  };
  p.then(weg, weg);
  return p;
}

function uhrStellen(): void {
  const noetig = einheiten.size + vorgaenge.size > 0;
  if (noetig && !uhr) {
    uhr = setInterval(() => {
      nachspeichern();
      beiAenderung();
    }, NACHSPEICHERN_MS);
    // Balken auch dann zeigen, wenn ein Speichervorgang hängt.
    setTimeout(() => {
      if (ungespeicherteNamen().length) beiAenderung();
    }, GEDULD_MS + 50);
  } else if (!noetig && uhr) {
    clearInterval(uhr);
    uhr = null;
  }
}

function einheitSchreiben(k: string, e: OffeneEinheit): void {
  const v = e.version;
  const sichtbar = e.fehler !== null;
  e.laufend++;
  void verfolgen(
    DB.aufnahmeSpeichern(e.a).then(
      () => {
        e.laufend--;
        // Nur fertig, wenn seit diesem Schreiben nichts mehr geändert wurde.
        if (e.version === v && einheiten.get(k) === e) {
          einheiten.delete(k);
          uhrStellen();
          if (sichtbar || e.fehler !== null || Date.now() - e.seit > GEDULD_MS) beiAenderung();
        }
      },
      (err: unknown) => {
        e.laufend--;
        if (einheiten.get(k) !== e) return;
        e.fehler = fehlerText(err);
        beiAenderung();
      },
    ),
  );
}

/** Einheit sofort speichern. Scheitert es, bleibt sie in der Menge und wird nachgespeichert. */
export function sichern(a: EinheitAufnahme): void {
  const k = schluessel(a);
  let e = einheiten.get(k);
  if (!e || e.a !== a) {
    e = { a, version: 0, laufend: 0, seit: Date.now(), fehler: null };
    einheiten.set(k, e);
  }
  e.version++;
  einheitSchreiben(k, e);
  uhrStellen();
}

async function vorgangAusfuehren(id: string, v: OffenerVorgang): Promise<void> {
  v.laeuft = true;
  try {
    await v.ausfuehren();
    v.fertig = true;
    vorgaenge.delete(id);
  } catch (e) {
    if (e instanceof EndgueltigerFehler) {
      vorgaenge.delete(id);
      beiEndgueltig(`${v.name} nicht gespeichert: ${e.message}`);
    } else v.fehler = fehlerText(e);
  } finally {
    v.laeuft = false;
    uhrStellen();
    beiAenderung();
  }
}

/** Vorgang ausführen und bei Fehlern wiederholen. Löst nach dem ersten Versuch auf: true = gespeichert. */
export async function vorgangSichern(id: string, name: string, ausfuehren: () => Promise<void>): Promise<boolean> {
  const v: OffenerVorgang = { name, ausfuehren, laeuft: false, fertig: false, seit: Date.now(), fehler: null };
  vorgaenge.set(id, v);
  uhrStellen();
  await verfolgen(vorgangAusfuehren(id, v));
  return v.fertig;
}

/** Fotos, die nicht gespeichert werden können, aufgeben (nur nach Rückfrage, z. B. Speicher voll). */
export function vorgaengeVerwerfen(): void {
  for (const [id, v] of vorgaenge) if (!v.laeuft) vorgaenge.delete(id);
  uhrStellen();
  beiAenderung();
}

/**
 * Alles Offene noch einmal speichern. sofort: auch schreiben, wenn gerade ein Versuch läuft (App wird verlassen).
 */
export function nachspeichern(sofort = false): void {
  for (const [k, e] of einheiten) if (sofort || e.laufend === 0) einheitSchreiben(k, e);
  for (const [id, v] of vorgaenge) if (!v.laeuft) void verfolgen(vorgangAusfuehren(id, v));
}

/** Nachspeichern und warten. true, wenn danach alles gespeichert ist. */
export async function allesGespeichert(): Promise<boolean> {
  nachspeichern();
  for (let i = 0; i < 5 && unterwegs.size; i++) await Promise.allSettled([...unterwegs]);
  return !hatUngespeichertes();
}

export function hatUngespeichertes(): boolean {
  return einheiten.size + vorgaenge.size > 0;
}

/** Noch nicht gespeicherte Einheiten eines Projekts (für das Neuladen: der Stand im Arbeitsspeicher ist neuer). */
export function ungespeicherteEinheiten(projekt_id: string): EinheitAufnahme[] {
  return [...einheiten.values()].filter((e) => e.a.projekt_id === projekt_id).map((e) => e.a);
}

/** Projekt wurde gelöscht: nichts mehr nachspeichern. */
export function projektVergessen(projekt_id: string): void {
  for (const [k, e] of einheiten) if (e.a.projekt_id === projekt_id) einheiten.delete(k);
  uhrStellen();
}

/** Für den roten Balken: was seit Längerem oder nach einem Fehler nicht gespeichert ist. */
export function ungespeicherteNamen(): { name: string; fehler: string | null; foto: boolean }[] {
  const alt = Date.now() - GEDULD_MS;
  const l: { name: string; fehler: string | null; foto: boolean }[] = [];
  for (const e of einheiten.values())
    if (e.fehler !== null || e.seit <= alt) {
      const bez = e.a.aufgenommen_bezeichnung;
      l.push({ name: bez && bez !== e.a.einheit_id ? `${e.a.einheit_id} ${bez}` : e.a.einheit_id, fehler: e.fehler, foto: false });
    }
  for (const v of vorgaenge.values()) if (v.fehler !== null || v.seit <= alt) l.push({ name: v.name, fehler: v.fehler, foto: true });
  return l;
}
