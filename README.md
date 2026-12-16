# Blattgold – PDF-Editor

[English](README.en.md) · **Deutsch**

![Blattgold – PDFs direkt im Browser bearbeiten](assets/readme-banner.png)

**▶ Live: [blattgold.netlify.app](https://blattgold.netlify.app)**

Ein datenschutzfreundlicher PDF-Editor im Stil von Adobe Acrobat – Made in Europe with Mistral AI. Läuft **komplett lokal im Browser**: Deine PDFs werden nie hochgeladen. Kein Server, keine Datenbank, keine Cookies.

---

## Funktionen

- **Text bearbeiten** – bestehenden Text durch Klick übernehmen und überarbeiten (Position, Winkel, Größe, Schriftart und Textfarbe bleiben erhalten), neuen mehrzeiligen Text einfügen
- **Echtes Schwärzen** (Taste `R`) – der Text wird beim Speichern wirklich aus dem Content-Stream der Datei entfernt, nicht nur überdeckt
- **Passwortschutz** – PDF verschlüsselt mit Passwort speichern („Schutz“-Button)
- **Formulare ausfüllen** – AcroForm-Felder (Textfelder, Checkboxen, Radioknöpfe, Auswahllisten) direkt ausfüllen, Werte werden in die Datei geschrieben
- **Zeichnen** – Freihand, Rechteck, Linie, Pfeil, Ellipse mit Farb-, Füll- und Strichstärkewahl
- **Mehrfachauswahl** – mit `Shift+Klick`, dann gemeinsam verschieben, löschen oder duplizieren (`Strg+D`)
- **Bilder & Unterschrift** – PNG/JPEG einfügen, Unterschrift zeichnen und platzieren
- **Seitenoperationen** – drehen, löschen, verschieben, duplizieren, per Drag & Drop sortieren, Leerseite einfügen, Seitenbereich als neue PDF exportieren
- **Dokumente** – mehrere PDFs zusammenführen, neues leeres Dokument anlegen, mehrere Dokumente als Tabs gleichzeitig offen
- **Volltextsuche** – mit Treffernavigation (`Strg + F`) und „Alle Treffer schwärzen“
- **Dokument-Werkzeuge** („Mehr“-Menür) – Optimieren (Dateigröße), Kopf-/Fußzeilen, Seitenzahlen & Bates-Nummerierung, Wasserzeichen, Metadaten ansehen/bearbeiten/entfernen, Lesezeichen (Outline)
- **OCR / Texterkennung** – Scans werden per Tesseract.js direkt im Browser lesbar gemacht: unsichtbare Textebene → durchsuchbar, kopierbar, schwärzbar (Deutsch + Englisch)
- **Messen** (Taste `M`) – Abstand aufziehen, Länge wird live in cm angezeigt und mit Linie + Beschriftung in die PDF gezeichnet
- **Dateianhänge** – in der PDF steckende Dateien ansehen, herunterladen, entfernen oder neue anhängen
- **Text exportieren** – den kompletten Dokumenttext als `.txt` speichern (inkl. OCR-Textebene)
- **Als App installierbar (PWA)** – Blattgold lässt sich als eigenes App-Fenster installieren und funktioniert offline
- **Stempel** – GEPRÜFT, ENTWURF, EINGANG, DUPLIKAT oder eigener Text, klickbar platzieren, danach wie Text frei verschiebbar
- **Autosave & Zuletzt verwendet** – ungespeicherte Änderungen werden alle 4 Sekunden lokal (IndexedDB) gesichert und lassen sich über die Startseite wiederherstellen
- **Undo/Redo** – über alle Bearbeitungsschritte, inklusive Seitenoperationen (`Strg + Z` / `Strg + Y`)
- **Große Dokumente** – Seiten und Thumbnails werden erst beim Scrollen gerendert (Lazy Loading)
- **KI-Assistent (optional)** – mit dem Dokument chatten & zusammenfassen lassen via [Mistral AI](https://mistral.ai)
- **Keine Cloud-Anbindung** – alles verarbeitet der Browser lokal
- **MCP-Server für KI-Agenten** – mit `blattgold-mcp` (Ordner [`mcp/`](mcp/)) können Claude Desktop, Claude Code, Cursor & Co. PDFs direkt bearbeiten: schwärzen, zusammenführen, Kopf-/Fusszeilen, Passwortschutz und mehr — lokal über stdio, ohne Uploads

---

## Changelog

**1.7.0**
- **MCP-Server `blattgold-mcp`** (neuer Ordner `mcp/`): PDF-Bearbeitung aus KI-Agenten heraus — 15 Tools (Text extrahieren & suchen, Zusammenführen, Seiten extrahieren/löschen/drehen, Annotationen, **echtes Schwärzen**, Kopf-/Fusszeilen mit Bates, Wasserzeichen, Metadaten, Lesezeichen, Passwortschutz, Anhänge), lokal über stdio, Originaldatei bleibt unangetastet; inkl. Self-Check (19 Prüfungen) und CI-Job

**1.6.1**
- Bugfix-Runde: Bilder und Unterschriften sitzen jetzt auch bei Zoomstufen ≠ 100 % exakt am Klickpunkt (vorher vermischten Screen- und PDF-Einheiten die Platzierung)
- Performance: Bild-Annotationen werden gecacht statt bei jedem Neuzeichnen neu dekodiert; Autosave schreibt nur noch bei echten Änderungen in den Speicher; Volltextsuche startet bei der aktuellen Seite
- Aufräumen: ausstehende Platzierungen (Bild/Stempel) und aktives Werkzeug werden beim Dokumentwechsel zurückgesetzt

**1.6**
- **OCR (Texterkennung) für Scans**: „Text erkennen (OCR)“ im Dokument-Menü rendert die Seiten und läuft lokal per Tesseract.js im Browser – der erkannte Text wird als unsichtbare Ebene in die PDF geschrieben, danach sind Scans durchsuchbar, kopierbar und schwärzbar. Sprachen: Deutsch + Englisch (Sprachdaten werden einmalig vom CDN geladen), Seitenbereich wählbar, Fortschrittsbalken, Abbrechen jederzeit möglich
- **Stempel-Tool**: GEPRÜFT / ENTWURF / EINGANG / DUPLIKAT oder eigener Text, mit Farbe, Größe und Winkel (diagonal/horizontal) – im Modal konfigurieren, per Klick auf der Seite platzieren, danach wie ein Text-Annotation verschiebbar und löschbar
- **Bates-Nummerierung**: neuer Platzhalter `{bates}` in Kopf-/Fußzeilen, mit Präfix und Startwert (z. B. `E2E-` + Start 7 → `E2E-000007`, seitenweise aufsteigend)
- **Optimieren unterstützt jetzt alle Bildformate**: auch PNG/Flate-komprimierte Bilder werden dekodiert (inkl. PNG-Predictor) und als JPEG neu komprimiert, wenn das kleiner ist
- **Als App installierbar (PWA)**: Web-App-Manifest, App-Icons und Service Worker – Blattgold lässt sich über den „App“-Button (bzw. das Installationssymbol im Browser) als eigenständige App installieren und startet danach auch offline. PDFs werden weiterhin nie gespeichert
- **Messwerkzeug** (Taste `M`): Abstand aufziehen — die Länge wird während des Ziehens live in cm angezeigt und als Linie mit Punkten und cm-Beschriftung in die PDF gezeichnet (skaliert mit, verschiebbar wie jede Annotation)
- **Dateianhänge**: im „Mehr“-Menü Anhänge der PDF ansehen und herunterladen, entfernen oder eigene Dateien anhängen (multipartäre PDFs nach ISO 32000)
- **Text exportieren**: kompletter Dokumenttext (alle Seiten) als `.txt` herunterladen — praktisch auch für frisch per OCR erkennete Scans

**1.5**
- **Dokument-Werkzeuge-Menür** („Mehr“ in der Topbar) mit fünf neuen Werkzeugen:
  - **Optimieren**: JPEG-Bilder werden neu komprimiert und optional verkleinert (Qualität, max. Pixelgröße, Metadaten entfernen) – Dateigröße vor dem Speichern direkt sichtbar
  - **Kopf-/Fußzeile & Seitenzahlen**: sechs Positionen (links/Mitte/rechts × Kopf/Fuß) mit Platzhaltern `{seite}`, `{seiten}`, `{datum}`, `{dateiname}`, für alle/ungerade/gerade Seiten
  - **Wasserzeichen**: Text mit Größe, Farbe, Deckkraft, Winkel (diagonal/horizontal/senkrecht) und Seitenbereich
  - **Metadaten**: Titel, Autor, Betreff, Stichwörter ansehen und ändern – oder mit einem Klick vollständig entfernen (inkl. XMP)
  - **Lesezeichen**: Lesezeichen pro Seite anlegen, umbenennen, löschen; werden beim Speichern als PDF-Outline in die Datei geschrieben (und beim Öffnen gelesen)
- **Tabs für mehrere Dokumente**: mehrere PDFs gleichzeitig offen, Zustand (Annotationen, Formularwerte, Lesezeichen) bleibt beim Wechseln erhalten
- **Autosave + „Zuletzt verwendet“**: ungespeicherte Änderungen gehen alle 4 s lokal in IndexedDB; auf der Startseite wieder öffnen oder entfernen (max. 8 Dokumente)
- **Suche-basiertes Schwärzen**: bei der Volltextsuche alle Treffer mit einem Klick zum echten Schwärzen markieren
- Robustheit: original pdf-lib wird gegen Laufzeit-Tausch (Passwort-Export) eingefroren; Schwärzen entfernt jetzt auch Zeilen, die ein Schwärz-Rechteck nur teilweise schneiden

**1.4**
- **Formularfelder (AcroForm)**: Textfelder, Checkboxen, Radioknöpfe und Auswahllisten werden angezeigt und können direkt ausgefüllt werden; Werte werden beim Speichern in die PDF geschrieben (inkl. neuer Appearance-Streams)
- Scroll-Performance: rAF-gedrosselte Seitenbestimmung, GPU-Canvas-Rendering, `content-visibility` für Seitenelemente
- „Weitere Tools“-Link in der Topbar

**1.3**
- **Echtes Schwärzen** (Taste `R`): Text wird beim Speichern wirklich aus dem Content-Stream entfernt (inkl. Erkennung gedrehter Texte über die CTM)
- **Passwortschutz-Export** über @cantoo/pdf-lib (Drucken erlaubt, Kopieren/Ändern gesperrt)
- Werkzeuge: Füllfarbe für Formen, Strichstärke-Regler, Mehrfachauswahl mit `Shift+Klick`

**1.2**
- **Undo/Redo für Seitenoperationen** (bis zu 10 Schritte, mit Annotations-History verzahnt)
- **Lazy-Rendering**: nur sichtbare Seiten werden gerendert (auch Thumbnails) – große Dokumente öffnen und scrollen flüssig
- Rotationsbewusste Texterkennung: gedrehte Seiten und schräg stehende Texte, Spaltenlayout

**1.1**
- Text-Ersetzung ohne sichtbaren Kasten: Font, Größe, Winkel und Farbe des Originaltexts werden übernommen, selbstkalibrierende Fett-Erkennung
- Helles, neutrales Design (Redesign)

**1.0**
- Erste Version: Viewer, Text, Textmarker, Abdeckung, Zeichnen, Bilder, Unterschrift, Seitenoperationen, Suche, Merge

---

## Verwendung

1. [blattgold.netlify.app](https://blattgold.netlify.app) öffnen (oder PDF per Drag & Drop auf die Seite ziehen)
2. Bearbeiten – jedes Werkzeug hat einen Tooltip, Hilfe-Panel über das `?`-Icon
3. **Speichern** klicken → die bearbeitete PDF wird heruntergeladen

### Mistral AI aktivieren (optional)

1. Kostenlos einen API-Schlüssel auf [console.mistral.ai](https://console.mistral.ai) erstellen (Free-Tier „La Plateforme“)
2. Im Editor oben rechts auf **KI-Assistent** klicken, Schlüssel einfügen – er wird nur im `localStorage` deines Browsers gespeichert
3. Fragen zum Dokument stellen oder „Zusammenfassen“ klicken – Anfragen gehen direkt an die EU-Server von Mistral AI (Frankreich), ohne Zwischenserver

Ohne Schlüssel funktionieren alle Bearbeitungsfunktionen vollständig.

---

## Lokal starten

Einfach `index.html` im Browser öffnen oder einen beliebigen Webserver starten:

```bash
python3 -m http.server 8080
# → http://localhost:8080
```

### Als App installieren

Blattgold ist eine PWA: In Chrome/Edge auf den **App**-Button oben rechts klicken (oder das Installationssymbol in der Adressleiste) — danach öffnet Blattgold als eigenes Fenster ohne Browser-Leiste und funktioniert auch offline. Die Installation ist optional; im Browser läuft alles wie gewohnt.

### Tests (E2E)

Die E2E-Suite treibt die App in Headless-Chromium und prüft u. a. Schwärzen, Formulare, Passwortschutz, Multi-Select, Seiten-Undo und Lazy-Rendering. Sie läuft bei jedem Push auch in GitHub Actions (`.github/workflows/ci.yml`).

```bash
npm install
npm test
```

### MCP-Server (KI-Agenten)

Im Ordner [`mcp/`](mcp/) liegt **blattgold-mcp**: ein MCP-Server (Model Context Protocol), mit dem KI-Agenten wie Claude Desktop, Claude Code oder Cursor PDF-Dateien direkt bearbeiten können — 15 Tools, inklusive echtem Schwärzen, Bates-Nummerierung und Passwortschutz. Der Server läuft lokal über stdio; PDFs verlassen den Rechner nicht.

```bash
cd mcp
npm install
npm test        # Self-Check (19 Prüfungen)
```

Einbindung bei Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "blattgold": {
      "command": "node",
      "args": ["/pfad/zu/Blattgold/mcp/server.js"]
    }
  }
}
```

Details, Tool-Liste und Einbindung für weitere Clients: [`mcp/README.md`](mcp/README.md).

---

## Projektstruktur

```
blattgold/
├── index.html            App-Shell: Toolbar, Werkzeuge, Paneele, Modals
├── css/
│   └── style.css         Helles, neutrales Design
├── js/
│   └── app.js            Gesamte Logik: Rendering, Werkzeuge, Speichern
├── tests/
│   └── e2e.mjs           E2E-Suite (Playwright, generiert eigene Test-PDFs)
├── mcp/
│   ├── server.js         blattgold-mcp: MCP-Server für KI-Agenten (15 Tools)
│   ├── ops.js            PDF-Operationen des Servers
│   └── test.mjs          Self-Check (19 Prüfungen über stdio-Client)
├── manifest.webmanifest  PWA-Manifest (App-Installation)
├── sw.js                Service Worker (offline-fähig)
├── assets/
│   ├── readme-banner.png
│   └── icon-192/512.png  App-Icons
├── .github/
│   └── workflows/ci.yml  GitHub Actions: E2E-Tests + MCP-Self-Check bei jedem Push
├── netlify.toml          Hosting-Konfiguration
└── package.json          Test-Abhängigkeiten
```

---

## Tastenkürzel

| Kürzel | Funktion |
|---|---|
| `1`–`9`, `0`, `U`, `R`, `M` | Werkzeug wählen |
| `Esc` | Auswahlwerkzeug / Modal schließen |
| `Strg/Cmd + S` | Speichern |
| `Strg/Cmd + O` | Öffnen |
| `Strg/Cmd + F` | Volltextsuche |
| `Strg/Cmd + Z` / `Strg/Cmd + Y` | Rückgängig / Wiederholen (inkl. Seitenoperationen) |
| `Entf` | Auswahl löschen |
| `Pfeiltasten` | Auswahl verschieben (mit `Shift` in 10er-Schritten) |
| `Strg/Cmd + D` | Auswahl duplizieren |
| `Bild↑` / `Bild↓` | Vorherige / nächste Seite |
| `Enter` / `Shift+Enter` | Text bestätigen / Zeilenumbruch |

---

## Technik

- [pdf.js](https://github.com/mozilla/pdf.js) – Rendering im Viewer
- [pdf-lib](https://github.com/Hopding/pdf-lib) – Bearbeitung & Speichern (Text, Formen, Bilder, Seiten, Schwärzen)
- [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) – nur für den Passwortschutz-Export (lazy nachgeladen)
- [Tesseract.js](https://github.com/naptha/tesseract.js) – OCR für Scans, läuft komplett lokal im Browser (lazy nachgeladen)
- Vanilla JavaScript – kein Framework, keine Build-Pipeline
- Bibliotheken werden per CDN geladen

---

## Datenschutz

- PDFs verlassen dein Gerät **nicht** – die gesamte Verarbeitung erfolgt clientseitig
- Kein Tracking, keine Cookies, keine Server-Logs
- Mistral-Anfragen (nur wenn du die KI nutzt) gehen direkt an die EU-Infrastruktur von Mistral AI (Frankreich), DSGVO-konform; dein API-Schlüssel bleibt im Browser

---

## Browser-Kompatibilität

| Browser | Unterstützt |
|---|---|
| Google Chrome / Chromium (aktuelle Version) | ✅ |
| Microsoft Edge (aktuelle Version) | ✅ |
| Brave | ✅ |
| Firefox (aktuelle Version) | ✅ |
| Safari 16+ | ✅ |

---

## Bekannte Einschränkungen

- Geschützte (passwortverschlüsselte) PDFs können nicht bearbeitet werden.
- Echtes Schwärzen erfasst den Text im Haupt-Content-Stream; Text in eingebetteten Form-XObjects (selten) kann nicht entfernt werden. Zur Sicherheit die geschwärzte Datei stichprobenartig prüfen.
- Bei Seitenoperationen (Seiten löschen/drehen/usw.) wird das Dokument intern neu zusammengebaut – Formularwerte vorher speichern.
- Annotationen auf gedrehten Seiten (90°/270°) werden beim Speichern ggf. versetzt platziert.
- Bei sehr großen PDFs (> 100 MB) kann der Browser-Speicher zum Limit werden.
- OCR erkennt nur Seiten ohne Drehung (90°/270° gedrehte Seiten werden übersprungen); die Erkennungsqualität hängt von der Scanqualität ab. Der OCR-Text liegt unsichtbar (Ûerdeckungsfrei) über dem Scan.

---

## Lizenz

MIT License – frei verwendbar, änderbar und verteilbar.
