// Nur ein Fenster (seit 1.7.0): Ein zweites Fenster der App würde Eingaben des ersten überschreiben.
// Web Locks, ersatzweise BroadcastChannel. Ein gesperrtes Fenster wartet und startet von selbst, sobald das andere
// geschlossen ist.

const NAME = 'aufnahme-app-fenster';

export interface SperrUmgebung {
  locks?: Pick<LockManager, 'request'>;
  Kanal?: typeof BroadcastChannel;
  /** So lange auf die Sperre warten, bevor „schon offen“ erscheint (Neuladen gibt die alte Sperre verzögert frei). */
  geduld?: number;
  /** Abstand der Nachfragen im Ersatzverfahren */
  abstand?: number;
}

function standard(): SperrUmgebung {
  return {
    locks: typeof navigator === 'undefined' ? undefined : navigator.locks,
    Kanal: typeof BroadcastChannel === 'undefined' ? undefined : BroadcastChannel,
  };
}

/**
 * Löst auf, sobald dieses Fenster das einzige ist. beiGesperrt wird gerufen, wenn schon ein anderes offen ist.
 * Gibt eine Funktion zum Freigeben zurück (für Tests).
 */
export async function fensterSperren(beiGesperrt: () => void, umgebung: SperrUmgebung = standard()): Promise<() => void> {
  const geduld = umgebung.geduld ?? 1500;
  if (umgebung.locks?.request) {
    try {
      return await mitLocks(umgebung.locks, beiGesperrt, geduld);
    } catch {
      /* Web Locks nicht nutzbar: Ersatzverfahren */
    }
  }
  if (umgebung.Kanal) return mitKanal(umgebung.Kanal, beiGesperrt, umgebung.abstand ?? 2000);
  return () => undefined;
}

function mitLocks(locks: Pick<LockManager, 'request'>, beiGesperrt: () => void, geduld: number): Promise<() => void> {
  return new Promise((ok, nein) => {
    const t = setTimeout(beiGesperrt, geduld);
    // Die Sperre gilt, solange das Versprechen offen ist, also bis das Fenster geschlossen wird.
    Promise.resolve(
      locks.request(NAME, () => {
        clearTimeout(t);
        return new Promise<void>((frei) => ok(() => frei()));
      }),
    ).catch((e) => {
      clearTimeout(t);
      nein(e);
    });
  });
}

async function mitKanal(Kanal: typeof BroadcastChannel, beiGesperrt: () => void, abstand: number): Promise<() => void> {
  const kanal = new Kanal(NAME);
  const ich = { seit: Date.now(), id: Math.random().toString(36).slice(2) };
  let aktiv = false;
  let belegt = false;
  kanal.onmessage = (ev: MessageEvent) => {
    const m = ev.data as { art: 'frage' | 'belegt'; seit: number; id: string };
    if (m.id === ich.id) return;
    if (m.art === 'belegt') belegt = true;
    else if (m.art === 'frage') {
      // Wer schon arbeitet, antwortet. Fragen zwei gleichzeitig, gewinnt das ältere Fenster.
      const aelter = ich.seit < m.seit || (ich.seit === m.seit && ich.id < m.id);
      if (aktiv || aelter) kanal.postMessage({ art: 'belegt', ...ich });
    }
  };
  let gemeldet = false;
  for (;;) {
    belegt = false;
    kanal.postMessage({ art: 'frage', ...ich });
    await new Promise((r) => setTimeout(r, Math.min(500, abstand)));
    if (!belegt) break;
    if (!gemeldet) {
      gemeldet = true;
      beiGesperrt();
    }
    await new Promise((r) => setTimeout(r, abstand));
  }
  aktiv = true;
  return () => {
    aktiv = false;
    kanal.close();
  };
}
