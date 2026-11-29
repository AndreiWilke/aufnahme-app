// 1.7.0: Statusregeln (Nr. 4, 6, 7) und Abend-Export in Teilen (Nr. 10, 12, 36, 37).
import 'fake-indexeddb/auto';
import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import beispiel from '../data/beispiel.objekt.json';
import { neueAufnahme, projektdateiLesen } from '../src/projekt';
import { fensterPlanPruefen, nachVorbefuellung, ppPruefen, raumAnnahmePruefen, raumWieAngenommen } from '../src/annahmen';
import { aufnahmeJson, csvDateien, hatUnexportierteAenderungen, type ExportErgebnis } from '../src/export';
import { alsExportiertMarkieren, deltaAuswahl, fotosAufteilen, laufPlanen, sicherungOhneFotos, teilBauen } from '../src/exportlauf';
import type { EinheitAufnahme, FotoMeta } from '../src/model';
import { neueHeizflaeche } from '../src/ui/raum';
import { aendern, projektImportieren, projektOeffnen, S } from '../src/store';
import { allesGespeichert } from '../src/sicherung';
import * as DB from '../src/db';
import { mitStatus } from '../src/util';

const ZEIT = '2026-12-04T20:00:00+01:00';
const projekt = () => projektdateiLesen(structuredClone(beispiel));

describe('Nr. 4: „passt“ überschreibt keine Messung', () => {
  const stand = () => {
    const p = projekt();
    const pe = (id: string) => p.einheiten.find((e) => e.einheit_id === id)!;
    return { pe, a: (id: string) => neueAufnahme(p.projekt_id, pe(id)) };
  };

  it('Prüfpunkt: Messwert bleibt; abweichend gilt die Annahme als geändert, gleich als bestätigt', () => {
    const s = stand();
    const d = s.pe('ALLG').pruefpunkte![0];
    const q = s.a('ALLG').pruefpunkte![0];
    q.wert = { wert: 2.75, status: 'gemessen' };
    ppPruefen(q, d, 'bestaetigt');
    expect(q).toMatchObject({ wert: { wert: 2.75, status: 'gemessen' }, bestaetigung: 'geaendert', erledigt: true });
    q.wert = { wert: 2.6, status: 'gemessen' };
    ppPruefen(q, d, 'bestaetigt');
    expect(q).toMatchObject({ wert: { wert: 2.6, status: 'gemessen' }, bestaetigung: 'bestaetigt' });
  });

  it('lichte Höhe und „Raum wie angenommen“: Messwert bleibt', () => {
    const s = stand();
    const r = s.a('EH013').raeume[2];
    const pr = s.pe('EH013').raeume[2];
    r.lichte_hoehe_m = { wert: 2.5, status: 'gemessen' };
    raumAnnahmePruefen(r, pr, 'lichte_hoehe_m', 'bestaetigt');
    expect(r.lichte_hoehe_m).toEqual({ wert: 2.5, status: 'gemessen' });
    expect(r.annahmen_bestaetigung!.lichte_hoehe_m).toBe('geaendert');
    raumAnnahmePruefen(r, pr, 'lichte_hoehe_m', null); // „ändern“ zurückgenommen, Wert verdeckt
    raumWieAngenommen(r, pr, ZEIT);
    expect(r.lichte_hoehe_m).toEqual({ wert: 2.5, status: 'gemessen' });
    // Schätzwerte ersetzt „passt“ weiterhin
    const r2 = s.a('EH013').raeume[2];
    r2.lichte_hoehe_m = { wert: 2.5, status: 'geschätzt' };
    raumAnnahmePruefen(r2, pr, 'lichte_hoehe_m', 'bestaetigt');
    expect(r2.lichte_hoehe_m).toEqual({ wert: 2.6, status: 'bestätigt' });
  });

  it('„Raum wie angenommen“ löscht keinen vor Ort erfassten Fenster-Datensatz', () => {
    const s = stand();
    const r = s.a('EH013').raeume[2];
    const pr = s.pe('EH013').raeume[2];
    fensterPlanPruefen(r, pr.fenster_plan![0], 'geaendert', ZEIT);
    r.fenster[0].masse_status = 'gemessen';
    r.fenster_plan_bestaetigung![0].bestaetigung = null;
    raumWieAngenommen(r, pr, ZEIT);
    expect(r.fenster).toHaveLength(1);
  });
});

describe('Nr. 6: Status beim Leeren und Neutippen', () => {
  it('geschätzt bleibt geschätzt, ohne Status gilt gemessen, bestätigt wird gemessen', () => {
    const leer = mitStatus(null, 'geschätzt');
    expect(leer).toEqual({ wert: null, status: 'geschätzt' });
    expect(mitStatus(1250, leer.status)).toEqual({ wert: 1250, status: 'geschätzt' });
    expect(mitStatus(1250, null)).toEqual({ wert: 1250, status: 'gemessen' });
    expect(mitStatus(null, 'bestätigt')).toEqual({ wert: null, status: null });
    expect(mitStatus(2.5, 'bestätigt')).toEqual({ wert: 2.5, status: 'gemessen' });
  });

  it('geleerte Vorbefüllung: der neue Wert gilt als gemessen (wie angezeigt)', () => {
    const v = nachVorbefuellung({ wert: 2.6, status: 'geschätzt' }, mitStatus(null, 'geschätzt'), 2.6);
    expect(v).toEqual({ wert: null, status: null });
    expect(mitStatus(2.75, v.status)).toEqual({ wert: 2.75, status: 'gemessen' });
  });

  it('im Export steht ohne Wert kein Status', () => {
    const p = projekt();
    const a = neueAufnahme(p.projekt_id, p.einheiten.find((e) => e.einheit_id === 'EH013')!);
    const h = neueHeizflaeche(a.raeume[2], ZEIT);
    h.bauhoehe_mm = { wert: null, status: 'geschätzt' };
    h.nische_mm.status = 'geschätzt';
    a.raeume[2].heizflaechen.push(h);
    const hf = aufnahmeJson(p, [a], 'komplett', 'x', ZEIT).einheiten[0].raeume[2].heizflaechen[0];
    expect(hf.bauhoehe_mm).toEqual({ wert: null, status: null });
    expect(hf.nische_mm.status).toBeNull();
  });
});

describe('Nr. 7: „Gleicher Heizkörper nochmal“', () => {
  it('ohne Voreinstellung, Notiz und Fotos, mit kopie_von; Maße und Status bleiben', () => {
    const p = projekt();
    const a = neueAufnahme(p.projekt_id, p.einheiten.find((e) => e.einheit_id === 'EH013')!);
    const r = a.raeume[2];
    const h = neueHeizflaeche(r, ZEIT);
    h.ventil = { hersteller_text: 'Heimeier', voreinstellung_ablesbar: true, voreinstellung_wert: '4', thermostatkopf: true };
    h.notiz = 'klemmt';
    h.fotos = ['x.jpg'];
    h.baulaenge_mm = { wert: 1200, status: 'geschätzt' };
    r.heizflaechen.push(h);
    const k = neueHeizflaeche(r, ZEIT, h);
    r.heizflaechen.push(k);
    expect(k).toMatchObject({
      nr: 2, notiz: '', fotos: [], kopie_von: h.hf_id, baulaenge_mm: { wert: 1200, status: 'geschätzt' },
      ventil: { hersteller_text: 'Heimeier', voreinstellung_ablesbar: null, voreinstellung_wert: '', thermostatkopf: true },
    });
    expect(h.ventil.voreinstellung_wert).toBe('4');
    const hf = aufnahmeJson(p, [a], 'komplett', 'x', ZEIT).einheiten[0].raeume[2].heizflaechen;
    expect(hf.map((x) => x.kopie_von)).toEqual([null, h.hf_id]);
    const c = csvDateien(p, [a])['heizflaechen.csv'].split('\r\n');
    expect(c[0]).toMatch(/;fotos;geaendert_am;kopie_von;voreinstellbar$/);
    expect(c[2].endsWith(`;${h.hf_id};`)).toBe(true);
  });
});

describe('Abend-Export', () => {
  let nr = 0;
  async function fotoAnlegen(eid: string, groesse: number): Promise<FotoMeta> {
    const n = ++nr;
    const m: FotoMeta = {
      foto_id: `f${n}`, projekt_id: 'beispiel', einheit_id: eid, dateiname: `${eid}_${String(n).padStart(3, '0')}.jpg`, rolle: 'Front', bezug_id: 'h',
      groesse, breite: 1, hoehe: 1, erstellt_am: ZEIT, exportiert_am: null,
    };
    await DB.fotoSpeichern(m, { foto_id: m.foto_id, blob: new Blob([new Uint8Array(groesse)]), thumb: new Blob(['t']) }, () => S.aufnahmen.get(eid)!);
    S.fotos.set(m.foto_id, m);
    return m;
  }
  const inhalt = async (e: ExportErgebnis) => unzipSync(new Uint8Array(await e.datei.arrayBuffer()));
  const fotosIn = (z: Record<string, Uint8Array>) => Object.keys(z).filter((n) => n.startsWith('fotos/'));
  /** Änderung mit Zeitstempel in der Vergangenheit, damit „gleiche Sekunde“ nicht mitspielt */
  const geaendert = async (eid: string) => {
    aendern(eid, (a) => (a.notiz = `Notiz ${eid}`));
    S.aufnahmen.get(eid)!.geaendert_am = '2026-11-01T10:00:00+01:00';
    await allesGespeichert();
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', { scrollTo() {} });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
    const { IDBFactory } = await import('fake-indexeddb');
    vi.stubGlobal('indexedDB', new IDBFactory());
    DB._dbZuruecksetzen();
    DB.ZEITEN.pausen = [1, 1, 1];
    nr = 0;
    S.projekte = [];
    await projektImportieren(projekt(), false);
  });

  it('>=: Änderung in der Sekunde des Exports gilt als nicht exportiert', () => {
    const a = { geaendert_am: ZEIT, letzter_export: ZEIT } as EinheitAufnahme;
    expect(hatUnexportierteAenderungen(a)).toBe(true);
    a.letzter_export = '2026-12-04T20:00:01+01:00';
    expect(hatUnexportierteAenderungen(a)).toBe(false);
  });

  it('verteilt Fotos auf Teile unter der Grenze, ohne eines auszulassen', () => {
    const f = [40, 40, 40, 150, 10].map((groesse, i) => ({ foto_id: String(i), groesse }) as FotoMeta);
    expect(fotosAufteilen(f, 100).map((t) => t.map((x) => x.groesse))).toEqual([[40, 40], [40], [150], [10]]);
    expect(fotosAufteilen([], 100)).toEqual([[]]);
  });

  it('nichts Neues: kein Export', () => {
    expect(laufPlanen()).toBeNull();
  });

  it('drei Teile: Daten in jedem Teil vollständig, jedes Foto genau einmal, Markierung erst je geteiltem Teil', async () => {
    await geaendert('EH013');
    await geaendert('EH020');
    const fotos = [];
    for (const eid of ['EH013', 'EH013', 'EH013', 'EH020', 'EH020']) fotos.push(await fotoAnlegen(eid, 1000));
    const lauf = laufPlanen(2000, new Date(2026, 11, 4, 20, 15))!;
    expect(lauf.teile.map((t) => t.length)).toEqual([2, 2, 1]);
    expect(lauf.einheiten.sort()).toEqual(['EH013', 'EH020']);

    const namen: string[] = [];
    const alle: string[] = [];
    for (let t = 1; t <= 3; t++) {
      const vorher = [...S.fotos.values()].filter((f) => f.exportiert_am).length;
      const e = await teilBauen(lauf, t);
      namen.push(e.dateiname);
      // Bauen allein (Teilen abgebrochen) markiert nichts.
      expect([...S.fotos.values()].filter((f) => f.exportiert_am).length).toBe(vorher);
      const z = await inhalt(e);
      alle.push(...fotosIn(z));
      const j = JSON.parse(strFromU8(z['aufnahme.json']));
      expect(j.export_teil).toEqual({ nr: t, von: 3 });
      expect(j).toMatchObject({ schema_version: 1, export_art: 'delta' });
      expect(j.einheiten.map((x: { einheit_id: string }) => x.einheit_id).sort()).toEqual(['EH013', 'EH020']);
      expect(strFromU8(z['einheiten.csv'])).toContain('Notiz EH020');
      await alsExportiertMarkieren(e, lauf.einheiten);
      expect([...S.fotos.values()].filter((f) => f.exportiert_am).length).toBe(vorher + lauf.teile[t - 1].length);
    }
    expect(namen).toEqual([1, 2, 3].map((t) => `Aufnahme_beispiel_2026-12-04_2015_delta_alle_Teil${t}von3.zip`));
    expect(alle.sort()).toEqual(fotos.map((f) => `fotos/${f.einheit_id}/${f.dateiname}`).sort());
    expect(deltaAuswahl().aufnahmen).toEqual([]);
    // Auch in der Datenbank
    expect((await DB.fotoMetaLaden('beispiel')).every((f) => f.exportiert_am)).toBe(true);
    expect(laufPlanen()).toBeNull();
  });

  it('Abbruch nach Teil 1: der nächste Export enthält genau den Rest', async () => {
    await geaendert('EH013');
    for (let i = 0; i < 3; i++) await fotoAnlegen('EH013', 1000);
    const lauf = laufPlanen(1000)!;
    await alsExportiertMarkieren(await teilBauen(lauf, 1), lauf.einheiten);
    expect(deltaAuswahl().fotos.map((f) => f.foto_id)).toEqual(['f2', 'f3']);
    // auch nach einem Neustart
    await projektOeffnen('beispiel', false);
    expect(laufPlanen(1000)!.teile).toHaveLength(2);
  });

  it('Änderung nach dem Bauen eines Teils bleibt nicht exportiert', async () => {
    await geaendert('EH013');
    const lauf = laufPlanen()!;
    const e = await teilBauen(lauf, 1);
    aendern('EH013', (a) => (a.notiz = 'danach'));
    await alsExportiertMarkieren(e, lauf.einheiten);
    expect(deltaAuswahl().aufnahmen.map((a) => a.einheit_id)).toEqual(['EH013']);
  });

  it('unlesbares Foto verhindert den Export nicht, wird gemeldet und nicht markiert', async () => {
    await geaendert('EH013');
    const gut = await fotoAnlegen('EH013', 100);
    const schlecht = await fotoAnlegen('EH013', 100);
    const d = await DB.db();
    await d.delete('fotoblob', schlecht.foto_id);
    const lauf = laufPlanen()!;
    const e = await teilBauen(lauf, 1);
    expect(e.fehlendeFotos).toEqual([schlecht.dateiname]);
    await alsExportiertMarkieren(e, lauf.einheiten);
    expect(S.fotos.get(gut.foto_id)!.exportiert_am).not.toBeNull();
    expect(S.fotos.get(schlecht.foto_id)!.exportiert_am).toBeNull();
  });

  it('scheitert der Vermerk, gilt nichts als exportiert und er lässt sich wiederholen', async () => {
    await geaendert('EH013');
    await fotoAnlegen('EH013', 100);
    const lauf = laufPlanen()!;
    const e = await teilBauen(lauf, 1);
    const spion = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('kaputt');
    });
    await expect(alsExportiertMarkieren(e, lauf.einheiten)).rejects.toThrow();
    expect(deltaAuswahl().fotos).toHaveLength(1);
    expect(S.aufnahmen.get('EH013')!.letzter_export).toBeNull();
    spion.mockRestore();
    await alsExportiertMarkieren(e, lauf.einheiten);
    expect(deltaAuswahl().aufnahmen).toEqual([]);
  });

  it('gelöschtes Foto wird beim Vermerken nicht wieder angelegt', async () => {
    await geaendert('EH013');
    const f = await fotoAnlegen('EH013', 100);
    const lauf = laufPlanen()!;
    const e = await teilBauen(lauf, 1);
    S.fotos.delete(f.foto_id);
    await alsExportiertMarkieren(e, lauf.einheiten);
    expect(S.fotos.has(f.foto_id)).toBe(false);
  });

  it('zwei Exporte in derselben Minute haben verschiedene Dateinamen', async () => {
    await geaendert('EH013');
    const zeit = new Date(2026, 11, 5, 20, 15);
    const a = await teilBauen(laufPlanen(undefined, zeit)!, 1);
    const b = await teilBauen(laufPlanen(undefined, zeit)!, 1);
    expect(a.dateiname).not.toBe(b.dateiname);
  });

  it('Sicherung ohne Fotos: alle Einheiten, keine Fotos, nichts markiert', async () => {
    await geaendert('EH013');
    await fotoAnlegen('EH013', 100);
    const e = await sicherungOhneFotos();
    expect(e.dateiname).toMatch(/_komplett_alle_Sicherung-ohne-Fotos\.zip$/);
    const z = await inhalt(e);
    expect(fotosIn(z)).toEqual([]);
    expect(JSON.parse(strFromU8(z['aufnahme.json'])).einheiten).toHaveLength(S.projekt!.einheiten.length);
    expect(deltaAuswahl().fotos).toHaveLength(1);
    expect(S.aufnahmen.get('EH013')!.letzter_export).toBeNull();
  });
});
