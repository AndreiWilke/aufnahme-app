import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import type { EinheitAufnahme, PlanEinheit } from '../model';
import { STATUS_TEXT } from '../model';
import { fotosDerEinheit, gehe, projektSchliessen, projektScrollStelle, S } from '../store';
import { hatUnexportierteAenderungen } from '../export';
import { formatDatum, formatZeit, isoJetzt } from '../util';
import { offenerTag } from '../offen';
import { hzFortschritt } from '../projekt';
import { annahmenFortschritt } from '../annahmen';
import { Hinweis, Kopf } from './common';
import { AbendExport } from './abendexport';
import { planZeigen } from './plan';
import { plaeneBekannt, plaeneFuer, plaeneLesen } from '../plaene';
import { fehlendePlaene } from '../planansicht';

export function fortschritt(a: EinheitAufnahme) {
  const vorhanden = a.raeume.filter((r) => r.zustand === 'vorhanden');
  const pp = a.pruefpunkte ?? [];
  const an = annahmenFortschritt(a, S.projekt?.einheiten.find((e) => e.einheit_id === a.einheit_id));
  return {
    anGeprueft: an.geprueft,
    anGesamt: an.gesamt,
    erledigt: vorhanden.filter((r) => r.erledigt).length,
    gesamt: vorhanden.length,
    hk: a.raeume.reduce((s, r) => s + r.heizflaechen.length, 0),
    ppErledigt: pp.filter((q) => q.erledigt).length,
    ppGesamt: pp.length,
  };
}

const ART_KURZ: Record<PlanEinheit['art'], string> = {
  wohnung: 'Wohnung',
  gewerbe: 'Gewerbe',
  heizzentrale: 'Heizzentrale',
  allgemein: 'Allgemeinflächen',
};

export function einheitOeffnen(pe: PlanEinheit) {
  if (pe.art === 'heizzentrale') gehe({ name: 'hz', eid: pe.einheit_id });
  else gehe({ name: 'einheit', eid: pe.einheit_id });
}

export function EinheitKarte(props: { pe: PlanEinheit; a: EinheitAufnahme }) {
  const { pe, a } = props;
  const f = fortschritt(a);
  const hz = a.heizzentrale ? hzFortschritt(a.heizzentrale) : null;
  const fotos = fotosDerEinheit(a.einheit_id);
  const offenFotos = fotos.filter((x) => !x.exportiert_am).length;
  const unexp = hatUnexportierteAenderungen(a) || offenFotos > 0;
  const ersatz = a.aufgenommen_bezeichnung !== pe.bezeichnung;
  return (
    <div class={`karte einheit status-${a.status} ${unexp ? 'unexportiert' : ''}`}>
      <button class="karte-klick" onClick={() => einheitOeffnen(pe)}>
      <div class="karte-kopf">
        <span class="karte-zeit">{pe.uhrzeit || '–'}</span>
        <span class="karte-titel">
          {pe.bezeichnung}
          {ersatz && <span class="ersatz"> → {a.aufgenommen_bezeichnung}</span>}
          {pe.dauer_min ? <span class="karte-dauer"> · {pe.dauer_min} min</span> : null}
        </span>
        <span class={`status-chip status-${a.status}`}>{STATUS_TEXT[a.status]}</span>
      </div>
      <div class="karte-zeile">
        {pe.einheit_id}
        {pe.eh !== null && ` · EH ${pe.eh}`}
        {pe.geschoss && ` · ${pe.geschoss}`} · {ART_KURZ[pe.art]}
      </div>
      <div class="karte-zeile">
        {pe.art === 'heizzentrale'
          ? `${hz?.erfasst ?? 0}/${hz?.gesamt ?? 0} Punkte · ${a.heizzentrale?.abgaenge.length ?? 0} Heizkreise`
          : `Räume ${f.erledigt}/${f.gesamt} · ${f.hk} Heizflächen`}
        {f.ppGesamt > 0 && ` · Prüfpunkte ${f.ppErledigt}/${f.ppGesamt}`}
        {f.anGesamt > 0 && ` · Annahmen ${f.anGeprueft}/${f.anGesamt} geprüft`}{' '}
        · {fotos.length} Fotos
      </div>
      {unexp ? (
        <div class="karte-export warn">
          ● nicht exportierte Änderungen{offenFotos ? ` (${offenFotos} Fotos)` : ''}
          {a.letzter_export && ` · letzter Export ${formatZeit(a.letzter_export)}`}
        </div>
      ) : (
        a.letzter_export && <div class="karte-export ok">✓ exportiert {formatZeit(a.letzter_export)}</div>
      )}
      {(a.im_plan_entfallen || pe.hinweis) && <div class="karte-zeile hinweis-text">{pe.hinweis}</div>}
      </button>
      <button class="karte-plan" aria-label={`Plan ${pe.bezeichnung}`} onClick={() => planZeigen(pe.einheit_id)}>
        Plan
      </button>
    </div>
  );
}

/** Gelber Hinweis, wenn die Projektdatei auf Pläne verweist, die auf dem Gerät fehlen. */
function PlaeneFehlen() {
  useEffect(() => void plaeneLesen(), []);
  const p = S.projekt!;
  if (!plaeneBekannt()) return null;
  const { geraet, projekt } = plaeneFuer(p.projekt_id);
  const fehlen = fehlendePlaene(p, geraet, projekt);
  if (fehlen.length === 0) return null;
  return (
    <button class="hinweis warn plaene-fehlen" onClick={() => gehe({ name: 'einstellungen' })}>
      Pläne fehlen: {fehlen.join(', ')} → Einstellungen, Pläne laden
    </button>
  );
}

export function gruppiertNachTag(einheiten: PlanEinheit[]): [string, PlanEinheit[]][] {
  const g = new Map<string, PlanEinheit[]>();
  for (const e of einheiten) {
    const k = e.datum || '';
    if (!g.has(k)) g.set(k, []);
    g.get(k)!.push(e);
  }
  const tage = [...g.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  // Gleiche Uhrzeit (z. B. Heizzentrale und Allgemeinflächen): Reihenfolge der Projektdatei behalten.
  const platz = new Map(einheiten.map((e, i) => [e.einheit_id, i]));
  for (const [, l] of tage)
    l.sort((x, y) => (x.uhrzeit || '99').localeCompare(y.uhrzeit || '99') || platz.get(x.einheit_id)! - platz.get(y.einheit_id)!);
  return tage;
}

/** Von Hand auf- oder zugeklappte Tage, gilt bis zum Neustart der App (Schlüssel: Projekt und Tag). */
const klappe = new Map<string, boolean>();

export function ProjektSeite() {
  const p = S.projekt!;
  const tage = gruppiertNachTag(p.einheiten);
  const offen = offenerTag(tage.map(([t]) => t), isoJetzt().slice(0, 10));
  const [, neuZeichnen] = useState(0);
  // Nach dem Aufbau der Seite an die Stelle zurück, an der man sie verlassen hat.
  useLayoutEffect(() => window.scrollTo(0, projektScrollStelle()), []);
  return (
    <div>
      <Kopf
        titel={p.name}
        unter={`${p.einheiten.length} Einheiten · ${p.einheiten.reduce((s, e) => s + e.raeume.length, 0)} Räume laut Plan`}
        zurueck={projektSchliessen}
        rechts={<button class="kopf-knopf" onClick={() => gehe({ name: 'einstellungen' })}>⚙︎</button>}
      />
      <main class="inhalt">
        <AbendExport />
        {(p.warnungen?.length ?? 0) > 0 && (
          <Hinweis art="warn">
            Projektdatei mit {p.warnungen!.length} Warnungen geladen: {p.warnungen!.slice(0, 3).join(' ')}
            {p.warnungen!.length > 3 && ' …'}
          </Hinweis>
        )}
        <PlaeneFehlen />
        {p.hinweis && <Hinweis>{p.hinweis}</Hinweis>}
        {tage.map(([tag, liste]) => {
          const fertig = liste.filter((e) => {
            const s = S.aufnahmen.get(e.einheit_id)?.status;
            return s === 'fertig' || s === 'nicht_angetroffen';
          }).length;
          const schluessel = `${p.projekt_id}|${tag}`;
          const auf = klappe.get(schluessel) ?? tag === offen;
          return (
            <section key={tag}>
              <h2 class="tag-titel">
                <button
                  class="klapp-kopf"
                  aria-expanded={auf}
                  onClick={() => {
                    klappe.set(schluessel, !auf);
                    neuZeichnen((n) => n + 1);
                  }}
                >
                  <span>
                    {auf ? '▾' : '▸'} {tag ? formatDatum(tag) : 'ohne Termin'}
                  </span>
                  <span class="tag-zaehler">
                    {fertig}/{liste.length} erledigt
                  </span>
                </button>
              </h2>
              {auf && (
                <div class="liste">
                  {liste.map((pe) => {
                    const a = S.aufnahmen.get(pe.einheit_id);
                    return a ? <EinheitKarte key={pe.einheit_id} pe={pe} a={a} /> : null;
                  })}
                </div>
              )}
            </section>
          );
        })}
      </main>
    </div>
  );
}
