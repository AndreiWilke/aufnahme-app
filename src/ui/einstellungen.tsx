import { useEffect, useState } from 'preact/hooks';
import { APP_VERSION } from '../model';
import { gehe, projektEntfernen, S, unexportierteEinheiten, unexportierteFotos } from '../store';
import { hatUngespeichertes } from '../sicherung';
import { istHomeBildschirm, persistAnfordern, platzMessen } from '../speicher';
import { neueVersionDa, neueVersionSuchen, neueVersionUebernehmen } from '../update';
import { formatBytes, formatZeit } from '../util';
import { Hinweis, Kopf } from './common';
import { DateiLaden } from './start';
import { lasttestErzeugen, LASTTEST_ID } from '../lasttest';
import { allePlaene, allePlaeneEntfernen, plaeneFuer, plaeneLesen } from '../plaene';
import { fehlendePlaene } from '../planansicht';
import { PLAN_GERAET } from '../db';
import { PlaeneLaden, plaeneMeldung } from './plan';

/** Updates nur auf Knopfdruck, nie solange etwas ungespeichert ist. */
function UpdateBlock() {
  const [da, setDa] = useState(false);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  useEffect(() => {
    neueVersionDa().then(setDa, () => undefined);
  }, []);
  const offen = hatUngespeichertes() || S.fotosInArbeit > 0;
  const tun = async (text: string, fn: () => Promise<void>) => {
    setLaeuft(text);
    setMeldung(null);
    try {
      await fn();
    } catch (e) {
      setMeldung({ text: `Nicht möglich (Internet vorhanden?): ${(e as Error).message}`, fehler: true });
    } finally {
      setLaeuft(null);
    }
  };
  return (
    <div class="block">
      <h3>App</h3>
      <div>Version {APP_VERSION}</div>
      {meldung && <Hinweis art={meldung.fehler ? 'fehler' : 'info'}>{meldung.text}</Hinweis>}
      {da && <Hinweis art="warn">Neue Version verfügbar. Sie wird erst mit dem Knopf benutzt. Nicht während einer Begehung.</Hinweis>}
      {offen ? (
        <Hinweis art="warn">Es ist noch nicht alles gespeichert. Aktualisieren ist erst danach möglich.</Hinweis>
      ) : da ? (
        <button
          class="knopf"
          disabled={!!laeuft}
          onClick={() =>
            void tun('Wird geladen …', async () => {
              if (hatUngespeichertes() || S.fotosInArbeit > 0) throw new Error('Es wird noch gespeichert.');
              await neueVersionUebernehmen();
            })
          }
        >
          {laeuft ?? 'Neue Version laden'}
        </button>
      ) : (
        <button
          class="knopf"
          disabled={!!laeuft}
          onClick={() =>
            void tun('Sucht …', async () => {
              const neu = await neueVersionSuchen();
              setDa(neu);
              if (!neu) setMeldung({ text: 'Keine neue Version gefunden.', fehler: false });
            })
          }
        >
          {laeuft ?? 'Nach neuer Version suchen'}
        </button>
      )}
      <div class="feld-hinweis">Suchen braucht Internet. Aufnahmen und Fotos bleiben erhalten.</div>
    </div>
  );
}

/** Grundrisse einmal für das Gerät laden. Sie hängen nicht am Projekt und stehen nicht im Export. */
function PlaeneBlock(props: { nachher: () => void }) {
  const [meldung, setMeldung] = useState<{ text: string; art: 'info' | 'warn' | 'fehler' } | null>(null);
  useEffect(() => void plaeneLesen(), []);
  const liste = allePlaene();
  const p = S.projekt;
  const { geraet, projekt } = plaeneFuer(p?.projekt_id ?? '');
  const fehlen = p ? fehlendePlaene(p, geraet, projekt) : [];
  return (
    <div class="block">
      <h3>Pläne</h3>
      <div class="feld-hinweis">
        Grundrisse als Bilder (JPG oder PNG), mehrere auf einmal wählbar. Sie gelten für alle Projekte und bleiben auf diesem Gerät, auch wenn
        ein Projekt gelöscht oder neu geladen wird. Gleicher Dateiname ersetzt.
      </div>
      {fehlen.length > 0 && <Hinweis art="warn">Für dieses Projekt fehlen: {fehlen.join(', ')}</Hinweis>}
      <PlaeneLaden
        klasse="knopf gross primaer"
        text="Pläne laden"
        onFertig={(e) => {
          setMeldung({ text: plaeneMeldung(e), art: e.fehler.length ? 'fehler' : e.warnung ? 'warn' : 'info' });
          props.nachher();
        }}
      />
      {meldung && <Hinweis art={meldung.art}>{meldung.text}</Hinweis>}
      {liste.length > 0 && (
        <>
          <div class="tabelle">
            {liste.map((x) => (
              <div key={x.plan_id} class="tabellenzeile">
                <span>{x.name}</span>
                <span>{formatBytes(x.groesse)}</span>
                <span>{x.projekt_id === PLAN_GERAET ? '' : `nur ${x.projekt_id}`}</span>
              </div>
            ))}
          </div>
          <button
            class="knopf gefahr"
            onClick={async () => {
              if (!confirm(`Alle ${liste.length} Pläne von diesem Gerät löschen? Aufnahmen und Fotos bleiben.`)) return;
              try {
                await allePlaeneEntfernen();
                setMeldung({ text: 'Alle Pläne gelöscht.', art: 'info' });
              } catch (e) {
                setMeldung({ text: `Nicht gelöscht: ${(e as Error).message}`, art: 'fehler' });
              }
              props.nachher();
            }}
          >
            Alle Pläne löschen
          </button>
        </>
      )}
    </div>
  );
}

export function EinstellungenSeite() {
  const [speicher, setSpeicher] = useState<{ belegt: number | null; gesamt: number | null } | null>(null);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const [last, setLast] = useState<string | null>(null);

  const messen = async () => {
    const [platz, persistent] = await Promise.all([platzMessen(), navigator.storage?.persisted ? navigator.storage.persisted() : null]);
    S.speicher = { ...platz, persistent };
    setSpeicher({ belegt: platz.belegt, gesamt: platz.gesamt });
  };
  useEffect(() => {
    void messen();
  }, []);

  const p = S.projekt;
  const persist = S.speicher.persistent;
  // Nur für Tests: Adresse mit ?lasttest öffnen
  const lasttest = new URLSearchParams(location.search).has('lasttest');
  const bytes = (n: number | null | undefined) => (n === undefined ? '…' : n === null ? 'unbekannt' : formatBytes(n));

  return (
    <div>
      <Kopf titel="Einstellungen" zurueck={() => gehe(p ? { name: 'projekt' } : { name: 'start' })} />
      <main class="inhalt">
        {meldung && <Hinweis art={meldung.fehler ? 'fehler' : 'info'}>{meldung.text}</Hinweis>}

        <div class="block">
          <h3>Speicher</h3>
          <div>Belegt: {bytes(speicher?.belegt)}</div>
          <div>Verfügbar für die App: {bytes(speicher?.gesamt)}</div>
          <div>Davon frei: {bytes(speicher ? S.speicher.frei : undefined)}</div>
          <div>
            Dauerhafter Speicher:{' '}
            {persist === null ? 'unbekannt' : persist ? <strong class="ok-text">gewährt</strong> : <strong class="warn-text">nicht gewährt</strong>}
          </div>
          <div>Als Home-Bildschirm-App gestartet: {istHomeBildschirm() ? 'ja' : <strong class="warn-text">nein</strong>}</div>
          {!persist && (
            <button
              class="knopf"
              onClick={async () => {
                await persistAnfordern();
                await messen();
              }}
            >
              Dauerhaften Speicher anfordern
            </button>
          )}
          <Hinweis>
            Safari kann Daten von Web-Apps löschen, die lange nicht genutzt wurden. Als Home-Bildschirm-App mit dauerhaftem Speicher ist
            das Risiko gering. Die Sicherung ist trotzdem immer der Export.
          </Hinweis>
        </div>

        <PlaeneBlock nachher={() => void messen()} />

        {p && (
          <div class="block">
            <h3>Weitere Exporte</h3>
            <div class="feld-hinweis">
              Je Einheit, je Begehungstag oder komplett. Der normale Export am Abend ist der große Knopf auf der Projektseite.
            </div>
            <button class="knopf" onClick={() => gehe({ name: 'export' })}>
              Weitere Exporte
            </button>
          </div>
        )}

        {p && (
          <div class="block">
            <h3>Projekt {p.name}</h3>
            <div>
              {p.projekt_id} · Projektdatei vom {formatZeit(p.importiert_am)}
            </div>
            <div>
              {S.fotos.size} Fotos · {unexportierteFotos()} nicht exportiert · {unexportierteEinheiten()} Einheiten mit nicht exportierten
              Änderungen
            </div>
            <DateiLaden text="Neuere Projektdatei einspielen" onMeldung={(text, fehler) => setMeldung({ text, fehler })} />
            <div class="feld-hinweis">Vorhandene Aufnahmen bleiben erhalten. Zuordnung über Einheiten- und Raum-ID.</div>
            <button
              class="knopf gefahr"
              onClick={async () => {
                const f = unexportierteFotos();
                const e = unexportierteEinheiten();
                const warnung = f + e > 0 ? `\n\nACHTUNG: ${f} Fotos und ${e} Einheiten sind NICHT exportiert und gehen verloren.` : '';
                if (!confirm(`Projekt „${p.name}“ mit allen Aufnahmen und ${S.fotos.size} Fotos von diesem Gerät löschen?${warnung}`)) return;
                const eingabe = prompt(`Zur Bestätigung die Projekt-ID „${p.projekt_id}“ eintippen:`);
                if (eingabe !== p.projekt_id) {
                  setMeldung({ text: 'Nicht gelöscht.', fehler: false });
                  return;
                }
                try {
                  await projektEntfernen(p.projekt_id);
                } catch (err) {
                  setMeldung({ text: `Nicht gelöscht: ${(err as Error).message}`, fehler: true });
                }
              }}
            >
              Projekt von diesem Gerät löschen
            </button>
          </div>
        )}

        {lasttest && (
          <div class="block">
            <h3>Last-Test</h3>
            <div class="feld-hinweis">
              Legt ein eigenes Testprojekt „{LASTTEST_ID}“ mit 10 Einheiten und 300 Testfotos an. Dauert einige Minuten. Danach Export
              prüfen und das Testprojekt wieder löschen.
            </div>
            <button
              class="knopf"
              disabled={!!last}
              onClick={async () => {
                if (S.projekte.some((x) => x.projekt_id === LASTTEST_ID)) {
                  setMeldung({ text: 'Testprojekt existiert schon. Bitte zuerst löschen.', fehler: true });
                  return;
                }
                const t0 = Date.now();
                try {
                  await lasttestErzeugen(300, (n) => setLast(`${n} / 300 Fotos`));
                  setMeldung({ text: `300 Testfotos in ${Math.round((Date.now() - t0) / 1000)} s erzeugt.`, fehler: false });
                } catch (e) {
                  setMeldung({ text: `Last-Test abgebrochen: ${(e as Error).message}`, fehler: true });
                } finally {
                  setLast(null);
                  void messen();
                }
              }}
            >
              {last ?? '300 Testfotos erzeugen'}
            </button>
          </div>
        )}

        <UpdateBlock />
      </main>
    </div>
  );
}
