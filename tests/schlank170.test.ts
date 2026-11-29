// 1.7.0 Auftrag 2: schlanke Erfassung (Fenster abschaltbar, Heizfläche, Raum, Heizzentrale, Noch offen).
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import beispiel from '../data/beispiel.objekt.json';
import { heizzentraleErgaenzen, hzFortschritt, neueAufnahme, projektdateiLesen, projektEinspielen } from '../src/projekt';
import { annahmenFortschritt, ppErledigtNachEingabe, ppOffen, ppPruefen, raumAnnahmenOffen } from '../src/annahmen';
import { aufnahmeJson, csvDateien } from '../src/export';
import { artSetzen, bauhoeheSetzen, letzteHeizflaeche, vorschlagUebernehmen } from '../src/heizflaeche';
import { naechsteEinheit, offenePunkte, offenerTag } from '../src/offen';
import { hfMangel } from '../src/pruefung';
import { fotoPraefix, naechsterDateiname } from '../src/fotos';
import type { EinheitStatus, HzAbgang } from '../src/model';
import { HZ_PUNKTE } from '../src/model';
import { heizflaecheAnlegenOhneNavigation, neueHeizflaeche, raumFertig, raumOhneHeizflaecheFertig } from '../src/ui/raum';
import { gruppiertNachTag } from '../src/ui/projekt';
import { aendern, fensterErfassen, gehe, projektImportieren, projektOeffnen, projektScrollStelle, S } from '../src/store';
import { allesGespeichert } from '../src/sicherung';
import * as DB from '../src/db';

const ZEIT = '2026-12-04T10:00:00+01:00';
const projekt = () => projektdateiLesen(structuredClone(beispiel));
const ohneFenster = () => {
  const roh = structuredClone(beispiel) as typeof beispiel & { projekt: { erfassung?: { fenster: boolean } } };
  roh.projekt.erfassung = { fenster: false };
  return projektdateiLesen(roh);
};
const aufnahme = (id: string, p = projekt()) => neueAufnahme(p.projekt_id, p.einheiten.find((e) => e.einheit_id === id)!);
const plan = (id: string, p = projekt()) => p.einheiten.find((e) => e.einheit_id === id)!;
const platte = (a = aufnahme('EH013')) => {
  const h = neueHeizflaeche(a.raeume[1], ZEIT);
  h.art = 'platte';
  h.typ = '22';
  h.bauhoehe_mm = { wert: 600, status: 'gemessen' };
  h.baulaenge_mm = { wert: 1200, status: 'gemessen' };
  h.voreinstellbar = 'ja';
  h.ventil.voreinstellung_ablesbar = true;
  h.ventil.voreinstellung_wert = '4';
  h.notiz = 'Notiz';
  h.fotos = ['x.jpg'];
  a.raeume[1].heizflaechen.push(h);
  return { a, h };
};

let scroll = 0;
beforeEach(async () => {
  vi.restoreAllMocks();
  scroll = 0;
  vi.stubGlobal('window', { scrollTo() {}, get scrollY() { return scroll; } });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
  DB._dbZuruecksetzen();
  DB.ZEITEN.pausen = [1, 1, 1];
  S.projekte = [];
});

describe('projekt.erfassung.fenster', () => {
  it('ohne Schalter bleibt alles wie bisher', async () => {
    const p = projekt();
    expect(p.erfassung).toBeUndefined();
    expect(plan('EH013', p).raeume[2].fenster_plan).toHaveLength(2);
    await projektImportieren(p, false);
    expect(fensterErfassen()).toBe(true);
  });

  it('false: keine Warnung, keine Fenster laut Plan, keine Fenster-Annahmen', async () => {
    const p = ohneFenster();
    expect(p.warnungen).toEqual([]);
    expect(p.erfassung).toEqual({ fenster: false });
    expect(p.einheiten.flatMap((e) => e.raeume).some((r) => r.fenster_plan)).toBe(false);
    const pe = plan('EH013', p);
    const a = aufnahme('EH013', p);
    expect(a.raeume[2].fenster_plan_bestaetigung).toEqual([]);
    expect(raumAnnahmenOffen(a.raeume[2], pe.raeume[2])).toBe(2); // lichte Höhe, beheizt
    expect(annahmenFortschritt(a, pe).gesamt).toBe(5); // 1 Prüfpunkt, 2 Räume mit je 2 Annahmen
    await projektImportieren(p, false);
    expect(fensterErfassen()).toBe(false);
    // Heizfläche anlegen und Raum abschließen legt nie ein Fenster an (Review Nr. 2).
    const h = heizflaecheAnlegenOhneNavigation('EH013', 'EH013-R04');
    aendern('EH013', (x) => { const y = x.raeume[3].heizflaechen[0]; y.art = 'platte'; y.baulaenge_mm = { wert: 800, status: 'gemessen' }; });
    raumFertig('EH013', 'EH013-R04');
    expect(S.aufnahmen.get('EH013')!.raeume[3]).toMatchObject({ erledigt: true, fenster: [] });
    expect(h.nr).toBe(1);
  });

  it('Einspielen: geprüfte Fenster und Datensätze aus einer früheren Fassung bleiben im Export', () => {
    const p = projekt();
    const a = aufnahme('EH013', p);
    a.raeume[2].fenster_plan_bestaetigung![0].bestaetigung = 'bestaetigt';
    a.raeume[2].fenster.push({ fenster_id: 'f', anzahl: 1, verglasung: null, rahmen: null, breite_mm: 1000, hoehe_mm: null, masse_status: 'geschätzt', fotos: [], geaendert_am: ZEIT });
    const neu = ohneFenster();
    const erg = projektEinspielen(neu, [a]).aufnahmen.find((x) => x.einheit_id === 'EH013')!;
    const j = aufnahmeJson(neu, [erg], 'komplett', 'x', ZEIT).einheiten[0].raeume[2];
    expect(j.fenster_plan_bestaetigung.map((x) => [x.id, x.bestaetigung])).toEqual([['EH013-R03-F01', 'bestaetigt']]);
    expect(j.fenster[0].masse_status).toBe('geschätzt');
  });
});

describe('Heizfläche: Vorschlag vom letzten Heizkörper der Einheit', () => {
  it('übernimmt Art, Typ, Bauhöhe (geschätzt) aus einem anderen Raum, sonst nichts', async () => {
    await projektImportieren(projekt(), false);
    aendern('EH013', (a) => a.raeume[1].heizflaechen.push(platte().h));
    const h = heizflaecheAnlegenOhneNavigation('EH013', 'EH013-R03');
    expect(h).toMatchObject({
      art: 'platte', typ: '22', bauhoehe_mm: { wert: 600, status: 'geschätzt' }, bautiefe_mm: { wert: 100, status: 'geschätzt' },
      baulaenge_mm: { wert: null, status: null }, voreinstellbar: null, notiz: '', fotos: [],
      ventil: { hersteller_text: '', voreinstellung_ablesbar: null, voreinstellung_wert: '', thermostatkopf: null },
    });
    expect(h.kopie_von ?? null).toBeNull();
    // erste Heizfläche einer anderen Einheit: kein Vorschlag
    expect(heizflaecheAnlegenOhneNavigation('EH020', 'EH020-R01')).toMatchObject({ art: null, bauhoehe_mm: { wert: null } });
    await allesGespeichert();
  });

  it('nimmt die zuletzt bearbeitete Heizfläche mit Art', () => {
    const { a, h } = platte();
    const spaeter = neueHeizflaeche(a.raeume[0], '2026-12-04T10:05:00+01:00');
    spaeter.art = 'bad';
    a.raeume[0].heizflaechen.push(spaeter, neueHeizflaeche(a.raeume[0], '2026-12-04T10:09:00+01:00'));
    expect(letzteHeizflaeche(a)).toBe(spaeter);
    h.geaendert_am = '2026-12-04T10:06:00+01:00';
    expect(letzteHeizflaeche(a)).toBe(h);
    expect(letzteHeizflaeche(aufnahme('EH020'))).toBeNull();
  });

  it('ein geschätzter Vorgänger wird nie zu gemessen, auch ein gemessener nur als geschätzt übernommen', () => {
    const { a, h } = platte();
    h.bauhoehe_mm.status = 'geschätzt';
    const n = neueHeizflaeche(a.raeume[2], ZEIT);
    vorschlagUebernehmen(n, h);
    expect(n.bauhoehe_mm).toEqual({ wert: 600, status: 'geschätzt' });
  });

  it('Status der Bauhöhe: anderer Wert gemessen, ausdrücklich geschätzt bleibt geschätzt', () => {
    const { a, h } = platte();
    const neu = () => { const n = neueHeizflaeche(a.raeume[2], ZEIT); vorschlagUebernehmen(n, h); return n; };
    const x = neu();
    bauhoeheSetzen(x, { wert: 500, status: 'geschätzt' }); // andere Taste
    expect(x.bauhoehe_mm).toEqual({ wert: 500, status: 'gemessen' });
    const y = neu();
    bauhoeheSetzen(y, { wert: 600, status: 'geschätzt' }); // „geschätzt“ angetippt
    bauhoeheSetzen(y, { wert: 500, status: 'geschätzt' });
    expect(y.bauhoehe_mm).toEqual({ wert: 500, status: 'geschätzt' });
    const z = neu();
    bauhoeheSetzen(z, { wert: 600, status: 'gemessen' }); // Vorschlag bestätigt
    expect(z.bauhoehe_mm).toEqual({ wert: 600, status: 'gemessen' });
  });

  it('nur Vorschlag ohne eigene Eingabe gilt als leer', () => {
    const { a, h } = platte();
    const n = neueHeizflaeche(a.raeume[2], ZEIT);
    vorschlagUebernehmen(n, h);
    expect(hfMangel(n)).toBe('leer');
    n.baulaenge_mm = { wert: 800, status: 'gemessen' };
    expect(hfMangel(n)).toBeNull();
  });

  it('Wechsel der Art entfernt nur Vorbelegungen, keine eingetragenen Werte', () => {
    const { a, h } = platte();
    const n = neueHeizflaeche(a.raeume[2], ZEIT);
    vorschlagUebernehmen(n, h);
    artSetzen(n, 'fussbodenheizung');
    expect(n).toMatchObject({ art: 'fussbodenheizung', bauhoehe_mm: { wert: null, status: null }, bautiefe_mm: { wert: null, status: null } });
    expect(hfMangel(n)).toBeNull();
    artSetzen(n, 'platte');
    expect(n.bautiefe_mm).toEqual({ wert: 100, status: 'geschätzt' });
    h.bautiefe_mm = { wert: 102, status: 'gemessen' };
    artSetzen(h, 'glieder');
    expect(h).toMatchObject({ bauhoehe_mm: { wert: 600, status: 'gemessen' }, bautiefe_mm: { wert: 102, status: 'gemessen' } });
  });

  it('„Gleicher Heizkörper nochmal“ übernimmt weder Voreinstellung noch voreinstellbar', () => {
    const { a, h } = platte();
    const k = neueHeizflaeche(a.raeume[1], ZEIT, h);
    expect(k).toMatchObject({ voreinstellbar: null, notiz: '', fotos: [], kopie_von: h.hf_id, bauhoehe_mm: { wert: 600, status: 'gemessen' } });
    expect(k.ventil.voreinstellung_wert).toBe('');
  });
});

describe('Export der neuen Felder', () => {
  it('voreinstellbar: JSON vor geaendert_am, CSV letzte Spalte; nicht abgefragte Felder null', () => {
    const { a } = platte();
    const p = projekt();
    const alt = neueHeizflaeche(a.raeume[1], ZEIT);
    delete alt.voreinstellbar; // Aufnahme aus einer älteren Version
    a.raeume[1].heizflaechen.push(alt);
    const hf = aufnahmeJson(p, [a], 'komplett', 'x', ZEIT).einheiten[0].raeume[1].heizflaechen;
    expect(hf.map((h) => h.voreinstellbar)).toEqual(['ja', null]);
    expect(Object.keys(hf[0]).slice(-3)).toEqual(['kopie_von', 'voreinstellbar', 'geaendert_am']);
    expect(hf[0]).toMatchObject({ anschluss: null, lage: null, nische_vorhanden: null });
    expect(JSON.stringify(hf)).not.toContain('vorschlag');
    const z = csvDateien(p, [a])['heizflaechen.csv'].split('\r\n');
    expect(z[0]).toMatch(/;kopie_von;voreinstellbar$/);
    expect(z[1]).toMatch(/;;ja$/);
    expect(z[2]).toMatch(/;;$/);
  });

  it('Fläche vor Ort mit Status, JSON und CSV', () => {
    const p = projekt();
    const a = aufnahme('EH001');
    a.raeume[2].flaeche_vor_ort_m2 = { wert: 3.4, status: 'geschätzt' };
    a.raeume[1].flaeche_vor_ort_m2 = { wert: null, status: 'geschätzt' }; // geleert
    const r = aufnahmeJson(p, [a], 'komplett', 'x', ZEIT).einheiten[0].raeume;
    expect(r.map((x) => x.flaeche_vor_ort_m2)).toEqual([{ wert: null, status: null }, { wert: null, status: null }, { wert: 3.4, status: 'geschätzt' }]);
    expect(r[2].flaeche_plan_m2).toBeNull();
    const z = csvDateien(p, [a])['raeume.csv'].split('\r\n');
    expect(z[0]).toMatch(/;beheizt_bestaetigung;flaeche_vor_ort_m2;flaeche_vor_ort_status$/);
    expect(z[3]).toMatch(/;3,4;geschätzt$/);
  });
});

describe('Heizzentrale', () => {
  const abgang = (): HzAbgang => ({
    abgang_id: 'g1', nr: 1, bezeichnung: 'Nord', pumpe: null, mischer_stellantrieb: null, mischer: 'nein', pumpe_einstellung: 'Δp-v 4,5 m',
    strangregulierventil: 'unklar', differenzdruckregler: 'ja', notiz: '', fotos: ['HZ_Abgang1_Pumpe_01.jpg'], geaendert_am: ZEIT,
  });

  it('genau die Abfragen des Auftrags', () => {
    expect(HZ_PUNKTE.map((d) => d.punkt_id)).toEqual(['system', 'fernwaerme', 'regelgeraet', 'vorlauf', 'ruecklauf', 'aussentemperatur', 'trinkwasser']);
    expect(aufnahme('HZ').heizzentrale!.punkte.map((p) => p.punkt_id)).toEqual(HZ_PUNKTE.map((d) => d.punkt_id));
    expect(Object.keys(HZ_PUNKTE[0].auswahl!)).toEqual(['zweirohr', 'einrohr', 'unklar']);
  });

  it('Export: System, Temperaturen mit Status, Heizkreis mit neuen Feldern', () => {
    const p = projekt();
    const a = aufnahme('HZ');
    const hz = a.heizzentrale!;
    hz.punkte[0].text = 'zweirohr';
    Object.assign(hz.punkte[3], { wert: 62.5, status: 'geschätzt' });
    const alt = { abgang_id: 'g0', nr: 2, bezeichnung: 'alt', pumpe: true, mischer_stellantrieb: false, notiz: 'n', fotos: [], geaendert_am: ZEIT };
    hz.abgaenge.push(abgang(), alt);
    const j = aufnahmeJson(p, [a], 'komplett', 'x', ZEIT).einheiten[0].heizzentrale!;
    expect(j.punkte[0]).toMatchObject({ punkt_id: 'system', text: 'zweirohr' });
    expect(j.punkte[3]).toMatchObject({ punkt_id: 'vorlauf', wert: 62.5, status: 'geschätzt' });
    expect(Object.keys(j.abgaenge[0])).toEqual([
      'abgang_id', 'nr', 'bezeichnung', 'pumpe', 'mischer_stellantrieb', 'mischer', 'pumpe_einstellung', 'strangregulierventil',
      'differenzdruckregler', 'notiz', 'fotos', 'geaendert_am',
    ]);
    expect(j.abgaenge[0]).toMatchObject({ mischer: 'nein', pumpe_einstellung: 'Δp-v 4,5 m', strangregulierventil: 'unklar', differenzdruckregler: 'ja' });
    expect(j.abgaenge[1]).toMatchObject({ pumpe: true, mischer_stellantrieb: false, mischer: null, pumpe_einstellung: '', strangregulierventil: null, notiz: 'n' });
    const z = csvDateien(p, [a])['heizzentrale.csv'].split('\r\n');
    expect(z[0]).toMatch(/;pumpe;mischer_stellantrieb;notiz;fotos;geaendert_am;mischer;pumpe_einstellung;strangregulierventil;differenzdruckregler$/);
    expect(z[1]).toMatch(/^HZ;punkt;system;System;;zweirohr;/);
    expect(z[4]).toMatch(/^HZ;punkt;vorlauf;Vorlauf-Ist;;;62,5;geschätzt;/);
    expect(z[8]).toMatch(/;nein;Δp-v 4,5 m;unklar;ja$/);
    const spalten = z[0].split(';').length;
    for (const zeile of z.slice(0, -1)) expect(zeile.split(';')).toHaveLength(spalten);
  });

  it('Fotos je Zeile des Heizkreises', () => {
    const a = aufnahme('HZ');
    const name = (rolle: 'Strangregulierventil' | 'Differenzdruckregler') => naechsterDateiname(a, fotoPraefix(a, { art: 'hz_abgang', nr: 3, rolle }));
    expect(name('Strangregulierventil')).toBe('HZ_Abgang3_Strangregulierventil_01.jpg');
    expect(name('Differenzdruckregler')).toBe('HZ_Abgang3_Differenzdruckregler_01.jpg');
  });

  it('ältere Aufnahme: neue Abfragen kommen dazu, alte Angaben bleiben im Export', async () => {
    const p = projekt();
    const l = p.einheiten.map((e) => neueAufnahme(p.projekt_id, e));
    const hz = l.find((x) => x.einheit_id === 'HZ')!.heizzentrale!;
    const leer = { vorhanden: null, text: '', wert: null, status: null, notiz: '', fotos: [], geaendert_am: null };
    hz.punkte = [{ ...leer, punkt_id: 'innendurchmesser', wert: 42, status: 'gemessen' }, { ...leer, punkt_id: 'trinkwasser', text: 'Speicher' }];
    await DB.projektMitAufnahmenSpeichern(p, l);
    S.projekte = await DB.projekteLaden();
    await projektOeffnen('beispiel', false);
    const neu = S.aufnahmen.get('HZ')!;
    expect(neu.heizzentrale!.punkte.map((x) => x.punkt_id)).toEqual(['innendurchmesser', 'trinkwasser', 'system', 'fernwaerme', 'regelgeraet', 'vorlauf', 'ruecklauf', 'aussentemperatur']);
    expect(neu.geaendert_am).toBeNull();
    expect(heizzentraleErgaenzen(neu.heizzentrale!)).toBe(false);
    expect(hzFortschritt(neu.heizzentrale!)).toEqual({ erfasst: 1, gesamt: 7 });
    expect(csvDateien(p, [neu])['heizzentrale.csv']).toContain('HZ;punkt;innendurchmesser;Innendurchmesser erster Strangabschnitt;;;42;gemessen;');
    await allesGespeichert();
    expect((await DB.aufnahmenLaden('beispiel')).find((a) => a.einheit_id === 'HZ')!.heizzentrale!.punkte).toHaveLength(8);
  });
});

describe('Raum abschließen', () => {
  it('„Keine Heizfläche, fertig“ bestätigt, erledigt und öffnet den nächsten Raum, ohne Rückfrage', async () => {
    const frage = vi.fn(() => true);
    vi.stubGlobal('confirm', frage);
    await projektImportieren(projekt(), false);
    raumOhneHeizflaecheFertig('EH013', 'EH013-R02'); // Küche mit positiver Heizlast
    expect(S.aufnahmen.get('EH013')!.raeume[1]).toMatchObject({ erledigt: true, keine_heizflaeche: true });
    expect(S.route).toEqual({ name: 'raum', eid: 'EH013', rid: 'EH013-R03' });
    await allesGespeichert();
    expect((await DB.aufnahmenLaden('beispiel')).find((a) => a.einheit_id === 'EH013')!.raeume[1].keine_heizflaeche).toBe(true);
    // „Raum fertig“ ohne Heizfläche fragt auch nicht, bestätigt aber nichts
    raumFertig('EH013', 'EH013-R03');
    expect(S.aufnahmen.get('EH013')!.raeume[2]).toMatchObject({ erledigt: true, keine_heizflaeche: false });
    expect(frage).not.toHaveBeenCalled();
    // mit Heizfläche wird „keine Heizfläche“ nie gesetzt
    heizflaecheAnlegenOhneNavigation('EH013', 'EH013-R04');
    raumOhneHeizflaecheFertig('EH013', 'EH013-R04');
    expect(S.aufnahmen.get('EH013')!.raeume[3].keine_heizflaeche).toBe(false);
    // nach dem letzten Raum zur Einheit
    for (const n of ['01', '05', '06']) raumOhneHeizflaecheFertig('EH013', `EH013-R${n}`);
    expect(S.route).toEqual({ name: 'einheit', eid: 'EH013' });
    await allesGespeichert();
  });
});

describe('Noch offen und nächste Einheit', () => {
  it('nennt offene Räume, unbestätigte Räume ohne Heizfläche, unvollständige Heizflächen, Annahmen und Prüfpunkte', () => {
    const p = projekt();
    const pe = plan('EH013', p);
    const a = aufnahme('EH013', p);
    expect(offenePunkte(a, pe)).toHaveLength(7); // 6 Räume, 1 Prüfpunkt
    for (const r of a.raeume) { r.erledigt = true; r.keine_heizflaeche = true; }
    ppPruefen(a.pruefpunkte![0], pe.pruefpunkte![0], 'bestaetigt');
    expect(offenePunkte(a, pe).map((x) => x.text)).toEqual(['02 Küche: Annahme offen', '03 Wohnraum: Annahme offen']);
    a.raeume[0].keine_heizflaeche = false;
    a.raeume[3].heizflaechen.push(neueHeizflaeche(a.raeume[3], ZEIT));
    a.raeume[4].zustand = 'nicht_vorhanden';
    a.raeume[4].erledigt = false;
    const t = offenePunkte(a, pe).map((x) => x.text);
    expect(t).toContain('01 Diele: keine Heizfläche erfasst, nicht bestätigt');
    expect(t).toContain('04 Schlafen: HK1: leer (keine Maße, keine Fotos)');
    expect(t).toHaveLength(4);
  });

  it('Heizzentrale: fehlende Abfragen und Heizkreise', () => {
    const p = projekt();
    const a = aufnahme('HZ', p);
    expect(offenePunkte(a, plan('HZ', p)).map((x) => x.art === 'hz' && x.id)).toEqual([...HZ_PUNKTE.map((d) => d.punkt_id), 'heizkreise']);
    a.heizzentrale!.punkte[0].text = 'unklar';
    expect(offenePunkte(a, plan('HZ', p))).toHaveLength(7);
  });

  it('nächste Einheit nach Termin: später am Tag, dann Ausgelassene des Tages, dann der nächste Tag', () => {
    const tage = gruppiertNachTag(projekt().einheiten); // Fr HZ, ALLG, EH001, EH002; Sa EH013, EH020
    const status: Record<string, EinheitStatus> = { HZ: 'offen', ALLG: 'fertig', EH001: 'offen', EH002: 'offen', EH013: 'offen', EH020: 'nicht_angetroffen' };
    const n = (id: string) => naechsteEinheit(tage, (e) => status[e], id)?.einheit_id ?? null;
    expect(n('HZ')).toBe('EH001');
    expect(n('EH002')).toBe('HZ');
    status.HZ = 'fertig';
    status.EH001 = 'fertig';
    expect(n('EH002')).toBe('EH013');
    expect(n('EH013')).toBe('EH002');
    status.EH002 = 'fertig';
    expect(n('EH013')).toBeNull();
  });

  it('Projektseite: heutiger Tag offen, sonst der nächste, nach der Begehung der letzte', () => {
    const t = ['2026-12-04', '2026-12-05', ''];
    expect(offenerTag(t, '2026-12-05')).toBe('2026-12-05');
    expect(offenerTag(t, '2026-11-29')).toBe('2026-12-04');
    expect(offenerTag(t, '2026-12-06')).toBe('2026-12-05');
    expect(offenerTag([''], '2026-12-06')).toBe('');
  });

  it('Scrollstelle der Projektseite bleibt über die Einheit hinweg, Export beginnt oben', async () => {
    await projektImportieren(projekt());
    scroll = 1234;
    gehe({ name: 'einheit', eid: 'EH013' });
    scroll = 50;
    gehe({ name: 'raum', eid: 'EH013', rid: 'EH013-R01' });
    gehe({ name: 'projekt' });
    expect(projektScrollStelle()).toBe(1234);
    gehe({ name: 'einheit', eid: 'EH013' });
    gehe({ name: 'projekt' }, true);
    expect(projektScrollStelle()).toBe(0);
    await allesGespeichert();
  });
});

describe('Prüfpunkte mit Annahme ohne Haken', () => {
  it('„ändern“ ist erst mit einer Eingabe erledigt, die Vorbefüllung zählt nicht', () => {
    const d = plan('ALLG').pruefpunkte![0]; // Zahl 2,6 m
    const q = aufnahme('ALLG').pruefpunkte![0];
    expect(ppOffen(q, d)).toBe(true);
    ppPruefen(q, d, 'geaendert');
    ppErledigtNachEingabe(q, d);
    expect(ppOffen(q, d)).toBe(true);
    q.wert = { wert: 2.5, status: 'gemessen' };
    ppErledigtNachEingabe(q, d);
    expect(ppOffen(q, d)).toBe(false);
    q.wert = { wert: null, status: null };
    ppErledigtNachEingabe(q, d);
    expect(ppOffen(q, d)).toBe(true);
    q.fotos.push('ALLG_P01_01.jpg');
    ppErledigtNachEingabe(q, d);
    expect(ppOffen(q, d)).toBe(false);
  });

  it('Foto oder Notiz ohne Prüfung setzt nichts; ohne Annahme zählt der Haken', () => {
    const [d1, d2] = plan('ALLG').pruefpunkte!;
    const [q1, q2] = aufnahme('ALLG').pruefpunkte!;
    q1.notiz = 'x';
    ppErledigtNachEingabe(q1, d1);
    expect(q1).toMatchObject({ erledigt: false, bestaetigung: null });
    q1.erledigt = true; // Haken aus einer älteren Version ohne Prüfung
    expect(ppOffen(q1, d1)).toBe(true);
    q2.notiz = 'x';
    ppErledigtNachEingabe(q2, d2);
    expect(ppOffen(q2, d2)).toBe(true);
    q2.erledigt = true;
    expect(ppOffen(q2, d2)).toBe(false);
  });
});
