// Seit 1.7.0: Was ist in einer Einheit noch offen? Nur Hinweise vor „fertig“, sperrt nichts. Reine Logik.
import type { EinheitAufnahme, EinheitStatus, PlanEinheit } from './model';
import { HZ_PUNKTE } from './model';
import { ppOffen, raumAnnahmenOffen } from './annahmen';
import { hzErfasst } from './projekt';
import { heizflaecheFehltVermutlich, raumMaengel } from './pruefung';

export type OffenerPunkt =
  | { art: 'raum'; rid: string; text: string }
  | { art: 'pruefpunkt'; id: string; text: string }
  | { art: 'hz'; id: string; text: string };

export function offenePunkte(a: EinheitAufnahme, pe: PlanEinheit | undefined): OffenerPunkt[] {
  const l: OffenerPunkt[] = [];
  const planRaum = new Map((pe?.raeume ?? []).map((r) => [r.raum_id, r]));
  for (const r of a.raeume) {
    if (r.zustand !== 'vorhanden' || r.im_plan_entfallen) continue;
    const gruende: string[] = [];
    if (!r.erledigt) gruende.push('nicht fertig');
    else {
      if (r.heizflaechen.length === 0 && r.keine_heizflaeche !== true)
        gruende.push(heizflaecheFehltVermutlich(r) ? 'keine Heizfläche erfasst, Raum hat Wärmebedarf' : 'keine Heizfläche erfasst, nicht bestätigt');
      gruende.push(...raumMaengel(r).map((m) => m.text));
    }
    if (raumAnnahmenOffen(r, planRaum.get(r.raum_id)) > 0) gruende.push('Annahme offen');
    if (gruende.length) l.push({ art: 'raum', rid: r.raum_id, text: `${r.nr} ${r.name}: ${gruende.join(', ')}` });
  }
  const planPp = new Map((pe?.pruefpunkte ?? []).map((d) => [d.id, d]));
  for (const q of a.pruefpunkte ?? []) if (ppOffen(q, planPp.get(q.id))) l.push({ art: 'pruefpunkt', id: q.id, text: `Prüfpunkt: ${q.text}` });
  if (a.heizzentrale) {
    for (const d of HZ_PUNKTE) {
      const p = a.heizzentrale.punkte.find((x) => x.punkt_id === d.punkt_id);
      if (!p || !hzErfasst(p)) l.push({ art: 'hz', id: d.punkt_id, text: `${d.bezeichnung}: nicht erfasst` });
    }
    if (a.heizzentrale.abgaenge.length === 0) l.push({ art: 'hz', id: 'heizkreise', text: 'Heizkreise: keiner erfasst' });
  }
  return l;
}

/**
 * Nächste offene Einheit nach Termin: zuerst die späteren des Tages, dann die früher ausgelassenen desselben Tages,
 * dann die übrigen Tage. tage: nach Tag gruppiert und nach Termin sortiert.
 */
export function naechsteEinheit(
  tage: readonly (readonly [string, PlanEinheit[]])[],
  status: (eid: string) => EinheitStatus | undefined,
  eid: string,
): PlanEinheit | null {
  const t = tage.findIndex(([, l]) => l.some((e) => e.einheit_id === eid));
  if (t < 0) return null;
  const tag = tage[t][1];
  const i = tag.findIndex((e) => e.einheit_id === eid);
  const reihe = [...tag.slice(i + 1), ...tag.slice(0, i), ...tage.slice(t + 1).flatMap(([, l]) => l), ...tage.slice(0, t).flatMap(([, l]) => l)];
  return reihe.find((e) => { const s = status(e.einheit_id); return s === 'offen' || s === 'in_arbeit'; }) ?? null;
}

/** Tag, der auf der Projektseite aufgeklappt ist: heute, sonst der nächste Begehungstag, sonst der letzte. */
export function offenerTag(tage: readonly string[], heute: string): string | null {
  const mit = tage.filter((t) => t !== '');
  return mit.find((t) => t >= heute) ?? mit[mit.length - 1] ?? tage[0] ?? null;
}
