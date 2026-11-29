// Abschluss einer Einheit (seit 1.7.0): „Noch offen“ mit Sprung, fertig, nächste Einheit nach Termin.
import type { EinheitAufnahme } from '../model';
import { gehe, planEinheit, S } from '../store';
import { naechsteEinheit, offenePunkte, type OffenerPunkt } from '../offen';
import { einheitOeffnen, gruppiertNachTag } from './projekt';
import { statusSetzen } from './einheit';

let zumAbschluss = false;
/** Einheit öffnen und zum Abschluss springen (nach dem letzten Raum). */
export function zumAbschlussGehen(eid: string): void {
  zumAbschluss = true;
  gehe({ name: 'einheit', eid });
}
/** Einmal nach dem Öffnen der Einheit aufrufen. */
export function abschlussSprung(): void {
  if (!zumAbschluss) return;
  zumAbschluss = false;
  document.getElementById('abschluss')?.scrollIntoView({ block: 'start' });
}

export function Abschluss(props: { a: EinheitAufnahme; was: string; onSprung: (p: OffenerPunkt) => void }) {
  const { a } = props;
  const offen = offenePunkte(a, planEinheit(a.einheit_id));
  const fertig = a.status === 'fertig' || a.status === 'nicht_angetroffen';
  const n = naechsteEinheit(gruppiertNachTag(S.projekt!.einheiten), (id) => S.aufnahmen.get(id)?.status, a.einheit_id);
  return (
    <section id="abschluss">
      {a.status !== 'nicht_angetroffen' && offen.length > 0 && (
        <div class="block offen-liste">
          <h3>Noch offen: {offen.length}</h3>
          {offen.map((p) => (
            <button key={p.art + (p.art === 'raum' ? p.rid : p.id)} class="offen-zeile" onClick={() => props.onSprung(p)}>
              <span class="offen-text">{p.text}</span>
              <span>›</span>
            </button>
          ))}
        </div>
      )}
      {!fertig && (
        <button class={`knopf gross ${offen.length === 0 ? 'primaer' : ''}`} onClick={() => statusSetzen(a.einheit_id, 'fertig')}>
          {offen.length === 0 ? `${props.was} fertig` : `${props.was} trotzdem fertig`}
        </button>
      )}
      {fertig && n && (
        <button class="knopf gross primaer" onClick={() => einheitOeffnen(n)}>
          Nächste Einheit (nach Termin): {n.uhrzeit && `${n.uhrzeit} `}
          {n.bezeichnung}
        </button>
      )}
      {fertig && !n && <div class="feld-hinweis">Keine weitere offene Einheit.</div>}
      <div class="knopfreihe">
        <button class="knopf" onClick={() => gehe({ name: 'export', eid: a.einheit_id })}>
          {props.was} exportieren
        </button>
        {fertig && (
          <button class="knopf" onClick={() => gehe({ name: 'projekt' })}>
            Zur Übersicht
          </button>
        )}
      </div>
    </section>
  );
}
