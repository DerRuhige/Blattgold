# blattgold-mcp — Blattgold als MCP-Server

Mit dem MCP-Server (Model Context Protocol) können **KI-Agenten direkt auf PDF-Dateien arbeiten** — z. B. Claude Desktop, Claude Code, Cursor oder jeder andere MCP-fähige Client. Der Server läuft lokal über **stdio**: Deine PDFs verlassen den Rechner nicht, es gibt keine Uploads, keine Server, keine Cookies — genauso wie in der Blattgold-Web-App.

## Funktionsumfang (15 Tools)

| Tool | Funktion |
|---|---|
| `blattgold_info` | Seitenzahl, Verschlüsselung, Metadaten lesen |
| `blattgold_extract_text` | Text extrahieren (1-basierte Seiten, optional Bereich) |
| `blattgold_search` | Volltextsuche mit Trefferzahl pro Seite |
| `blattgold_merge` | Mehrere PDFs zusammenführen (Reihenfolge wie übergeben) |
| `blattgold_extract_pages` | Seiten extrahieren (Reihenfolge frei wählbar) |
| `blattgold_delete_pages` | Seiten löschen |
| `blattgold_rotate` | Seiten drehen (90/180/270°) |
| `blattgold_annotate` | Text, Rechtecke, Ellipsen, Markierungen, Linien, Pfeile zeichnen |
| `blattgold_redact` | **Echtes Schwärzen** — Text wird aus dem Content-Stream entfernt, nicht nur überdeckt |
| `blattgold_header_footer` | Kopf-/Fusszeilen mit Platzhaltern `{seite} {seiten} {datum} {dateiname} {bates}` + Bates-Nummerierung |
| `blattgold_watermark` | Text-Wasserzeichen (Winkel, Deckkraft, Farbe, Gerade/Ungerade) |
| `blattgold_metadata` | Titel/Autor/Thema/Keywords lesen, setzen oder entfernen |
| `blattgold_bookmarks` | Lesezeichen (PDF-Outline) setzen |
| `blattgold_protect` | Passwortschutz beim Export (benötigt optional `@cantoo/pdf-lib`) |
| `blattgold_attachments` | Dateianhänge auflisten und einbetten |

Konventionen: Seitenzahlen sind **1-basiert**, Koordinaten in **PDF-Punkten** (Ursprung unten links). Das Original wird nie überschrieben — jedes Tool schreibt standardmäßig eine neue Datei (`<name>-<suffix>.pdf`); mit `overwrite: true` wird die Zieldatei ersetzt.

## Installation

Node.js ≥ 20 erforderlich.

```bash
cd Blattgold/mcp
npm install
```

### Claude Desktop / generische mcpServers-Konfiguration

In der Konfigurationsdatei des Clients (bei Claude Desktop: *Einstellungen → Entwickler → Konfiguration bearbeiten*) eintragen — Pfad anpassen:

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

Nach dem Neustand des Clients stehen die `blattgold_*`-Tools zur Verfügung. Ein typischer Prompt: *„Schwärze in bericht.pdf alle Vorkommen von 'GEHEIM' und speichere als bericht-final.pdf"* — der Agent sucht mit `blattgold_search`, schwärzt mit `blattgold_redact` und legt das Ergebnis als neue Datei ab.

### Claude Code / Cursor / andere CLIs

```bash
claude mcp add blattgold -- node /pfad/zu/Blattgold/mcp/server.js
```

### Via npx (nach npm-Publish)

```bash
npx blattgold-mcp
```

## Selbst prüfen

Der Server bringt einen Self-Check mit, der ihn wie ein echter Client über stdio startet und alle 15 Tools gegen eine generierte Test-PDF aufruft:

```bash
cd Blattgold/mcp
npm test
```

## Datenschutz

- **Lokal:** Der Server liest und schreibt Dateien nur im Dateisystem des Rechners. Kein Netzwerk-Traffic, keine Telemetrie.
- **Original bleibt unangetastet:** Jedes Bearbeitungs-Tool erzeugt eine neue Datei; Überschreiben nur mit explizitem `overwrite: true`.
- **Echtes Schwärzen:** Geschwärzter Text wird wirklich aus der Datei entfernt (Content-Stream-Scrub), nicht nur mit einer schwarzen Box überdeckt. Grenze: Text in Form-XObjects wird nicht erfasst — bei sensiblen Dokumenten das Ergebnis stichprobenartig prüfen.
