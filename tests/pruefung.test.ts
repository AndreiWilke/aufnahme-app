import { describe, expect, it } from 'vitest';
import type { EinheitAufnahme, Heizflaeche, MessStatus, Raum } from '../src/model';
import { bautiefeAusTyp, typSetzen } from '../src/model';
import { exportMaengel, hfMangel, raumMaengel } from '../src/pruefung';

const mw = (wert: number | null, status: MessStatus | null = wert === null ? null : 'gemessen') => ({ wert, status });

function hf(nr: number, teil: Partial<Heizflaeche> = {}): Heizflaeche {
  return {
    hf_id: `h${nr}`,
    nr,
    art: null,
    typ: null,
    bauhoehe_mm: mw(null),
    baulaenge_mm: mw(null),
    bautiefe_mm: mw(null),
    gliederzahl: null,
    anschluss: null,
    ventil: { hersteller_text: '', voreinstellung_ablesbar: null, voreinstellung_wert: '', thermostatkopf: null },
    lage: null,
    nische_mm: { breite: null, hoehe: null, status: null },
    notiz: '',
    fotos: [],
    geaendert_am: null,
    ...teil,
  };
}

function raum(heizflaechen: Heizflaeche[], erledigt = false): Raum {
  return {
    raum_id: 'R01',
    nr: '01',
    name: 'Wohnen',
    nutzung: 'wohnen',
    flaeche_plan_m2: null,
    soll_temp_c: null,
    herkunft: 'plan',
    zustand: 'vorhanden',
    erledigt,
    notiz: '',
    heizflaechen,
    fenster: [],
    geaendert_am: null,
  };
}

const vollstaendig = () =>
  hf(1, { art: 'platte', typ: '22', bauhoehe_mm: mw(600), baulaenge_mm: mw(1200), bautiefe_mm: mw(100), fotos: ['a_Front_01.jpg'] });

describe('Heizfläche unvollständig', () => {
  it('neu angelegte Heizfläche ist leer', () => {
    expect(hfMangel(hf(1))).toBe('leer');
  });

  it('nur Art und Typ, aber keine Maße und keine Fotos gilt als leer', () => {
    expect(hfMangel(hf(1, { art: 'platte', typ: '22' }))).toBe('leer');
  });

  it('Maße und Ventil, aber ohne Art und Foto: Art fehlt', () => {
    const h = hf(4, {
      bauhoehe_mm: mw(600),
      baulaenge_mm: mw(1000, 'geschätzt'),
      ventil: { hersteller_text: 'Heimeier', voreinstellung_ablesbar: true, voreinstellung_wert: '4', thermostatkopf: true },
    });
    expect(hfMangel(h)).toBe('ohne_art');
  });

  it('nur ein Foto ohne Art: Art fehlt', () => {
    expect(hfMangel(hf(1, { fotos: ['x.jpg'] }))).toBe('ohne_art');
  });

  it('vollständige Heizfläche hat keinen Mangel', () => {
    expect(hfMangel(vollstaendig())).toBeNull();
  });

  it('Fußbodenheizung ohne Maße ist nicht leer', () => {
    expect(hfMangel(hf(1, { art: 'fussbodenheizung' }))).toBeNull();
  });

  it('raumMaengel listet nur mangelhafte Heizflächen nach Nummer', () => {
    const r = raum([hf(3), vollstaendig(), hf(2, { bauhoehe_mm: mw(500) })]);
    expect(raumMaengel(r).map((m) => m.text)).toEqual(['HK2: Art fehlt', 'HK3: leer (keine Maße, keine Fotos)']);
    expect(raumMaengel(raum([vollstaendig()]))).toEqual([]);
  });

  it('exportMaengel fasst Räume aller Einheiten zusammen', () => {
    const a = {
      einheit_id: 'EH010',
      raeume: [raum([hf(1)], true), { ...raum([vollstaendig()]), raum_id: 'R02' }],
    } as unknown as EinheitAufnahme;
    const l = exportMaengel([a]);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ einheit_id: 'EH010', raum_id: 'R01', raum: '01 Wohnen', erledigt: true });
    expect(l[0].maengel).toHaveLength(1);
  });

  it('prüft nur und verändert die Heizfläche nicht', () => {
    const h = hf(4, { bauhoehe_mm: mw(600, 'geschätzt') });
    const vorher = structuredClone(h);
    hfMangel(h);
    expect(h).toEqual(vorher);
  });
});

describe('Bautiefe aus dem Typ', () => {
  const platte = (teil: Partial<Heizflaeche> = {}) => hf(1, { art: 'platte', ...teil });

  it('Typ wählen belegt die Tiefe als geschätzt vor', () => {
    for (const [typ, tiefe] of [
      ['10', 50],
      ['11', 65],
      ['20', 70],
      ['21', 70],
      ['22', 100],
      ['33', 155],
    ] as const) {
      const h = platte();
      typSetzen(h, typ);
      expect(h.typ).toBe(typ);
      expect(h.bautiefe_mm).toEqual({ wert: tiefe, status: 'geschätzt' });
      expect(bautiefeAusTyp(h)).toBe(true);
    }
  });

  it('Typwechsel ersetzt die Vorbelegung, Abwählen leert sie', () => {
    const h = platte();
    typSetzen(h, '22');
    typSetzen(h, '11');
    expect(h.bautiefe_mm).toEqual({ wert: 65, status: 'geschätzt' });
    typSetzen(h, null);
    expect(h.bautiefe_mm).toEqual({ wert: null, status: null });
  });

  it('Typ unbekannt lässt die Tiefe leer', () => {
    const h = platte();
    typSetzen(h, 'unbekannt');
    expect(h.bautiefe_mm).toEqual({ wert: null, status: null });
  });

  it('eine gemessene Tiefe bleibt stehen', () => {
    const h = platte({ bautiefe_mm: mw(102) });
    typSetzen(h, '22');
    expect(h.bautiefe_mm).toEqual({ wert: 102, status: 'gemessen' });
    typSetzen(h, '21');
    expect(h.bautiefe_mm).toEqual({ wert: 102, status: 'gemessen' });
    expect(bautiefeAusTyp(h)).toBe(false);
  });

  it('nachgemessene Vorbelegung (Status gemessen) bleibt bei Typwechsel stehen', () => {
    const h = platte();
    typSetzen(h, '22');
    h.bautiefe_mm.status = 'gemessen';
    typSetzen(h, '33');
    expect(h.bautiefe_mm).toEqual({ wert: 100, status: 'gemessen' });
  });
});
