// Abend-Export in Teilen (seit 1.7.0): alles seit dem letzten Export, je Teil höchstens ca. 100 MB.
// Jeder Teil enthält aufnahme.json und alle CSV-Dateien vollständig, die Fotos sind auf die Teile verteilt. So ist jeder
// Teil für sich lesbar, und nach dem ersten geteilten Teil sind alle Eingaben gesichert.
import * as DB from './db';
import type { EinheitAufnahme, FotoMeta } from './model';
import { fotoNichtExportiert, hatUnexportierteAenderungen, zipErstellen, type ExportErgebnis } from './export';
import { fotosDerEinheit, melden, S } from './store';
import { abgleichTexte, fotosAbgleichen } from './fotoabgleich';
import { dateiZeit, zeitVergleich } from './util';

/** Höchstens so viele Fotobytes je Teil; mit JSON und CSV bleibt ein Teil unter ca. 100 MB. */
export const TEIL_MAX = 95 * 1024 * 1024;

export const sortiert = (fotos: FotoMeta[]): FotoMeta[] =>
  [...fotos].sort((x, y) => x.einheit_id.localeCompare(y.einheit_id) || x.dateiname.localeCompare(y.dateiname));

/** Verteilt die Fotos der Reihe nach auf Teile. Ohne Fotos entsteht genau ein Teil (nur Daten). */
export function fotosAufteilen(fotos: FotoMeta[], max = TEIL_MAX): FotoMeta[][] {
  const teile: FotoMeta[][] = [[]];
  let groesse = 0;
  for (const f of fotos) {
    if (teile[teile.length - 1].length > 0 && groesse + f.groesse > max) {
      teile.push([]);
      groesse = 0;
    }
    teile[teile.length - 1].push(f);
    groesse += f.groesse;
  }
  return teile;
}

/** Alle Einheiten mit Änderungen oder Fotos seit dem letzten Export. */
export function deltaAuswahl(): { aufnahmen: EinheitAufnahme[]; fotos: FotoMeta[] } {
  const aufnahmen = alleAufnahmen().filter(
    (a) => hatUnexportierteAenderungen(a) || fotosDerEinheit(a.einheit_id).some(fotoNichtExportiert),
  );
  return { aufnahmen, fotos: sortiert(aufnahmen.flatMap((a) => fotosDerEinheit(a.einheit_id)).filter(fotoNichtExportiert)) };
}

function alleAufnahmen(): EinheitAufnahme[] {
  return S.projekt!.einheiten.map((e) => S.aufnahmen.get(e.einheit_id)).filter((a): a is EinheitAufnahme => !!a);
}

export interface ExportLauf {
  projekt_id: string;
  einheiten: string[];
  teile: FotoMeta[][];
  zeit: Date;
  /** Zusatz im Dateinamen, wenn in derselben Minute schon ein Export begonnen wurde */
  zusatz: string;
}

let letzterName = '';
let gleiche = 0;

/** Export planen. null, wenn nichts Neues da ist. */
export function laufPlanen(max = TEIL_MAX, zeit = new Date()): ExportLauf | null {
  const { aufnahmen, fotos } = deltaAuswahl();
  if (aufnahmen.length === 0) return null;
  const name = `${S.projekt!.projekt_id}_${dateiZeit(zeit)}`;
  gleiche = name === letzterName ? gleiche + 1 : 1;
  letzterName = name;
  return {
    projekt_id: S.projekt!.projekt_id,
    einheiten: aufnahmen.map((a) => a.einheit_id),
    teile: fotosAufteilen(fotos, max),
    zeit,
    // Sonst würde der zweite Export in derselben Minute den ersten in OneDrive überschreiben.
    zusatz: gleiche > 1 ? `-${gleiche}` : '',
  };
}

/** Baut einen Teil (nr ab 1). Immer nur einen Teil zugleich im Speicher halten. */
export async function teilBauen(lauf: ExportLauf, nr: number, fortschritt?: (n: number, g: number) => void): Promise<ExportErgebnis> {
  if (S.projekt?.projekt_id !== lauf.projekt_id) throw new Error('Das Projekt wurde gewechselt.');
  const von = lauf.teile.length;
  return zipErstellen({
    projekt: S.projekt,
    aufnahmen: lauf.einheiten.map((id) => S.aufnahmen.get(id)).filter((a): a is EinheitAufnahme => !!a),
    // Inzwischen gelöschte Fotos auslassen
    fotos: lauf.teile[nr - 1].filter((f) => S.fotos.has(f.foto_id)),
    art: 'delta',
    umfang: 'Gesamtes Projekt',
    umfangKurz: `alle${lauf.zusatz}_Teil${nr}von${von}`,
    teil: { nr, von },
    namenszeit: lauf.zeit,
    fotoLaden: async (id) => (await DB.fotoBlobLaden(id))?.blob,
    fortschritt,
  });
}

/** Nach erfolgreichem Teilen: genau die Inhalte dieser Datei als exportiert vermerken. */
export async function alsExportiertMarkieren(erg: ExportErgebnis, einheiten: string[]): Promise<void> {
  const neuer = (a: EinheitAufnahme) => zeitVergleich(erg.exportZeit, a.letzter_export) > 0;
  const aufnahmen = () => einheiten.map((id) => S.aufnahmen.get(id)).filter((a): a is EinheitAufnahme => !!a);
  const metas = () =>
    erg.fotosExportiert
      // Inzwischen gelöschte Fotos nicht wieder anlegen
      .filter((m) => S.fotos.has(m.foto_id))
      .map((m) => ({ ...m, exportiert_am: m.exportiert_am ?? erg.exportZeit }));
  await DB.exportMarkieren(() => ({
    aufnahmen: aufnahmen().map((a) => (neuer(a) ? { ...a, letzter_export: erg.exportZeit } : a)),
    metas: metas(),
  }));
  for (const a of aufnahmen()) if (neuer(a)) a.letzter_export = erg.exportZeit;
  for (const m of metas()) S.fotos.set(m.foto_id, m);
  melden();
}

/** Nur JSON und CSV aller Einheiten, ohne Fotos. Markiert nichts als exportiert. */
export function sicherungOhneFotos(): Promise<ExportErgebnis> {
  return zipErstellen({
    projekt: S.projekt!,
    aufnahmen: alleAufnahmen(),
    fotos: [],
    art: 'komplett',
    umfang: 'Gesamtes Projekt, Sicherung ohne Fotos',
    umfangKurz: 'alle_Sicherung-ohne-Fotos',
    fotoLaden: async () => undefined,
  });
}

/** Vor dem Export: Dateinamen in den Aufnahmen gegen die gespeicherten Fotos prüfen. Texte der Abweichungen. */
export async function vorExportPruefen(aufnahmen: EinheitAufnahme[]): Promise<string[]> {
  let ids: Set<string> | null = null;
  try {
    ids = new Set(await DB.fotoBlobIds());
  } catch {
    /* Prüfung der Bilddateien entfällt, fehlende meldet dann der Export selbst */
  }
  return abgleichTexte(fotosAbgleichen(aufnahmen, [...S.fotos.values()], ids));
}
