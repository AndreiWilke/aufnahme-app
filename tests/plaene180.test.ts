// 1.8.0: Plan zeigt Einheit und Raum, Pläne für das Gerät, Version aus package.json, Review Nr. 3.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import beispiel from '../data/beispiel.objekt.json';
import paket from '../package.json';
import * as DB from '../src/db';
import { ppPruefen, raumAnnahmePruefen } from '../src/annahmen';
import { aufnahmeJson } from '../src/export';
import { APP_VERSION, type Messwert, type Umriss } from '../src/model';
import {
  ausschnitt,
  begrenzen,
  beschriftungsPlatz,
  einheitBeschriftung,
  ersatzBeschriftung,
  fehlendePlaene,
  ganzerPlan,
  plandateienDesProjekts,
  planAnsicht,
  planFinden,
  planSchluessel,
  planTitel,
  punktInnen,
  rahmen,
  ZOOM_EINHEIT,
  ZOOM_RAUM,
  zoomUm,
} from '../src/planansicht';
import { _plaeneZuruecksetzen, allePlaeneEntfernen, bildArt, plaeneFuer, plaeneLesen, plaeneSpeichern, planBlob } from '../src/plaene';
import { neueAufnahme, projektdateiLesen, projektEinspielen } from '../src/projekt';
import { platzFuerPlan } from '../src/speicher';
import { projektEntfernen, projektImportieren, projektOeffnen, S } from '../src/store';
import { plaeneMeldung } from '../src/ui/plan';

const FIXTURES = join(__dirname, 'fixtures');
const png = (name: string) => readFileSync(join(FIXTURES, name));
const datei = (name: string, inhalt: Uint8Array = png('Beispiel-EG.png')) => new File([new Uint8Array(inhalt)], name);

/** Nur für Tests: Projektdatei mit einer Einheit, Felder frei. */
const mini = (einheit: Record<string, unknown>, raum: Record<string, unknown> = {}) =>
  projektdateiLesen({
    schema_version: 1,
    projekt: { id: 'x', name: 'X' },
    nutzungsarten: [{ key: 'wohnen', name: 'Wohnraum', soll_temp_c: 20 }],
    einheiten: [
      { id: 'A', eh: 1, art: 'Wohnung', bezeichnung: 'Whg. 1', termin: '2026-12-05T10:00', raeume: [{ id: 'A-R01', nr: '01', name: 'Zimmer', nutzung: 'wohnen', ...raum }], ...einheit },
    ],
  });
const projekt = () => projektdateiLesen(structuredClone(beispiel));
const plan = (id: string) => projekt().einheiten.find((e) => e.einheit_id === id)!;
const aufnahme = (id: string) => neueAufnahme('beispiel', plan(id));
const U: Umriss = [[0.1, 0.2], [0.3, 0.2], [0.3, 0.4], [0.1, 0.4]];

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.stubGlobal('window', { scrollTo() {}, scrollY: 0 });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 50e9, usage: 1e9 }) } });
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
  DB._dbZuruecksetzen();
  DB.ZEITEN.pausen = [1, 1, 1];
  _plaeneZuruecksetzen();
  S.projekte = [];
  S.projekt = null;
});

describe('Projektdatei: Pläne und Umrisse einlesen', () => {
  it('gültig: plaene, ersatz.plan und raeume.plan ohne Warnung', () => {
    const p = projekt();
    expect(p.warnungen).toEqual([]);
    const e1 = p.einheiten.find((e) => e.einheit_id === 'EH001')!;
    expect(e1.plaene!.map((m) => m.datei)).toEqual(['Beispiel-EG.png', 'Beispiel-Galerie.png']);
    expect(e1.plaene![0].umriss).toEqual([[0.1, 0.2], [0.45, 0.2], [0.45, 0.7], [0.1, 0.7]]);
    expect(e1.raeume[0].plan!.datei).toBe('Beispiel-EG.png');
    const e13 = p.einheiten.find((e) => e.einheit_id === 'EH013')!;
    expect(e13.ersatz.map((x) => x.plan?.datei)).toEqual(['Beispiel-2. OG.png', undefined]);
    expect(e13.raeume.every((r) => r.plan?.umriss?.length === 4)).toBe(true);
  });

  it('fehlend oder null: keine Warnung, keine Felder', () => {
    const p = mini({ plaene: null, ersatz: [{ eh: 2, bezeichnung: 'Whg. 2', plan: null }] }, { plan: null });
    expect(p.warnungen).toEqual([]);
    expect(p.einheiten[0]).not.toHaveProperty('plaene');
    expect(p.einheiten[0].ersatz[0]).toEqual({ eh: 2, bezeichnung: 'Whg. 2' });
    expect(p.einheiten[0].raeume[0]).not.toHaveProperty('plan');
    expect(planAnsicht(p.einheiten[0], undefined)).toBeNull();
  });

  it('Werte außerhalb 0 bis 1, zu wenige Punkte, kein Zahlenpaar: Warnung, Umriss ignoriert, Datei bleibt', () => {
    for (const umriss of [[[0.1, 0.2], [1.2, 0.2], [0.3, 0.4]], [[-0.1, 0.2], [0.2, 0.2], [0.3, 0.4]], [[0.1, 0.2], [0.2, 0.2]], [], 'x', [[0.1, 0.2], ['0.2', 0.2], [0.3, 0.4]], [[0.1, 0.2, 0.3], [0.2, 0.2], [0.3, 0.4]], [[0.1, NaN], [0.2, 0.2], [0.3, 0.4]]]) {
      const p = mini({ plaene: [{ datei: 'EG.jpg', umriss }] }, { plan: { datei: 'EG.jpg', umriss } });
      expect(p.warnungen, JSON.stringify(umriss)).toHaveLength(2);
      expect(p.warnungen!.join(' ')).toMatch(/Raum A-R01, EG\.jpg: Umriss.*Einheit A, EG\.jpg: Umriss/);
      expect(p.einheiten[0].plaene).toEqual([{ datei: 'EG.jpg', umriss: null }]);
      expect(p.einheiten[0].raeume[0].plan).toEqual({ datei: 'EG.jpg', umriss: null });
    }
  });

  it('Randwerte 0 und 1 gelten; ohne Datei wird der Plan mit Warnung übergangen; Ersatz mit fehlerhaftem Umriss', () => {
    expect(mini({ plaene: [{ datei: 'EG.jpg', umriss: [[0, 0], [1, 0], [1, 1]] }] }).warnungen).toEqual([]);
    const p = mini({ plaene: [{ umriss: U }, 'EG.jpg'], ersatz: [{ eh: 2, bezeichnung: 'Whg. 2', plan: { datei: 'EG.jpg', umriss: [[2, 2]] } }] });
    expect(p.warnungen).toHaveLength(3);
    expect(p.einheiten[0]).not.toHaveProperty('plaene');
    expect(p.einheiten[0].ersatz[0].plan).toEqual({ datei: 'EG.jpg', umriss: null });
  });

  it('Export unverändert: keine Planumrisse in aufnahme.json', () => {
    const p = projekt();
    const text = JSON.stringify(aufnahmeJson(p, p.einheiten.map((e) => neueAufnahme(p.projekt_id, e)), 'komplett', 'alle', '2026-12-04T10:00:00+01:00'));
    for (const feld of ['umriss', 'plaene', '"plan":']) expect(text).not.toContain(feld);
  });

  it('Fassung mit Plänen einspielen: Aufnahmen bleiben, Umrisse sind da', () => {
    const alt = structuredClone(beispiel) as unknown as { einheiten: { plaene?: unknown; raeume: { plan?: unknown }[] }[] };
    for (const e of alt.einheiten) {
      delete e.plaene;
      for (const r of e.raeume) delete r.plan;
    }
    const p = projektdateiLesen(alt);
    const l = p.einheiten.map((e) => neueAufnahme(p.projekt_id, e));
    l.find((a) => a.einheit_id === 'EH013')!.raeume[2].notiz = 'bleibt';
    const erg = projektEinspielen(projekt(), l);
    expect(erg).toMatchObject({ neueRaeume: 0, neueEinheiten: 0, annahmenZurueckgesetzt: 0 });
    expect(erg.aufnahmen.find((a) => a.einheit_id === 'EH013')!.raeume[2].notiz).toBe('bleibt');
  });

  it('mit 1.7.1 geladene Projektdatei: Umrisse erscheinen beim ersten Öffnen mit 1.8.0, Aufnahmen bleiben', async () => {
    const p = projekt();
    for (const e of p.einheiten) {
      delete e.plaene;
      for (const r of e.raeume) delete r.plan;
    }
    p.gelesen_mit = '1.7.1';
    const l = p.einheiten.map((e) => neueAufnahme(p.projekt_id, e));
    l[2].notiz = 'bleibt';
    l[2].geaendert_am = '2026-12-04T10:00:00+01:00';
    await DB.projektMitAufnahmenSpeichern(p, l);
    S.projekte = await DB.projekteLaden();
    await projektOeffnen('beispiel', false);
    expect(S.projekt!.einheiten[2].plaene).toHaveLength(2);
    expect(S.aufnahmen.get('EH001')!.notiz).toBe('bleibt');
  });
});

describe('Zuordnung Plan zu Datei', () => {
  it('Groß/Klein, Umlaut-Schreibweise und .jpeg machen keinen Unterschied', () => {
    expect(planSchluessel('EG.JPEG')).toBe('eg.jpg');
    expect(planSchluessel('Ostflügel.jpg')).toBe(planSchluessel('Ostflügel.jpg'));
    expect([planTitel('2. OG.jpg'), planTitel('Galerie.PNG'), planTitel('3. OG')]).toEqual(['2. OG', 'Galerie', '3. OG']);
  });

  it('Gerätepläne zuerst, sonst Projektpläne bis 1.7 (Name ohne Endung)', () => {
    const geraet = [{ plan_id: 'g', name: 'eg.jpg' }];
    const alt = [{ plan_id: 'a', name: 'EG' }, { plan_id: 'b', name: '2. OG' }];
    expect(planFinden('EG.jpg', geraet, alt)!.plan_id).toBe('g');
    expect(planFinden('EG.jpg', [], alt)!.plan_id).toBe('a');
    expect(planFinden('2. OG.jpg', geraet, alt)!.plan_id).toBe('b');
    expect(planFinden('12. OG.jpg', geraet, alt)).toBeUndefined();
  });

  it('nennt jede fehlende Plandatei einmal', () => {
    const p = projekt();
    expect(plandateienDesProjekts(p)).toEqual(['Beispiel-EG.png', 'Beispiel-Galerie.png', 'Beispiel-2. OG.png']);
    expect(fehlendePlaene(p, [{ plan_id: 'g', name: 'beispiel-eg.png' }], [{ plan_id: 'a', name: 'Beispiel-2. OG' }])).toEqual(['Beispiel-Galerie.png']);
    expect(fehlendePlaene(mini({}), [], [])).toEqual([]);
  });
});

describe('Was der Plan zeigt', () => {
  it('Einheit: erster Plan, Beschriftung, Räume nur auf ihrem Plan, Umschalter', () => {
    const v = planAnsicht(plan('EH001'), aufnahme('EH001'))!;
    expect(v).toMatchObject({ start: 0, hinweis: '' });
    expect(v.blaetter.map((b) => [b.titel, b.beschriftung, b.haupt.length, b.duenn.map((d) => d.text)])).toEqual([
      ['Beispiel-EG', 'Laden 1 (Bäckerei) (EH 1)', 1, ['01', '02']],
      ['Beispiel-Galerie', 'Laden 1 (Bäckerei) (EH 1)', 1, []],
    ]);
    expect(v.blaetter[0].fokus).toEqual(v.blaetter[0].haupt);
    expect(v.blaetter[0].regel).toBe(ZOOM_EINHEIT);
  });

  it('Raum: kräftig mit Namen, Einheit dünn', () => {
    const pe = plan('EH013');
    const v = planAnsicht(pe, aufnahme('EH013'), 'EH013-R03')!;
    expect(v.blaetter).toHaveLength(1);
    expect(v.blaetter[0]).toMatchObject({ datei: 'Beispiel-2. OG.png', beschriftung: '03 Wohnraum', haupt: [pe.raeume[2].plan!.umriss], duenn: [{ umriss: pe.plaene![0].umriss, text: '' }], regel: ZOOM_RAUM });
    expect(v.hinweis).toBe('');
  });

  it('Raum ohne Umriss oder vor Ort angelegt: Einheit mit Hinweis', () => {
    for (const rid of ['EH001-R03', 'EH001-V01']) {
      const v = planAnsicht(plan('EH001'), aufnahme('EH001'), rid)!;
      expect(v.hinweis).toBe('Raum im Plan nicht markiert');
      expect(v.blaetter[0].beschriftung).toBe('Laden 1 (Bäckerei) (EH 1)');
    }
    // Datei des Raums bekannt, Umriss fehlt: dieser Plan zuerst
    const pe = plan('EH001');
    pe.raeume[2].plan = { datei: 'Beispiel-Galerie.png', umriss: null };
    expect(planAnsicht(pe, undefined, 'EH001-R03')).toMatchObject({ start: 1, hinweis: 'Raum im Plan nicht markiert' });
  });

  it('Ersatzwohnung: eigener Umriss, eigene Beschriftung, keine Räume; nie der Umriss der vorgesehenen Wohnung', () => {
    const pe = plan('EH013');
    const a = { aufgenommen_eh: 14, aufgenommen_bezeichnung: 'Whg. 214' };
    const v = planAnsicht(pe, a)!;
    expect(v.blaetter).toHaveLength(1);
    expect(v.blaetter[0]).toMatchObject({ beschriftung: 'Whg. 214 (Ersatz für 213)', haupt: [pe.ersatz[0].plan!.umriss], duenn: [] });
    expect(v.hinweis).toBe('');
    const r = planAnsicht(pe, a, 'EH013-R03')!;
    expect(r.blaetter).toEqual(v.blaetter);
    expect(r.hinweis).toBe('Raum im Plan nicht markiert (Ersatzwohnung)');
    // Ersatz ohne Koordinaten: bisheriges Verhalten (Plan selbst wählen)
    expect(planAnsicht(pe, { aufgenommen_eh: 23, aufgenommen_bezeichnung: 'Whg. 313' })).toBeNull();
    pe.ersatz[0].plan!.umriss = null;
    expect(planAnsicht(pe, a)).toMatchObject({ hinweis: 'Ersatzwohnung im Plan nicht markiert', blaetter: [{ haupt: [], fokus: [] }] });
  });

  it('ohne Koordinaten: null; Einheit ohne plaene, aber mit Raumumrissen: Plan der Räume', () => {
    expect(planAnsicht(plan('EH020'), aufnahme('EH020'))).toBeNull();
    expect(planAnsicht(undefined, undefined)).toBeNull();
    const pe = mini({}, { plan: { datei: 'EG.jpg', umriss: U } }).einheiten[0];
    expect(planAnsicht(pe, undefined)).toMatchObject({ blaetter: [{ datei: 'EG.jpg', haupt: [], fokus: [U], duenn: [{ text: '01' }] }], hinweis: '' });
  });

  it('Beschriftungen', () => {
    expect(einheitBeschriftung('Laden I', 49)).toBe('Laden I (EH 49)');
    expect(einheitBeschriftung('Allgemeinflächen', null)).toBe('Allgemeinflächen');
    expect(einheitBeschriftung('Praxis (EH 2 und 102)', 2)).toBe('Praxis (EH 2 und 102)');
    expect(ersatzBeschriftung('Whg. 304', 'Whg. 204')).toBe('Whg. 304 (Ersatz für 204)');
    expect(ersatzBeschriftung('Praxis 2', 'Whg. 204')).toBe('Praxis 2 (Ersatz für Whg. 204)');
  });
});

describe('Zoom', () => {
  const bild = { b: 4600, h: 4400 };
  const ipad = { b: 834, h: 1000 };
  const quer = { b: 1194, h: 640 };
  const schraeg: Umriss = [[0.12, 0.61], [0.21, 0.55], [0.27, 0.66], [0.17, 0.72]];

  it('umschließendes Rechteck in Bildpunkten, auch schräg', () => {
    const r = rahmen([schraeg], bild)!;
    expect(r.x0).toBeCloseTo(552);
    expect(r.x1).toBeCloseTo(1242);
    expect(r.y0).toBeCloseTo(2420);
    expect(r.y1).toBeCloseTo(3168);
    expect(rahmen([], bild)).toBeNull();
  });

  it('Einheit füllt 60 % in der engeren Richtung und liegt mittig, Hoch- und Querformat', () => {
    for (const f of [ipad, quer]) {
      const l = ausschnitt([schraeg], bild, f, ZOOM_EINHEIT);
      const r = rahmen([schraeg], bild)!;
      expect(Math.max(((r.x1 - r.x0) * l.k) / f.b, ((r.y1 - r.y0) * l.k) / f.h)).toBeCloseTo(0.6);
      expect(l.x + (l.k * (r.x0 + r.x1)) / 2).toBeCloseTo(f.b / 2);
      expect(l.y + (l.k * (r.y0 + r.y1)) / 2).toBeCloseTo(f.h / 2);
    }
  });

  it('breiter Umriss: die Breite begrenzt (Seitenverhältnis bleibt, ein Maßstab)', () => {
    const l = ausschnitt([[[0.1, 0.5], [0.5, 0.5], [0.5, 0.52], [0.1, 0.52]]], bild, ipad, ZOOM_EINHEIT);
    expect(l.k * 0.4 * bild.b).toBeCloseTo(0.6 * ipad.b);
  });

  it('Raum füllt 40 %, ein sehr kleiner Raum nur bis zum Mindestausschnitt', () => {
    const gross = ausschnitt([schraeg], bild, ipad, ZOOM_RAUM);
    const r = rahmen([schraeg], bild)!;
    expect(Math.max(((r.x1 - r.x0) * gross.k) / ipad.b, ((r.y1 - r.y0) * gross.k) / ipad.h)).toBeCloseTo(0.4);
    const wc = ausschnitt([[[0.5, 0.5], [0.505, 0.5], [0.505, 0.505], [0.5, 0.505]]], bild, ipad, ZOOM_RAUM);
    expect(Math.min(ipad.b, ipad.h) / wc.k).toBeCloseTo(0.12 * 4600);
  });

  it('nie weiter weg als der ganze Plan; ohne Markierung der ganze Plan', () => {
    const alles: Umriss = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(ausschnitt([alles], bild, ipad, ZOOM_EINHEIT).k).toBeCloseTo(ganzerPlan(bild, ipad));
    const l = ausschnitt([], bild, ipad, ZOOM_EINHEIT);
    expect(l.k).toBeCloseTo(834 / 4600);
    expect(l.x).toBeCloseTo(0);
    expect(l.y).toBeCloseTo((1000 - 4400 * l.k) / 2);
  });

  it('Zwei-Finger-Zoom hält den Punkt fest und bleibt in den Grenzen; Verschieben verliert den Plan nicht', () => {
    const l = { k: 0.5, x: -100, y: 40 };
    const z = zoomUm(l, 2, 300, 200, 0.1, 3);
    expect(z.k).toBe(1);
    expect((300 - z.x) / z.k).toBeCloseTo((300 - l.x) / l.k);
    expect((200 - z.y) / z.k).toBeCloseTo((200 - l.y) / l.k);
    expect(zoomUm(l, 100, 0, 0, 0.1, 3).k).toBe(3);
    expect(zoomUm(l, 0.001, 0, 0, 0.1, 3).k).toBe(0.1);
    expect(begrenzen({ k: 1, x: 9999, y: -99999 }, bild, ipad)).toEqual({ k: 1, x: 417, y: 500 - 4400 });
  });

  it('Beschriftung über der Markierung, am oberen Rand sichtbar gehalten', () => {
    const r = { x0: 100, y0: 100, x1: 300, y1: 400 };
    expect(beschriftungsPlatz(r, { k: 1, x: 0, y: 0 }, 40)).toEqual({ x: 200, y: 94 });
    expect(beschriftungsPlatz(r, { k: 1, x: 0, y: -90 }, 40).y).toBe(44);
    expect(beschriftungsPlatz(r, { k: 1, x: 0, y: -2000 }, 40).y).toBeLessThan(0);
  });

  it('Raum-Nr. liegt im Raum, auch bei L-Form', () => {
    const l: Umriss = [[0, 0], [1, 0], [1, 0.2], [0.2, 0.2], [0.2, 1], [0, 1]];
    const [x, y] = punktInnen(l);
    expect(x > 0 && y > 0 && (y < 0.2 ? x < 1 : x < 0.2)).toBe(true);
    const q = punktInnen(U);
    expect(q[0]).toBeCloseTo(0.2);
    expect(q[1]).toBeCloseTo(0.3);
  });
});

describe('Pläne auf dem Gerät', () => {
  it('mehrere Dateien auf einmal, gleicher Name ersetzt, Bild kommt zurück', async () => {
    const e = await plaeneSpeichern([datei('Beispiel-EG.png'), datei('Beispiel-2. OG.png', png('Beispiel-2. OG.png'))]);
    expect(e).toEqual({ geladen: ['Beispiel-EG.png', 'Beispiel-2. OG.png'], fehler: [], warnung: '' });
    await plaeneSpeichern([datei('beispiel-eg.PNG', png('Beispiel-Galerie.png'))]);
    const { geraet } = plaeneFuer('beispiel');
    expect(geraet.map((p) => p.name)).toEqual(['Beispiel-2. OG.png', 'beispiel-eg.PNG']);
    expect(geraet[0].groesse).toBe(png('Beispiel-2. OG.png').length);
    const b = await planBlob('beispiel', 'Beispiel-EG.png');
    expect(Buffer.from(await b!.arrayBuffer()).equals(png('Beispiel-Galerie.png'))).toBe(true);
    expect(await planBlob('beispiel', 'Beispiel-Galerie.png')).toBeNull();
  });

  it('keine Bilder werden genannt und halten die anderen nicht auf', async () => {
    const e = await plaeneSpeichern([datei('EG.pdf', Buffer.from('%PDF-1.7 ....')), datei('leer.jpg', Buffer.alloc(0)), datei('EG.png')]);
    expect(e.geladen).toEqual(['EG.png']);
    expect(e.fehler).toEqual(['EG.pdf: kein Bild (JPG oder PNG).', 'leer.jpg: kein Bild (JPG oder PNG).']);
    expect(plaeneMeldung(e)).toBe('1 Plan geladen: EG.png. Nicht geladen: EG.pdf: kein Bild (JPG oder PNG). · leer.jpg: kein Bild (JPG oder PNG).');
    expect(bildArt(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(bildArt(new Uint8Array(png('Beispiel-EG.png').subarray(0, 12)))).toBe('image/png');
  });

  it('Speicherprüfung: der Platz für Fotos bleibt frei', async () => {
    const MB = 1024 * 1024;
    expect(platzFuerPlan(null, 3 * MB).art).toBe('ok');
    expect(platzFuerPlan(2048 * MB, 3 * MB).art).toBe('ok');
    expect(platzFuerPlan(900 * MB, 3 * MB).art).toBe('warnung');
    expect(platzFuerPlan(302 * MB, 3 * MB).art).toBe('sperre');
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1000 * MB, usage: 800 * MB }) } });
    const e = await plaeneSpeichern([datei('EG.png')]);
    expect(e.geladen).toEqual([]);
    expect(e.fehler[0]).toMatch(/^EG\.png: kein Platz/);
    expect(await DB.allePlaeneListen()).toEqual([]);
  });

  it('Pläne bleiben beim Löschen und Neuladen des Projekts, Aufnahmen werden gelöscht', async () => {
    await projektImportieren(projekt(), false);
    await plaeneSpeichern([datei('Beispiel-EG.png')]);
    await DB.planSpeichern({ plan_id: 'beispiel:alt', projekt_id: 'beispiel', name: 'Beispiel-2. OG', blob: new Blob(['alt']) });
    await projektEntfernen('beispiel');
    expect(await DB.aufnahmenLaden('beispiel')).toEqual([]);
    await projektImportieren(projekt(), false);
    await plaeneLesen();
    const { geraet, projekt: alt } = plaeneFuer('beispiel');
    expect(fehlendePlaene(S.projekt!, geraet, alt)).toEqual(['Beispiel-Galerie.png']);
    expect(await (await planBlob('beispiel', 'Beispiel-2. OG.png'))!.text()).toBe('alt');
    expect(plaeneFuer('anderes').projekt).toEqual([]);
    expect(plaeneFuer('anderes').geraet).toHaveLength(1);
  });

  it('„Alle Pläne löschen“ entfernt nur Pläne; die Datenbankversion bleibt 2 (keine Migration)', async () => {
    await projektImportieren(projekt(), false);
    await plaeneSpeichern([datei('Beispiel-EG.png')]);
    await DB.planSpeichern({ plan_id: 'p:alt', projekt_id: 'p', name: 'EG', blob: new Blob(['alt']) });
    await allePlaeneEntfernen();
    expect(await DB.allePlaeneListen()).toEqual([]);
    expect(await DB.aufnahmenLaden('beispiel')).toHaveLength(6);
    expect((await DB.db()).version).toBe(2);
  });

  it('die Kennung der Gerätepläne ist als projekt.id nicht möglich', () => {
    expect(() => projektdateiLesen({ projekt: { id: DB.PLAN_GERAET }, einheiten: [{ id: 'A' }] })).toThrow(/projekt\.id/);
  });
});

describe('Version aus einer Quelle', () => {
  it('APP_VERSION und app_version im Export kommen aus package.json', () => {
    expect(APP_VERSION).toBe(paket.version);
    expect(paket.version).toBe('1.8.0');
    const p = projekt();
    expect(aufnahmeJson(p, [], 'komplett', 'alle', '2026-12-04T10:00:00+01:00').app_version).toBe(paket.version);
    expect(readFileSync(join(__dirname, '..', 'src', 'model.ts'), 'utf-8')).not.toMatch(/APP_VERSION.*\d+\.\d+\.\d+/);
  });
});

describe('Review Nr. 3: Vorbefüllung nach „ändern“', () => {
  const leer: Messwert = { wert: null, status: null };

  it.each(['unklar', null] as const)('Zahl-Prüfpunkt: ändern → %s leert die unveränderte Vorbefüllung, echte Eingaben bleiben', (nach) => {
    const d = plan('ALLG').pruefpunkte![0]; // 2,6 m
    const neu = () => {
      const q = aufnahme('ALLG').pruefpunkte![0];
      ppPruefen(q, d, 'geaendert');
      expect(q.wert).toEqual({ wert: 2.6, status: 'geschätzt' });
      return q;
    };
    const q = neu();
    ppPruefen(q, d, nach);
    expect(q).toMatchObject({ wert: leer, bestaetigung: nach });
    for (const w of [{ wert: 2.5, status: 'gemessen' }, { wert: 2.5, status: 'geschätzt' }, { wert: 2.6, status: 'gemessen' }] as Messwert[]) {
      const x = neu();
      x.wert = { ...w };
      ppPruefen(x, d, nach);
      expect(x.wert).toEqual(w);
    }
    const geleert = neu();
    geleert.wert = { wert: null, status: 'geschätzt' };
    ppPruefen(geleert, d, nach);
    expect(geleert.wert).toEqual(leer);
  });

  it('Prüfpunkt: inzwischen geänderte Annahme, verglichen wird mit dem Wert beim Antippen', () => {
    const d = plan('ALLG').pruefpunkte![0];
    const q = aufnahme('ALLG').pruefpunkte![0];
    ppPruefen(q, d, 'geaendert');
    const neu = { ...d, annahme: { ...d.annahme!, wert: 2.8 } };
    const x = structuredClone(q);
    ppPruefen(x, neu, 'unklar');
    expect(x.wert).toEqual(leer);
    q.wert = { wert: 2.8, status: 'geschätzt' };
    ppPruefen(q, neu, null);
    expect(q.wert).toEqual({ wert: 2.8, status: 'geschätzt' });
  });

  it.each(['unklar', null] as const)('lichte Höhe: ändern → %s leert nur die unveränderte Vorbefüllung', (nach) => {
    const pr = plan('EH013').raeume[1];
    const neu = () => {
      const r = aufnahme('EH013').raeume[1];
      raumAnnahmePruefen(r, pr, 'lichte_hoehe_m', 'geaendert');
      expect(r.lichte_hoehe_m).toEqual({ wert: 2.6, status: 'geschätzt' });
      return r;
    };
    const r = neu();
    raumAnnahmePruefen(r, pr, 'lichte_hoehe_m', nach);
    expect(r.lichte_hoehe_m).toEqual(leer);
    for (const w of [{ wert: 2.45, status: 'gemessen' }, { wert: 2.45, status: 'geschätzt' }, { wert: 2.6, status: 'gemessen' }] as Messwert[]) {
      const x = neu();
      x.lichte_hoehe_m = { ...w };
      raumAnnahmePruefen(x, pr, 'lichte_hoehe_m', nach);
      expect(x.lichte_hoehe_m).toEqual(w);
    }
  });

  it('beheizt: Zurücknehmen setzt immer null, unklar setzt unklar', () => {
    const pr = plan('EH013').raeume[1]; // angenommen: beheizt
    const r = aufnahme('EH013').raeume[1];
    raumAnnahmePruefen(r, pr, 'beheizt', 'geaendert');
    expect(r.beheizt_vor_ort).toBe('nein');
    raumAnnahmePruefen(r, pr, 'beheizt', null);
    expect(r.beheizt_vor_ort).toBeNull();
    raumAnnahmePruefen(r, pr, 'beheizt', 'geaendert');
    raumAnnahmePruefen(r, pr, 'beheizt', 'unklar');
    expect(r.beheizt_vor_ort).toBe('unklar');
    raumAnnahmePruefen(r, pr, 'beheizt', null);
    expect(r.beheizt_vor_ort).toBeNull();
    for (const b of ['bestaetigt', 'geaendert'] as const) {
      raumAnnahmePruefen(r, pr, 'beheizt', b);
      raumAnnahmePruefen(r, pr, 'beheizt', null);
      expect(r).toMatchObject({ beheizt_vor_ort: null, annahmen_bestaetigung: { beheizt: null } });
    }
  });

  it('ohne „ändern“ erfasste Werte bleiben (Wechsel passt → unklar leert nur die bestätigte Annahme)', () => {
    const pr = plan('EH013').raeume[1];
    const r = aufnahme('EH013').raeume[1];
    r.lichte_hoehe_m = { wert: 2.6, status: 'geschätzt' }; // vor Ort geschätzt, ohne Prüfung
    raumAnnahmePruefen(r, pr, 'lichte_hoehe_m', 'unklar');
    expect(r.lichte_hoehe_m).toEqual({ wert: 2.6, status: 'geschätzt' });
  });
});
