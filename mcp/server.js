#!/usr/bin/env node
/* Blattgold MCP — PDF-Bearbeitung fuer KI-Agenten (Model Context Protocol).
   Lokaler stdio-Server: Dateien bleiben auf der Platte, es gibt keine Uploads.

   Start:      node mcp/server.js   (oder: npx blattgold-mcp)
   Einbinden:  siehe mcp/README.md */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { dirname, join, resolve, basename } from "path";
import { readFile, writeFile, stat } from "fs/promises";
import { PDFDocument as PDFLibDocument, PDFName, PDFDict, degrees } from "pdf-lib";

import * as ops from "./ops.js";

const VERSION = "1.0.0";
const CHARACTER_LIMIT = 25_000;

/* ---------- Hilfsfunktionen ---------- */

function absPath(p) {
  return resolve(String(p));
}

/* Standard-Ausgabepfad: <name>_blattgold.pdf neben der Eingabedatei */
function defaultOut(input, suffix) {
  const base = basename(input).replace(/\.pdf$/i, "");
  return join(dirname(input), `${base}-${suffix || "bearbeitet"}.pdf`);
}

/* Laedt die Eingabe, fuehrt fn aus, speichert nach out. Gibt Ergebnis-Text + Daten zurueck. */
async function editTool(input, out, overwrite, suffix, fn) {
  const inPath = absPath(input);
  const outPath = out ? absPath(out) : defaultOut(inPath, suffix);
  await ops.assertWritable(outPath, overwrite === true);
  const pdf = await ops.readPdf(inPath);
  const result = await fn(pdf, inPath, outPath);
  const saved = await ops.savePdf(pdf, outPath);
  return { ...result, ...saved };
}

const pagesDesc = "Seitenzahlen sind 1-basiert (Seite 1 = erste Seite). Koordinaten in PDF-Punkt (Ursprung unten links, 72 pt = 1 Zoll).";

/* ---------- Server-Fabrik ---------- */

function createServer() {
  const server = new McpServer({ name: "blattgold-mcp", version: VERSION });

  /* ----- Lesen ----- */

  server.registerTool(
    "blattgold_info",
    {
      title: "PDF-Info",
      description: `Uebersicht einer PDF: Seitenzahl, Dateigroesse, Metadaten (Titel, Autor, ...), Passwortschutz-Status und Formularfelder. Immer zuerst aufrufen, um ein Dokument kennenzulernen.
Beispiel: "Was ist in bericht.pdf enthalten?" -> blattgold_info(input="bericht.pdf")`,
      inputSchema: z.strictObject({ input: z.string().describe("Pfad zur PDF-Datei") }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ input }) => {
      const inPath = absPath(input);
      const pdf = await ops.readPdf(inPath);
      let fields = [];
      try {
        const form = pdf.getForm();
        fields = form.getFields().map((f) => ({ name: f.getName(), type: f.constructor.name.replace(/^PDF/, "") }));
      } catch { /* keine Formularfelder oder verschluesselt */ }
      const data = {
        file: inPath,
        pages: pdf.getPageCount(),
        sizeKB: Math.round((await stat(inPath)).size / 1024),
        encrypted: pdf.isEncrypted,
        metadata: ops.readMetadata(pdf),
        formFields: fields,
      };
      return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data };
    }
  );

  server.registerTool(
    "blattgold_extract_text",
    {
      title: "Text extrahieren",
      description: `Extrahiert den Text der PDF, seitenweise. Bei grossen Dokumenten Seitenbereiche nutzen (from/to) und mehrere Aufrufe hintereinander.
Beispiel: "Lies mir Seite 2 bis 5 vor" -> blattgold_extract_text(input="x.pdf", from=2, to=5)`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        from: z.number().int().min(1).optional().describe("Erste Seite (1-basiert), Standard 1"),
        to: z.number().int().min(1).optional().describe("Letzte Seite, Standard: letzte"),
        password: z.string().optional().describe("Passwort bei verschluesselten PDFs"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ input, from, to, password }) => {
      const pages = await ops.extractText(absPath(input), from || 1, to, password);
      let text = pages.map((p) => `--- Seite ${p.page} ---\n${p.text}`).join("\n\n");
      if (text.length > CHARACTER_LIMIT) {
        text = text.slice(0, CHARACTER_LIMIT) + `\n\n[Abgekappt bei ${CHARACTER_LIMIT} Zeichen. Rufe erneut mit engerem from/to-Bereich auf.]`;
      }
      return { content: [{ type: "text", text }] };
    }
  );

  server.registerTool(
    "blattgold_search",
    {
      title: "Volltextsuche",
      description: `Sucht Text in der PDF und meldet Treffer pro Seite. Nuetzlich vor dem Schwaerzen, um Fundstellen zu lokalisieren.
Beispiel: "Wo kommt 'Geschaeftsgeheimnis' vor?" -> blattgold_search(input="x.pdf", query="Geschaeftsgeheimnis")`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        query: z.string().min(1).describe("Suchtext (Gross-/Kleinschreibung wird ignoriert)"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ input, query }) => {
      const pages = await ops.extractText(absPath(input));
      const needle = query.toLowerCase();
      const matches = pages
        .map((p) => ({ page: p.page, count: p.text.toLowerCase().split(needle).length - 1 }))
        .filter((m) => m.count > 0);
      const total = matches.reduce((a, m) => a + m.count, 0);
      const data = { query, total, matches };
      return {
        content: [{ type: "text", text: total ? `${total} Treffer auf ${matches.length} Seite(n): ${JSON.stringify(matches)}` : "Keine Treffer." }],
        structuredContent: data,
      };
    }
  );

  /* ----- Seiten ----- */

  server.registerTool(
    "blattgold_merge",
    {
      title: "PDFs zusammenfuehren",
      description: `Fuehrt mehrere PDFs in der angegebenen Reihenfolge zu einer Datei zusammen.
Beispiel: "Haenge anhang.pdf an bericht.pdf an" -> blattgold_merge(inputs=["bericht.pdf","anhang.pdf"])`,
      inputSchema: z.strictObject({
        inputs: z.array(z.string()).min(2).describe("Pfade der PDFs in Zielreihenfolge"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <erste Datei>-zusammengefuehrt.pdf im selben Ordner"),
        overwrite: z.boolean().optional().describe("true: vorhandene Zieldatei ueberschreiben"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ inputs, out, overwrite }) => {
      const outPath = out ? absPath(out) : defaultOut(absPath(inputs[0]), "zusammengefuehrt");
      await ops.assertWritable(outPath, overwrite === true);
      const merged = await (await import("pdf-lib")).PDFDocument.create();
      for (const p of inputs) {
        const src = await ops.readPdf(absPath(p));
        const copied = await merged.copyPages(src, src.getPageIndices());
        copied.forEach((page) => merged.addPage(page));
      }
      const saved = await ops.savePdf(merged, outPath);
      return { content: [{ type: "text", text: `${inputs.length} PDFs zusammengefuehrt -> ${saved.out} (${merged.getPageCount()} Seiten, ${Math.round(saved.bytes / 1024)} KB).` }], structuredContent: { out: saved.out, pages: merged.getPageCount() } };
    }
  );

  server.registerTool(
    "blattgold_extract_pages",
    {
      title: "Seiten extrahieren",
      description: `Erstellt eine neue PDF aus ausgewaehlten Seiten (in der angegebenen Reihenfolge).
Beispiel: "Seite 3 und 7 als eigene Datei" -> blattgold_extract_pages(input="x.pdf", pages=[3,7])`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        pages: z.array(z.number().int().min(1)).min(1).describe("Zu extrahierende Seiten (1-basiert), Reihenfolge wird uebernommen"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-seiten.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, pages, out, overwrite }) => {
      const inPath = absPath(input);
      const outPath = out ? absPath(out) : defaultOut(inPath, "seiten");
      await ops.assertWritable(outPath, overwrite === true);
      const pdf = await ops.readPdf(inPath);
      const total = pdf.getPageCount();
      const indices = pages.map((n) => {
        if (n < 1 || n > total) throw new Error(`Seite ${n} existiert nicht (Dokument hat ${total} Seiten). ${pagesDesc}`);
        return n - 1;
      });
      const doc = await PDFLibDocument.create();
      const copied = await doc.copyPages(pdf, indices);
      copied.forEach((page) => doc.addPage(page));
      const saved = await ops.savePdf(doc, outPath);
      return { content: [{ type: "text", text: `${pages.length} Seite(n) extrahiert -> ${saved.out} (${Math.round(saved.bytes / 1024)} KB).` }], structuredContent: { out: saved.out, pages: pages.length } };
    }
  );

  server.registerTool(
    "blattgold_delete_pages",
    {
      title: "Seiten loeschen",
      description: `Loescht die angegebenen Seiten dauerhaft aus der PDF. Die Originaldatei bleibt unberuehrt, das Ergebnis landet unter 'out'.
Beispiel: "Leere Seiten 2 und 5 entfernen" -> blattgold_delete_pages(input="x.pdf", pages=[2,5])`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        pages: z.array(z.number().int().min(1)).min(1).describe("Zu loeschende Seiten (1-basiert)"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-bearbeitet.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async ({ input, pages, out, overwrite }) => {
      const result = await editTool(input, out, overwrite, "bearbeitet", async (pdf) => {
        const total = pdf.getPageCount();
        const doomed = [...new Set(pages)].map((n) => {
          if (n < 1 || n > total) throw new Error(`Seite ${n} existiert nicht (Dokument hat ${total} Seiten). ${pagesDesc}`);
          return n - 1;
        }).sort((a, b) => b - a);
        if (doomed.length >= total) throw new Error("Alle Seiten loeschen ist nicht moeglich. Dokument muss mindestens 1 Seite behalten.");
        for (const idx of doomed) pdf.removePage(idx);
        return { removed: doomed.length };
      });
      return { content: [{ type: "text", text: `${result.removed} Seite(n) geloescht -> ${result.out}.` }], structuredContent: { out: result.out, removed: result.removed } };
    }
  );

  server.registerTool(
    "blattgold_rotate",
    {
      title: "Seiten drehen",
      description: `Dreht Seiten um 90/180/270 Grad im Uhrzeigersinn.
Beispiel: "Quer gescannte Seite 4 gerade richten" -> blattgold_rotate(input="x.pdf", pages=[4], angle=270)`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        pages: z.union([z.literal("all"), z.array(z.number().int().min(1))]).describe('"all" oder Liste von Seiten (1-basiert)'),
        angle: z.union([z.literal(90), z.literal(180), z.literal(270)]).describe("Drehung im Uhrzeigersinn"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-gedreht.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, pages, angle, out, overwrite }) => {
      const result = await editTool(input, out, overwrite, "gedreht", async (pdf) => {
        const total = pdf.getPageCount();
        const targets = pages === "all" ? pdf.getPages() : pages.map((n) => {
          if (n < 1 || n > total) throw new Error(`Seite ${n} existiert nicht (Dokument hat ${total} Seiten). ${pagesDesc}`);
          return pdf.getPage(n - 1);
        });
        for (const page of targets) {
          const current = page.getRotation().angle;
          page.setRotation(degrees((current + angle) % 360));
        }
        return { rotated: targets.length };
      });
      return { content: [{ type: "text", text: `${result.rotated} Seite(n) um ${angle} Grad gedreht -> ${result.out}.` }], structuredContent: { out: result.out, rotated: result.rotated } };
    }
  );

  /* ----- Inhalt ----- */

  const annotationSchema = z.object({
    type: z.enum(["text", "rect", "ellipse", "highlight", "line", "arrow"]).describe("Art der Annotation"),
    page: z.number().int().min(1).describe("Seite (1-basiert)"),
    x: z.number().describe("X-Position in PDF-Punkt (links)"),
    y: z.number().describe("Y-Position in PDF-Punkt (unten; Ursprung ist die linke untere Ecke der Seite)"),
    w: z.number().optional().describe("Breite (rect/ellipse/highlight)"),
    h: z.number().optional().describe("Hoehe (rect/ellipse/highlight)"),
    x2: z.number().optional().describe("Endpunkt X (line/arrow)"),
    y2: z.number().optional().describe("Endpunkt Y (line/arrow)"),
    text: z.string().optional().describe("Textinhalt (type=text); \\n fuer Zeilenumbruch"),
    size: z.number().optional().describe("Schriftgroesse (type=text), Standard 14"),
    bold: z.boolean().optional().describe("Fett (type=text)"),
    family: z.enum(["sans", "serif", "mono"]).optional().describe("Schriftart (type=text)"),
    color: z.string().optional().describe("Farbe als Hex, z. B. \"#2563EB\""),
    fill: z.string().optional().describe("Fuellfarbe als Hex (rect/ellipse)"),
    lineWidth: z.number().optional().describe("Strichstaerke, Standard 2"),
    opacity: z.number().min(0).max(1).optional().describe("Deckkraft (highlight), Standard 0.4"),
  });

  server.registerTool(
    "blattgold_annotate",
    {
      title: "Annotationen zeichnen",
      description: `Zeichnet dauerhafte Annotationen in die PDF: Text, Rechtecke, Ellipsen, Textmarker, Linien und Pfeile. ${pagesDesc}
Beispiel: "Setze 'ENTWURF' in Rot auf Seite 1" -> blattgold_annotate(input="x.pdf", annotations=[{type:"text", page:1, x:60, y:760, text:"ENTWURF", color:"#DC2626", size:24, bold:true}])
Fuer Textmarker ueber bestehendem Text: erst blattgold_search, dann Koordinaten der Fundstelle mit type="highlight" ueberdecken.`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        annotations: z.array(annotationSchema).min(1).describe("Liste von Annotationen"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-annotiert.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, annotations, out, overwrite }) => {
      const result = await editTool(input, out, overwrite, "annotiert", async (pdf) => {
        return { drawn: await ops.drawAnnotations(pdf, annotations) };
      });
      return { content: [{ type: "text", text: `${result.drawn} Annotation(en) gezeichnet -> ${result.out}.` }], structuredContent: { out: result.out, drawn: result.drawn } };
    }
  );

  server.registerTool(
    "blattgold_redact",
    {
      title: "Echtes Schwaerzen",
      description: `Entfernt Text WIRKLICH aus der Datei (Content-Stream-Scrub, wie in Blattgold) und zeichnet schwarze Boxen ueber die Bereiche. Der geschwaerzte Text ist danach nicht mehr extrahierbar — nicht nur verdeckt. ${pagesDesc}
Beispiel: "'Geschaeftsgeheimnis' auf allen Fundstellen schwaerzen" -> 1) blattgold_search 2) blattgold_redact mit einer area pro Fundstelle (x/y aus der Textposition, w/h grosszuegig ueber die Zeile).`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        areas: z.array(z.object({
          page: z.number().int().min(1).describe("Seite (1-basiert)"),
          x: z.number(), y: z.number(),
          w: z.number(), h: z.number(),
        })).min(1).describe("Zu schwaerzende Rechtecke in PDF-Punkt (x/y = unten links, Ursprung unten links der Seite)"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-geschwaerzt.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async ({ input, areas, out, overwrite }) => {
      const result = await editTool(input, out, overwrite, "geschwaerzt", async (pdf) => {
        return ops.redact(pdf, areas);
      });
      return {
        content: [{ type: "text", text: `Echt geschwaerzt: ${result.pagesScrubbed} Content-Stream(s) bereinigt, ${result.boxes} schwarze Box(en) gezeichnet -> ${result.out}. Pruefe das Ergebnis zur Sicherheit mit blattgold_extract_text.` }],
        structuredContent: { out: result.out, pagesScrubbed: result.pagesScrubbed, boxes: result.boxes },
      };
    }
  );

  server.registerTool(
    "blattgold_header_footer",
    {
      title: "Kopf-/Fusszeile",
      description: `Fuegt Kopf- und/oder Fusszeilen ein. Platzhalter: {seite} {seiten} {datum} {dateiname} {bates}. Bates-Nummerierung: bates={prefix, start} erzeugt fortlaufende 6-stellige Nummern (z. B. AKTE-000001).
Beispiel: "Seitenzahlen unten mittig" -> blattgold_header_footer(input="x.pdf", footM="Seite {seite} von {seiten}")`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        headL: z.string().optional().describe("Kopfzeile links"),
        headM: z.string().optional().describe("Kopfzeile mittig"),
        headR: z.string().optional().describe("Kopfzeile rechts"),
        footL: z.string().optional().describe("Fusszeile links"),
        footM: z.string().optional().describe("Fusszeile mittig"),
        footR: z.string().optional().describe("Fusszeile rechts"),
        size: z.number().optional().describe("Schriftgroesse, Standard 10"),
        color: z.string().optional().describe("Farbe als Hex, Standard #6B7280"),
        range: z.enum(["all", "odd", "even"]).optional().describe("Seitenbereich, Standard all"),
        bates: z.object({ prefix: z.string().optional(), start: z.number().int().min(0).optional() }).optional().describe("Bates-Nummerierung: {prefix, start}; Platzhalter {bates} in den Zeilen verwenden"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-kopffusszeile.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, out, overwrite, ...cfg }) => {
      const result = await editTool(input, out, overwrite, "kopffusszeile", async (pdf, inPath) => {
        cfg.fileName = basename(inPath);
        return { drawn: await ops.applyHeaderFooter(pdf, cfg) };
      });
      return { content: [{ type: "text", text: `Kopf-/Fusszeilen eingefuegt (${result.drawn} Textelemente) -> ${result.out}.` }], structuredContent: { out: result.out, drawn: result.drawn } };
    }
  );

  server.registerTool(
    "blattgold_watermark",
    {
      title: "Wasserzeichen",
      description: `Legt ein diagonales oder gerades Text-Wasserzeichen ueber die Seiten.
Beispiel: "Vertraulich-Stempel ueber alles" -> blattgold_watermark(input="x.pdf", text="VERTRAULICH", color="#DC2626", opacity=20, angle=45)`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        text: z.string().min(1).describe("Wasserzeichen-Text"),
        size: z.number().optional().describe("Schriftgroesse, Standard 52"),
        color: z.string().optional().describe("Farbe als Hex, Standard #DC2626"),
        opacity: z.number().min(5).max(100).optional().describe("Deckkraft in Prozent, Standard 20"),
        angle: z.number().optional().describe("Drehwinkel in Grad, Standard 0 (horizontal)"),
        range: z.enum(["all", "odd", "even"]).optional().describe("Seitenbereich, Standard all"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-wasserzeichen.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, out, overwrite, ...cfg }) => {
      const result = await editTool(input, out, overwrite, "wasserzeichen", async (pdf) => {
        return { drawn: await ops.applyWatermark(pdf, cfg) };
      });
      return { content: [{ type: "text", text: `Wasserzeichen auf ${result.drawn} Seite(n) eingefuegt -> ${result.out}.` }], structuredContent: { out: result.out, drawn: result.drawn } };
    }
  );

  /* ----- Dokument-Eigenschaften ----- */

  server.registerTool(
    "blattgold_metadata",
    {
      title: "Metadaten lesen/setzen",
      description: `Zeigt oder aendert Metadaten (Titel, Autor, Thema, Schluesselwoerter). Mit remove=true werden alle persoenlichen Metadaten entfernt.
Beispiel: "Autor auf 'Max Muster' setzen" -> blattgold_metadata(input="x.pdf", set={author:"Max Muster"})`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        set: z.object({
          title: z.string().optional(),
          author: z.string().optional(),
          subject: z.string().optional(),
          keywords: z.union([z.string(), z.array(z.string())]).optional().describe("Komma-getrennt oder Liste"),
        }).optional().describe("Zu setzende Felder (nur angegebene werden geaendert)"),
        remove: z.boolean().optional().describe("true: Titel/Autor/Thema/Schluesselwoerter leeren"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-metadaten.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, set, remove, out, overwrite }) => {
      if (!set && !remove) {
        const pdf = await ops.readPdf(absPath(input));
        const data = ops.readMetadata(pdf);
        return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data };
      }
      const result = await editTool(input, out, overwrite, "metadaten", async (pdf) => {
        if (remove) {
          ops.applyMetadata(pdf, { title: "", author: "", subject: "", keywords: [] });
          try { pdf.catalog.delete(PDFName.of("Metadata")); } catch { /* keine XMP */ }
        } else {
          ops.applyMetadata(pdf, set);
        }
        return { changed: true };
      });
      return { content: [{ type: "text", text: `Metadaten ${remove ? "entfernt" : "gespeichert"} -> ${result.out}.` }], structuredContent: { out: result.out } };
    }
  );

  server.registerTool(
    "blattgold_bookmarks",
    {
      title: "Lesezeichen setzen",
      description: `Ersetzt die Lesezeichen (Outlines) der PDF durch die angegebene Liste. Diese erscheinen in der Lesezeichen-Seitenleiste jedes PDF-Viewers.
Beispiel: blattgold_bookmarks(input="x.pdf", bookmarks=[{title:"Einleitung", page:1},{title:"Ergebnisse", page:5}])`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        bookmarks: z.array(z.object({
          title: z.string().min(1).describe("Titel des Lesezeichens"),
          page: z.number().int().min(1).describe("Zielseite (1-basiert)"),
        })).describe("Lesezeichen-Liste; ersetzt vorhandene"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-lesezeichen.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, bookmarks, out, overwrite }) => {
      const result = await editTool(input, out, overwrite, "lesezeichen", async (pdf) => {
        return { added: await ops.writeBookmarks(pdf, bookmarks) };
      });
      return { content: [{ type: "text", text: `${result.added} Lesezeichen gesetzt -> ${result.out}.` }], structuredContent: { out: result.out, added: result.added } };
    }
  );

  server.registerTool(
    "blattgold_protect",
    {
      title: "Passwortschutz",
      description: `Verschluesselt die PDF mit einem Passwort (AES, wie Blattgold). Ohne Passwort laesst sich die Datei nicht mehr oeffnen. Drucken bleibt erlaubt, Kopieren/Modifizieren wird blockiert.
Beispiel: blattgold_protect(input="x.pdf", password="Sicheres!Passwort")`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        password: z.string().min(4).describe("Passwort (mindestens 4 Zeichen)"),
        out: z.string().optional().describe("Ausgabepfad; Standard: <name>-geschuetzt.pdf"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, password, out, overwrite }) => {
      const inPath = absPath(input);
      const outPath = out ? absPath(out) : defaultOut(inPath, "geschuetzt");
      await ops.assertWritable(outPath, overwrite === true);
      const bytes = await ops.protectPdf(inPath, password);
      await writeFile(outPath, bytes);
      return { content: [{ type: "text", text: `PDF verschluesselt -> ${outPath} (${Math.round(bytes.length / 1024)} KB). Öffnen ist ab jetzt nur mit dem Passwort moeglich.` }], structuredContent: { out: outPath } };
    }
  );

  server.registerTool(
    "blattgold_attachments",
    {
      title: "Anhaenge listen/hinzufuegen",
      description: `Listet die in der PDF eingebetteten Dateianhaenge auf, oder haengt neue Dateien an (replace=true entfernt zuerst alle vorhandenen).
Beispiel: blattgold_attachments(input="x.pdf") zum Auflisten.`,
      inputSchema: z.strictObject({
        input: z.string().describe("Pfad zur PDF-Datei"),
        add: z.array(z.string()).optional().describe("Pfade von Dateien, die als Anhang eingebettet werden"),
        replace: z.boolean().optional().describe("true: vorhandene Anhaenge zuerst entfernen"),
        out: z.string().optional().describe("Ausgabepfad (nur bei add relevant)"),
        overwrite: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ input, add, replace, out, overwrite }) => {
      const inPath = absPath(input);
      if (!add || !add.length) {
        const list = await ops.readAttachments(inPath);
        const text = list.length ? list.map((a) => `- ${a.name} (${Math.round(a.bytes / 1024)} KB)`).join("\n") : "Keine Anhaenge in dieser PDF.";
        return { content: [{ type: "text", text }], structuredContent: { attachments: list } };
      }
      const result = await editTool(inPath, out, overwrite, "anhaenge", async (pdf) => {
        if (replace) {
          try {
            const names = pdf.catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
            if (names) names.delete(PDFName.of("EmbeddedFiles"));
          } catch { /* keine Names-Map */ }
          try { pdf.catalog.delete(PDFName.of("AF")); } catch { /* kein AF */ }
        }
        for (const p of add) {
          const bytes = await readFile(absPath(p));
          await pdf.attach(bytes, basename(p), {
            mimeType: mimeFor(basename(p)),
            creationDate: new Date(),
            modificationDate: new Date(),
          });
        }
        return { added: add.length };
      });
      return { content: [{ type: "text", text: `${result.added} Anhang/Anhaenge hinzugefuegt -> ${result.out}.` }], structuredContent: { out: result.out, added: result.added } };
    }
  );

  return server;
}

function mimeFor(name) {
  const ext = (String(name).split(".").pop() || "").toLowerCase();
  const map = {
    pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv",
    json: "application/json", xml: "application/xml", html: "text/html",
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    zip: "application/zip", mp3: "audio/mpeg", mp4: "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

/* ---------- Start (stdio) ---------- */

serveStdio(createServer);
console.error("blattgold-mcp v" + VERSION + " laeuft auf stdio (Dateien bleiben lokal).");
