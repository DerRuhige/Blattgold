# Blattgold

**Ein datenschutzfreundlicher PDF-Editor im Stil von Adobe Acrobat – Made in Europe with Mistral AI.**

Läuft **komplett lokal im Browser**: Deine PDFs werden nie hochgeladen. Kein Server, keine Datenbank, keine Cookies. Die optionalen KI-Funktionen werden von [Mistral AI](https://mistral.ai) (Frankreich) bereitgestellt – dein API-Schlüssel bleibt ausschließlich in deinem Browser gespeichert.

## Features

| Bereich | Funktionen |
|---|---|
| **Ansehen** | Kontinuierlicher Scroll, Zoom (40–300 %, Strg+Mausrad), auf Seitenbreite einpassen, Seiten-Thumbnails, Seitenzahl-Eingabe zum Springen (Bild↑/Bild↓) |
| **Text** | Bestehenden Text durch Klick übernehmen und überarbeiten (Position, Winkel, Größe, Schriftart und Textfarbe bleiben erhalten), neuen Text einfügen (mehrzeilig) |
| **Markieren & Abdecken** | Textmarker, weiße Abdeckung |
| **Echtes Schwärzen** | Werkzeug „Schwärzen“ (Taste R): der Text wird beim Speichern wirklich aus dem Content-Stream der Datei entfernt – nicht nur überdeckt |
| **Passwortschutz** | PDF verschlüsselt mit Passwort speichern („Schutz“-Button) |
| **Formulare ausfüllen** | AcroForm-Formularfelder (Text, Checkbox, Radioknöpfe, Auswahllisten) direkt ausfüllen — Werte werden beim Speichern in die Datei geschrieben |
| **Zeichnen** | Freihand, Rechteck, Linie, Pfeil, Ellipse – mit Farb-, Füll- und Strichstärkewahl, Mehrfachauswahl (Shift+Klick) |
| **Bilder & Unterschrift** | PNG/JPEG einfügen, Unterschrift zeichnen und platzieren |
| **Seiten** | Drehen, löschen, verschieben, duplizieren, Leerseite einfügen, per Drag & Drop sortieren, Seitenbereich als neue PDF exportieren |
| **Dokumente** | Mehrere PDFs zusammenführen, neues leeres Dokument anlegen |
| **Suche** | Volltextsuche mit Treffernavigation (Strg + F) |
| **Wiederholen/Rückgängig** | Undo/Redo über alle Bearbeitungsschritte (Strg + Z / Strg + Y) – inklusive Seitenoperationen |
| **Große Dokumente** | Seiten und Thumbnails werden erst beim Scrollen gerendert (Lazy Loading) |
| **KI (optional)** | Mit dem Dokument chatten & zusammenfassen lassen – via Mistral AI |

Tastenkürzel: `1–9`, `0`, `U`, `R` Werkzeug wählen · `Esc` Auswahlwerkzeug · `Strg/Cmd + S` Speichern · `Strg/Cmd + O` Öffnen · `Strg/Cmd + F` Suchen · `Strg/Cmd + Z` Rückgängig · `Strg/Cmd + Y` Wiederholen · `Entf` Auswahl löschen · `Pfeiltasten` Auswahl verschieben (mit `Shift` in 10er-Schritten) · `Strg/Cmd + D` Auswahl duplizieren · `Bild↑/Bild↓` vorherige/nächste Seite · `Enter` Text bestätigen · `Shift+Enter` Zeilenumbruch im Textfeld.

## Lokal starten

Einfach `index.html` im Browser öffnen oder einen beliebigen Webserver starten:

```bash
python3 -m http.server 8080
# → http://localhost:8080
```

## Mistral AI aktivieren (optional)

1. Kostenlos einen API-Schlüssel auf [console.mistral.ai](https://console.mistral.ai) erstellen (Free-Tier „La Plateforme“).
2. Im Editor oben rechts auf **KI-Assistent** klicken, Schlüssel einfügen – er wird nur im `localStorage` deines Browsers gespeichert.
3. Fragen zum Dokument stellen oder „Zusammenfassen“ klicken. Anfragen gehen direkt vom Browser an `api.mistral.ai` (EU-Server in Frankreich) – ohne Zwischenserver.

Ohne Schlüssel funktionieren alle Bearbeitungsfunktionen vollständig.

## Technik

- [pdf.js](https://github.com/mozilla/pdf.js) – Rendering im Viewer
- [pdf-lib](https://github.com/Hopding/pdf-lib) – Bearbeitung & Speichern (Text, Linien, Rechtecke, Bilder, Seitenoperationen)
- Vanilla JavaScript – kein Framework, keine Build-Pipeline
- Bibliotheken werden per CDN geladen

## Datenschutz

- PDFs verlassen dein Gerät **nicht** – gesamte Verarbeitung erfolgt clientseitig.
- Kein Tracking, keine Cookies, keine Server-Logs.
- Mistral-Anfragen (nur wenn du die KI nutzt) gehen direkt an die EU-Infrastruktur von Mistral AI (Frankreich), DSGVO-konform.

## Bekannte Einschränkungen

- Geschützte (passwortverschlüsselte) PDFs können nicht bearbeitet werden.
- Echtes Schwärzen erfasst den Text im Haupt-Content-Stream; Text in eingebetteten Formular-XObjects (selten) kann nicht entfernt werden. Zur Sicherheit die geschwärzte Datei stichprobenartig prüfen.
- Annotationen auf gedrehten Seiten (90°/270°) werden beim Speichern ggf. versetzt platziert.
- Bei sehr großen PDFs (> 100 MB) kann der Browser-Speicher zum Limit werden.
