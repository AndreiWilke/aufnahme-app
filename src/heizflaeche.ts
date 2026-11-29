// Seit 1.7.0: Vorschlag vom letzten Heizkörper der Einheit und Wechsel der Art. Reine Logik ohne Oberfläche.
import type { EinheitAufnahme, Heizflaeche, HfArt, Messwert } from './model';
import { bautiefeAusTyp, typSetzen } from './model';
import { nachVorbefuellung } from './annahmen';

/** Zuletzt bearbeitete Heizfläche der Einheit mit gewählter Art (auch aus einem anderen Raum). */
export function letzteHeizflaeche(a: EinheitAufnahme): Heizflaeche | null {
  let letzte: Heizflaeche | null = null;
  for (const r of a.raeume)
    for (const h of r.heizflaechen)
      if (h.art !== null && (letzte === null || Date.parse(h.geaendert_am ?? '') >= Date.parse(letzte.geaendert_am ?? ''))) letzte = h;
  return letzte;
}

/**
 * Art, Typ und Bauhöhe als Vorbelegung, Maße immer „geschätzt“. Nie Länge, Ventil, Voreinstellung, Notiz oder Fotos.
 * Nur für eine neue, leere Heizfläche.
 */
export function vorschlagUebernehmen(h: Heizflaeche, von: Heizflaeche): void {
  h.art = von.art;
  if (von.art === 'platte') typSetzen(h, von.typ);
  const hoehe = von.art === 'fussbodenheizung' ? null : von.bauhoehe_mm.wert;
  h.bauhoehe_mm = hoehe === null ? { wert: null, status: null } : { wert: hoehe, status: 'geschätzt' };
  h.vorschlag = { von: von.hf_id, bauhoehe_mm: hoehe };
}

/** Bauhöhe ist noch der unveränderte Vorschlag. */
export function bauhoeheIstVorschlag(h: Heizflaeche): boolean {
  const v = h.vorschlag?.bauhoehe_mm ?? null;
  return v !== null && h.bauhoehe_mm.status === 'geschätzt' && h.bauhoehe_mm.wert === v;
}

/**
 * Bauhöhe aus der Eingabe. Ein anderer Wert als der Vorschlag gilt als gemessen. Nach der ersten Eingabe (auch nach
 * dem Antippen von „geschätzt“) ist es kein Vorschlag mehr, der Status bleibt dann wie sonst am Wert.
 */
export function bauhoeheSetzen(h: Heizflaeche, m: Messwert): void {
  h.bauhoehe_mm = bauhoeheIstVorschlag(h) ? nachVorbefuellung(h.bauhoehe_mm, m, h.vorschlag!.bauhoehe_mm) : m;
  if (h.vorschlag) h.vorschlag.bauhoehe_mm = null;
}

/**
 * Art setzen.Vorbelegungen, die nur zur bisherigen Art gehören (vorgeschlagene Bauhöhe, Bautiefe aus dem Typ),
 * entfallen; selbst eingetragene Werte bleiben.
 */
export function artSetzen(h: Heizflaeche, art: HfArt | null): void {
  if (art === h.art) return;
  if (bauhoeheIstVorschlag(h)) h.bauhoehe_mm = { wert: null, status: null };
  delete h.vorschlag;
  if (h.art === 'platte' && bautiefeAusTyp(h)) h.bautiefe_mm = { wert: null, status: null };
  h.art = art;
  if (art === 'platte' && h.typ) typSetzen(h, h.typ);
}
