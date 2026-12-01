# Design — Blattgold

Blattgold ist in erster Linie ein Werkzeug. Das Design ist bewusst schlicht und tritt hinter die Inhalte zurück.

## Grundsätze

- **Neutral:** Weiße Flächen, helle Grautöne, dezente Trennlinien. Die PDF-Seite ist das farbigste Element im Raum.
- **Ein Akzent:** Blau `#2563EB` für aktive Werkzeuge, Primär-Buttons, Auswahl und Fokus. Rot `#DC2626` nur für destruktive Aktionen.
- **Systemschrift:** `-apple-system, "Segoe UI", Roboto, Arial` — kein Webfont, normale Schreibweise, keine gesperrten Versalien.
- **Standardbegriffe:** „Öffnen", „Speichern", „Seiten", „Hilfe" — keine Fachsprache, keine Metaphern.
- **Zurückhaltende Bestätigung:** Nach dem Speichern erscheint unten rechts ein unauffälliger „Gespeichert"-Chip (ohne Effekte).

## Tokens

| Token | Wert | Verwendung |
|---|---|---|
| `--bg` | `#F3F4F6` | App-Hintergrund |
| `--surface` | `#FFFFFF` | Karten, Leisten, Sidebar |
| `--surface-2` | `#F9FAFB` | Hover |
| `--border` | `#E2E5EA` | Trennlinien |
| `--border-strong` | `#C9CDD4` | Eingaben, Buttons |
| `--text` | `#1F2328` | Text |
| `--text-dim` | `#6B7280` | Sekundärtext |
| `--accent` | `#2563EB` | Aktiv, Primär, Fokus |
| `--danger` | `#DC2626` | Löschen |
| `--radius` | `6px` | Ecken |
| `--ctrl-h` / `--ctrl-h-sm` | `32px` / `28px` | Höhe von Knöpfen und Eingaben |

## Aufbau

- **Kopfleiste:** Marke, Dateiname mit Speicherstatus (grün „Unverändert/Gespeichert“, bernstein „Ungespeichert“), rechts die Datei-Aktionen. Unter 1280 px schrumpfen sekundäre Knöpfe auf Icons (mit Tooltip).
- **Werkzeugleiste:** eigene Zeile über dem Dokument — Werkzeuge links, kontextabhängige Optionen (Farbe, Größe, Füllung, Strichstärke erscheinen nur beim passenden Werkzeug), rechts Seitennavigation, Zoom und Suche. Bricht auf mittleren Breiten um, scrollt auf dem Handy horizontal.
- **Ohne Dokument** sind dokumentabhängige Bedienelemente deaktiviert statt wirkungslos.
- **Unter 820 px** wird die Seitenleiste zur ausklappbaren Schublade (Knopf links in der Kopfleiste).

Keine Emojis als Icons; alle Icons sind stroke-basierte Inline-SVGs mit `currentColor`. Bewegung minimal, `prefers-reduced-motion` wird respektiert.
