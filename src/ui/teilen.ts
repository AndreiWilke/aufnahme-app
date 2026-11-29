// Datei über den iOS-Teilen-Dialog weitergeben, ersatzweise herunterladen.

export type TeilenErgebnis = { art: 'geteilt' | 'abgebrochen' | 'nicht_moeglich' | 'antippen'; text?: string };

export async function dateiTeilen(datei: File): Promise<TeilenErgebnis> {
  const daten = { files: [datei] };
  if (!navigator.canShare?.(daten)) return { art: 'nicht_moeglich', text: 'Teilen wird von diesem Browser nicht unterstützt.' };
  try {
    await navigator.share(daten);
    return { art: 'geteilt' };
  } catch (e) {
    const f = e as Error;
    if (f.name === 'AbortError') return { art: 'abgebrochen' };
    // Der Teilen-Dialog braucht ein frisches Antippen.
    if (f.name === 'NotAllowedError') return { art: 'antippen' };
    return { art: 'nicht_moeglich', text: `Teilen nicht möglich: ${f.message}.` };
  }
}

/** Lädt die Datei herunter und fragt, ob sie gespeichert wurde. */
export function dateiHerunterladen(datei: File, frage: string | null): boolean {
  const url = URL.createObjectURL(datei);
  const el = document.createElement('a');
  el.href = url;
  el.download = datei.name;
  document.body.appendChild(el);
  el.click();
  el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return frage === null || confirm(frage);
}
