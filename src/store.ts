// Zentraler Zustand. Jede Änderung wird sofort in IndexedDB gespeichert (Autosave).
import { useEffect, useState } from 'preact/hooks';
import * as DB from './db';
import type { EinheitAufnahme, FotoMeta, FotoRolle, PlanEinheit, Projekt } from './model';
import { fotoVerarbeiten, naechsterDateiname } from './fotos';
import { fotoHalter, fotosNachtragen, hatFotoname } from './fotoabgleich';
import { heizzentraleErgaenzen, neueAufnahme, projektdateiLesen, projektEinspielen, type EinspielErgebnis } from './projekt';
import { isoJetzt, uuid } from './util';
import { fotoNichtExportiert, hatUnexportierteAenderungen } from './export';
import {
  allesGespeichert,
  EndgueltigerFehler,
  fehlerText,
  hatUngespeichertes,
  nachspeichern,
  projektVergessen,
  sichern,
  sicherungVerbinden,
  ungespeicherteEinheiten,
  vorgangSichern,
} from './sicherung';
import { persistAnfordern, platzFuerFoto, platzMessen, type SpeicherStand } from './speicher';

export type Route =
  | { name: 'start' }
  | { name: 'projekt' }
  | { name: 'einheit'; eid: string }
  | { name: 'raum'; eid: string; rid: string }
  | { name: 'hf'; eid: string; rid: string; hfid: string }
  | { name: 'hz'; eid: string }
  | { name: 'export'; eid?: string }
  | { name: 'einstellungen' };

interface Zustand {
  bereit: boolean;
  projekte: Projekt[];
  projekt: Projekt | null;
  aufnahmen: Map<string, EinheitAufnahme>;
  fotos: Map<string, FotoMeta>;
  route: Route;
  speicher: SpeicherStand;
  /** Datenbank ließ sich beim Start nicht öffnen: nichts anzeigen, was den Bestand überschreiben könnte. */
  startFehler: string | null;
  /** Meldungen in der Kopfzeile, bis sie weggetippt werden. */
  meldungen: Meldung[];
  /** Anzahl Fotos, die gerade umgewandelt werden */
  fotosInArbeit: number;
  /** Die App ist schon in einem anderen Fenster offen. */
  fensterGesperrt: boolean;
}

export interface Meldung {
  id: string;
  text: string;
  art: 'warn' | 'fehler';
}

export const S: Zustand = {
  bereit: false,
  projekte: [],
  projekt: null,
  aufnahmen: new Map(),
  fotos: new Map(),
  route: { name: 'start' },
  speicher: { frei: null, belegt: null, gesamt: null, persistent: null },
  startFehler: null,
  meldungen: [],
  fotosInArbeit: 0,
  fensterGesperrt: false,
};

let version = 0;
const hoerer = new Set<() => void>();
export function melden(): void {
  version++;
  for (const h of hoerer) h();
}

/** Hook: Komponente neu zeichnen, wenn sich der Zustand ändert. */
export function useStore(): number {
  const [, setV] = useState(version);
  useEffect(() => {
    const h = () => setV(version);
    hoerer.add(h);
    // Änderungen zwischen erstem Zeichnen und dieser Anmeldung nachholen. Sonst bleibt die App bei „Lädt …“
    // stehen, wenn der Speicher schneller geöffnet ist, als der Browser diesen Effekt ausführt.
    h();
    return () => {
      hoerer.delete(h);
    };
  }, []);
  return version;
}

/** Meldung in der Kopfzeile. Gleiche Kennung ersetzt die bisherige Meldung. */
export function meldungZeigen(text: string, art: Meldung['art'] = 'fehler', id: string = uuid()): void {
  S.meldungen = [...S.meldungen.filter((m) => m.id !== id && m.text !== text), { id, text, art }];
  melden();
}

export function meldungWeg(id: string): void {
  if (!S.meldungen.some((m) => m.id === id)) return;
  S.meldungen = S.meldungen.filter((m) => m.id !== id);
  melden();
}

sicherungVerbinden({ aenderung: melden, endgueltig: (t) => meldungZeigen(t) });

// ---------------- Navigation ----------------

const ROUTE_KEY = 'aufnahme.route';
const ANSICHT_KEY = 'letzte_ansicht';

interface Ansicht {
  projekt_id: string | null;
  route: Route;
}

const aktuelleAnsicht = (): Ansicht => ({ projekt_id: S.projekt?.projekt_id ?? null, route: S.route });
let ansichtOffen = false;

/** Ansicht in der Datenbank merken (Weiterarbeiten nach Absturz). localStorage nur als Ersatz. */
function ansichtMerken(): void {
  ansichtOffen = true;
  try {
    localStorage.setItem(ROUTE_KEY, JSON.stringify(aktuelleAnsicht()));
  } catch {
    /* ohne localStorage weiter */
  }
  const r = S.route;
  DB.einstellungSchreibenAktuell(ANSICHT_KEY, aktuelleAnsicht).then(
    () => {
      if (S.route === r) ansichtOffen = false;
    },
    () => undefined,
  );
}

async function ansichtLesen(): Promise<Ansicht | null> {
  const gemerkt = await DB.einstellungLesen<Ansicht>(ANSICHT_KEY);
  if (gemerkt?.route) return gemerkt;
  try {
    const x = JSON.parse(localStorage.getItem(ROUTE_KEY) ?? 'null') as Ansicht | null;
    return x?.route ? x : null;
  } catch {
    return null;
  }
}

/** Scrollstelle der Projektseite, damit man nach einer Einheit an derselben Stelle weiterarbeitet. */
let projektScroll = 0;
export function projektScrollStelle(): number {
  return projektScroll;
}

/** Seite wechseln. vonOben: Projektseite am Anfang zeigen (Export) statt an der letzten Stelle. */
export function gehe(r: Route, vonOben = false): void {
  if (S.route.name === 'projekt' && r.name !== 'projekt') projektScroll = window.scrollY || 0;
  if (r.name === 'start' || vonOben) projektScroll = 0;
  S.route = r;
  ansichtMerken();
  window.scrollTo(0, 0);
  melden();
}

/** Gemerkte Ansicht oder, falls es sie nicht mehr gibt, die nächsthöhere (Heizfläche → Raum → Einheit → Projekt). */
export function routeWiederherstellen(r: Route): Route {
  const kette: Route[] = [r];
  if (r.name === 'hf') kette.push({ name: 'raum', eid: r.eid, rid: r.rid });
  if (r.name === 'hf' || r.name === 'raum') kette.push({ name: 'einheit', eid: r.eid });
  kette.push({ name: 'projekt' });
  return kette.find(routeGueltig) ?? { name: 'start' };
}

function routeGueltig(r: Route): boolean {
  if (r.name === 'start' || r.name === 'einstellungen') return true;
  if (!S.projekt) return false;
  if (r.name === 'projekt' || (r.name === 'export' && !r.eid)) return true;
  if (!('eid' in r) || !r.eid) return false;
  const a = S.aufnahmen.get(r.eid);
  if (!a) return false;
  if (r.name === 'raum' || r.name === 'hf') {
    const raum = a.raeume.find((x) => x.raum_id === r.rid);
    if (!raum) return false;
    if (r.name === 'hf') return raum.heizflaechen.some((h) => h.hf_id === r.hfid);
  }
  return true;
}

// ---------------- Laden ----------------

export async function starten(): Promise<void> {
  S.startFehler = null;
  void persistAnfordern().then((p) => {
    S.speicher = { ...S.speicher, persistent: p };
    melden();
  });
  void platzAktualisieren();
  try {
    S.projekte = await DB.projekteLaden();
    const aktiv = await DB.einstellungLesen<string>('aktives_projekt');
    if (aktiv && S.projekte.some((p) => p.projekt_id === aktiv)) await projektOeffnen(aktiv, false);
    const ansicht = await ansichtLesen();
    if (S.projekt) S.route = { name: 'projekt' };
    if (ansicht && ansicht.projekt_id === (S.projekt?.projekt_id ?? null)) S.route = routeWiederherstellen(ansicht.route);
  } catch (e) {
    S.startFehler = fehlerText(e);
  }
  S.bereit = true;
  melden();
}

async function platzAktualisieren(): Promise<void> {
  const p = await platzMessen();
  S.speicher = { ...S.speicher, ...p };
  melden();
}

/** Speichern, wenn die App verlassen oder wieder geöffnet wird. Einmal beim Start anmelden. */
export function ereignisseAnmelden(): void {
  const sofort = () => {
    nachspeichern(true);
    if (ansichtOffen) ansichtMerken();
  };
  document.addEventListener('visibilitychange', () => {
    sofort();
    if (document.visibilityState === 'visible') void platzAktualisieren();
  });
  window.addEventListener('pagehide', sofort);
  window.addEventListener('pageshow', sofort);
  window.addEventListener('focus', () => nachspeichern());
  window.addEventListener('beforeunload', (e) => {
    if (hatUngespeichertes()) e.preventDefault();
  });
}

/** Ab dieser Version liest die App Felder der Projektdatei, die ältere Versionen übergangen haben. */
const LESEN_SEIT = [1, 8, 0];

/** true, wenn die Projektdatei mit einer älteren App-Version gelesen wurde, als LESEN_SEIT angibt. */
export function neuLesenNoetig(gelesen_mit: string | undefined): boolean {
  if (!gelesen_mit) return true;
  const v = gelesen_mit.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((v[i] ?? 0) !== LESEN_SEIT[i]) return (v[i] ?? 0) < LESEN_SEIT[i];
  }
  return false;
}

export async function projektOeffnen(projekt_id: string, navigieren = true): Promise<void> {
  const p = S.projekte.find((x) => x.projekt_id === projekt_id);
  if (!p) return;
  // Bis 1.4 gelesene Projektdateien kannten heizlast_w und pruefpunkte nicht, bis 1.5 keine Annahmen und keine
  // Fenster laut Plan, bis 1.6 nicht projekt.erfassung, bis 1.7 keine Planumrisse: einmal mit dieser Version neu lesen und wie eine neuere Fassung einspielen
  // (Aufnahmen und Bestätigungen bleiben erhalten).
  if (neuLesenNoetig(p.gelesen_mit) && p.objekt_roh) {
    let neu: Projekt | null = null;
    try {
      neu = projektdateiLesen(p.objekt_roh);
    } catch {
      neu = null;
    }
    if (neu && neu.projekt_id === p.projekt_id) {
      neu.importiert_am = p.importiert_am;
      await projektImportieren(neu, navigieren);
      return;
    }
  }
  await allesGespeichert();
  const [aufnahmen, fotos] = await Promise.all([DB.aufnahmenLaden(projekt_id), DB.fotoMetaLaden(projekt_id)]);
  S.projekt = p;
  S.aufnahmen = new Map(aufnahmen.map((a) => [a.einheit_id, a]));
  // Was noch nicht gespeichert werden konnte, ist im Arbeitsspeicher neuer als in der Datenbank.
  for (const a of ungespeicherteEinheiten(projekt_id)) S.aufnahmen.set(a.einheit_id, a);
  // Einheiten ohne Aufnahme-Datensatz anlegen (Sicherheitsnetz)
  for (const pe of p.einheiten) {
    if (!S.aufnahmen.has(pe.einheit_id)) {
      const a = neueAufnahme(p.projekt_id, pe);
      S.aufnahmen.set(pe.einheit_id, a);
      sichern(a);
    }
  }
  // Abfragen der Heizzentrale, die eine ältere Version noch nicht kannte
  for (const a of S.aufnahmen.values()) if (a.heizzentrale && heizzentraleErgaenzen(a.heizzentrale)) sichern(a);
  S.fotos = new Map(fotos.map((f) => [f.foto_id, f]));
  // Fotos, deren Dateiname nach einem Absturz in der Aufnahme fehlt, nachtragen
  for (const a of S.aufnahmen.values()) if (fotosNachtragen(a, fotos, isoJetzt())) sichern(a);
  await DB.einstellungSchreiben('aktives_projekt', projekt_id);
  if (navigieren) gehe({ name: 'projekt' });
  else melden();
}

export function projektSchliessen(): void {
  if (hatUngespeichertes() || S.fotosInArbeit > 0) {
    meldungZeigen('Es wird noch gespeichert. Projekt bitte gleich noch einmal schließen.', 'warn', 'schliessen');
    nachspeichern();
    return;
  }
  meldungWeg('schliessen');
  S.projekt = null;
  S.aufnahmen = new Map();
  S.fotos = new Map();
  DB.einstellungSchreiben('aktives_projekt', null).catch(() => undefined);
  gehe({ name: 'start' });
}

/** Neues Projekt anlegen oder neuere Fassung einspielen. */
export async function projektImportieren(neu: Projekt, navigieren = true): Promise<EinspielErgebnis | null> {
  if (!(await allesGespeichert()) || S.fotosInArbeit > 0)
    throw new Error('Es ist noch nicht alles gespeichert. Projektdatei bitte erst danach laden.');
  // Immer den Stand der Datenbank nehmen: Ein vorhandenes Projekt darf nie als neu gelten und überschrieben werden.
  S.projekte = await DB.projekteLaden();
  const vorhanden = S.projekte.find((p) => p.projekt_id === neu.projekt_id);
  if (!vorhanden) {
    const aufnahmen = neu.einheiten.map((pe) => neueAufnahme(neu.projekt_id, pe));
    await DB.projektMitAufnahmenSpeichern(neu, aufnahmen);
    S.projekte = await DB.projekteLaden();
    await projektOeffnen(neu.projekt_id, navigieren);
    return null;
  }
  const alte = await DB.aufnahmenLaden(neu.projekt_id);
  const erg = projektEinspielen(neu, alte);
  // Entfallene Einheiten mit Aufnahmen: Plandaten aus der alten Fassung behalten
  const neuIds = new Set(neu.einheiten.map((e) => e.einheit_id));
  const behalten: PlanEinheit[] = vorhanden.einheiten
    .filter((e) => !neuIds.has(e.einheit_id) && erg.aufnahmen.some((a) => a.einheit_id === e.einheit_id))
    .map((e) => ({ ...e, hinweis: `${e.hinweis ? e.hinweis + ' · ' : ''}in neuer Projektdatei nicht mehr enthalten` }));
  const p: Projekt = { ...neu, einheiten: [...neu.einheiten, ...behalten] };
  await DB.projektMitAufnahmenSpeichern(p, erg.aufnahmen);
  S.projekte = await DB.projekteLaden();
  await projektOeffnen(neu.projekt_id, navigieren);
  return erg;
}

export async function projektEntfernen(projekt_id: string): Promise<void> {
  await allesGespeichert();
  projektVergessen(projekt_id);
  await DB.projektLoeschen(projekt_id);
  S.projekte = await DB.projekteLaden();
  if (S.projekt?.projekt_id === projekt_id) projektSchliessen();
  else melden();
}

// ---------------- Ändern (Autosave) ----------------

/**
 * Ändert eine Einheit. fn bekommt die Aufnahme und einen Zeitstempel und setzt selbst
 * geaendert_am an den geänderten Unterobjekten. Die Einheit selbst wird immer markiert.
 */
export function aendern(
  eid: string,
  fn: (a: EinheitAufnahme, jetzt: string) => void,
  optionen: { statusAutomatisch?: boolean } = {},
): void {
  const a = S.aufnahmen.get(eid);
  if (!a) return;
  const jetzt = isoJetzt();
  fn(a, jetzt);
  a.geaendert_am = jetzt;
  if (optionen.statusAutomatisch !== false) {
    if (!a.zeit_start) a.zeit_start = jetzt;
    if (a.status === 'offen') a.status = 'in_arbeit';
  }
  sichern(a);
  melden();
}

/** Werden Fenster vor Ort erfasst? Standard ja; projekt.erfassung.fenster = false schaltet sie ab. */
export function fensterErfassen(): boolean {
  return S.projekt?.erfassung?.fenster !== false;
}

export function planEinheit(eid: string): PlanEinheit | undefined {
  return S.projekt?.einheiten.find((e) => e.einheit_id === eid);
}

// ---------------- Fotos ----------------

export interface FotoZiel {
  eid: string;
  praefix: string;
  rolle: FotoRolle;
  bezug_id: string;
  /** Trägt den Dateinamen in die Aufnahme ein (z. B. hf.fotos.push) und setzt geaendert_am. */
  eintragen: (a: EinheitAufnahme, dateiname: string, jetzt: string) => void;
}

/** Trägt den Dateinamen in die Aufnahme ein. Wirft, wenn es das Ziel (z. B. die Heizfläche) nicht mehr gibt. */
function fotoEintragen(a: EinheitAufnahme, ziel: FotoZiel, dateiname: string, jetzt: string): void {
  if (hatFotoname(a, dateiname)) return;
  ziel.eintragen(a, dateiname, jetzt);
  a.geaendert_am = jetzt;
  if (!a.zeit_start) a.zeit_start = jetzt;
  if (a.status === 'offen') a.status = 'in_arbeit';
}

/** Kopie der Aufnahme mit eingetragenem Foto. Die angezeigte Aufnahme bleibt unverändert. */
function mitFoto(ziel: FotoZiel, dateiname: string, jetzt: string): EinheitAufnahme {
  const a = S.aufnahmen.get(ziel.eid);
  if (!a) throw new EndgueltigerFehler('Einheit nicht gefunden.');
  const k = structuredClone(a);
  try {
    fotoEintragen(k, ziel, dateiname, jetzt);
  } catch {
    throw new EndgueltigerFehler('Das Ziel (z. B. die Heizfläche) wurde inzwischen gelöscht.');
  }
  return k;
}

let persistBeiFotoGefragt = false;

/**
 * Foto umwandeln und speichern: erst Bild und Metadaten (eine Transaktion), danach der Dateiname in der Aufnahme.
 * Fehler erscheinen in der Kopfzeile. Kann nicht gespeichert werden, bleibt das Foto im Arbeitsspeicher und wird
 * nachgespeichert (roter Balken). Gibt null zurück, wenn es (noch) nicht gespeichert ist.
 */
export async function fotoAufnehmen(datei: Blob, ziel: FotoZiel): Promise<FotoMeta | null> {
  const pid = S.projekt?.projekt_id;
  if (!persistBeiFotoGefragt && S.speicher.persistent !== true) {
    persistBeiFotoGefragt = true;
    void persistAnfordern().then((p) => {
      S.speicher = { ...S.speicher, persistent: p };
      melden();
    });
  }
  S.fotosInArbeit++;
  melden();
  try {
    if (!pid) throw new Error('Kein Projekt geöffnet.');
    mitFoto(ziel, '', isoJetzt()); // Ziel vor der Umwandlung prüfen
    const platz = await platzMessen();
    S.speicher = { ...S.speicher, ...platz };
    const urteil = platzFuerFoto(platz.frei);
    if (urteil.art === 'sperre') throw new Error(urteil.text);
    if (urteil.art === 'warnung') meldungZeigen(urteil.text, 'warn', 'platz');
    const v = await fotoVerarbeiten(datei);
    if (S.projekt?.projekt_id !== pid) throw new Error('Das Projekt wurde inzwischen gewechselt.');
    const jetzt = isoJetzt();
    mitFoto(ziel, '', jetzt); // Ziel nach der Umwandlung prüfen
    const meta: FotoMeta = {
      foto_id: uuid(),
      projekt_id: pid,
      einheit_id: ziel.eid,
      // Zähler sofort erhöhen, damit zwei Fotos kurz nacheinander nie denselben Namen bekommen.
      dateiname: naechsterDateiname(S.aufnahmen.get(ziel.eid)!, ziel.praefix),
      rolle: ziel.rolle,
      bezug_id: ziel.bezug_id,
      groesse: v.blob.size,
      breite: v.breite,
      hoehe: v.hoehe,
      erstellt_am: jetzt,
      exportiert_am: null,
    };
    const gespeichert = await vorgangSichern(meta.foto_id, `Foto ${meta.dateiname}`, async () => {
      if (S.projekt?.projekt_id !== pid) throw new Error('Projekt ist geschlossen.');
      await DB.fotoSpeichern(meta, { foto_id: meta.foto_id, blob: v.blob, thumb: v.thumb }, () => mitFoto(ziel, meta.dateiname, jetzt));
      if (S.projekt?.projekt_id !== pid) return; // wird beim nächsten Öffnen nachgetragen
      S.fotos.set(meta.foto_id, meta);
      const a = S.aufnahmen.get(ziel.eid);
      if (!a) return;
      try {
        fotoEintragen(a, ziel, meta.dateiname, jetzt);
      } catch {
        meldungZeigen(`Foto ${meta.dateiname} ist gespeichert, sein Ziel wurde aber inzwischen gelöscht.`, 'warn');
      }
      sichern(a);
    });
    return gespeichert ? meta : null;
  } catch (e) {
    meldungZeigen(`Foto nicht gespeichert: ${fehlerText(e)}`);
    return null;
  } finally {
    S.fotosInArbeit--;
    melden();
  }
}

/** Vor dem Öffnen der Kamera: Text, wenn kein Platz mehr für Fotos ist. */
export function fotoGesperrt(): string | null {
  const u = platzFuerFoto(S.speicher.frei);
  return u.art === 'sperre' ? u.text : null;
}

export function fotosVon(eid: string, bezug_id: string, rolle?: FotoRolle): FotoMeta[] {
  const l: FotoMeta[] = [];
  for (const f of S.fotos.values())
    if (f.einheit_id === eid && f.bezug_id === bezug_id && (!rolle || f.rolle === rolle)) l.push(f);
  return l.sort((x, y) => x.dateiname.localeCompare(y.dateiname));
}

export function fotosDerEinheit(eid: string): FotoMeta[] {
  const l: FotoMeta[] = [];
  for (const f of S.fotos.values()) if (f.einheit_id === eid) l.push(f);
  return l;
}

/** Löscht Fotos und entfernt die Dateinamen aus allen Listen der Einheit. */
export async function fotosEntfernen(eid: string, ids: string[], mitAenderung = true): Promise<void> {
  const a = S.aufnahmen.get(eid);
  if (!a) return;
  const namen = new Set(ids.map((id) => S.fotos.get(id)?.dateiname).filter(Boolean) as string[]);
  const jetzt = isoJetzt();
  const austragen = (x: EinheitAufnahme): EinheitAufnahme => {
    for (const { obj } of fotoHalter(x)) {
      const vorher = obj.fotos.length;
      obj.fotos = obj.fotos.filter((n) => !namen.has(n));
      if (obj.fotos.length !== vorher) obj.geaendert_am = jetzt;
    }
    if (mitAenderung) x.geaendert_am = jetzt;
    return x;
  };
  try {
    await DB.fotosLoeschen(ids, () => austragen(structuredClone(a)));
  } catch (e) {
    meldungZeigen(`Fotos nicht gelöscht: ${fehlerText(e)}`);
    throw e;
  }
  austragen(a);
  sichern(a);
  for (const id of ids) {
    S.fotos.delete(id);
    thumbFreigeben(id);
  }
  melden();
}

const thumbCache = new Map<string, string>();
export async function thumbUrl(foto_id: string): Promise<string | null> {
  const c = thumbCache.get(foto_id);
  if (c) return c;
  const b = await DB.fotoBlobLaden(foto_id);
  if (!b) return null;
  const u = URL.createObjectURL(b.thumb);
  thumbCache.set(foto_id, u);
  return u;
}

function thumbFreigeben(foto_id: string) {
  const u = thumbCache.get(foto_id);
  if (u) URL.revokeObjectURL(u);
  thumbCache.delete(foto_id);
}

// ---------------- Kennzahlen ----------------

export function unexportierteFotos(eid?: string): number {
  let n = 0;
  for (const f of S.fotos.values()) if ((!eid || f.einheit_id === eid) && fotoNichtExportiert(f)) n++;
  return n;
}

export function unexportierteEinheiten(): number {
  let n = 0;
  for (const a of S.aufnahmen.values()) if (hatUnexportierteAenderungen(a)) n++;
  return n;
}
