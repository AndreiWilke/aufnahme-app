// Speicherplatz und Schutz vor dem Räumen durch iPadOS (seit 1.7.0).
import { formatBytes } from './util';

const GB = 1024 * 1024 * 1024;
/** Unter diesem freien Platz werden keine Fotos mehr angenommen. */
export const FOTO_SPERRE = 300 * 1024 * 1024;
/** Unter diesem freien Platz warnt die App bei jedem Foto. */
export const FOTO_WARNUNG = GB;
/** Unter diesem freien Platz steht der gelbe Balken auf Start- und Projektseite. */
export const BALKEN_WARNUNG = 2 * GB;

export interface SpeicherStand {
  /** Freier Platz für die App in Bytes, null = unbekannt */
  frei: number | null;
  belegt: number | null;
  /** Vom Browser genannte Obergrenze */
  gesamt: number | null;
  /** Dauerhafter Speicher gewährt? null = unbekannt */
  persistent: boolean | null;
}

function mitFrist<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

function speicherApi(): StorageManager | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.storage;
}

/** Freien Platz messen. Hängt nie: ohne Antwort des Browsers ist der Wert unbekannt. */
export async function platzMessen(): Promise<Pick<SpeicherStand, 'frei' | 'belegt' | 'gesamt'>> {
  const api = speicherApi();
  const e = api?.estimate ? await mitFrist(api.estimate(), 2000) : null;
  if (!e || typeof e.quota !== 'number' || e.quota <= 0) return { frei: null, belegt: e?.usage ?? null, gesamt: null };
  return { frei: Math.max(0, e.quota - (e.usage ?? 0)), belegt: e.usage ?? 0, gesamt: e.quota };
}

/** Dauerhaften Speicher prüfen und, falls nötig, anfordern. */
export async function persistAnfordern(): Promise<boolean | null> {
  const api = speicherApi();
  if (!api?.persisted) return null;
  try {
    if (await api.persisted()) return true;
    return api.persist ? await api.persist() : false;
  } catch {
    return null;
  }
}

export function istHomeBildschirm(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    !!window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export type PlatzUrteil = { art: 'ok' } | { art: 'warnung' | 'sperre'; text: string };

/** Darf bei diesem freien Platz noch ein Foto gespeichert werden? Unbekannt gilt als ja. */
export function platzFuerFoto(frei: number | null): PlatzUrteil {
  if (frei === null || frei >= FOTO_WARNUNG) return { art: 'ok' };
  if (frei < FOTO_SPERRE)
    return {
      art: 'sperre',
      text: `Kein Foto möglich: nur noch ${formatBytes(frei)} Speicher frei. Bitte zuerst exportieren und auf dem iPad Platz schaffen.`,
    };
  return { art: 'warnung', text: `Nur noch ${formatBytes(frei)} Speicher frei. Bitte bald exportieren und auf dem iPad Platz schaffen.` };
}

/** Darf ein Plan dieser Größe gespeichert werden? Der Platz für Fotos (FOTO_SPERRE) muss danach noch frei sein. */
export function platzFuerPlan(frei: number | null, groesse: number): PlatzUrteil {
  if (frei === null || frei - groesse >= FOTO_WARNUNG) return { art: 'ok' };
  if (frei - groesse < FOTO_SPERRE)
    return { art: 'sperre', text: `kein Platz: nur noch ${formatBytes(frei)} Speicher frei, der für Fotos gebraucht wird.` };
  return { art: 'warnung', text: `Nur noch ${formatBytes(frei)} Speicher frei. Bitte bald exportieren und auf dem iPad Platz schaffen.` };
}

/** Texte für den gelben Balken auf Start- und Projektseite. */
export function speicherWarnungen(s: SpeicherStand, homeBildschirm: boolean): string[] {
  const w: string[] = [];
  if (!homeBildschirm) w.push('Nicht vom Home-Bildschirm gestartet. Aufnahmen nur in der App vom Home-Bildschirm machen (eigener Speicher).');
  if (s.persistent === false) w.push('Dauerhafter Speicher ist nicht gewährt. iPadOS könnte Daten räumen, bitte oft exportieren.');
  if (s.frei !== null && s.frei < BALKEN_WARNUNG) w.push(`Nur noch ${formatBytes(s.frei)} Speicher frei.`);
  return w;
}
