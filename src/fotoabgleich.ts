// Abgleich der Fotolisten in den Aufnahmen mit den gespeicherten Fotos (seit 1.7.0).
import type { EinheitAufnahme, FotoMeta } from './model';

interface FotoHalter {
  bezug_id: string;
  obj: { fotos: string[]; geaendert_am: string | null };
}

/** Alle Objekte der Einheit, die eine Fotoliste haben. */
export function fotoHalter(a: EinheitAufnahme): FotoHalter[] {
  const l: FotoHalter[] = [];
  for (const r of a.raeume) {
    for (const h of r.heizflaechen) l.push({ bezug_id: h.hf_id, obj: h });
    for (const f of r.fenster) l.push({ bezug_id: f.fenster_id, obj: f });
  }
  for (const q of a.pruefpunkte ?? []) l.push({ bezug_id: q.id, obj: q });
  for (const p of a.heizzentrale?.punkte ?? []) l.push({ bezug_id: p.punkt_id, obj: p });
  for (const g of a.heizzentrale?.abgaenge ?? []) l.push({ bezug_id: g.abgang_id, obj: g });
  return l;
}

export function hatFotoname(a: EinheitAufnahme, dateiname: string): boolean {
  return fotoHalter(a).some((h) => h.obj.fotos.includes(dateiname));
}

/**
 * Trägt gespeicherte Fotos nach, deren Dateiname in der Aufnahme fehlt (App genau zwischen zwei Speichervorgängen
 * beendet). Gibt die Zahl der nachgetragenen Fotos zurück.
 */
export function fotosNachtragen(a: EinheitAufnahme, metas: FotoMeta[], jetzt: string): number {
  const halter = fotoHalter(a);
  const namen = new Set(halter.flatMap((h) => h.obj.fotos));
  let n = 0;
  for (const m of metas) {
    if (m.einheit_id !== a.einheit_id || namen.has(m.dateiname)) continue;
    const h = halter.find((x) => x.bezug_id === m.bezug_id);
    if (!h) continue;
    h.obj.fotos.push(m.dateiname);
    h.obj.geaendert_am = jetzt;
    n++;
  }
  if (n) a.geaendert_am = jetzt;
  return n;
}

export interface Abgleich {
  /** In der Aufnahme genannt, aber nicht gespeichert */
  ohneFoto: string[];
  /** Gespeichert, aber keinem Datensatz zugeordnet (Datei kommt trotzdem ins ZIP) */
  ohneEintrag: string[];
  /** Metadaten vorhanden, Bilddatei fehlt */
  ohneDatei: string[];
}

export function fotosAbgleichen(aufnahmen: EinheitAufnahme[], metas: FotoMeta[], blobIds: Set<string> | null): Abgleich {
  const erg: Abgleich = { ohneFoto: [], ohneEintrag: [], ohneDatei: [] };
  for (const a of aufnahmen) {
    const namen = new Set(fotoHalter(a).flatMap((h) => h.obj.fotos));
    const eigene = metas.filter((m) => m.einheit_id === a.einheit_id);
    const gespeichert = new Set(eigene.map((m) => m.dateiname));
    for (const n of namen) if (!gespeichert.has(n)) erg.ohneFoto.push(n);
    for (const m of eigene) {
      if (!namen.has(m.dateiname)) erg.ohneEintrag.push(m.dateiname);
      if (blobIds && !blobIds.has(m.foto_id)) erg.ohneDatei.push(m.dateiname);
    }
  }
  return erg;
}

export function abgleichTexte(g: Abgleich): string[] {
  const liste = (l: string[]) => l.slice(0, 5).join(', ') + (l.length > 5 ? ` … (+${l.length - 5})` : '');
  const t: string[] = [];
  if (g.ohneFoto.length) t.push(`${g.ohneFoto.length} Fotos stehen in der Aufnahme, sind aber nicht gespeichert: ${liste(g.ohneFoto)}`);
  if (g.ohneDatei.length) t.push(`${g.ohneDatei.length} Fotos ohne Bilddatei: ${liste(g.ohneDatei)}`);
  if (g.ohneEintrag.length) t.push(`${g.ohneEintrag.length} Fotos ohne Zuordnung (werden mit exportiert): ${liste(g.ohneEintrag)}`);
  return t;
}
