// Export: aufnahme.json, CSV-Dateien (Excel DE) und Fotos als ZIP (fflate, Streaming).
import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import type {
  EinheitAufnahme,
  FotoMeta,
  Heizflaeche,
  HzAbgang,
  MessStatus,
  PlanEinheit,
  Projekt,
  Pruefpunkt,
  Raum,
} from './model';
import { APP_VERSION, HZ_PUNKTE, HZ_PUNKTE_ALT, SCHEMA_VERSION } from './model';
import { dateiZeit, isoJetzt, zeitVergleich } from './util';
import { raumBestaetigung } from './annahmen';

export type ExportArt = 'komplett' | 'delta';

// ---------------- Delta-Logik ----------------

/** Einheit hat Änderungen, die noch nicht exportiert wurden. */
export function hatUnexportierteAenderungen(a: EinheitAufnahme): boolean {
  if (!a.geaendert_am) return false;
  if (!a.letzter_export) return true;
  // Zeitstempel in Sekunden: im Zweifel (gleiche Sekunde) noch einmal exportieren.
  return zeitVergleich(a.geaendert_am, a.letzter_export) >= 0;
}

export function fotoNichtExportiert(f: FotoMeta): boolean {
  return f.exportiert_am === null;
}

// ---------------- aufnahme.json ----------------

function messwertExport(m: { wert: number | null; status: MessStatus | null }) {
  return { wert: m.wert, status: m.wert === null ? null : (m.status ?? 'gemessen') };
}

function hfExport(h: Heizflaeche) {
  return {
    hf_id: h.hf_id,
    nr: h.nr,
    art: h.art,
    typ: h.art === 'platte' ? h.typ : null,
    bauhoehe_mm: messwertExport(h.bauhoehe_mm),
    baulaenge_mm: messwertExport(h.baulaenge_mm),
    bautiefe_mm: messwertExport(h.bautiefe_mm),
    gliederzahl: h.art === 'glieder' || h.art === 'roehren' ? h.gliederzahl : null,
    anschluss: h.anschluss,
    ventil: { ...h.ventil },
    lage: h.lage,
    // Seit 1.7.0 nicht mehr abgefragt: ohne Angabe null (bis 1.6.0 „nein“); Aufnahmen mit Maßen gelten als „ja“.
    nische_vorhanden:
      h.art === 'fussbodenheizung'
        ? null
        : (h.nische_vorhanden ?? (h.nische_mm.breite !== null || h.nische_mm.hoehe !== null ? true : null)),
    nische_mm: {
      breite: h.nische_mm.breite,
      hoehe: h.nische_mm.hoehe,
      status: h.nische_mm.breite === null && h.nische_mm.hoehe === null ? null : (h.nische_mm.status ?? 'gemessen'),
    },
    notiz: h.notiz,
    fotos: [...h.fotos],
    kopie_von: h.kopie_von ?? null,
    voreinstellbar: h.voreinstellbar ?? null,
    geaendert_am: h.geaendert_am,
  };
}

// Ergänzungen 1.5.0: ältere Aufnahmen haben diese Felder noch nicht.
export function raumZusatz(r: Raum) {
  return {
    keine_heizflaeche: r.keine_heizflaeche ?? false,
    lichte_hoehe_m: messwertExport(r.lichte_hoehe_m ?? { wert: null, status: null }),
    beheizt_vor_ort: r.beheizt_vor_ort ?? null,
  };
}

// Ergänzungen 1.6.0: Prüfung der Annahmen (passt / ändern / unklar).
export function raumAnnahmenExport(r: Raum) {
  return {
    annahmen_bestaetigung: raumBestaetigung(r),
    fenster_plan_bestaetigung: (r.fenster_plan_bestaetigung ?? []).map((e) => ({
      id: e.id,
      bestaetigung: e.bestaetigung,
      fenster_id: e.bestaetigung === 'geaendert' ? e.fenster_id : null,
      geaendert_am: e.geaendert_am,
    })),
  };
}

// Ergänzungen 1.7.0
export function flaecheVorOrtExport(r: Raum) {
  return messwertExport(r.flaeche_vor_ort_m2 ?? { wert: null, status: null });
}

export function hzAbgangExport(g: HzAbgang) {
  return {
    abgang_id: g.abgang_id,
    nr: g.nr,
    bezeichnung: g.bezeichnung,
    pumpe: g.pumpe,
    mischer_stellantrieb: g.mischer_stellantrieb,
    mischer: g.mischer ?? null,
    pumpe_einstellung: g.pumpe_einstellung ?? '',
    strangregulierventil: g.strangregulierventil ?? null,
    differenzdruckregler: g.differenzdruckregler ?? null,
    notiz: g.notiz,
    fotos: [...g.fotos],
    geaendert_am: g.geaendert_am,
  };
}

export function pruefpunktExport(q: Pruefpunkt) {
  return {
    id: q.id,
    text: q.text,
    antwort: q.antwort,
    wert: messwertExport(q.wert),
    notiz: q.notiz,
    fotos: [...q.fotos],
    erledigt: q.erledigt,
    bestaetigung: q.bestaetigung ?? null,
    geaendert_am: q.geaendert_am,
  };
}

export function einheitExport(a: EinheitAufnahme) {
  return {
    einheit_id: a.einheit_id,
    aufgenommen_eh: a.aufgenommen_eh,
    aufgenommen_bezeichnung: a.aufgenommen_bezeichnung,
    status: a.status,
    abweichung_vom_plan: a.abweichung_vom_plan,
    notiz: a.notiz,
    gewerbe: a.gewerbe ? { ...a.gewerbe } : { nutzungszeiten: '', soll_temp_c: null, ansprechpartner: '' },
    zeit_start: a.zeit_start,
    zeit_ende: a.zeit_ende,
    raeume: a.raeume.map((r) => ({
      raum_id: r.raum_id,
      nr: r.nr,
      name: r.name,
      nutzung: r.nutzung,
      flaeche_plan_m2: r.flaeche_plan_m2,
      soll_temp_c: r.soll_temp_c,
      herkunft: r.herkunft,
      zustand: r.zustand,
      erledigt: r.erledigt,
      notiz: r.notiz,
      im_plan_entfallen: r.im_plan_entfallen ?? false,
      heizflaechen: r.heizflaechen.map(hfExport),
      fenster: r.fenster.map((f) => ({
        fenster_id: f.fenster_id,
        anzahl: f.anzahl,
        verglasung: f.verglasung,
        rahmen: f.rahmen,
        breite_mm: f.breite_mm,
        hoehe_mm: f.hoehe_mm,
        masse_status: f.breite_mm === null && f.hoehe_mm === null ? null : (f.masse_status ?? 'gemessen'),
        fotos: [...f.fotos],
        art: f.art ?? null,
        erneuert: f.erneuert ?? null,
        baujahr: f.baujahr ?? null,
        fenster_plan_id: f.fenster_plan_id ?? null,
        geaendert_am: f.geaendert_am,
      })),
      ...raumZusatz(r),
      ...raumAnnahmenExport(r),
      flaeche_vor_ort_m2: flaecheVorOrtExport(r),
      geaendert_am: r.geaendert_am,
    })),
    heizzentrale: a.heizzentrale
      ? {
          punkte: a.heizzentrale.punkte.map((p) => ({
            ...p,
            status: p.wert === null ? null : (p.status ?? 'gemessen'),
            fotos: [...p.fotos],
          })),
          abgaenge: a.heizzentrale.abgaenge.map(hzAbgangExport),
          geaendert_am: a.heizzentrale.geaendert_am,
        }
      : null,
    pruefpunkte: (a.pruefpunkte ?? []).map(pruefpunktExport),
    im_plan_entfallen: a.im_plan_entfallen ?? false,
    geaendert_am: a.geaendert_am,
  };
}

export function aufnahmeJson(
  projekt: Projekt,
  aufnahmen: EinheitAufnahme[],
  art: ExportArt,
  umfang: string,
  exportZeit: string,
  teil?: { nr: number; von: number },
) {
  return {
    schema_version: SCHEMA_VERSION,
    projekt_id: projekt.projekt_id,
    export_zeit: exportZeit,
    app_version: APP_VERSION,
    export_art: art,
    export_umfang: umfang,
    ...(teil ? { export_teil: teil } : {}),
    projekt: {
      name: projekt.name,
      importiert_am: projekt.importiert_am,
      nutzungsarten: projekt.nutzungsarten,
      // Feste Feldliste: neue Planfelder (quelle, eh_zusatz, wohnungstyp, dauer_min) ändern den Export nicht.
      einheiten: projekt.einheiten.map((e) => ({
        einheit_id: e.einheit_id,
        eh: e.eh,
        bezeichnung: e.bezeichnung,
        art: e.art,
        geschoss: e.geschoss,
        datum: e.datum,
        uhrzeit: e.uhrzeit,
        ersatz: e.ersatz.map((x) => ({ eh: x.eh, bezeichnung: x.bezeichnung })),
        raeume: e.raeume.map((r) => ({
          raum_id: r.raum_id,
          nr: r.nr,
          name: r.name,
          nutzung: r.nutzung,
          flaeche_plan_m2: r.flaeche_plan_m2,
          soll_temp_c: r.soll_temp_c,
        })),
        hinweis: e.hinweis,
      })),
    },
    einheiten: aufnahmen.map(einheitExport),
  };
}

// ---------------- CSV (UTF-8 mit BOM, Semikolon, Dezimalkomma) ----------------

type Zelle = string | number | boolean | null | undefined;

function zelle(v: Zelle): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'ja' : 'nein';
  if (typeof v === 'number') return String(v).replace('.', ',');
  const s = String(v);
  if (/[;"\r\n]/.test(s) || /^\s|\s$/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csv(kopf: string[], zeilen: Zelle[][]): string {
  const z = [kopf.map(zelle).join(';'), ...zeilen.map((r) => r.map(zelle).join(';'))];
  return '﻿' + z.join('\r\n') + '\r\n';
}

export function csvDateien(projekt: Projekt, aufnahmen: EinheitAufnahme[]): Record<string, string> {
  const plan = new Map<string, PlanEinheit>(projekt.einheiten.map((e) => [e.einheit_id, e]));

  const einheiten = aufnahmen.map((a) => {
    const p = plan.get(a.einheit_id);
    const vorhanden = a.raeume.filter((r) => r.zustand === 'vorhanden');
    return [
      projekt.projekt_id, a.einheit_id, p?.art, p?.eh, p?.bezeichnung, p?.geschoss, p?.datum, p?.uhrzeit,
      a.aufgenommen_eh, a.aufgenommen_bezeichnung, a.status, a.abweichung_vom_plan, a.notiz,
      a.gewerbe?.nutzungszeiten, a.gewerbe?.soll_temp_c, a.gewerbe?.ansprechpartner,
      a.zeit_start, a.zeit_ende, vorhanden.length, vorhanden.filter((r) => r.erledigt).length,
      a.raeume.reduce((s, r) => s + r.heizflaechen.length, 0), a.im_plan_entfallen ?? false, a.geaendert_am,
    ] as Zelle[];
  });

  const raeume: Zelle[][] = [];
  const hf: Zelle[][] = [];
  const fenster: Zelle[][] = [];
  const hz: Zelle[][] = [];
  const pp: Zelle[][] = [];
  const fensterPlan: Zelle[][] = [];

  for (const a of aufnahmen) {
    const ppPlan = new Map((plan.get(a.einheit_id)?.pruefpunkte ?? []).map((d) => [d.id, d]));
    for (const q0 of a.pruefpunkte ?? []) {
      const q = pruefpunktExport(q0);
      const d = ppPlan.get(q.id);
      pp.push([
        a.einheit_id, q.id, d?.ort, q.text, d?.typ, q.antwort, q.wert.wert, d?.einheit, q.wert.status,
        q.notiz, q.erledigt, q.fotos.join(', '), q.geaendert_am,
        q.bestaetigung, d?.annahme?.text, d?.annahme?.wert, d?.annahme?.status,
      ]);
    }
    const raumPlan = new Map((plan.get(a.einheit_id)?.raeume ?? []).map((r) => [r.raum_id, r]));
    for (const r of a.raeume) {
      const z = raumZusatz(r);
      const b = raumAnnahmenExport(r);
      const fl = flaecheVorOrtExport(r);
      const pf = new Map((raumPlan.get(r.raum_id)?.fenster_plan ?? []).map((f) => [f.id, f]));
      for (const e of b.fenster_plan_bestaetigung) {
        const f = pf.get(e.id);
        fensterPlan.push([
          a.einheit_id, r.raum_id, e.id, f?.bezeichnung, f?.orientierung, f?.breite_m, f?.hoehe_m, f?.anzahl,
          e.bestaetigung, e.fenster_id, e.geaendert_am,
        ]);
      }
      raeume.push([
        a.einheit_id, r.raum_id, r.nr, r.name, r.nutzung, r.flaeche_plan_m2, r.soll_temp_c, r.herkunft,
        r.zustand, r.erledigt, r.heizflaechen.length, r.fenster.reduce((s, f) => s + (f.anzahl ?? 0), 0),
        r.im_plan_entfallen ?? false, r.notiz, r.geaendert_am,
        z.keine_heizflaeche, z.lichte_hoehe_m.wert, z.lichte_hoehe_m.status, z.beheizt_vor_ort,
        b.annahmen_bestaetigung.lichte_hoehe_m, b.annahmen_bestaetigung.beheizt,
        fl.wert, fl.status,
      ]);
      for (const h0 of r.heizflaechen) {
        const h = hfExport(h0);
        hf.push([
          a.einheit_id, r.raum_id, r.name, h.hf_id, h.nr, h.art, h.typ,
          h.bauhoehe_mm.wert, h.bauhoehe_mm.status, h.baulaenge_mm.wert, h.baulaenge_mm.status,
          h.bautiefe_mm.wert, h.bautiefe_mm.status, h.gliederzahl, h.anschluss,
          h.ventil.hersteller_text, h.ventil.voreinstellung_ablesbar, h.ventil.voreinstellung_wert, h.ventil.thermostatkopf,
          h.lage, h.nische_vorhanden, h.nische_mm.breite, h.nische_mm.hoehe, h.nische_mm.status, h.notiz, h.fotos.join(', '), h.geaendert_am,
          h.kopie_von, h.voreinstellbar,
        ]);
      }
      for (const f of r.fenster) {
        fenster.push([
          a.einheit_id, r.raum_id, r.name, f.fenster_id, f.anzahl, f.verglasung, f.rahmen, f.breite_mm, f.hoehe_mm,
          f.breite_mm === null && f.hoehe_mm === null ? null : (f.masse_status ?? 'gemessen'), f.fotos.join(', '), f.geaendert_am,
          f.art ?? null, f.erneuert ?? null, f.baujahr ?? null, f.fenster_plan_id ?? null,
        ]);
      }
    }
    if (a.heizzentrale) {
      for (const p of a.heizzentrale.punkte) {
        const def = HZ_PUNKTE.find((d) => d.punkt_id === p.punkt_id);
        hz.push([
          a.einheit_id, 'punkt', p.punkt_id, def?.bezeichnung ?? HZ_PUNKTE_ALT[p.punkt_id] ?? p.punkt_id, p.vorhanden, p.text, p.wert,
          p.wert === null ? null : (p.status ?? 'gemessen'), null, null, p.notiz, p.fotos.join(', '), p.geaendert_am,
          null, null, null, null,
        ]);
      }
      for (const g of a.heizzentrale.abgaenge.map(hzAbgangExport)) {
        hz.push([
          a.einheit_id, 'abgang', g.abgang_id, `Abgang ${g.nr}: ${g.bezeichnung}`, null, g.bezeichnung, null, null,
          g.pumpe, g.mischer_stellantrieb, g.notiz, g.fotos.join(', '), g.geaendert_am,
          g.mischer, g.pumpe_einstellung, g.strangregulierventil, g.differenzdruckregler,
        ]);
      }
    }
  }

  return {
    'einheiten.csv': csv(
      ['projekt_id', 'einheit_id', 'art', 'eh_plan', 'bezeichnung_plan', 'geschoss', 'datum', 'uhrzeit',
        'aufgenommen_eh', 'aufgenommen_bezeichnung', 'status', 'abweichung_vom_plan', 'notiz',
        'gewerbe_nutzungszeiten', 'gewerbe_soll_temp_c', 'gewerbe_ansprechpartner', 'zeit_start', 'zeit_ende',
        'raeume_vorhanden', 'raeume_erledigt', 'anzahl_heizflaechen', 'im_plan_entfallen', 'geaendert_am'],
      einheiten,
    ),
    'raeume.csv': csv(
      ['einheit_id', 'raum_id', 'nr', 'name', 'nutzung', 'flaeche_plan_m2', 'soll_temp_c', 'herkunft', 'zustand',
        'erledigt', 'anzahl_heizflaechen', 'anzahl_fenster', 'im_plan_entfallen', 'notiz', 'geaendert_am',
        'keine_heizflaeche', 'lichte_hoehe_m', 'lichte_hoehe_status', 'beheizt_vor_ort',
        'lichte_hoehe_bestaetigung', 'beheizt_bestaetigung', 'flaeche_vor_ort_m2', 'flaeche_vor_ort_status'],
      raeume,
    ),
    'heizflaechen.csv': csv(
      ['einheit_id', 'raum_id', 'raum_name', 'hf_id', 'nr', 'art', 'typ', 'bauhoehe_mm', 'bauhoehe_status',
        'baulaenge_mm', 'baulaenge_status', 'bautiefe_mm', 'bautiefe_status', 'gliederzahl', 'anschluss',
        'ventil_hersteller_text', 'ventil_voreinstellung_ablesbar', 'ventil_voreinstellung_wert', 'ventil_thermostatkopf',
        'lage', 'nische_vorhanden', 'nische_breite_mm', 'nische_hoehe_mm', 'nische_status', 'notiz', 'fotos', 'geaendert_am', 'kopie_von', 'voreinstellbar'],
      hf,
    ),
    'fenster.csv': csv(
      ['einheit_id', 'raum_id', 'raum_name', 'fenster_id', 'anzahl', 'verglasung', 'rahmen', 'breite_mm', 'hoehe_mm',
        'masse_status', 'fotos', 'geaendert_am', 'art', 'erneuert', 'baujahr', 'fenster_plan_id'],
      fenster,
    ),
    'heizzentrale.csv': csv(
      ['einheit_id', 'bereich', 'id', 'bezeichnung', 'vorhanden', 'text', 'wert', 'status', 'pumpe',
        'mischer_stellantrieb', 'notiz', 'fotos', 'geaendert_am',
        'mischer', 'pumpe_einstellung', 'strangregulierventil', 'differenzdruckregler'],
      hz,
    ),
    'pruefpunkte.csv': csv(
      ['einheit_id', 'pruefpunkt_id', 'ort', 'text', 'typ', 'antwort', 'wert', 'wert_einheit', 'status', 'notiz',
        'erledigt', 'fotos', 'geaendert_am', 'bestaetigung', 'annahme_text', 'annahme_wert', 'annahme_status'],
      pp,
    ),
    'fenster_plan.csv': csv(
      ['einheit_id', 'raum_id', 'fenster_plan_id', 'bezeichnung', 'orientierung', 'breite_m', 'hoehe_m', 'anzahl',
        'bestaetigung', 'fenster_id', 'geaendert_am'],
      fensterPlan,
    ),
  };
}

// ---------------- ZIP ----------------

export function exportDateiname(projekt_id: string, art: ExportArt, umfangKurz: string, d = new Date()): string {
  return `Aufnahme_${projekt_id}_${dateiZeit(d)}_${art}_${umfangKurz}.zip`;
}

export interface ExportEingabe {
  projekt: Projekt;
  aufnahmen: EinheitAufnahme[];
  fotos: FotoMeta[];
  art: ExportArt;
  umfang: string;
  umfangKurz: string;
  /** Seit 1.7.0: Nummer des Teils beim Export in Teilen */
  teil?: { nr: number; von: number };
  /** Zeitpunkt für den Dateinamen (alle Teile eines Exports tragen denselben) */
  namenszeit?: Date;
  fotoLaden: (foto_id: string) => Promise<Blob | undefined>;
  fortschritt?: (fertig: number, gesamt: number) => void;
}

export interface ExportErgebnis {
  datei: File;
  dateiname: string;
  exportZeit: string;
  fotosExportiert: FotoMeta[];
  fehlendeFotos: string[];
}

export async function zipErstellen(e: ExportEingabe): Promise<ExportErgebnis> {
  const jetzt = new Date();
  const exportZeit = isoJetzt(jetzt);
  const dateiname = exportDateiname(e.projekt.projekt_id, e.art, e.umfangKurz, e.namenszeit ?? jetzt);
  const teile: BlobPart[] = [];
  let fehler: Error | null = null;
  let fertig!: () => void;
  const ende = new Promise<void>((r) => (fertig = r));

  const zip = new Zip((err, daten, final) => {
    if (err) {
      fehler = err;
      fertig();
      return;
    }
    // Fotos gleich als Blob ablegen, damit sie nicht bis zum Schluss im Arbeitsspeicher der App stehen.
    teile.push(daten.length > 64 * 1024 ? new Blob([daten as BlobPart]) : (daten as BlobPart));
    if (final) fertig();
  });

  const textDatei = (name: string, inhalt: string) => {
    const f = new ZipDeflate(name, { level: 6 });
    f.mtime = jetzt;
    zip.add(f);
    f.push(strToU8(inhalt), true);
  };

  textDatei(
    'aufnahme.json',
    JSON.stringify(aufnahmeJson(e.projekt, e.aufnahmen, e.art, e.umfang, exportZeit, e.teil), null, 2),
  );
  for (const [name, inhalt] of Object.entries(csvDateien(e.projekt, e.aufnahmen))) textDatei(name, inhalt);

  const fehlendeFotos: string[] = [];
  const exportiert: FotoMeta[] = [];
  let i = 0;
  for (const m of e.fotos) {
    // Ein einzelnes unlesbares Foto darf den Export nicht verhindern. Es wird gemeldet und nicht als exportiert markiert.
    let daten: Uint8Array | null = null;
    try {
      const blob = await e.fotoLaden(m.foto_id);
      if (blob) daten = new Uint8Array(await blob.arrayBuffer());
    } catch {
      daten = null;
    }
    i++;
    e.fortschritt?.(i, e.fotos.length);
    if (!daten) {
      fehlendeFotos.push(m.dateiname);
      continue;
    }
    // JPEG ist bereits komprimiert: ohne erneute Kompression speichern (schneller, weniger Speicher)
    const f = new ZipPassThrough(`fotos/${m.einheit_id}/${m.dateiname}`);
    f.mtime = new Date(m.erstellt_am);
    zip.add(f);
    f.push(daten, true);
    exportiert.push(m);
    if (fehler) break;
  }
  zip.end();
  await ende;
  if (fehler) throw fehler;

  const datei = new File(teile, dateiname, { type: 'application/zip' });
  return { datei, dateiname, exportZeit, fotosExportiert: exportiert, fehlendeFotos };
}
