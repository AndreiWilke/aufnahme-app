import { useState } from 'preact/hooks';
import type { FotoRolle, HfArt, Heizflaeche } from '../model';
import { ANTWORTEN, ART_TEXT, GLIEDERZAHLEN, TYPEN, VOREINSTELLUNGEN, standardHoehen, standardLaengen, standardTiefen, typSetzen } from '../model';
import { aendern, fotosEntfernen, fotosVon, gehe, planEinheit, S } from '../store';
import { artSetzen, bauhoeheIstVorschlag, bauhoeheSetzen } from '../heizflaeche';
import { fotoPraefix } from '../fotos';
import { Feld, FotoLeiste, JaNein, Kopf, Tasten, TextFeld, WahlMess, WahlText, WahlZahl } from './common';
import { HilfeKnopf } from './hilfe';
import { heizflaecheAnlegen, raumFertig } from './raum';

const ARTEN = Object.keys(ART_TEXT) as HfArt[];

export function HfSeite(props: { eid: string; rid: string; hfid: string }) {
  const a = S.aufnahmen.get(props.eid)!;
  const r = a.raeume.find((x) => x.raum_id === props.rid)!;
  const h = r.heizflaechen.find((x) => x.hf_id === props.hfid)!;
  const pe = planEinheit(props.eid);
  const [stichprobe, setStichprobe] = useState(false);

  const set = (fn: (x: Heizflaeche) => void) =>
    aendern(a.einheit_id, (au, jetzt) => {
      const rr = au.raeume.find((q) => q.raum_id === r.raum_id)!;
      const x = rr.heizflaechen.find((q) => q.hf_id === h.hf_id)!;
      fn(x);
      x.geaendert_am = jetzt;
      rr.geaendert_am = jetzt;
    });

  const fotoZiel = (rolle: FotoRolle) => ({
    eid: a.einheit_id,
    praefix: fotoPraefix(a, { art: 'hf', raumNr: r.nr, raumName: r.name, hfNr: h.nr, rolle }),
    rolle,
    bezug_id: h.hf_id,
    eintragen: (au: typeof a, name: string, jetzt: string) => {
      const x = au.raeume.find((q) => q.raum_id === r.raum_id)!.heizflaechen.find((q) => q.hf_id === h.hf_id)!;
      x.fotos.push(name);
      x.geaendert_am = jetzt;
    },
  });

  const fbh = h.art === 'fussbodenheizung';
  const glieder = h.art === 'glieder' || h.art === 'roehren';
  const vorschlag = bauhoeheIstVorschlag(h);
  const abgelesen = h.ventil.voreinstellung_ablesbar === true && h.ventil.voreinstellung_wert !== '';

  return (
    <div>
      <Kopf
        titel={`HK${h.nr} · ${r.nr} ${r.name}`}
        unter={`${pe?.bezeichnung ?? a.einheit_id}${a.aufgenommen_bezeichnung !== pe?.bezeichnung ? ' → ' + a.aufgenommen_bezeichnung : ''}`}
        zurueck={() => gehe({ name: 'raum', eid: a.einheit_id, rid: r.raum_id })}
        rechts={<HilfeKnopf />}
      />
      <main class="inhalt">
        <Feld titel="Art" hinweis={vorschlag ? 'Vorschlag vom letzten Heizkörper, bitte prüfen. Die Bauhöhe ist geschätzt; Antippen bestätigt sie als gemessen.' : undefined}>
          <Tasten werte={ARTEN} wert={h.art} text={(w) => ART_TEXT[w]} abwaehlbar={false} onWahl={(w) => set((x) => artSetzen(x, w))} />
        </Feld>

        {h.art === 'platte' && (
          <Feld titel="Typ">
            <Tasten werte={TYPEN} wert={h.typ} abwaehlbar={false} onWahl={(w) => set((x) => typSetzen(x, w))} />
          </Feld>
        )}

        {glieder && (
          <>
            <Feld titel="Gliederzahl">
              <WahlZahl wert={h.gliederzahl} werte={GLIEDERZAHLEN} onAendern={(n) => set((x) => (x.gliederzahl = n))} />
            </Feld>
            <Feld titel="Bautiefe (mm)">
              <WahlMess wert={h.bautiefe_mm} werte={standardTiefen(h.art)} einheit="mm" onAendern={(m) => set((x) => (x.bautiefe_mm = m))} />
            </Feld>
          </>
        )}

        {!fbh && (
          <>
            <Feld titel="Bauhöhe (mm)">
              <WahlMess
                wert={h.bauhoehe_mm}
                werte={standardHoehen(h.art)}
                einheit="mm"
                bestaetigen={vorschlag}
                onAendern={(m) => set((x) => bauhoeheSetzen(x, m))}
              />
            </Feld>
            <Feld titel="Baulänge (mm)">
              <WahlMess wert={h.baulaenge_mm} werte={standardLaengen(h.art)} einheit="mm" onAendern={(m) => set((x) => (x.baulaenge_mm = m))} />
            </Feld>
            <Feld titel="Ventil voreinstellbar">
              <Tasten werte={ANTWORTEN} wert={h.voreinstellbar ?? null} onWahl={(w) => set((x) => (x.voreinstellbar = w))} />
            </Feld>
          </>
        )}

        <FotoLeiste
          titel={fbh ? 'Foto Verteiler' : 'Foto Front'}
          hinweis="Keine Personen fotografieren."
          fotos={fotosVon(a.einheit_id, h.hf_id, 'Front')}
          ziel={fotoZiel('Front')}
        />
        {!fbh && (
          <FotoLeiste
            titel="Foto Ventil"
            hinweis="Bei den ersten Heizkörpern Thermostatkopf abnehmen, danach nur stichprobenartig."
            fotos={fotosVon(a.einheit_id, h.hf_id, 'Ventil')}
            ziel={fotoZiel('Ventil')}
          />
        )}

        {!fbh && (
          <div class="block">
            <button class="klapp-kopf" aria-expanded={stichprobe} onClick={() => setStichprobe(!stichprobe)}>
              <span>
                {stichprobe ? '▾' : '▸'} Stichprobe: Voreinstellwert ablesen
              </span>
              {!stichprobe && abgelesen && <span class="zaehler">{h.ventil.voreinstellung_wert}</span>}
            </button>
            {stichprobe && (
              <>
                <Feld titel="Voreinstellung ablesbar">
                  <JaNein wert={h.ventil.voreinstellung_ablesbar} onWahl={(w) => set((x) => (x.ventil.voreinstellung_ablesbar = w))} />
                </Feld>
                {h.ventil.voreinstellung_ablesbar === true && (
                  <Feld titel="Abgelesener Wert">
                    <WahlText wert={h.ventil.voreinstellung_wert} werte={VOREINSTELLUNGEN} platzhalter="z. B. 4,5" onAendern={(s) => set((x) => (x.ventil.voreinstellung_wert = s))} />
                  </Feld>
                )}
              </>
            )}
          </div>
        )}

        <Feld titel="Notiz" hinweis="Diktat über das Mikrofon der Tastatur.">
          <TextFeld mehrzeilig wert={h.notiz} onAendern={(s) => set((x) => (x.notiz = s))} />
        </Feld>

        <div class="knopfspalte">
          <button class="knopf gross" onClick={() => heizflaecheAnlegen(a.einheit_id, r.raum_id, h)}>
            Gleicher Heizkörper nochmal
          </button>
          <button class="knopf gross" onClick={() => heizflaecheAnlegen(a.einheit_id, r.raum_id)}>
            Nächste Heizfläche
          </button>
          <button class="knopf gross primaer" onClick={() => raumFertig(a.einheit_id, r.raum_id)}>
            Raum fertig →
          </button>
        </div>

        <button
          class="knopf gefahr"
          onClick={async () => {
            const fotos = fotosVon(a.einheit_id, h.hf_id);
            if (!confirm(`HK${h.nr} mit ${fotos.length} Fotos löschen?`)) return;
            await fotosEntfernen(a.einheit_id, fotos.map((f) => f.foto_id));
            aendern(a.einheit_id, (au, jetzt) => {
              const rr = au.raeume.find((q) => q.raum_id === r.raum_id)!;
              rr.heizflaechen = rr.heizflaechen.filter((q) => q.hf_id !== h.hf_id);
              rr.geaendert_am = jetzt;
            });
            gehe({ name: 'raum', eid: a.einheit_id, rid: r.raum_id });
          }}
        >
          Heizfläche löschen
        </button>
      </main>
    </div>
  );
}
