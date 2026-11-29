// Plausibilitätsprüfungen der Aufnahme. Nur Hinweise für die Bedienung: Sie sperren nichts,
// ändern keine Daten und gehen nicht in den Export ein.
import type { EinheitAufnahme, Heizflaeche, Raum } from './model';

/** Schwerer Mangel einer Heizfläche, der vor „Raum erledigt“ und vor dem Export gemeldet wird. */
export type HfMangel = 'leer' | 'ohne_art';

/** true, wenn keine Bauhöhe, Baulänge und Bautiefe eingetragen ist. */
function ohneMasse(h: Heizflaeche): boolean {
  return h.bauhoehe_mm.wert === null && h.baulaenge_mm.wert === null && h.bautiefe_mm.wert === null;
}

/** Nur Werte vom letzten Heizkörper vorgeschlagen, vor Ort noch nichts eingegeben. */
function nurVorschlag(h: Heizflaeche): boolean {
  return (
    h.vorschlag !== undefined &&
    h.baulaenge_mm.wert === null &&
    (h.bauhoehe_mm.wert === null || (h.bauhoehe_mm.status === 'geschätzt' && h.bauhoehe_mm.wert === h.vorschlag.bauhoehe_mm)) &&
    (h.bautiefe_mm.wert === null || h.bautiefe_mm.status === 'geschätzt') &&
    h.gliederzahl === null &&
    h.fotos.length === 0 &&
    h.notiz.trim() === ''
  );
}

/** Raum mit Wärmebedarf, ohne Heizfläche und ohne „Keine Heizfläche“: wahrscheinlich vergessen. */
export function heizflaecheFehltVermutlich(r: Raum): boolean {
  return r.zustand === 'vorhanden' && (r.heizlast_w ?? 0) > 0 && r.heizflaechen.length === 0 && r.keine_heizflaeche !== true;
}

/**
 * Leer: keine Maße und keine Fotos. Eine Fußbodenheizung hat keine Maße, sie gilt daher nicht als leer.
 * Ohne Art: Art nicht gewählt, sonst aber etwas eingetragen.
 */
export function hfMangel(h: Heizflaeche): HfMangel | null {
  if (nurVorschlag(h)) return 'leer';
  if (h.art !== 'fussbodenheizung' && ohneMasse(h) && h.fotos.length === 0) return 'leer';
  if (h.art === null) return 'ohne_art';
  return null;
}

export function hfMangelText(m: HfMangel): string {
  return m === 'leer' ? 'leer (keine Maße, keine Fotos)' : 'Art fehlt';
}

export interface HfBefund {
  hf_id: string;
  nr: number;
  mangel: HfMangel;
  text: string;
}

/** Mängel der Heizflächen eines Raums, nach Nummer sortiert. */
export function raumMaengel(r: Raum): HfBefund[] {
  const l: HfBefund[] = [];
  for (const h of r.heizflaechen) {
    const m = hfMangel(h);
    if (m) l.push({ hf_id: h.hf_id, nr: h.nr, mangel: m, text: `HK${h.nr}: ${hfMangelText(m)}` });
  }
  return l.sort((x, y) => x.nr - y.nr);
}

export interface RaumBefund {
  einheit_id: string;
  raum_id: string;
  raum: string;
  erledigt: boolean;
  maengel: HfBefund[];
}

/** Übersicht vor dem Export: alle Räume mit mangelhaften Heizflächen. */
export function exportMaengel(aufnahmen: readonly EinheitAufnahme[]): RaumBefund[] {
  const l: RaumBefund[] = [];
  for (const a of aufnahmen)
    for (const r of a.raeume) {
      const maengel = raumMaengel(r);
      if (maengel.length)
        l.push({ einheit_id: a.einheit_id, raum_id: r.raum_id, raum: `${r.nr} ${r.name}`.trim(), erledigt: r.erledigt, maengel });
    }
  return l;
}
