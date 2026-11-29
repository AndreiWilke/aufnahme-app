# Aufnahme-App Heizkörper

Offline-Web-App (PWA) für Safari auf dem iPad. Erfasst je Einheit und Raum Heizkörper, Ventile, Fenster (je Projekt
abschaltbar, `projekt.erfassung.fenster`) und die Heizzentrale mit Fotos und liefert ein ZIP (JSON, CSV, Fotos) als Grundlage für Heizlast und hydraulischen
Abgleich. Kurzregeln: [`AGENTS.md`](AGENTS.md). Die Anforderungen (`UEBERGABE*.md`) enthalten Projektdaten und liegen nur lokal.

## Entwickeln

```bash
npm install
npm run dev        # Entwicklungsserver (ohne Service Worker)
npm test           # Tests (Import, Projektdatei-Format, Einspielen, CSV, ZIP, Ergänzungen, Datensicherheit 1.7.0)
npm run build      # Build nach dist/ inkl. Service Worker
npm run preview    # gebaute App lokal ansehen
```

Technik: Vite, TypeScript, Preact, `idb` (IndexedDB), `fflate` (ZIP). Kein Backend, keine CDNs, kein Tracking.
Der Service Worker wird beim Build aus `src/sw-vorlage.js` erzeugt und speichert alle Dateien vorab.

## Veröffentlichen (HTTPS ist Pflicht für Kamera und Offline-Betrieb)

### GitHub Pages
1. Repository auf GitHub, Einstellungen → Pages → Source: „GitHub Actions“.
2. Jeder Push auf `main` baut und veröffentlicht automatisch (`.github/workflows/pages.yml`).
3. Adresse: `https://<benutzer>.github.io/<repository>/`

Hinweis: Bei einem kostenlosen GitHub-Konto muss das Repository für Pages öffentlich sein. Im Repository liegen nur
Programmcode und fiktive Beispieldaten, keine Projektdaten.

### AWS S3 + CloudFront
Einmalig einrichten:
1. S3-Bucket anlegen (privat, „Block all public access“ an).
2. CloudFront-Distribution mit dem Bucket als Ursprung, Zugriff über Origin Access Control (OAC), die
   Bucket-Policy übernimmt CloudFront auf Nachfrage.
3. Default root object: `index.html`. Viewer protocol policy: „Redirect HTTP to HTTPS“.
4. Optional eigene Domain mit Zertifikat aus ACM (Region us-east-1).

Bei jedem Update (Linux/macOS bzw. PowerShell unter Windows):
```bash
BUCKET=mein-bucket DISTRIBUTION=E123ABC ./deploy/deploy-s3.sh
```
```powershell
$env:BUCKET="mein-bucket"; $env:DISTRIBUTION="E123ABC"; .\deploy\deploy-s3.ps1
```
Das Skript setzt lange Cache-Zeiten für `assets/` und „no-cache“ für `index.html`, `sw.js` und das Manifest und
leert danach den CloudFront-Cache für diese Dateien.

## Installation auf dem iPad
1. Adresse in **Safari** öffnen (nicht in Chrome, sonst kein Home-Bildschirm-Betrieb mit Offline-Speicher).
2. Teilen-Symbol → „Zum Home-Bildschirm“.
3. App vom Home-Bildschirm starten. Ab jetzt funktioniert sie auch im Flugmodus.
4. Updates: App mit Netz öffnen, Einstellungen → „Nach neuer Version suchen“, dann „Neue Version laden“. Ohne diesen
   Knopf bleibt die laufende Version, auch nach dem Beenden der App (seit 1.7.0).

Wichtig: Die Home-Bildschirm-App und Safari haben **getrennte Speicher**. Aufnahmen immer in der
Home-Bildschirm-App machen.

## Datensicherheit (seit 1.7.0)
- Jede Eingabe wird sofort in IndexedDB geschrieben. Bricht die Verbindung ab (iPad gesperrt), wird neu geöffnet und
  wiederholt (`src/db.ts`). Was nicht gespeichert werden konnte, wird alle 3 s und beim Verlassen der App
  nachgespeichert (`src/sicherung.ts`); der rote Balken bleibt, bis alles gespeichert ist.
- Fotos: erst Bild und Metadaten, dann der Dateiname in der Aufnahme. Unter 1 GB frei Warnung, unter 300 MB keine Fotos.
- Nach Neustart öffnet die App die letzte Ansicht (Einheit, Raum, Heizfläche).
- Nur ein Fenster: Ein zweites zeigt einen Hinweis und wartet.
- Gelber Balken: nicht vom Home-Bildschirm gestartet, Speicher nicht dauerhaft, weniger als 2 GB frei.
- Last-Test nur mit Adresszusatz `?lasttest` (Einstellungen).

## Projektdatei
Format siehe [`docs/projektdatei.md`](docs/projektdatei.md). Beispiel: [`data/beispiel.objekt.json`](data/beispiel.objekt.json).

## Export
Beschreibung der ZIP-Inhalte und Abweichungen vom Schema in [`docs/export.md`](docs/export.md).

## Pläne (Grundrisse)
Einstellungen → „Pläne laden“: Grundrisse als Bilder (JPG/PNG) aus OneDrive wählen, mehrere auf einmal. Sie gelten für
alle Projekte, bleiben nur auf dem Gerät (auch wenn ein Projekt gelöscht wird) und stehen nicht im Export.

Seit 1.8.0 öffnet „Plan“ (Projektseite, Einheit, Raum) sofort den richtigen Grundriss, gezoomt auf Einheit oder Raum, rot
umrandet und beschriftet. Die Umrisse stehen in der Projektdatei ([`docs/projektdatei.md`](docs/projektdatei.md)). Fehlen
Pläne auf dem Gerät, steht das gelb auf der Projektseite. Ohne Koordinaten wählt man den Plan selbst: Heißt ein Bild wie
das Geschoss der Einheit (z. B. `2. OG.jpg`), wird es vorgeschlagen; Plan, Zoom und Ausschnitt merkt sich die App je
Einheit. Echte Pläne gehören nicht ins Repository; erfundene Beispielpläne liegen in `tests/fixtures/`.

Die Versionsnummer steht nur in `package.json` (Anzeige und `app_version` im Export kommen von dort).
