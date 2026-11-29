// Plan-Ansicht. Seit 1.8.0: Hat die Projektdatei Koordinaten, zeigt „Plan“ sofort den richtigen Grundriss, gezoomt auf
// Einheit oder Raum, rot umrandet und beschriftet. Ohne Koordinaten wählt man den Plan selbst (wie bis 1.7).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { einstellungLesen, einstellungSchreiben, planLaden, type PlanMeta } from '../db';
import { planEntfernen, plaeneFuer, plaeneLesen, plaeneSpeichern, planBlob, type PlaeneErgebnis } from '../plaene';
import {
  ausschnitt,
  begrenzen,
  beschriftungsPlatz,
  ganzerPlan,
  gewaehlterErsatz,
  groessterMassstab,
  planAnsicht,
  planTitel,
  punktInnen,
  rahmen,
  zoomUm,
  type Groesse,
  type Lage,
  type PlanAnsicht,
} from '../planansicht';
import { planEinheit, S } from '../store';
import type { Umriss } from '../model';

interface PlanZiel {
  eid: string;
  rid?: string;
}

let planSetzen: ((z: PlanZiel | null) => void) | null = null;

/** Öffnet die Plan-Ansicht für eine Einheit oder einen Raum. */
export function planZeigen(eid: string, rid?: string) {
  planSetzen?.({ eid, rid });
}

export function PlanKnopf(props: { eid: string; rid?: string }) {
  return (
    <button class="kopf-knopf plan-knopf" onClick={() => planZeigen(props.eid, props.rid)}>
      Plan
    </button>
  );
}

// ---------------- Pläne laden ----------------

/** „3 Pläne geladen: … Nicht geladen: …“ */
export function plaeneMeldung(e: PlaeneErgebnis): string {
  const teile: string[] = [];
  if (e.geladen.length) teile.push(`${e.geladen.length === 1 ? '1 Plan' : `${e.geladen.length} Pläne`} geladen: ${e.geladen.join(', ')}.`);
  if (e.fehler.length) teile.push(`Nicht geladen: ${e.fehler.join(' · ')}`);
  if (e.warnung) teile.push(e.warnung);
  return teile.join(' ');
}

/** Knopf mit Mehrfachauswahl. Die Pläne gelten für das Gerät, nicht für ein Projekt. */
export function PlaeneLaden(props: { klasse: string; text: string; onFertig: (e: PlaeneErgebnis) => void }) {
  const datei = useRef<HTMLInputElement>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  return (
    <>
      <button class={props.klasse} disabled={laeuft !== null} onClick={() => datei.current?.click()}>
        {laeuft ?? props.text}
      </button>
      <input
        ref={datei}
        type="file"
        multiple
        // Kein accept: iPadOS zeigt Bilder aus OneDrive sonst teils grau an. Geprüft wird beim Einlesen.
        style={{ display: 'none' }}
        onChange={async (e) => {
          const el = e.target as HTMLInputElement;
          const dateien = Array.from(el.files ?? []);
          el.value = '';
          if (!dateien.length) return;
          setLaeuft('lädt …');
          try {
            props.onFertig(await plaeneSpeichern(dateien, (n) => setLaeuft(`lädt ${n} von ${dateien.length} …`)));
          } finally {
            setLaeuft(null);
          }
        }}
      />
    </>
  );
}

// ---------------- Ansicht ----------------

export function PlanViewer() {
  const [ziel, setZiel] = useState<PlanZiel | null>(null);
  planSetzen = setZiel;
  if (!ziel) return null;
  const pe = planEinheit(ziel.eid);
  const a = S.aufnahmen.get(ziel.eid);
  const ansicht = planAnsicht(pe, a, ziel.rid);
  const zu = () => setZiel(null);
  const key = `${ziel.eid}|${ziel.rid ?? ''}`;
  const name = a && pe && gewaehlterErsatz(pe, a) ? a.aufgenommen_bezeichnung : (pe?.bezeichnung ?? ziel.eid);
  return ansicht ? <MarkierterPlan key={key} ansicht={ansicht} titel={name} onZu={zu} /> : <PlanWahl key={key} eid={ziel.eid} onZu={zu} />;
}

const punkte = (u: Umriss, bild: Groesse) => u.map((p) => `${p[0] * bild.b},${p[1] * bild.h}`).join(' ');

/** Höhe der Beschriftung in px (für den Platz am oberen Rand). */
const SCHILD_HOEHE = 40;

function MarkierterPlan(props: { ansicht: PlanAnsicht; titel: string; onZu: () => void }) {
  const { ansicht } = props;
  const pid = S.projekt?.projekt_id ?? '';
  const [nr, setNr] = useState(ansicht.start);
  const blatt = ansicht.blaetter[nr] ?? ansicht.blaetter[0];
  const [url, setUrl] = useState<string | null>(null);
  const [fehlt, setFehlt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  const [bild, setBild] = useState<Groesse | null>(null);
  const [fenster, setFenster] = useState<Groesse | null>(null);
  const [lage, setLage] = useState<Lage | null>(null);
  const flaeche = useRef<HTMLDivElement>(null);
  /** Aktuelle Lage während einer Geste (gezeichnet wird höchstens einmal je Bild). */
  const jetzt = useRef<Lage | null>(null);
  const zeichnen = useRef(0);
  const bewegt = useRef(false);
  const finger = useRef(new Map<number, { x: number; y: number }>());

  const lageSetzen = (l: Lage) => {
    jetzt.current = l;
    if (zeichnen.current) return;
    zeichnen.current = requestAnimationFrame(() => {
      zeichnen.current = 0;
      setLage(jetzt.current);
    });
  };
  useEffect(() => () => cancelAnimationFrame(zeichnen.current), []);

  const blattWaehlen = (i: number) => {
    if (i === nr) return;
    // Gleich leeren, sonst lägen die neuen Umrisse kurz über dem alten Bild.
    setUrl(null);
    setBild(null);
    setLage(null);
    setNr(i);
  };

  // Bild der Plandatei laden; die Object-URL wird beim Wechsel und beim Schließen freigegeben.
  useEffect(() => {
    let u: string | null = null;
    let ok = true;
    setFehlt(false);
    setFehler(null);
    planBlob(pid, blatt.datei).then(
      (b) => {
        if (!ok) return;
        if (!b) return setFehlt(true);
        u = URL.createObjectURL(b);
        setUrl(u);
      },
      (e) => ok && setFehler(`Plan „${blatt.titel}“ ließ sich nicht lesen: ${(e as Error).message}`),
    );
    return () => {
      ok = false;
      if (u) URL.revokeObjectURL(u);
      setUrl(null);
      setBild(null);
      setLage(null);
      jetzt.current = null;
      bewegt.current = false;
    };
  }, [blatt.datei, versuch]);

  // Größe der Ansicht (Drehen des iPads, Teilen des Bildschirms)
  useLayoutEffect(() => {
    const f = flaeche.current;
    if (!f) return;
    const messen = () => setFenster({ b: f.clientWidth, h: f.clientHeight });
    messen();
    const r = new ResizeObserver(messen);
    r.observe(f);
    return () => r.disconnect();
  }, []);

  const zentrieren = () => {
    if (!bild || !fenster || !fenster.b || !fenster.h) return;
    bewegt.current = false;
    const l = ausschnitt(blatt.fokus, bild, fenster, blatt.regel);
    jetzt.current = l;
    setLage(l);
  };
  useLayoutEffect(() => {
    if (!bild || !fenster) return;
    if (bewegt.current && jetzt.current) lageSetzen(begrenzen(jetzt.current, bild, fenster));
    else zentrieren();
  }, [bild, fenster?.b, fenster?.h]);

  // ---- Gesten ----
  const ort = (e: { clientX: number; clientY: number }) => {
    const r = flaeche.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const zoomen = (faktor: number, p: { x: number; y: number }, von = p) => {
    const l = jetzt.current;
    if (!l || !bild || !fenster) return;
    bewegt.current = true;
    const verschoben = { k: l.k, x: l.x + p.x - von.x, y: l.y + p.y - von.y };
    const min = ganzerPlan(bild, fenster) * 0.9;
    lageSetzen(begrenzen(zoomUm(verschoben, faktor, p.x, p.y, min, groessterMassstab(bild, fenster)), bild, fenster));
  };
  const abgehoben = (e: PointerEvent) => finger.current.delete(e.pointerId);
  const bewegung = (e: PointerEvent) => {
    const alt = finger.current.get(e.pointerId);
    if (!alt) return;
    const neu = ort(e);
    const andere = [...finger.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    finger.current.set(e.pointerId, neu);
    if (!andere) return zoomen(1, neu, alt);
    const mitte = (p: typeof neu) => ({ x: (p.x + andere.x) / 2, y: (p.y + andere.y) / 2 });
    const abstand = (p: typeof neu) => Math.max(10, Math.hypot(p.x - andere.x, p.y - andere.y));
    zoomen(abstand(neu) / abstand(alt), mitte(neu), mitte(alt));
  };

  // Beschriftung: fester Text in der Größe der Ansicht, unabhängig vom Zoom
  const schild = (() => {
    const r = bild && rahmen(blatt.fokus, bild);
    if (!r || !lage || !blatt.beschriftung) return null;
    const p = beschriftungsPlatz(r, lage, SCHILD_HOEHE);
    return { x: (p.x - lage.x) / lage.k, y: (p.y - lage.y) / lage.k };
  })();

  return (
    <div class="viewer plan-viewer">
      <div class="viewer-leiste">
        <span class="viewer-name plan-titel">
          Plan {blatt.titel} · {props.titel}
        </span>
        {blatt.fokus.length > 0 && (
          <button class="knopf" disabled={!bild} onClick={zentrieren}>
            Zurück zur Markierung
          </button>
        )}
        <button class="knopf plan-zu" onClick={props.onZu}>
          ✕ Schließen
        </button>
      </div>
      {ansicht.blaetter.length > 1 && (
        <div class="plan-reiter">
          {ansicht.blaetter.map((b, i) => (
            <button key={b.datei} class={`taste ${i === nr ? 'aktiv' : ''}`} onClick={() => blattWaehlen(i)}>
              {b.titel}
            </button>
          ))}
        </div>
      )}
      {ansicht.hinweis && <div class="plan-hinweis">{ansicht.hinweis}</div>}
      <div
        class="plan-flaeche markiert"
        ref={flaeche}
        onPointerDown={(e) => {
          if (fehlt || fehler) return;
          flaeche.current?.setPointerCapture(e.pointerId);
          if (finger.current.size < 2) finger.current.set(e.pointerId, ort(e));
        }}
        onPointerMove={bewegung}
        onPointerUp={abgehoben}
        onPointerCancel={abgehoben}
        onWheel={(e) => {
          e.preventDefault();
          zoomen(Math.exp(-e.deltaY * 0.0015), ort(e));
        }}
      >
        {fehlt || fehler ? (
          <div class="plan-leer">
            <p>{fehler ?? `Plan „${blatt.datei}“ ist nicht auf diesem Gerät.`}</p>
            {fehler ? (
              <button class="knopf gross primaer" onClick={() => setVersuch(versuch + 1)}>
                Erneut versuchen
              </button>
            ) : (
              <PlaeneLaden
                klasse="knopf gross primaer"
                text="Pläne laden"
                onFertig={(e) => {
                  if (e.fehler.length) alert(plaeneMeldung(e));
                  setVersuch(versuch + 1);
                }}
              />
            )}
          </div>
        ) : (
          <>
            {!lage && <div class="plan-leer">Lädt …</div>}
            {url && (
              <div
                class="plan-ebene"
                style={
                  bild && lage
                    ? { width: `${bild.b}px`, height: `${bild.h}px`, transform: `translate(${lage.x}px, ${lage.y}px) scale(${lage.k})` }
                    : { visibility: 'hidden' }
                }
              >
                <img
                  src={url}
                  alt={`Plan ${blatt.titel}`}
                  decoding="async"
                  draggable={false}
                  onLoad={(e) => {
                    const i = e.target as HTMLImageElement;
                    setBild({ b: i.naturalWidth, h: i.naturalHeight });
                  }}
                  onError={() => setFehler(`Plan „${blatt.titel}“ ließ sich nicht anzeigen. Bitte neu laden (Einstellungen, Pläne laden).`)}
                />
                {bild && lage && (
                  <>
                    <svg width={bild.b} height={bild.h} viewBox={`0 0 ${bild.b} ${bild.h}`}>
                      {blatt.haupt.map((u, i) => (
                        <polygon key={`h${i}`} class="plan-haupt" points={punkte(u, bild)} stroke-width={5 / lage.k} />
                      ))}
                      {blatt.duenn.map((d, i) => (
                        <polygon key={`d${i}`} class="plan-duenn" points={punkte(d.umriss, bild)} stroke-width={1.5 / lage.k} />
                      ))}
                    </svg>
                    {blatt.duenn.map((d, i) => {
                      if (!d.text) return null;
                      const p = punktInnen(d.umriss);
                      return (
                        <span
                          key={i}
                          class="plan-nr"
                          style={{ left: `${p[0] * bild.b}px`, top: `${p[1] * bild.h}px`, transform: `translate(-50%, -50%) scale(${1 / lage.k})` }}
                        >
                          {d.text}
                        </span>
                      );
                    })}
                    {schild && (
                      <span class="plan-schild" style={{ left: `${schild.x}px`, top: `${schild.y}px`, transform: `translate(-50%, -100%) scale(${1 / lage.k})` }}>
                        {blatt.beschriftung}
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- Ohne Koordinaten: Plan selbst wählen (bis 1.7) ----------------

interface PlanPos {
  plan_id: string;
  zoom: number;
  fx: number;
  fy: number;
}

const ZOOM_MAX = 12;

/** Grundrisse als Bilder. Je Einheit merkt sich die App Plan, Zoom und Ausschnitt. */
function PlanWahl(props: { eid: string; onZu: () => void }) {
  const { eid } = props;
  const [plaene, setPlaene] = useState<PlanMeta[]>([]);
  const [aktiv, setAktiv] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [fehler, setFehler] = useState<string | null>(null);
  const flaeche = useRef<HTMLDivElement>(null);
  const start = useRef<PlanPos | null>(null);

  const pid = S.projekt?.projekt_id ?? '';
  const pe = planEinheit(eid);
  const a = S.aufnahmen.get(eid);
  const ersatz = pe && gewaehlterErsatz(pe, a);
  const geschoss = ersatz?.geschoss ?? pe?.geschoss ?? '';
  const posKey = `planpos:${pid}:${eid}`;
  const geschossKey = `plangeschoss:${pid}:${geschoss}`;

  /** Pläne des Projekts (bis 1.7) und des Geräts. */
  const listeLesen = async (): Promise<PlanMeta[]> => {
    await plaeneLesen();
    const { geraet, projekt } = plaeneFuer(pid);
    return [...projekt, ...geraet];
  };

  /** Plan, dessen Name zum Geschoss der Einheit passt („2. OG“ → Bild „2. OG“). */
  const nachGeschoss = (liste: PlanMeta[]) => {
    const norm = (t: string) => planTitel(t).toLowerCase().replace(/[^a-z0-9]/g, '');
    const g = norm(geschoss);
    return g ? (liste.find((p) => norm(p.name) === g) ?? liste.find((p) => norm(p.name).startsWith(g))) : undefined;
  };

  // Öffnen: Liste laden, gemerkten Plan und Ausschnitt der Einheit wählen
  useEffect(() => {
    let ok = true;
    void (async () => {
      const liste = await listeLesen();
      const pos = await einstellungLesen<PlanPos>(posKey).catch(() => undefined);
      const vomGeschoss = await einstellungLesen<string>(geschossKey).catch(() => undefined);
      if (!ok) return;
      setPlaene(liste);
      const gibt = (id?: string | null) => !!id && liste.some((p) => p.plan_id === id);
      if (pos && gibt(pos.plan_id)) {
        start.current = pos;
        setZoom(pos.zoom);
        setAktiv(pos.plan_id);
      } else {
        start.current = null;
        setZoom(1);
        setAktiv(gibt(vomGeschoss) ? vomGeschoss! : (nachGeschoss(liste)?.plan_id ?? liste[0]?.plan_id ?? null));
      }
    })();
    return () => {
      ok = false;
    };
  }, []);

  // Bild des gewählten Plans laden
  useEffect(() => {
    if (!aktiv) {
      setUrl(null);
      return;
    }
    let u: string | null = null;
    let ok = true;
    planLaden(aktiv).then(
      (p) => {
        if (!ok || !p) return;
        u = URL.createObjectURL(p.blob);
        setUrl(u);
      },
      (e) => ok && setFehler(`Plan ließ sich nicht lesen: ${(e as Error).message}`),
    );
    return () => {
      ok = false;
      if (u) URL.revokeObjectURL(u);
      setUrl(null);
    };
  }, [aktiv]);

  const merken = () => {
    const f = flaeche.current;
    if (!f || !aktiv) return;
    const pos: PlanPos = {
      plan_id: aktiv,
      zoom,
      fx: f.scrollWidth ? (f.scrollLeft + f.clientWidth / 2) / f.scrollWidth : 0.5,
      fy: f.scrollHeight ? (f.scrollTop + f.clientHeight / 2) / f.scrollHeight : 0.5,
    };
    einstellungSchreiben(posKey, pos).catch(() => undefined);
    if (geschoss) einstellungSchreiben(geschossKey, aktiv).catch(() => undefined);
  };

  const mitte = (fx: number, fy: number) => {
    const f = flaeche.current;
    if (!f) return;
    f.scrollLeft = fx * f.scrollWidth - f.clientWidth / 2;
    f.scrollTop = fy * f.scrollHeight - f.clientHeight / 2;
  };

  const zoomen = (neu: number) => {
    const f = flaeche.current;
    const z = Math.min(ZOOM_MAX, Math.max(1, neu));
    if (!f) return setZoom(z);
    const fx = f.scrollWidth ? (f.scrollLeft + f.clientWidth / 2) / f.scrollWidth : 0.5;
    const fy = f.scrollHeight ? (f.scrollTop + f.clientHeight / 2) / f.scrollHeight : 0.5;
    setZoom(z);
    requestAnimationFrame(() => mitte(fx, fy));
  };

  const wechseln = (id: string) => {
    if (id === aktiv) return;
    start.current = null;
    setZoom(1);
    setAktiv(id);
  };

  return (
    <div class="viewer plan-viewer">
      <div class="viewer-leiste">
        <span class="viewer-name plan-titel">
          Plan · {ersatz?.bezeichnung ?? pe?.bezeichnung ?? eid}
          {geschoss ? ` · ${geschoss}` : ''}
        </span>
        <button class="knopf" onClick={() => zoomen(zoom / 1.5)} disabled={zoom <= 1} aria-label="Verkleinern">
          −
        </button>
        <button class="knopf" onClick={() => zoomen(zoom * 1.5)} disabled={zoom >= ZOOM_MAX} aria-label="Vergrößern">
          +
        </button>
        <button
          class="knopf plan-zu"
          onClick={() => {
            merken();
            props.onZu();
          }}
        >
          ✕ Schließen
        </button>
      </div>
      <div class="plan-reiter">
        {plaene.map((p) => (
          <button key={p.plan_id} class={`taste klein ${p.plan_id === aktiv ? 'aktiv' : ''}`} onClick={() => wechseln(p.plan_id)}>
            {planTitel(p.name)}
          </button>
        ))}
        <PlaeneLaden
          klasse="taste klein andere"
          text="+ Plan laden"
          onFertig={async (e) => {
            setFehler(e.fehler.length ? plaeneMeldung(e) : null);
            const liste = await listeLesen();
            setPlaene(liste);
            const erster = liste.find((p) => p.name === e.geladen[0])?.plan_id;
            const ziel = (!aktiv && nachGeschoss(liste)?.plan_id) || erster;
            if (ziel) wechseln(ziel);
          }}
        />
        {aktiv && (
          <button
            class="taste klein plan-weg"
            onClick={async () => {
              const p = plaene.find((x) => x.plan_id === aktiv);
              if (!p || !confirm(`Plan „${p.name}“ aus der App entfernen?`)) return;
              try {
                await planEntfernen(aktiv);
              } catch (e) {
                return setFehler(`Plan nicht entfernt: ${(e as Error).message}`);
              }
              const rest = plaene.filter((x) => x.plan_id !== aktiv);
              setPlaene(rest);
              setAktiv(rest[0]?.plan_id ?? null);
            }}
          >
            Plan entfernen
          </button>
        )}
      </div>
      {ersatz && <div class="plan-hinweis">Ersatzwohnung im Plan nicht markiert</div>}
      {fehler && <div class="fehler">{fehler}</div>}
      <div class="plan-flaeche" ref={flaeche}>
        {plaene.length === 0 ? (
          <div class="plan-leer">
            Noch kein Plan geladen. Über „+ Plan laden“ die Grundrisse als Bilder (JPG oder PNG) aus OneDrive wählen, mehrere auf
            einmal sind möglich. Die Pläne bleiben auf diesem Gerät; Ausschnitt und Zoom merkt sich die App je Einheit.
          </div>
        ) : url ? (
          <img
            class="plan-bild"
            src={url}
            alt="Plan"
            style={{ width: `${zoom * 100}%` }}
            onLoad={() => {
              const s = start.current;
              start.current = null;
              if (s) requestAnimationFrame(() => mitte(s.fx, s.fy));
            }}
          />
        ) : (
          <div class="viewer-laden">Lädt …</div>
        )}
      </div>
    </div>
  );
}
