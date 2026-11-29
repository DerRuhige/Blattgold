# EuroPDF Editor 🇪🇺

**Ein datenschutzfreundlicher PDF-Editor im Stil von Adobe Acrobat – Made in Europe with Mistral AI.**

Läuft **komplett lokal im Browser**: Deine PDFs werden nie hochgeladen. Kein Server, keine Datenbank, keine Cookies. Die optionalen KI-Funktionen werden von [Mistral AI](https://mistral.ai) (Frankreich) bereitgestellt – dein API-Schlüssel bleibt ausschließlich in deinem Browser gespeichert.

## Features

| Bereich | Funktionen |
|---|---|
| **Ansehen** | Kontinuierlicher Scroll, Zoom (40–300 %), Seiten-Thumbnails |
| **Bearbeiten** | ✍️ Text einfügen · ✏️ Freihand zeichnen · 🖍️ Markieren · ⬜ Schwärzen/Abdecken · 🖼️ Bilder einfügen · 🖋️ Unterschrift zeichnen & platzieren |
| **Seiten** | Drehen, löschen, nach oben/unten verschieben |
| **Dokumente** | Mehrere PDFs zusammenführen |
| **KI (optional)** | Mit dem Dokument chatten & zusammenfassen lassen – via Mistral AI |

Tastenkürzel: `1–7` Werkzeug wählen · `Esc` Auswahlwerkzeug · `Strg/Cmd + S` Speichern · `Enter` Text bestätigen · `Shift+Enter` Zeilenumbruch im Textfeld.

## Auf Netlify kostenlos hosten

Die Seite ist pure Statik (HTML/CSS/JS) – **kein Build-Step, kein Node-Server**. Kostenloser Netlify-Tarif genügt.

**Variante A – Git (empfohlen):**
1. Dieses Repository auf GitHub mit Netlify verbinden (*Add new site → Import an existing project*).
2. Einstellungen: Build command **leer lassen**, Publish directory `.`, dann *Deploy*.

**Variante B – Drag & Drop:**
1. Repository herunterladen (ZIP) und entpacken.
2. Auf [app.netlify.com/drop](https://app.netlify.com/drop) den Ordner hineinziehen. Fertig.

## Lokal starten

Einfach `index.html` im Browser öffnen oder einen beliebigen Webserver starten:

```bash
python3 -m http.server 8080
# → http://localhost:8080
```

## Mistral AI aktivieren (optional)

1. Kostenlos einen API-Schlüssel auf [console.mistral.ai](https://console.mistral.ai) erstellen (Free-Tier „La Plateforme“).
2. Im Editor auf **🤖 Mistral AI** klicken, Schlüssel einfügen – er wird nur im `localStorage` deines Browsers gespeichert.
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
- Annotationen auf gedrehten Seiten (90°/270°) werden beim Speichern ggf. versetzt platziert.
- Bei sehr großen PDFs (> 100 MB) kann der Browser-Speicher zum Limit werden.
