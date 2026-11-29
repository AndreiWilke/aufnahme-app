// Seit 1.8.0: Was die Plan-Ansicht zeigt (Einheit, Ersatzwohnung, Raum) und wie weit sie zoomt.
// Reine Logik ohne Oberfläche und ohne Datenbank.
import type { EinheitAufnahme, PlanEinheit, PlanErsatz, PlanPunkt, Projekt, Umriss } from './model';

// ---------------- Dateinamen ----------------

/** Vergleichsform eines Dateinamens: Groß/Klein, Umlaut-Schreibweise und .jpeg/.jpg machen keinen Unterschied. */
export function planSchluessel(datei: string): string {
  return datei.normalize('NFC').trim().toLowerCase().replace(/\.jpeg$/, '.jpg');
}

/** „EG.jpg“ → „EG“, „2. OG.jpg“ → „2. OG“ */
export function planTitel(datei: string): string {
  return datei.replace(/\.(jpe?g|png|webp|gif|heic|heif)$/i, '');
}

/** Alle Plandateien, auf die die Projektdatei verweist, ohne Doppelte, in Reihenfolge der Datei. */
export function plandateienDesProjekts(p: Pick<Projekt, 'einheiten'>): string[] {
  const l = new Map<string, string>();
  const dazu = (d?: string) => d && !l.has(planSchluessel(d)) && l.set(planSchluessel(d), d);
  for (const e of p.einheiten) {
    for (const m of e.plaene ?? []) dazu(m.datei);
    for (const x of e.ersatz) dazu(x.plan?.datei);
    for (const r of e.raeume) dazu(r.plan?.datei);
  }
  return [...l.values()];
}

export interface PlanVorhanden {
  plan_id: string;
  name: string;
}

/** Plan zu einer Datei: zuerst die Gerätepläne (Name mit Endung), dann die Projektpläne bis 1.7 (Name ohne Endung). */
export function planFinden<T extends PlanVorhanden>(datei: string, geraet: readonly T[], projekt: readonly T[]): T | undefined {
  const s = planSchluessel(datei);
  return geraet.find((p) => planSchluessel(p.name) === s) ?? projekt.find((p) => planSchluessel(p.name) === planTitel(s));
}

export function fehlendePlaene(p: Pick<Projekt, 'einheiten'>, geraet: readonly PlanVorhanden[], projekt: readonly PlanVorhanden[]): string[] {
  return plandateienDesProjekts(p).filter((d) => !planFinden(d, geraet, projekt));
}

// ---------------- Ansicht ----------------

/** Wie groß die Markierung erscheint: Anteil der Ansicht und kleinster Ausschnitt (Anteil der langen Bildseite). */
export interface ZoomRegel {
  anteil: number;
  mindest: number;
}
export const ZOOM_EINHEIT: ZoomRegel = { anteil: 0.6, mindest: 0.06 };
export const ZOOM_RAUM: ZoomRegel = { anteil: 0.4, mindest: 0.12 };

export interface PlanBlatt {
  datei: string;
  titel: string;
  beschriftung: string;
  /** kräftig rot, leicht gefüllt */
  haupt: Umriss[];
  /** dünn rot, mit Raum-Nr. oder ohne Text */
  duenn: { umriss: Umriss; text: string }[];
  /** worauf gezoomt wird; leer: ganzer Plan */
  fokus: Umriss[];
  regel: ZoomRegel;
}

export interface PlanAnsicht {
  blaetter: PlanBlatt[];
  start: number;
  hinweis: string;
}

/** „Laden I (EH 49)“. Steht die EH schon im Namen, nur der Name. */
export function einheitBeschriftung(bezeichnung: string, eh: number | null): string {
  return eh === null || /\bEH\s*\d/.test(bezeichnung) ? bezeichnung : `${bezeichnung} (EH ${eh})`;
}

/** „Whg. 304 (Ersatz für 204)“; ein gemeinsames erstes Wort („Whg.“) wird nicht wiederholt. */
export function ersatzBeschriftung(ersatz: string, vorgesehen: string): string {
  const wort = /^\S+\s+/.exec(vorgesehen)?.[0];
  const kurz = wort && ersatz.startsWith(wort) ? vorgesehen.slice(wort.length) : vorgesehen;
  return `${ersatz} (Ersatz für ${kurz})`;
}

/** Als aufgenommen gewählte Ersatzwohnung, sonst undefined. */
export function gewaehlterErsatz(pe: PlanEinheit, a: Pick<EinheitAufnahme, 'aufgenommen_eh' | 'aufgenommen_bezeichnung'> | undefined): PlanErsatz | undefined {
  if (!a || a.aufgenommen_bezeichnung === pe.bezeichnung) return undefined;
  const namen = pe.ersatz.filter((e) => e.bezeichnung === a.aufgenommen_bezeichnung);
  return namen.find((e) => e.eh === a.aufgenommen_eh) ?? namen[0];
}

/** Ein Blatt je Plandatei der Einheit. Ohne „plaene“ ergeben sich die Blätter aus den Räumen. */
function einheitBlaetter(pe: PlanEinheit): PlanBlatt[] {
  const l = new Map<string, PlanBlatt>();
  const blatt = (datei: string) => {
    const s = planSchluessel(datei);
    let b = l.get(s);
    if (!b) {
      b = { datei, titel: planTitel(datei), beschriftung: einheitBeschriftung(pe.bezeichnung, pe.eh), haupt: [], duenn: [], fokus: [], regel: ZOOM_EINHEIT };
      l.set(s, b);
    }
    return b;
  };
  for (const m of pe.plaene ?? []) {
    const b = blatt(m.datei);
    if (m.umriss) b.haupt.push(m.umriss);
  }
  const ausRaeumen = l.size === 0;
  for (const r of pe.raeume) {
    if (!r.plan?.umriss || (!ausRaeumen && !l.has(planSchluessel(r.plan.datei)))) continue;
    blatt(r.plan.datei).duenn.push({ umriss: r.plan.umriss, text: r.nr });
  }
  for (const b of l.values()) b.fokus = b.haupt.length ? b.haupt : b.duenn.map((d) => d.umriss);
  return [...l.values()];
}

/**
 * Ansicht für die Einheit (rid fehlt) oder einen Raum. null: keine Koordinaten, dann gilt die Plan-Ansicht bis 1.7
 * (Plan selbst wählen).
 */
export function planAnsicht(
  pe: PlanEinheit | undefined,
  a: Pick<EinheitAufnahme, 'aufgenommen_eh' | 'aufgenommen_bezeichnung'> | undefined,
  rid?: string,
): PlanAnsicht | null {
  if (!pe) return null;

  // Ersatzwohnung: nie die Umrisse der vorgesehenen Wohnung zeigen, dort liegt sie nicht.
  const ersatz = gewaehlterErsatz(pe, a);
  if (ersatz) {
    if (!ersatz.plan) return null;
    const { datei, umriss } = ersatz.plan;
    const u = umriss ? [umriss] : [];
    const hinweis = !umriss
      ? 'Ersatzwohnung im Plan nicht markiert'
      : rid
        ? 'Raum im Plan nicht markiert (Ersatzwohnung)'
        : '';
    return {
      blaetter: [{ datei, titel: planTitel(datei), beschriftung: ersatzBeschriftung(ersatz.bezeichnung, pe.bezeichnung), haupt: u, duenn: [], fokus: u, regel: ZOOM_EINHEIT }],
      start: 0,
      hinweis,
    };
  }

  const blaetter = einheitBlaetter(pe);
  const raum = rid ? pe.raeume.find((r) => r.raum_id === rid) : undefined;
  if (raum?.plan?.umriss) {
    const { datei, umriss } = raum.plan;
    const s = planSchluessel(datei);
    const einheit = (pe.plaene ?? []).filter((m) => m.umriss && planSchluessel(m.datei) === s);
    return {
      blaetter: [
        {
          datei,
          titel: planTitel(datei),
          beschriftung: `${raum.nr} ${raum.name}`,
          haupt: [umriss],
          duenn: einheit.map((m) => ({ umriss: m.umriss!, text: '' })),
          fokus: [umriss],
          regel: ZOOM_RAUM,
        },
      ],
      start: 0,
      hinweis: '',
    };
  }

  if (blaetter.length === 0) {
    if (!raum?.plan) return null;
    // Datei bekannt, aber weder Raum noch Einheit markiert: ganzer Plan.
    const { datei } = raum.plan;
    return {
      blaetter: [{ datei, titel: planTitel(datei), beschriftung: '', haupt: [], duenn: [], fokus: [], regel: ZOOM_EINHEIT }],
      start: 0,
      hinweis: 'Raum im Plan nicht markiert',
    };
  }
  const s = raum?.plan ? planSchluessel(raum.plan.datei) : '';
  return {
    blaetter,
    start: Math.max(0, blaetter.findIndex((b) => planSchluessel(b.datei) === s)),
    hinweis: rid ? 'Raum im Plan nicht markiert' : blaetter.every((b) => b.fokus.length === 0) ? 'Einheit im Plan nicht markiert' : '',
  };
}

// ---------------- Zoom ----------------

export interface Groesse {
  b: number;
  h: number;
}
export interface Rahmen {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** Bildpunkt (px) → Ansicht: ansicht = bild · k + (x, y) */
export interface Lage {
  k: number;
  x: number;
  y: number;
}

/** Umschließendes Rechteck in Bildpunkten. */
export function rahmen(umrisse: readonly Umriss[], bild: Groesse): Rahmen | null {
  const p = umrisse.flat();
  if (p.length === 0) return null;
  const xs = p.map((q) => q[0] * bild.b);
  const ys = p.map((q) => q[1] * bild.h);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Maßstab, bei dem der ganze Plan in die Ansicht passt. */
export function ganzerPlan(bild: Groesse, ansicht: Groesse): number {
  return Math.min(ansicht.b / bild.b, ansicht.h / bild.h);
}

/** Größter Maßstab der Ansicht (für Zwei-Finger-Zoom). */
export function groessterMassstab(bild: Groesse, ansicht: Groesse): number {
  return Math.min(ansicht.b, ansicht.h) / (0.03 * Math.max(bild.b, bild.h));
}

/**
 * Ausschnitt, in dem der Fokus den Anteil der Ansicht füllt (in der engeren Richtung) und mittig liegt. Nie näher als
 * der Mindestausschnitt, nie weiter weg als der ganze Plan. Ohne Fokus: ganzer Plan.
 */
export function ausschnitt(fokus: readonly Umriss[], bild: Groesse, ansicht: Groesse, regel: ZoomRegel): Lage {
  const ganz = ganzerPlan(bild, ansicht);
  const r = rahmen(fokus, bild);
  if (!r) return { k: ganz, x: (ansicht.b - bild.b * ganz) / 2, y: (ansicht.h - bild.h * ganz) / 2 };
  const passend = regel.anteil * Math.min(ansicht.b / Math.max(1, r.x1 - r.x0), ansicht.h / Math.max(1, r.y1 - r.y0));
  const naechster = Math.min(ansicht.b, ansicht.h) / (regel.mindest * Math.max(bild.b, bild.h));
  const k = Math.max(ganz, Math.min(passend, naechster));
  return { k, x: ansicht.b / 2 - (k * (r.x0 + r.x1)) / 2, y: ansicht.h / 2 - (k * (r.y0 + r.y1)) / 2 };
}

/** Zoom um einen Punkt der Ansicht (bleibt an seiner Stelle). */
export function zoomUm(l: Lage, faktor: number, px: number, py: number, min: number, max: number): Lage {
  const k = Math.min(max, Math.max(min, l.k * faktor));
  const f = k / l.k;
  return { k, x: px - (px - l.x) * f, y: py - (py - l.y) * f };
}

/** Plan nicht aus der Ansicht schieben: die Mitte der Ansicht bleibt immer über dem Bild. */
export function begrenzen(l: Lage, bild: Groesse, ansicht: Groesse): Lage {
  const x = Math.min(ansicht.b / 2, Math.max(ansicht.b / 2 - bild.b * l.k, l.x));
  const y = Math.min(ansicht.h / 2, Math.max(ansicht.h / 2 - bild.h * l.k, l.y));
  return { k: l.k, x, y };
}

// ---------------- Beschriftung ----------------

/** Punkt im Inneren des Polygons (auch bei L-Form): Mitte des breitesten Stücks auf mehreren Querlinien. */
export function punktInnen(u: Umriss): PlanPunkt {
  const ys = u.map((p) => p[1]);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  let best: { breite: number; p: PlanPunkt } | null = null;
  // Reihenfolge von der Mitte nach außen, damit bei gleicher Breite die Mitte gewinnt.
  for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
    const y = y0 + (y1 - y0) * t;
    const xs: number[] = [];
    u.forEach((a, i) => {
      const b = u[(i + 1) % u.length];
      if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    });
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const breite = xs[i + 1] - xs[i];
      if (!best || breite > best.breite + 1e-9) best = { breite, p: [(xs[i] + xs[i + 1]) / 2, y] };
    }
  }
  return best?.p ?? u[0];
}

/** Platz der Beschriftung in der Ansicht: über der Markierung, aber nie oben aus der Ansicht heraus. */
export function beschriftungsPlatz(r: Rahmen, l: Lage, hoehe: number): { x: number; y: number } {
  const oben = r.y0 * l.k + l.y - 6;
  const unten = r.y1 * l.k + l.y;
  const y = oben >= hoehe + 4 ? oben : Math.max(oben, Math.min(hoehe + 4, unten));
  return { x: ((r.x0 + r.x1) / 2) * l.k + l.x, y };
}
