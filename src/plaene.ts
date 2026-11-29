// Seit 1.8.0: Pläne einmal für das Gerät laden, unabhängig vom Projekt (nicht im Export).
// Sie liegen im vorhandenen Speicher „plaene“ unter der Kennung PLAN_GERAET; die Datenbank bleibt unverändert.
import * as DB from './db';
import type { PlanMeta } from './db';
import { planFinden, planSchluessel } from './planansicht';
import { platzFuerPlan, platzMessen } from './speicher';
import { melden } from './store';

/** Pläne auf dem Gerät, null: noch nicht gelesen. */
let bestand: PlanMeta[] | null = null;

const nachName = (a: PlanMeta, b: PlanMeta) => a.name.localeCompare(b.name, 'de', { numeric: true });

/** Liste neu lesen. Bei einem Lesefehler bleibt der bisherige Stand (kein falscher Hinweis „Pläne fehlen“). */
export async function plaeneLesen(): Promise<PlanMeta[] | null> {
  try {
    bestand = (await DB.allePlaeneListen()).sort(nachName);
    melden();
  } catch {
    /* Die Pläne sind nur eine Hilfe, Fehler stören die Aufnahme nicht. */
  }
  return bestand;
}

export function plaeneBekannt(): boolean {
  return bestand !== null;
}

/** Gerätepläne und Pläne des Projekts aus Versionen bis 1.7. */
export function plaeneFuer(projekt_id: string): { geraet: PlanMeta[]; projekt: PlanMeta[] } {
  const alle = bestand ?? [];
  return { geraet: alle.filter((p) => p.projekt_id === DB.PLAN_GERAET), projekt: alle.filter((p) => p.projekt_id === projekt_id) };
}

export function allePlaene(): PlanMeta[] {
  return bestand ?? [];
}

/** Bild zu einer Plandatei, null: nicht auf dem Gerät. */
export async function planBlob(projekt_id: string, datei: string): Promise<Blob | null> {
  // Immer der aktuelle Stand: vielleicht wurde der Plan gerade erst geladen.
  const alle = await DB.allePlaeneListen();
  const p = planFinden(
    datei,
    alle.filter((x) => x.projekt_id === DB.PLAN_GERAET),
    alle.filter((x) => x.projekt_id === projekt_id),
  );
  return p ? ((await DB.planLaden(p.plan_id))?.blob ?? null) : null;
}

/** Bildart am Dateianfang erkennen (die Endung und der gemeldete Typ sind unter iPadOS nicht verlässlich). */
export function bildArt(kopf: Uint8Array): string | null {
  const text = String.fromCharCode(...kopf.subarray(0, 12));
  if (kopf[0] === 0xff && kopf[1] === 0xd8 && kopf[2] === 0xff) return 'image/jpeg';
  if (text.startsWith('\x89PNG')) return 'image/png';
  if (text.startsWith('GIF8')) return 'image/gif';
  if (text.startsWith('RIFF') && text.slice(8) === 'WEBP') return 'image/webp';
  if (text.slice(4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1)$/.test(text.slice(8))) return 'image/heic';
  return null;
}

/** Prüft, ob der Browser das Bild wirklich lesen kann. */
async function bildPruefen(blob: Blob): Promise<void> {
  if (typeof Image === 'undefined') return; // Tests ohne Browser
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
  } catch {
    throw new Error('Das Bild lässt sich nicht lesen.');
  } finally {
    img.src = '';
    URL.revokeObjectURL(url);
  }
}

export interface PlaeneErgebnis {
  geladen: string[];
  /** „EG.pdf: kein Bild (JPG oder PNG)“ */
  fehler: string[];
  warnung: string;
}

/** Plandateien auf dem Gerät speichern. Gleicher Name ersetzt. Eine unbrauchbare Datei hält die anderen nicht auf. */
export async function plaeneSpeichern(dateien: readonly File[], fortschritt?: (n: number) => void): Promise<PlaeneErgebnis> {
  const erg: PlaeneErgebnis = { geladen: [], fehler: [], warnung: '' };
  for (const [i, d] of dateien.entries()) {
    fortschritt?.(i + 1);
    const name = d.name.normalize('NFC').trim();
    try {
      const urteil = platzFuerPlan((await platzMessen()).frei, d.size);
      if (urteil.art === 'sperre') throw new Error(urteil.text);
      if (urteil.art === 'warnung') erg.warnung = urteil.text;
      // Inhalt kopieren: Eine Datei aus OneDrive ist sonst nur ein Verweis.
      const inhalt = await d.arrayBuffer();
      const typ = bildArt(new Uint8Array(inhalt, 0, Math.min(12, inhalt.byteLength)));
      if (!typ) throw new Error('kein Bild (JPG oder PNG).');
      const blob = new Blob([inhalt], { type: typ });
      await bildPruefen(blob);
      await DB.planSpeichern({ plan_id: `${DB.PLAN_GERAET}:${planSchluessel(name)}`, projekt_id: DB.PLAN_GERAET, name, blob });
      erg.geladen.push(name);
    } catch (e) {
      erg.fehler.push(`${name}: ${(e as Error).message}`);
    }
  }
  await plaeneLesen();
  return erg;
}

export async function planEntfernen(plan_id: string): Promise<void> {
  await DB.planLoeschen(plan_id);
  await plaeneLesen();
}

export async function allePlaeneEntfernen(): Promise<void> {
  await DB.allePlaeneLoeschen();
  await plaeneLesen();
}

/** Nur für Tests. */
export function _plaeneZuruecksetzen(): void {
  bestand = null;
}
