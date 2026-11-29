// Abend-Export auf der Projektseite: ein Knopf, Schritt für Schritt „Teil 1 von 3 teilen“.
import { useState } from 'preact/hooks';
import type { ExportErgebnis } from '../export';
import { alsExportiertMarkieren, deltaAuswahl, laufPlanen, sicherungOhneFotos, teilBauen, vorExportPruefen, type ExportLauf } from '../exportlauf';
import { allesGespeichert, fehlerText } from '../sicherung';
import { S } from '../store';
import { formatBytes } from '../util';
import { exportMaengel } from '../pruefung';
import { Hinweis } from './common';
import { dateiHerunterladen, dateiTeilen } from './teilen';

type Schritt =
  | { art: 'aus' }
  | { art: 'baut'; text: string }
  | { art: 'bereit'; lauf: ExportLauf; nr: number; erg: ExportErgebnis; geteilt: boolean }
  | { art: 'baufehler'; lauf: ExportLauf; nr: number }
  | { art: 'sicherung'; erg: ExportErgebnis };

export function AbendExport() {
  const [schritt, setSchritt] = useState<Schritt>({ art: 'aus' });
  const [meldung, setMeldung] = useState<{ text: string; art: 'info' | 'warn' | 'fehler' } | null>(null);
  const [warnungen, setWarnungen] = useState<string[]>([]);
  const [teilt, setTeilt] = useState(false);

  const bauen = async (lauf: ExportLauf, nr: number) => {
    const titel = `Teil ${nr} von ${lauf.teile.length} wird vorbereitet …`;
    setSchritt({ art: 'baut', text: titel });
    try {
      const erg = await teilBauen(lauf, nr, (n, g) => setSchritt({ art: 'baut', text: `${titel} Foto ${n} von ${g}` }));
      if (erg.fehlendeFotos.length)
        setWarnungen((w) => [...w, `Teil ${nr}: ${erg.fehlendeFotos.length} Fotos nicht lesbar, nicht enthalten: ${erg.fehlendeFotos.slice(0, 5).join(', ')}`]);
      setSchritt({ art: 'bereit', lauf, nr, erg, geteilt: false });
    } catch (e) {
      setMeldung({ text: `Teil ${nr} konnte nicht erstellt werden: ${fehlerText(e)}`, art: 'fehler' });
      setSchritt({ art: 'baufehler', lauf, nr });
    }
  };

  const starten = async () => {
    setMeldung(null);
    setWarnungen([]);
    setSchritt({ art: 'baut', text: 'Wird geprüft …' });
    const w: string[] = [];
    if (S.fotosInArbeit > 0) w.push('Ein Foto wird noch gespeichert und kommt erst in den nächsten Export.');
    if (!(await allesGespeichert()))
      w.push('Es ist noch nicht alles auf dem iPad gespeichert (roter Balken). Eingaben sind im Export enthalten, nicht gespeicherte Fotos nicht.');
    const lauf = laufPlanen();
    if (!lauf) {
      setSchritt({ art: 'aus' });
      setMeldung({ text: 'Alles ist schon exportiert. Es gibt nichts Neues.', art: 'info' });
      return;
    }
    w.push(...(await vorExportPruefen([...S.aufnahmen.values()])));
    setWarnungen(w);
    await bauen(lauf, 1);
  };

  const abschliessen = async (s: Extract<Schritt, { art: 'bereit' }>) => {
    try {
      await alsExportiertMarkieren(s.erg, s.lauf.einheiten);
    } catch (e) {
      setMeldung({ text: `Teil ${s.nr} ist geteilt, der Vermerk „exportiert“ ließ sich aber nicht speichern: ${fehlerText(e)}`, art: 'fehler' });
      setSchritt({ ...s, geteilt: true });
      return;
    }
    const von = s.lauf.teile.length;
    if (s.nr < von) {
      setMeldung({ text: `Teil ${s.nr} von ${von} erledigt.`, art: 'info' });
      await bauen(s.lauf, s.nr + 1);
    } else {
      setSchritt({ art: 'aus' });
      setMeldung({
        text: `Export fertig: ${von === 1 ? 'eine Datei' : `alle ${von} Teile`} geteilt. Bitte in „Dateien“ bzw. OneDrive prüfen, ob ${von === 1 ? 'sie' : 'alle'} angekommen ${von === 1 ? 'ist' : 'sind'}.`,
        art: 'info',
      });
    }
  };

  const teilen = async (s: Extract<Schritt, { art: 'bereit' }>) => {
    if (teilt) return;
    setTeilt(true);
    const r = await dateiTeilen(s.erg.datei);
    setTeilt(false);
    if (r.art === 'geteilt') await abschliessen(s);
    else if (r.art === 'abgebrochen') setMeldung({ text: `Teilen abgebrochen. Teil ${s.nr} gilt nicht als exportiert.`, art: 'warn' });
    else setMeldung({ text: r.text ? `${r.text} Bitte „Herunterladen“ nutzen.` : 'Bitte noch einmal antippen.', art: 'warn' });
  };

  const sicherungTeilen = async (erg: ExportErgebnis) => {
    const r = await dateiTeilen(erg.datei);
    if (r.art === 'geteilt') {
      setSchritt({ art: 'aus' });
      setMeldung({ text: `Sicherung ohne Fotos geteilt: ${erg.dateiname}`, art: 'info' });
    } else {
      setSchritt({ art: 'sicherung', erg });
      if (r.art === 'abgebrochen') setMeldung({ text: 'Teilen abgebrochen.', art: 'warn' });
      else if (r.text) setMeldung({ text: r.text, art: 'warn' });
    }
  };

  const sicherung = async () => {
    setMeldung(null);
    setWarnungen([]);
    setSchritt({ art: 'baut', text: 'Sicherung wird erstellt …' });
    try {
      await sicherungTeilen(await sicherungOhneFotos());
    } catch (e) {
      setSchritt({ art: 'aus' });
      setMeldung({ text: `Sicherung nicht möglich: ${fehlerText(e)}`, art: 'fehler' });
    }
  };

  const { aufnahmen, fotos } = deltaAuswahl();
  const maengel = exportMaengel(aufnahmen).reduce((n, m) => n + m.maengel.length, 0);

  return (
    <div class="block abendexport">
      {schritt.art === 'aus' && (
        <>
          <button class="knopf gross primaer" onClick={() => void starten()}>
            Export (alles seit dem letzten Export)
          </button>
          <div class="feld-hinweis">
            {aufnahmen.length === 0
              ? 'Alles exportiert.'
              : `${aufnahmen.length} Einheiten · ${fotos.length} Fotos · ca. ${formatBytes(fotos.reduce((n, f) => n + f.groesse, 0))}`}
            {maengel > 0 && ` · ${maengel} Heizflächen unvollständig (Liste: Einstellungen → Weitere Exporte)`}
          </div>
        </>
      )}
      {schritt.art === 'baut' && (
        <button class="knopf gross primaer" disabled>
          {schritt.text}
        </button>
      )}
      {schritt.art === 'bereit' && (
        <>
          {schritt.geteilt ? (
            <button class="knopf gross primaer" onClick={() => void abschliessen(schritt)}>
              Vermerk „exportiert“ noch einmal speichern
            </button>
          ) : (
            <button class="knopf gross primaer" disabled={teilt} onClick={() => void teilen(schritt)}>
              Teil {schritt.nr} von {schritt.lauf.teile.length} teilen
            </button>
          )}
          <div class="feld-hinweis">
            {schritt.erg.dateiname} · {formatBytes(schritt.erg.datei.size)}. „In Dateien sichern“ wählen, Ordner auf dem iPad oder in OneDrive.
          </div>
          <div class="knopfreihe">
            <button
              class="knopf"
              disabled={teilt}
              onClick={() => {
                if (dateiHerunterladen(schritt.erg.datei, `Wurde Teil ${schritt.nr} gespeichert? Dann gilt er als exportiert.`)) void abschliessen(schritt);
              }}
            >
              Herunterladen
            </button>
            <button
              class="knopf"
              disabled={teilt}
              onClick={() => {
                setSchritt({ art: 'aus' });
                setMeldung({ text: 'Export beendet. Nicht geteilte Teile kommen in den nächsten Export.', art: 'warn' });
              }}
            >
              Export beenden
            </button>
          </div>
        </>
      )}
      {schritt.art === 'baufehler' && (
        <div class="knopfreihe">
          <button class="knopf gross primaer" onClick={() => void bauen(schritt.lauf, schritt.nr)}>
            Teil {schritt.nr} noch einmal versuchen
          </button>
          <button class="knopf" onClick={() => setSchritt({ art: 'aus' })}>
            Export beenden
          </button>
        </div>
      )}
      {schritt.art === 'sicherung' && (
        <div class="knopfreihe">
          <button class="knopf primaer" onClick={() => void sicherungTeilen(schritt.erg)}>
            Sicherung teilen ({formatBytes(schritt.erg.datei.size)})
          </button>
          <button class="knopf" onClick={() => dateiHerunterladen(schritt.erg.datei, null)}>
            Herunterladen
          </button>
          <button class="knopf" onClick={() => setSchritt({ art: 'aus' })}>
            Fertig
          </button>
        </div>
      )}
      {meldung && <Hinweis art={meldung.art}>{meldung.text}</Hinweis>}
      {warnungen.map((w) => (
        <Hinweis key={w} art="warn">
          {w}
        </Hinweis>
      ))}
      {schritt.art === 'aus' && (
        <button class="knopf klein" onClick={() => void sicherung()}>
          Sicherung ohne Fotos
        </button>
      )}
    </div>
  );
}
