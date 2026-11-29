# DESIGN.md — Blattgold

> Jede Seite und jede Änderung liest diese Datei zuerst. Nichts shippt, was ihr widerspricht.

## Konzept

**Ein Satz:** Der Editor ist die Vergolderwerkstatt — dein Dokument liegt als leuchtendes Blatt auf der dunklen Werkbank, Werkzeuge sind gravierte Instrumente, und Speichern heißt: vergolden, mit Siegelstempel.

**Verbotener Standard (was wir NICHT bauen):** Dunkles Slate-Grau, blauer Akzent, system-ui, Emoji-Icons, weiche runde Buttons mit gleichen Schatten und Radien, zentrierter Hero mit Pill-Badge.

**Prinzipien:**
1. Das Dokument ist der Held: Es leuchtet Pergament auf dunkler Werkbank. Alles Chrom stammt aus der Werkstatt (Nussbaum, Leder, Messing, Boleton), nichts aus „Webdesign".
2. Stempelphysik: Was passiert, schlägt zu — rein, Überschwingen, Setzen. Nichts schwebt, nichts pulsiert.
3. Gravur statt Deko: Linien nur, wo die Werkbank Fugen hat. Keine Schatten-Weichzeichnung, kein Glas, kein Glow.

## Signaturmoment

Beim Speichern stampft ein kleiner roter Präge-Stempel „Gespeichert" mit Datum kurz auf (1,5 s) — Funktionsbestätigung im Konzeptstil, nicht Dekoration.

## Farbe (nach Material und Rolle benannt)

| Token | Hex | Rolle | Materialbezug |
|---|---|---|---|
| `--walnuss` | `#241A11` | Arbeitsfläche (Chrom) | geölte Nussbaumwerkbank |
| `--walnuss-dunkel` | `#150F07` | Werkbank-Void hinter dem Blatt | Schattenkante der Bank |
| `--leder` | `#2E2214` | Panels, Werkzeugfächer | Sattelleder der Auflage |
| `--pergament` | `#F0E7D3` | Blatt, Text auf Dunkel | Elfenbeinkarton |
| `--tusche` | `#191308` | Text auf Pergament/Gold | Eisen-Gallus-Tinte |
| `--gold` | `#D9A726` | Marke, aktives Werkzeug, Fokus | Blattgold 23,75 Karat |
| `--gold-dunkel` | `#A67C1A` | Hover auf Goldfeld | angelaufenes Gold |
| `--bole` | `#8E2F1B` | Stempel, Fehler, Zerstörerisches | Armenischer Boleton |

Kontrast: Pergament auf Walnuss ≈ 11:1 · Tusche auf Gold ≈ 7:1 · Gold auf Walnuss ≈ 8:1 (UI/large ≥ 3:1). ✓

## Schrift

| Rolle | Face | Warum (Vernakular) | Größen |
|---|---|---|---|
| Marke/Labels | Cinzel 600–700 | gravierte Urkunden- und Zertifikatscaps — die Welt des Vergoldens | 11–20 px, gesperrt, Uppercase |
| Text | Spectral 400–600 | Buchdruck, Archivdokument | 14–15 px, line-height 1.5 |
| Daten | Spectral + `tabular-nums` | Seitenzahlen, Zoom | 11–12 px |

## Form & Oberfläche

- Radius: 2 px (gravurplattenscharf), niemals `rounded-xl`.
- Kanten: 1 px Fugen in `#3A2C1B` nur zwischen Werkbankzonen; Primär-Buttons mit eingravierter Doppellinie (`inset`-Schatten).
- Material: matte Flächen; Tinte bekommt Tintenverlauf via SVG `feTurbulence`+`feDisplacementMap`; keine Rausch-Overlays.
- Licht: eine Quelle über der Bank — das Blatt leuchtet, der Raum fällt ins Dunkle.

## Layout

- Werkbankzonen: Kopfleiste (Marken + Akten), Werkzeugfach (schwebend über der Bank), Werkbank (Viewer, Void), Fachleiste links (Seiten als Blattstapel).
- Spannungen: Das schwebende Werkzeugfach bricht die Kopfleistenlinie; Seitenzahlen sitzen dezent auf dem Blatt.
- Rhythmus: eng im Fach, weit um das Blatt.

## Bewegung

- Charakter: Stempel (rein mit Überschwingen, Setzen), Papier (gleitet mit Reibung, kippt zum Cursor).
- Einsätze: 1) VERGOLDET-Stempel beim Speichern. 2) Blattgold-Stapel im Leerezustand kippt zum Cursor. 3) Aktiv-Werkzeug füllt sich mit Gold (120 ms).
- `prefers-reduced-motion`: alle Animationen/Übergänge auf .01 ms.

## Textstimme

Nüchtern und Standard: Die Bedienung braucht keine Erklärung. Funktionsnamen sind die üblichen Begriffe (Öffnen, Speichern, Neu, Zusammenführen, Text, Zeichnen, Markieren, Abdecken). Konzept-Sprache nur als Beiklang („Alles bleibt in deinem Browser").
Nie: endlich, nahtlos, revolutionär, „Jetzt starten", Werkstatt-Metaphern als Funktionsnamen.

## Ausnahmen (bewusste „Tells")

| Entscheidung | Warum das Konzept es braucht |
|---|---|
| Uppercase-Gespeerte Labels (Cinzel) | Die Werkstatt beschriftet Fächer und Werkzeuge eingraviert — nur dieses eine Labelsystem, mit Funktion |
| Metallischer Gold-Sheen (ein Gradient auf `.leaf-gold`) | Kein Deko-Gradient, sondern Material: Blattgold bricht Licht — das Blatt IST das Produkt |
| Zentrierter Leerzustand (Dropzone) | Werkbank-Konvention, kein Marketing-Hero: ein Button, kein Badge, kein Logo-Row |
