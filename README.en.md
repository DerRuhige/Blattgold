# Blattgold – PDF Editor

**English** · [Deutsch](README.md)

![Blattgold – edit PDFs directly in your browser](assets/readme-banner.png)

**▶ Live: [blattgold.netlify.app](https://blattgold.netlify.app)**

A privacy-friendly PDF editor in the style of Adobe Acrobat – Made in Europe with Mistral AI. Runs **entirely locally in your browser**: your PDFs are never uploaded. No server, no database, no cookies.

---

## Features

- **Edit text** – click existing text to adopt and rework it (position, angle, size, font, and color are preserved), insert new multi-line text
- **True redaction** (key `R`) – the text is really removed from the file's content stream on save, not just covered up
- **Password protection** – save the PDF encrypted with a password ("Schutz" button)
- **Fill in forms** – AcroForm fields (text fields, checkboxes, radio buttons, dropdowns) can be filled directly; values are written into the file
- **Drawing** – freehand, rectangle, line, arrow, ellipse with color, fill, and stroke width
- **Multi-select** – via `Shift+Click`, then move, delete, or duplicate together (`Ctrl+D`)
- **Images & signature** – insert PNG/JPEG, draw and place a signature
- **Page operations** – rotate, delete, move, duplicate, drag & drop reordering, insert blank page, export a page range as a new PDF
- **Documents** – merge multiple PDFs, create a new blank document, keep several documents open as tabs
- **Full-text search** – with match navigation (`Ctrl + F`) and "redact all matches"
- **Document tools** ("More" menu) – optimize (file size), headers/footers, page numbers & Bates numbering, watermarks, view/edit/remove metadata, bookmarks (outline)
- **OCR (text recognition)** – scanned PDFs become readable via Tesseract.js, entirely in your browser: invisible text layer → searchable, copyable, redactable (German + English)
- **Measure** (key `M`) – drag a distance, the length is shown live in cm and drawn into the PDF as a line with a label
- **Attachments** – view, download, or remove files embedded in the PDF, or attach new ones
- **Text export** – save the full document text as `.txt` (including the OCR layer)
- **Installable app (PWA)** – install Blattgold as its own app window; works offline
- **Stamps** – APPROVED-style presets or custom text, placed by clicking, freely movable afterwards like any text
- **Autosave & recents** – unsaved changes are backed up locally (IndexedDB) every 4 seconds and can be restored from the start page
- **Undo/redo** – across all editing steps, including page operations (`Ctrl + Z` / `Ctrl + Y`)
- **Large documents** – pages and thumbnails are rendered only while scrolling (lazy loading)
- **AI assistant (optional)** – chat with the document & summarize it via [Mistral AI](https://mistral.ai)
- **No cloud connection** – everything is processed locally in your browser
- **MCP server for AI agents** – with `blattgold-mcp` (folder [`mcp/`](mcp/)), Claude Desktop, Claude Code, Cursor & co. can edit PDFs directly: redact, merge, headers/footers, password protection and more — locally via stdio, no uploads

---

## Changelog

**1.7.0**
- **MCP server `blattgold-mcp`** (new folder `mcp/`): PDF editing from within AI agents — 15 tools (extract & search text, merge, extract/delete/rotate pages, annotations, **true redaction**, headers/footers with Bates numbering, watermark, metadata, bookmarks, password protection, attachments), running locally over stdio, the original file is never modified; includes a self-check (19 checks) and a CI job

**1.6.1**
- Bugfix round: images and signatures now land exactly at the click point at any zoom level (previously screen px and PDF units were mixed up)
- Performance: image annotations are cached instead of re-decoded on every redraw; autosave only writes on real changes; full-text search starts at the current page
- Cleanup: pending placements (image/stamp) and the active tool are reset when switching documents

**1.6**
- **OCR (text recognition) for scans**: "Recognize text (OCR)" in the document menu renders the pages and runs locally via Tesseract.js in your browser – the recognized text is written into the PDF as an invisible layer, making scans searchable, copyable, and redactable. Languages: German + English (language data is fetched once from the CDN), selectable page range, progress bar, can be cancelled at any time
- **Stamp tool**: presets (CHECKED / DRAFT / RECEIVED / DUPLICATE equivalents) or custom text, with color, size, and angle (diagonal/horizontal) – configure in the dialog, place with a click, then move or delete like any text annotation
- **Bates numbering**: new `{bates}` placeholder for headers/footers, with prefix and start value (e.g. `E2E-` + start 7 → `E2E-000007`, incrementing per page)
- **Optimize now handles all image formats**: PNG/Flate-compressed images are decoded too (including PNG predictors) and recompressed as JPEG when that is smaller
- **Installable app (PWA)**: web app manifest, app icons, and service worker – install Blattgold via the "App" button (or the browser's install icon) as a standalone app that also works offline. PDFs are still never stored
- **Measure tool** (key `M`): drag a distance — the length is shown live in cm while dragging and written into the PDF as a line with endpoints and a cm label (moves with the annotation like any other)
- **Attachments**: in the "More" menu, view and download embedded attachments, remove them, or attach your own files (per ISO 32000 embedded file streams)
- **Text export**: download the complete document text (all pages) as `.txt` — also handy for freshly OCR-recognized scans

**1.5**
- **Document tools menu** ("More" in the top bar) with five new tools:
  - **Optimize**: JPEG images are recompressed and optionally downscaled (quality, max. pixel size, metadata removal) – file size shown before saving
  - **Headers/footers & page numbers**: six positions (left/center/right × header/footer) with placeholders `{seite}`, `{seiten}`, `{datum}`, `{dateiname}`, for all/odd/even pages
  - **Watermark**: text with size, color, opacity, angle (diagonal/horizontal/vertical) and page range
  - **Metadata**: view and edit title, author, subject, keywords – or remove everything with one click (including XMP)
  - **Bookmarks**: add bookmarks per page, rename, delete; written as a PDF outline into the file on save (and read when opening)
- **Tabs for multiple documents**: keep several PDFs open at once; state (annotations, form values, bookmarks) survives switching
- **Autosave + "Recents"**: unsaved changes are stored locally in IndexedDB every 4 s; restore or remove them from the start page (max. 8 documents)
- **Search-based redaction**: mark all full-text search matches for true redaction with one click
- Robustness: the original pdf-lib is frozen against runtime swapping (password export); redaction now also removes lines that a redaction rectangle only partially intersects

**1.4**
- **Form fields (AcroForm)**: text fields, checkboxes, radio buttons, and dropdowns are displayed and can be filled directly; values are written into the PDF on save (including fresh appearance streams)
- Scrolling performance: rAF-throttled page detection, GPU canvas rendering, `content-visibility` for page elements
- "More tools" link in the top bar

**1.3**
- **True redaction** (key `R`): text is really removed from the content stream on save (including rotated text detected via the CTM)
- **Password-protected export** via @cantoo/pdf-lib (printing allowed, copying/modification blocked)
- Tools: fill color for shapes, stroke-width slider, multi-select via `Shift+Click`

**1.2**
- **Undo/redo for page operations** (up to 10 steps, interwoven with the annotation history)
- **Lazy rendering**: only visible pages are rendered (thumbnails too) – large documents open and scroll smoothly
- Rotation-aware text detection: rotated pages and tilted text, column layouts

**1.1**
- Text replacement without a visible box: font, size, angle, and color of the original text are adopted, self-calibrating bold detection
- Light, neutral design (redesign)

**1.0**
- First version: viewer, text, highlighter, whiteout, drawing, images, signature, page operations, search, merge

---

## Usage

1. Open [blattgold.netlify.app](https://blattgold.netlify.app) (or drop a PDF onto the page)
2. Edit – every tool has a tooltip; help panel via the `?` icon
3. Click **Save** → the edited PDF is downloaded

### Enabling Mistral AI (optional)

1. Create a free API key at [console.mistral.ai](https://console.mistral.ai) (free tier "La Plateforme")
2. Click **KI-Assistent** in the top right of the editor and paste the key – it is stored only in your browser's `localStorage`
3. Ask questions about the document or click "Zusammenfassen" (summarize) – requests go straight to Mistral AI's EU servers (France), without any intermediary server

Without a key, all editing features work in full.

---

## Running locally

Simply open `index.html` in your browser, or start any web server:

```bash
python3 -m http.server 8080
# → http://localhost:8080
```

### Install as an app

Blattgold is a PWA: in Chrome/Edge, click the **App** button in the top right (or the install icon in the address bar) — Blattgold then opens in its own window without browser UI and also works offline. Installing is optional; everything works as usual in the browser tab.

### Tests (E2E)

The E2E suite drives the app in headless Chromium and checks, among other things, redaction, forms, password protection, multi-select, page undo, and lazy rendering. It also runs on every push via GitHub Actions (`.github/workflows/ci.yml`).

```bash
npm install
npm test
```

### MCP server (AI agents)

The folder [`mcp/`](mcp/) contains **blattgold-mcp**: an MCP server (Model Context Protocol) that lets AI agents such as Claude Desktop, Claude Code, or Cursor edit PDF files directly — 15 tools, including true redaction, Bates numbering, and password protection. The server runs locally over stdio; your PDFs never leave the machine.

```bash
cd mcp
npm install
npm test        # self-check (19 checks)
```

Wiring it up in Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "blattgold": {
      "command": "node",
      "args": ["/path/to/Blattgold/mcp/server.js"]
    }
  }
}
```

Details, the tool list, and setup for other clients: [`mcp/README.md`](mcp/README.md).

---

## Project structure

```
blattgold/
├── index.html            App shell: toolbar, tools, panels, modals
├── css/
│   └── style.css         Light, neutral design
├── js/
│   └── app.js            All logic: rendering, tools, saving
├── tests/
│   └── e2e.mjs           E2E suite (Playwright, generates its own test PDFs)
├── mcp/
│   ├── server.js         blattgold-mcp: MCP server for AI agents (15 tools)
│   ├── ops.js            PDF operations of the server
│   └── test.mjs          Self-check (19 checks via stdio client)
├── manifest.webmanifest  PWA manifest (app installation)
├── sw.js                Service worker (offline support)
├── assets/
│   ├── readme-banner.png
│   └── icon-192/512.png  App icons
├── .github/
│   └── workflows/ci.yml  GitHub Actions: E2E tests + MCP self-check on every push
├── netlify.toml          Hosting configuration
└── package.json          Test dependencies
```

---

## Keyboard shortcuts

| Shortcut | Function |
|---|---|
| `1`–`9`, `0`, `U`, `R`, `M` | Select tool |
| `Esc` | Select tool / close modal |
| `Ctrl/Cmd + S` | Save |
| `Ctrl/Cmd + O` | Open |
| `Ctrl/Cmd + F` | Full-text search |
| `Ctrl/Cmd + Z` / `Ctrl/Cmd + Y` | Undo / redo (including page operations) |
| `Del` | Delete selection |
| `Arrow keys` | Move selection (with `Shift` in steps of 10) |
| `Ctrl/Cmd + D` | Duplicate selection |
| `PageUp` / `PageDown` | Previous / next page |
| `Enter` / `Shift+Enter` | Confirm text / line break |

---

## Technology

- [pdf.js](https://github.com/mozilla/pdf.js) – rendering in the viewer
- [pdf-lib](https://github.com/Hopding/pdf-lib) – editing & saving (text, shapes, images, pages, redaction)
- [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) – only for the password-protected export (loaded lazily)
- [Tesseract.js](https://github.com/naptha/tesseract.js) – OCR for scans, runs entirely locally in the browser (loaded lazily)
- Vanilla JavaScript – no framework, no build pipeline
- Libraries are loaded via CDN

---

## Privacy

- PDFs never leave your device – all processing happens client-side
- No tracking, no cookies, no server logs
- Mistral requests (only if you use the AI) go directly to Mistral AI's EU infrastructure (France), GDPR-compliant; your API key stays in your browser

---

## Browser compatibility

| Browser | Supported |
|---|---|
| Google Chrome / Chromium (current) | ✅ |
| Microsoft Edge (current) | ✅ |
| Brave | ✅ |
| Firefox (current) | ✅ |
| Safari 16+ | ✅ |

---

## Known limitations

- Protected (password-encrypted) PDFs cannot be edited.
- True redaction covers text in the main content stream; text embedded in form XObjects (rare) cannot be removed. As a precaution, spot-check the redacted file.
- With page operations (delete/rotate pages etc.) the document is rebuilt internally – save form values first.
- Annotations on rotated pages (90°/270°) may be placed with an offset when saving.
- With very large PDFs (> 100 MB), browser memory may become the limiting factor.
- OCR only recognizes pages without rotation (90°/270° rotated pages are skipped); recognition quality depends on scan quality. The OCR text sits invisibly on top of the scan.

---

## License

MIT License – free to use, modify, and distribute.
