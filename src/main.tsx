import { render } from 'preact';
import { App } from './app';
import { fensterSperren } from './fenster';
import { ereignisseAnmelden, melden, S, starten } from './store';
import './styles.css';

render(<App />, document.getElementById('app')!);

// Nur ein Fenster darf arbeiten. Ein zweites wartet und startet, sobald das andere geschlossen ist.
void fensterSperren(() => {
  S.fensterGesperrt = true;
  melden();
}).then(() => {
  S.fensterGesperrt = false;
  ereignisseAnmelden();
  void starten();
});

// Service Worker für den Offline-Betrieb (nur im gebauten Zustand). Neue Versionen werden nur auf Knopfdruck benutzt.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service Worker nicht registriert', e));
  });
}
