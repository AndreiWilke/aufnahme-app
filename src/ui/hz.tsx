import { useState } from 'preact/hooks';
import type { EinheitAufnahme, HzAbgang, HzPunkt, HzPunktDef } from '../model';
import { ANTWORTEN, HZ_PUNKTE, STATUS_TEXT, type EinheitStatus } from '../model';
import { aendern, fotosEntfernen, fotosVon, gehe, planEinheit, S } from '../store';
import { fotoPraefix, type HzFotoRolle } from '../fotos';
import { uuid } from '../util';
import { Feld, FotoLeiste, Hinweis, Kopf, MessFeld, Tasten, TextFeld } from './common';
import { statusSetzen } from './einheit';
import { hzErfasst, hzFortschritt, neueHeizzentrale } from '../projekt';
import { PruefpunkteListe, type PpZiel } from './pruefpunkte';
import { Abschluss } from './abschluss';

function PunktBlock(props: { a: EinheitAufnahme; def: HzPunktDef; p: HzPunkt }) {
  const { a, def, p } = props;
  const set = (fn: (x: HzPunkt) => void) =>
    aendern(a.einheit_id, (au, jetzt) => {
      const x = au.heizzentrale!.punkte.find((q) => q.punkt_id === p.punkt_id)!;
      fn(x);
      x.geaendert_am = jetzt;
      au.heizzentrale!.geaendert_am = jetzt;
    });
  const da = hzErfasst(p);
  return (
    <div id={`hz-${def.punkt_id}`} class={`block sprungziel ${da ? 'erfasst' : ''}`}>
      <h3>
        {da ? '✓ ' : ''}
        {def.bezeichnung}
      </h3>
      {def.hinweis && <div class="feld-hinweis">{def.hinweis}</div>}
      {def.auswahl && (
        <Tasten
          werte={Object.keys(def.auswahl)}
          wert={p.text || null}
          text={(w) => def.auswahl![w]}
          onWahl={(w) => set((x) => (x.text = w ?? ''))}
        />
      )}
      {def.einheit && (
        <MessFeld
          ganzzahl={false}
          einheit={def.einheit}
          wert={{ wert: p.wert, status: p.status }}
          onAendern={(m) =>
            set((x) => {
              x.wert = m.wert;
              x.status = m.status;
            })
          }
        />
      )}
      <FotoLeiste
        titel="Foto"
        fotos={fotosVon(a.einheit_id, p.punkt_id)}
        ziel={{
          eid: a.einheit_id,
          praefix: fotoPraefix(a, { art: 'hz_punkt', kurz: def.kurz }),
          rolle: 'HZ',
          bezug_id: p.punkt_id,
          eintragen: (au, name, jetzt) => {
            const x = au.heizzentrale!.punkte.find((q) => q.punkt_id === p.punkt_id)!;
            x.fotos.push(name);
            x.geaendert_am = jetzt;
            au.heizzentrale!.geaendert_am = jetzt;
          },
        }}
      />
    </div>
  );
}

function HeizkreisBlock(props: { a: EinheitAufnahme; g: HzAbgang }) {
  const { a, g } = props;
  const set = (fn: (x: HzAbgang) => void) =>
    aendern(a.einheit_id, (au, jetzt) => {
      const x = au.heizzentrale!.abgaenge.find((q) => q.abgang_id === g.abgang_id)!;
      fn(x);
      x.geaendert_am = jetzt;
      au.heizzentrale!.geaendert_am = jetzt;
    });
  const fotos = fotosVon(a.einheit_id, g.abgang_id);
  const leiste = (rolle: HzFotoRolle, titel: string) => (
    <FotoLeiste
      titel={titel}
      fotos={fotos.filter((f) => new RegExp(`^HZ_Abgang${g.nr}${rolle === 'Abgang' ? '' : '_' + rolle}_\\d+\\.jpg$`).test(f.dateiname))}
      ziel={{
        eid: a.einheit_id,
        praefix: fotoPraefix(a, { art: 'hz_abgang', nr: g.nr, rolle }),
        rolle: 'HZ',
        bezug_id: g.abgang_id,
        eintragen: (au: EinheitAufnahme, name: string, jetzt: string) => {
          const x = au.heizzentrale!.abgaenge.find((q) => q.abgang_id === g.abgang_id)!;
          x.fotos.push(name);
          x.geaendert_am = jetzt;
          au.heizzentrale!.geaendert_am = jetzt;
        },
      }}
    />
  );
  return (
    <div class="block">
      <div class="block-kopf">
        <h3>Heizkreis {g.nr}</h3>
        <button
          class="knopf klein gefahr"
          onClick={async () => {
            if (!confirm(`Heizkreis ${g.nr} mit ${fotos.length} Fotos löschen?`)) return;
            await fotosEntfernen(a.einheit_id, fotos.map((f) => f.foto_id));
            aendern(a.einheit_id, (au, jetzt) => {
              au.heizzentrale!.abgaenge = au.heizzentrale!.abgaenge.filter((q) => q.abgang_id !== g.abgang_id);
              au.heizzentrale!.geaendert_am = jetzt;
            });
          }}
        >
          Entfernen
        </button>
      </div>
      <Feld titel="Bezeichnung / versorgt">
        <TextFeld wert={g.bezeichnung} platzhalter="z. B. Heizkreis Nord, Gewerbe EG, Lüftung" onAendern={(s) => set((x) => (x.bezeichnung = s))} />
      </Feld>
      {leiste('Abgang', 'Foto Heizkreis')}
      {leiste('Pumpe', 'Foto Pumpen-Typenschild')}
      <Feld titel="Pumpeneinstellung">
        <TextFeld wert={g.pumpe_einstellung ?? ''} platzhalter="z. B. Δp-v 4,5 m" onAendern={(s) => set((x) => (x.pumpe_einstellung = s))} />
      </Feld>
      <Feld titel="Mischer">
        <Tasten werte={ANTWORTEN} wert={g.mischer ?? null} onWahl={(w) => set((x) => (x.mischer = w))} />
      </Feld>
      {leiste('Mischer', 'Foto Mischer')}
      <Feld titel="Strangregulierventil vorhanden">
        <Tasten werte={ANTWORTEN} wert={g.strangregulierventil ?? null} onWahl={(w) => set((x) => (x.strangregulierventil = w))} />
      </Feld>
      {leiste('Strangregulierventil', 'Foto Strangregulierventil')}
      <Feld titel="Differenzdruckregler vorhanden">
        <Tasten werte={ANTWORTEN} wert={g.differenzdruckregler ?? null} onWahl={(w) => set((x) => (x.differenzdruckregler = w))} />
      </Feld>
      {leiste('Differenzdruckregler', 'Foto Differenzdruckregler')}
      {g.notiz !== '' && (
        <Feld titel="Notiz">
          <TextFeld wert={g.notiz} onAendern={(s) => set((x) => (x.notiz = s))} />
        </Feld>
      )}
    </div>
  );
}

const STATI: EinheitStatus[] = ['offen', 'in_arbeit', 'fertig', 'nicht_angetroffen'];

export function HzSeite(props: { eid: string }) {
  const a = S.aufnahmen.get(props.eid)!;
  const pe = planEinheit(props.eid);
  const [ziel, setZiel] = useState<PpZiel | null>(null);
  if (!a.heizzentrale) {
    return (
      <main class="inhalt">
        <button class="knopf gross primaer" onClick={() => aendern(a.einheit_id, (au) => (au.heizzentrale = neueHeizzentrale()), { statusAutomatisch: false })}>
          Heizzentrale anlegen
        </button>
      </main>
    );
  }
  const hz = a.heizzentrale;
  const f = hzFortschritt(hz);
  const punkte = (ids: string[]) =>
    HZ_PUNKTE.filter((d) => ids.includes(d.punkt_id)).map((def) => {
      const p = hz.punkte.find((x) => x.punkt_id === def.punkt_id);
      return p ? <PunktBlock key={def.punkt_id} a={a} def={def} p={p} /> : null;
    });
  return (
    <div>
      <Kopf titel={pe?.bezeichnung ?? 'Heizzentrale'} unter={`${a.einheit_id} · ${f.erfasst}/${f.gesamt} erfasst`} zurueck={() => gehe({ name: 'projekt' })} />
      <main class="inhalt">
        <Feld titel="Status">
          <Tasten werte={STATI} wert={a.status} text={(s) => STATUS_TEXT[s]} abwaehlbar={false} onWahl={(s) => s && statusSetzen(a.einheit_id, s)} />
        </Feld>
        {pe?.hinweis && (
          <div class="einheit-hinweis">
            <span class="einheit-hinweis-titel">Hinweis</span>
            {pe.hinweis}
          </div>
        )}
        <PruefpunkteListe a={a} ziel={ziel} />
        <Hinweis>Keine Personen fotografieren.</Hinweis>
        {punkte(['system', 'fernwaerme', 'regelgeraet', 'vorlauf', 'ruecklauf', 'aussentemperatur'])}
        <h2 id="hz-heizkreise" class="sprungziel">
          Heizkreise
        </h2>
        {hz.abgaenge.map((g) => (
          <HeizkreisBlock key={g.abgang_id} a={a} g={g} />
        ))}
        <button
          class="knopf gross"
          onClick={() =>
            aendern(a.einheit_id, (au, jetzt) => {
              const h = au.heizzentrale!;
              const nr = h.abgaenge.reduce((m, x) => Math.max(m, x.nr), 0) + 1;
              h.abgaenge.push({
                abgang_id: uuid(),
                nr,
                bezeichnung: '',
                pumpe: null,
                mischer_stellantrieb: null,
                mischer: null,
                pumpe_einstellung: '',
                strangregulierventil: null,
                differenzdruckregler: null,
                notiz: '',
                fotos: [],
                geaendert_am: jetzt,
              });
              h.geaendert_am = jetzt;
            })
          }
        >
          + Heizkreis
        </button>
        {punkte(['trinkwasser'])}
        <Feld titel="Notiz zur Heizzentrale">
          <TextFeld mehrzeilig wert={a.notiz} onAendern={(s) => aendern(a.einheit_id, (x) => (x.notiz = s))} />
        </Feld>
        <Abschluss
          a={a}
          was="Heizzentrale"
          onSprung={(p) => {
            if (p.art === 'pruefpunkt') setZiel({ id: p.id });
            else if (p.art === 'hz') document.getElementById(`hz-${p.id}`)?.scrollIntoView({ block: 'start' });
          }}
        />
      </main>
    </div>
  );
}
