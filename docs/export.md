# Export (Schnittstelle zu Claude)

ZIP über „Teilen → In Dateien sichern“ (Fallback: Herunterladen). Normalfall seit 1.7.0: Projektseite, „Export (alles
seit dem letzten Export)“ in Teilen, siehe „Ergänzungen 1.7.0“. Daneben (Einstellungen → Weitere Exporte) je Einheit,
je Begehungstag oder für das ganze Projekt, jeweils „neu seit letztem Export“ (delta) oder „komplett“.

## Inhalt
- `aufnahme.json` – Schema aus UEBERGABE.md Abschnitt 5 (`schema_version: 1`)
- `einheiten.csv`, `raeume.csv`, `heizflaechen.csv`, `fenster.csv`, `heizzentrale.csv`, `pruefpunkte.csv` (seit
  1.5.0), `fenster_plan.csv` (seit 1.6.0) – UTF-8 mit BOM, Semikolon, Dezimalkomma, `ja`/`nein`
- `fotos/<einheit_id>/<dateiname>.jpg` – 2560 px lange Kante, JPEG 0,82; ZIP mit UTF-8-Flag

## Delta-Export
Enthält alle Einheiten des gewählten Umfangs, die seit ihrem letzten Export geändert wurden oder nicht
exportierte Fotos haben. Diese Einheiten stehen **vollständig** in `aufnahme.json` und den CSV-Dateien, damit
jede Datei für sich lesbar ist. Fotos sind nur die noch nicht exportierten. Jedes Objekt trägt
`geaendert_am`, damit sich Änderungen auch auf Datensatzebene erkennen lassen.

## Ergänzungen gegenüber Abschnitt 5 (bitte bestätigen)
Die Felder aus Abschnitt 5 sind unverändert. Zusätzlich:

| Feld | Grund |
|---|---|
| `export_art`, `export_umfang` (oben) | Delta oder komplett, welche Einheit bzw. welcher Tag |
| `projekt` (oben) | Projektdaten der eingespielten Projektdatei (Abschnitt 5: „Projektdaten + alle Aufnahmen“) |
| `einheiten[].geaendert_am`, `raeume[].geaendert_am`, `heizflaechen[].geaendert_am`, `fenster[].geaendert_am` | Delta-Export, Abschnitt 5 letzter Absatz |
| `einheiten[].im_plan_entfallen`, `raeume[].im_plan_entfallen` | Einheit/Raum in neuerer Projektdatei nicht mehr enthalten |
| `fenster[].fenster_id` | eindeutige Zuordnung von Fotos und Änderungen |
| `fenster[].masse_status` | Datenstatus für Breite/Höhe (jeder Messwert trägt einen Status, AGENTS.md) |
| `heizflaechen[].nische_vorhanden` (seit 1.3.1) | `true`/`false`; ohne Angabe `null` (bis 1.6.0 `false`), bei Fußbodenheizung `null`. Steht in `aufnahme.json` nach `lage` und in `heizflaechen.csv` als Spalte `nische_vorhanden` vor `nische_breite_mm`. Nötig, weil eine Nische ohne Maße sonst nicht von „keine Nische“ zu unterscheiden ist |
| `heizzentrale` | Struktur siehe unten (in Abschnitt 5 nur `null`) |

### Heizzentrale
```json
"heizzentrale": {
  "punkte": [
    { "punkt_id": "innendurchmesser", "vorhanden": null, "text": "", "wert": 42,
      "status": "gemessen", "notiz": "", "fotos": ["HZ_Innendurchmesser_01.jpg"], "geaendert_am": "…" }
  ],
  "abgaenge": [
    { "abgang_id": "uuid", "nr": 2, "bezeichnung": "Heizkreis Nord", "pumpe": true,
      "mischer_stellantrieb": false, "notiz": "", "fotos": ["HZ_Abgang2_01.jpg", "HZ_Abgang2_Pumpe_01.jpg"],
      "geaendert_am": "…" }
  ],
  "geaendert_am": "…"
}
```
`punkt_id` seit 1.7.0 siehe „Ergänzungen 1.7.0“. Bis 1.6.0: `verteiler`, `pumpen`, `regelgeraet`, `fernwaerme`, `innendurchmesser` (Wert in mm),
`rohrmaterial`, `schlammabscheider`, `entlueftung`, `druckhaltung`, `strangventile` (Text = Fabrikat),
`trinkwasser` (Text = Art, Wert = Speichergröße in Liter).

## Ergänzungen 1.5.0
Nur ergänzt, kein bestehendes Feld, keine Spalte und kein Fotoname umbenannt; Delta-Logik unverändert.
`schema_version` bleibt 1. Ältere Aufnahmen ohne die neuen Angaben exportieren `false` bzw. `null`.

### Prüfpunkte je Einheit
`aufnahme.json`, je Einheit nach `heizzentrale`:
```json
"pruefpunkte": [
  { "id": "ALLG-P02", "text": "MESSUNG: lichte Raumhöhe je Geschoss …", "antwort": "ja",
    "wert": { "wert": 2.55, "status": "gemessen" }, "notiz": "", "fotos": ["ALLG_P02_01.jpg"],
    "erledigt": true, "geaendert_am": "…" }
]
```
| Feld | Werte |
|---|---|
| `id`, `text` | aus der Projektdatei (`text` in der Fassung, die zuletzt eingespielt wurde) |
| `antwort` | `ja`, `nein`, `unklar` oder `null` |
| `wert` | `{ wert, status }`, nur bei `typ = "zahl"` belegt, sonst `{ "wert": null, "status": null }`; Einheit laut Projektdatei |
| `notiz`, `fotos`, `erledigt`, `geaendert_am` | wie bei den übrigen Objekten |

Alle Prüfpunkte der Einheit stehen im Export, auch unbeantwortete. Ein Prüfpunkt, der in einer neueren
Projektdatei fehlt, aber Antworten hat, bleibt mit seiner `id` im Export.

`pruefpunkte.csv`, eine Zeile je Prüfpunkt:
`einheit_id;pruefpunkt_id;ort;text;typ;antwort;wert;wert_einheit;status;notiz;erledigt;fotos;geaendert_am`
(`ort`, `typ` und `wert_einheit` aus der Projektdatei, zum Lesen ohne Projektdatei).

Fotos: `<Einheit-ID>_<Prüfpunkt-ID ohne Einheit>_01.jpg`, z. B. `ALLG_P03_01.jpg`, `ALLG-1OG_P02_01.jpg`,
`EH051_P01_01.jpg`. Bei Wohnungen steht hier die Einheit-ID, nicht die begangene Ersatzwohnung.

### Raum
`aufnahme.json`, je Raum vor `geaendert_am`; `raeume.csv`, neue Spalten am Ende:

| JSON | CSV-Spalten | Werte |
|---|---|---|
| `keine_heizflaeche` | `keine_heizflaeche` | `true`/`false` (CSV `ja`/`nein`): vor Ort bestätigt, dass der Raum keine Heizfläche hat. Ein Raum ohne Heizfläche mit `keine_heizflaeche = false` ist nicht bestätigt |
| `lichte_hoehe_m` | `lichte_hoehe_m`, `lichte_hoehe_status` | `{ wert, status }` in m, z. B. `2.55` (CSV `2,55`) |
| `beheizt_vor_ort` | `beheizt_vor_ort` | `ja`, `nein`, `unklar` oder `null` |

`heizlast_w` wird nur angezeigt und steht nicht im Export (er kommt aus der Projektdatei).

### Fenster
`aufnahme.json`, je Fenster vor `geaendert_am`; `fenster.csv`, neue Spalten am Ende `art;erneuert;baujahr`:

| Feld | Werte |
|---|---|
| `art` | `fenster`, `fenstertuer`, `ladenfront`, `dachfenster` oder `null` |
| `erneuert` | `ja`, `nein`, `unklar` oder `null` |
| `baujahr` | Zahl (z. B. `1975`, vom Glasstempel) oder `null` |

Das Foto „Glasstempel“ steht mit den übrigen Fensterfotos in `fotos`, Dateiname
`<Einheit>_<Raum>_Fenster_Glasstempel_01.jpg`, z. B. `EH013_Whg116_R03-Wohnraum_Fenster_Glasstempel_01.jpg`.

## Ergänzungen 1.6.0 „Annahmen bestätigen“
Nur ergänzt, kein bestehendes Feld, keine Spalte und kein Fotoname umbenannt; Delta-Logik unverändert,
`schema_version` bleibt 1. Die Annahmen selbst stehen in der Projektdatei (`annahme`, `annahmen`, `fenster_plan`),
der Export enthält nur das Ergebnis der Prüfung vor Ort. Ältere Aufnahmen exportieren `null` bzw. leere Listen.

Neuer Wert im Datenstatus: **`bestätigt`** (zusätzlich zu `gemessen` und `geschätzt`). Er steht an einem Messwert,
wenn vor Ort „passt“ getippt wurde und der Wert die Annahme aus der Projektdatei ist (Prüfpunkt mit `typ = "zahl"`,
`lichte_hoehe_m`). In den CSV-Dateien erscheint er in den Statusspalten (`status`, `lichte_hoehe_status`).

### Prüfpunkte
`pruefpunkte[].bestaetigung` (vor `geaendert_am`): `bestaetigt`, `geaendert`, `unklar` oder `null` (nicht geprüft
oder Prüfpunkt ohne Annahme).

| Knopf | `bestaetigung` | weitere Felder |
|---|---|---|
| passt | `bestaetigt` | `erledigt = true`; bei `typ = "zahl"` `wert = { wert: <Annahme>, status: "bestätigt" }` |
| ändern | `geaendert` | Eingaben wie bisher; die Zahl ist mit der Annahme vorbefüllt (`geschätzt`), ein anderer Wert wird `gemessen` |
| unklar | `unklar` | `erledigt = true`, Notiz optional; ein aus der Annahme übernommener Wert wird geleert |

Seit 1.8.0 (Review Nr. 3): Wechsel von „ändern“ auf „unklar“ und das Zurücknehmen der Prüfung leeren auch eine
unverändert vorbefüllte Zahl (Prüfpunkt, lichte Höhe). Abweichende Eingaben und gemessene Werte bleiben. Bei
„beheizt“ setzt das Zurücknehmen `beheizt_vor_ort` immer auf `null`.

`pruefpunkte.csv`, neue Spalten am Ende: `bestaetigung;annahme_text;annahme_wert;annahme_status` (Annahme aus der
Projektdatei, zum Lesen ohne Projektdatei).

### Raum
`aufnahme.json`, je Raum nach `beheizt_vor_ort`, vor `geaendert_am`:
```json
"annahmen_bestaetigung": { "lichte_hoehe_m": "bestaetigt", "beheizt": "geaendert" },
"fenster_plan_bestaetigung": [
  { "id": "EH007-R03-F01", "bestaetigung": "bestaetigt", "fenster_id": null, "geaendert_am": "…" },
  { "id": "EH007-R03-F02", "bestaetigung": "geaendert", "fenster_id": "<uuid>", "geaendert_am": "…" }
]
```
- Die Werte stehen in den Feldern aus 1.5.0: „passt“ setzt `lichte_hoehe_m = { wert: <Annahme>, status:
  "bestätigt" }` bzw. `beheizt_vor_ort = "ja"/"nein"`; „ändern“ trägt den Wert vor Ort dort ein; „unklar“ setzt
  `beheizt_vor_ort = "unklar"`.
- `fenster_plan_bestaetigung` hat einen Eintrag je Fenster laut Plan (auch ungeprüfte mit `null`). `bestaetigung`:
  `bestaetigt`, `geaendert`, `nicht_vorhanden`, `unklar` oder `null`. `fenster_id` nur bei `geaendert`, sonst `null`.
- „Raum wie angenommen“ setzt alle noch ungeprüften Annahmen des Raums (lichte Höhe, beheizt, Fenster laut Plan) auf
  `bestaetigt`; bereits geprüfte bleiben. Heizflächen sind nicht betroffen.

`raeume.csv`, neue Spalten am Ende: `lichte_hoehe_bestaetigung;beheizt_bestaetigung`.

### Fenster laut Plan
- „passt“ legt **keinen** Fenster-Datensatz an.
- „ändern“ legt einen Fenster-Datensatz wie bisher an, vorbefüllt aus dem Plan (Breite und Höhe in mm,
  `masse_status = "geschätzt"`, `art`, `anzahl`, `verglasung`, `erneuert`, `baujahr`), mit **`fenster_plan_id`**
  (vor `geaendert_am`; in `fenster.csv` letzte Spalte). Zusätzliche Fenster ohne Plan haben `fenster_plan_id = null`.
- Neue Datei `fenster_plan.csv`, eine Zeile je Fenster laut Plan:
  `einheit_id;raum_id;fenster_plan_id;bezeichnung;orientierung;breite_m;hoehe_m;anzahl;bestaetigung;fenster_id;geaendert_am`
  (`bezeichnung` bis `anzahl` aus der Projektdatei).

### Neuere Projektdatei einspielen
Prüfungen bleiben über die IDs erhalten (`pruefpunkte[].id`, Raum-ID, `fenster_plan[].id`). Hat sich eine Annahme
geändert (Text, Wert oder Einheit; beim Fenster Typ, Maße, Anzahl oder Bestand), wird „passt“ auf `null`
zurückgesetzt, ein aus der Annahme übernommener Wert geleert und der Punkt in der App als „Annahme geändert, neu
prüfen“ markiert. „ändern“ und „unklar“ bleiben mit den eingegebenen Werten. Ändert sich nur der Status oder die
Quelle der Annahme, bleibt „passt“ bestehen. Ein entfallenes Plan-Fenster bleibt nur mit Prüfung im Export.

## Ergänzungen 1.7.0
Nur ergänzt, `schema_version` bleibt 1.

### Export in Teilen
- Delta über alle Einheiten, Fotos der Reihe nach auf ZIP-Teile verteilt, je Teil höchstens ca. 100 MB.
- **Jeder Teil enthält `aufnahme.json` und alle CSV-Dateien vollständig** (alle Einheiten des Exports, Stand beim Bauen
  des Teils). Zum Auswerten die JSON/CSV des Teils mit der höchsten Nummer nehmen, Fotos aus allen Teilen.
- `aufnahme.json`: `export_teil: { "nr": 1, "von": 3 }` nach `export_umfang` (nur beim Export in Teilen).
- Dateiname: `Aufnahme_<projekt-id>_<JJJJ-MM-TT_HHMM>_delta_alle_Teil1von3.zip`; alle Teile tragen dieselbe Zeit. Ein
  zweiter Export in derselben Minute heißt `…_alle-2_Teil1von1.zip`.
- Erst nach erfolgreichem Teilen gelten die Fotos dieses Teils und die Einheiten als exportiert. „Exportiert“ heißt, dass
  der Teilen-Dialog abgeschlossen wurde, nicht, dass die Datei in OneDrive angekommen ist.
- Unlesbare Fotos werden gemeldet, nicht als exportiert markiert und verhindern den Export nicht.
- Eine Änderung in derselben Sekunde wie der Export gilt als nicht exportiert.

### Sicherung ohne Fotos
`Aufnahme_<projekt-id>_<JJJJ-MM-TT_HHMM>_komplett_alle_Sicherung-ohne-Fotos.zip`: JSON und CSV aller Einheiten. Markiert
nichts als exportiert.

### Felder
- `heizflaechen[].kopie_von` (vor `geaendert_am`; in `heizflaechen.csv` letzte Spalte): `hf_id` der Vorlage bei „Gleicher
  Heizkörper nochmal“, sonst `null`. Die Kopie übernimmt keine Voreinstellung und keine Notiz; Maße behalten ihren Status.
- „passt“ und „Raum wie angenommen“ überschreiben nie einen Wert mit Status `gemessen`. Weicht er von der Annahme ab, ist
  `bestaetigung = "geaendert"`, stimmt er überein, `bestaetigt` (Status bleibt `gemessen`).
- `heizflaechen[].voreinstellbar` (vor `geaendert_am`; in `heizflaechen.csv` letzte Spalte): `ja`, `nein`, `unklar` oder
  `null` (nicht beantwortet). „Gleicher Heizkörper nochmal“ übernimmt es nicht.
- `raeume[].flaeche_vor_ort_m2` (vor `geaendert_am`): `{ wert, status }` in m²; in `raeume.csv` letzte Spalten
  `flaeche_vor_ort_m2;flaeche_vor_ort_status`. Wird nur abgefragt, wenn `flaeche_plan_m2` fehlt.

### Schlanke Erfassung
- Projektdatei mit `projekt.erfassung.fenster = false`: `fenster` und `fenster_plan_bestaetigung` bleiben leer, die CSV-
  Dateien enthalten nur die Kopfzeile. Leer heißt dann „nicht erfasst“, nicht „kein Fenster“.
- Nicht mehr abgefragt, Felder und Spalten bleiben und sind `null` bzw. leer: `anschluss`, `ventil.hersteller_text`,
  `ventil.thermostatkopf`, `lage`, `nische_vorhanden`, `nische_mm`, Fotos „Seite“ und „Weitere“. `nische_vorhanden` ist
  ohne Angabe jetzt `null` (bis 1.6.0 `false`), damit „nicht erfasst“ nicht wie „keine Nische“ aussieht.
- `lichte_hoehe_m` und `beheizt_vor_ort` je Raum nur, wenn die Projektdatei dort eine Annahme liefert.
- `bautiefe_mm` wird nur bei `glieder` und `roehren` abgefragt. Bei `platte` kommt sie aus dem Typ (`geschätzt`).
- Neue Heizfläche: Art, Typ und Bauhöhe sind vom letzten Heizkörper der Einheit vorbelegt, die Bauhöhe als `geschätzt`.
  `gemessen` wird sie erst durch eine Eingabe.
- Fußbodenheizung: nur Foto (Verteiler, Dateiname mit `_Front_`) und Notiz.
- Prüfpunkt mit Annahme: `erledigt` folgt der Prüfung. Bei `geaendert` ist es `true`, sobald Antwort, Zahl, Notiz oder
  Foto vorhanden ist (die unveränderte Vorbefüllung zählt nicht).

### Heizzentrale
Struktur wie bisher, Abfragen ersetzt. `punkt_id`:

| `punkt_id` | Inhalt |
|---|---|
| `system` (neu) | `text`: `zweirohr`, `einrohr`, `unklar` oder leer |
| `fernwaerme` | Foto Typenschild der Fernwärmestation |
| `regelgeraet` | Foto Regler mit Heizkurve |
| `vorlauf`, `ruecklauf`, `aussentemperatur` (neu) | `wert` in °C mit `status` |
| `trinkwasser` | Foto (Info) |

Punkte der bisherigen Checkliste bleiben nur in Aufnahmen, die mit einer älteren Version angelegt wurden. Jeder Punkt
kann Fotos haben.

`abgaenge[]` sind die Heizkreise (`bezeichnung` = Bezeichnung/versorgt). Neu, nach `mischer_stellantrieb`:

| Feld | Werte |
|---|---|
| `mischer` | `ja`, `nein`, `unklar`, `null` |
| `pumpe_einstellung` | Text, z. B. `Δp-v 4,5 m` |
| `strangregulierventil` | `ja`, `nein`, `unklar`, `null` |
| `differenzdruckregler` | `ja`, `nein`, `unklar`, `null` |

`pumpe` und `mischer_stellantrieb` werden nicht mehr abgefragt (`null`). `heizzentrale.csv`, neue Spalten am Ende:
`mischer;pumpe_einstellung;strangregulierventil;differenzdruckregler`. Fotos: `HZ_Abgang1_01.jpg`,
`HZ_Abgang1_Pumpe_01.jpg`, `HZ_Abgang1_Mischer_01.jpg`, `HZ_Abgang1_Strangregulierventil_01.jpg`,
`HZ_Abgang1_Differenzdruckregler_01.jpg`, `HZ_System_01.jpg`, `HZ_Vorlauf_01.jpg`, `HZ_Ruecklauf_01.jpg`,
`HZ_Aussentemperatur_01.jpg`.

## Feste Schlüssel
- `art`: `platte`, `glieder`, `roehren`, `bad`, `konvektor`, `fussbodenheizung`, `sonstiges`
- `typ`: `10`, `11`, `20`, `21`, `22`, `33`, `unbekannt` (nur bei `platte`, sonst `null`)
- `anschluss`: `seitlich_gleich`, `seitlich_wechsel`, `unten_mittig_vk`, `unten_seitlich_vk`, `unbekannt`
- `lage`: `unter_fenster`, `aussenwand_ohne_fenster`, `innenwand`
- `verglasung`: `1-fach`, `2-fach`, `3-fach`, `unbekannt`
- `rahmen`: `kunststoff`, `holz`, `holz_alu`, `alu`, `unbekannt`
- `status` (Einheit): `offen`, `in_arbeit`, `fertig`, `nicht_angetroffen`
- `zustand` (Raum): `vorhanden`, `nicht_vorhanden`, `zusammengelegt`
- Datenstatus Messwert: `gemessen`, `geschätzt` (wie in AGENTS.md geschrieben), seit 1.6.0 auch `bestätigt`
  (Annahme vor Ort bestätigt); ohne Wert `null`
- `gliederzahl` nur bei `glieder` und `roehren`, sonst `null`
- `antwort` (Prüfpunkt), `erneuert` (Fenster), `beheizt_vor_ort` (Raum), `voreinstellbar`
  (Heizfläche), `mischer`, `strangregulierventil`, `differenzdruckregler` (Heizkreis): `ja`, `nein`, `unklar`
- `art` (Fenster): `fenster`, `fenstertuer`, `ladenfront`, `dachfenster`
- `bestaetigung` (Prüfpunkt, Raum-Annahmen): `bestaetigt`, `geaendert`, `unklar`; Fenster laut Plan zusätzlich
  `nicht_vorhanden`

## Dateiname
`Aufnahme_<projekt-id>_<JJJJ-MM-TT_HHMM>_<komplett|delta>_<umfang>.zip`, z. B.
`Aufnahme_beispiel_2026-12-05_1610_delta_EH010.zip`. Der Zusatz `_<umfang>` (Einheit, Tag oder `alle`)
verhindert, dass zwei Exporte in derselben Minute denselben Namen bekommen und sich in OneDrive überschreiben.
