/* Blattgold MCP — Self-Check: startet den Server ueber stdio, ruft alle Tools
   wie ein echter Client auf und prueft die Ergebnisse in den erzeugten PDFs.
   Ausfuehren: npm test (im mcp-Ordner). */
import { strict as assert } from "node:assert";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { mkdir, writeFile, rm } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const pdfjs = require("pdfjs-dist/legacy/build/pdf.js");
const { readFile } = await import("fs/promises");

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = join(__dirname, ".tmp");

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log(`OK   ${name}${detail ? " — " + detail : ""}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? " — " + detail : ""}`); }
}

/* ---------- Fixture: 3-seitige PDF mit Text ---------- */
await rm(tmp, { recursive: true, force: true }).catch(() => {});
await mkdir(tmp, { recursive: true });
const doc = await PDFDocument.create();
const helv = await doc.embedFont(StandardFonts.Helvetica);
for (let i = 1; i <= 3; i++) {
  const p = doc.addPage([595, 842]);
  p.drawText(`Seite ${i} KLAIRTEXT GEHEIM`, { x: 60, y: 700, size: 16, font: helv, color: rgb(0.1, 0.1, 0.1) });
  p.drawText(`Normaler Inhalt ${i}`, { x: 60, y: 660, size: 12, font: helv });
}
const fixture = join(tmp, "fixture.pdf");
await writeFile(fixture, await doc.save());
const anhang = join(tmp, "anhang.txt");
await writeFile(anhang, "E2E Anhang-Inhalt");

/* ---------- Client verbindet ---------- */
const transport = new StdioClientTransport({
  command: "node",
  args: [join(__dirname, "server.js")],
  cwd: __dirname,
});
const client = new Client({ name: "blattgold-selfcheck", version: "1.0.0" });
await client.connect(transport);

async function call(name, args) {
  const res = await client.callTool({ name, arguments: args });
  if (res.isError) throw new Error(`${name}: ${res.content?.[0]?.text || "Tool-Fehler"}`);
  return res;
}
async function textOf(res) {
  return (res.content || []).map((c) => c.text).join("\n");
}
async function extractTextOf(file, password) {
  const data = new Uint8Array(await readFile(file));
  const d = await pdfjs.getDocument({ data, password, verbosity: 0 }).promise;
  let out = "";
  for (let i = 1; i <= d.numPages; i++) {
    out += (await (await d.getPage(i)).getTextContent()).items.map((it) => it.str).join(" ") + "\n";
  }
  await d.destroy();
  return out;
}

/* ---------- 1) Tools sind registriert ---------- */
const tools = await client.listTools();
const names = tools.tools.map((t) => t.name);
check("tools/list: 15 Tools registriert",
  ["blattgold_info", "blattgold_extract_text", "blattgold_search", "blattgold_merge",
   "blattgold_extract_pages", "blattgold_delete_pages", "blattgold_rotate",
   "blattgold_annotate", "blattgold_redact", "blattgold_header_footer",
   "blattgold_watermark", "blattgold_metadata", "blattgold_bookmarks",
   "blattgold_protect", "blattgold_attachments"].every((n) => names.includes(n)),
  names.length + " Tools");

/* ---------- 2) Info ---------- */
const info = await call("blattgold_info", { input: fixture });
check("Info: 3 Seiten, Metadaten lesbar",
  info.structuredContent.pages === 3 && info.structuredContent.encrypted === false,
  JSON.stringify({ pages: info.structuredContent.pages }));

/* ---------- 3) Text extrahieren + Suche ---------- */
const txt = await textOf(await call("blattgold_extract_text", { input: fixture }));
check("Text extrahieren: Seiten 1-3 vorhanden", /Seite 1 KLAIRTEXT/.test(txt) && /Seite 3/.test(txt));
const search = await call("blattgold_search", { input: fixture, query: "GEHEIM" });
check("Suche: GEHEIM auf 3 Seiten", search.structuredContent.total === 3, JSON.stringify(search.structuredContent));

/* ---------- 4) Merge ---------- */
await call("blattgold_merge", { inputs: [fixture, fixture] });
const merged = join(dirname(fixture), "fixture-zusammengefuehrt.pdf");
const mergedPages = (await ops_info(merged)).pages;
check("Merge: 6 Seiten", mergedPages === 6, `pages=${mergedPages}`);
async function ops_info(f) {
  const r = await call("blattgold_info", { input: f });
  return r.structuredContent;
}

/* ---------- 5) Extract pages ---------- */
await call("blattgold_extract_pages", { input: fixture, pages: [3, 1] });
const sel = await extractTextOf(join(dirname(fixture), "fixture-seiten.pdf"));
check("Seiten extrahieren: Reihenfolge 3,1", /Seite 3/.test(sel) && /Seite 1/.test(sel) && !/Seite 2/.test(sel));

/* ---------- 6) Delete pages ---------- */
await call("blattgold_delete_pages", { input: fixture, pages: [2] });
const del = await ops_info(join(dirname(fixture), "fixture-bearbeitet.pdf"));
check("Seiten loeschen: 2 Seiten bleiben", del.pages === 2, `pages=${del.pages}`);

/* ---------- 7) Rotate ---------- */
await call("blattgold_rotate", { input: fixture, pages: [2], angle: 90 });
const rot = join(dirname(fixture), "fixture-gedreht.pdf");
const rotText = await extractTextOf(rot);
check("Drehen: Text erhalten", /Seite 2/.test(rotText));

/* ---------- 8) Annotate ---------- */
await call("blattgold_annotate", {
  input: fixture,
  annotations: [
    { type: "text", page: 1, x: 60, y: 500, text: "ENTWURF", color: "#DC2626", size: 24, bold: true },
    { type: "rect", page: 1, x: 300, y: 400, w: 120, h: 60, fill: "#FDE68A" },
    { type: "arrow", page: 1, x: 100, y: 300, x2: 250, y2: 300, color: "#2563EB" },
  ],
});
const annText = await extractTextOf(join(dirname(fixture), "fixture-annotiert.pdf"));
check("Annotationen: Text landet in der Datei", /ENTWURF/.test(annText));

/* ---------- 9) Echtes Schwaerzen ---------- */
/* Ganze Zeile von "Seite 2" wird geschwaerzt (x=60, y=700 Baseline, 16 pt);
   nur Seite 2 wird behandelt — Seite 1 und 3 enthalten GEHEIM weiterhin. */
await call("blattgold_redact", {
  input: fixture,
  areas: [{ page: 2, x: 55, y: 694, w: 400, h: 26 }],
});
const red = join(dirname(fixture), "fixture-geschwaerzt.pdf");
const redData = new Uint8Array(await readFile(red));
const redDoc = await pdfjs.getDocument({ data: redData, verbosity: 0 }).promise;
const pageText = async (d, n) => (await (await d.getPage(n)).getTextContent()).items.map((it) => it.str).join(" ");
const redP1 = await pageText(redDoc, 1), redP2 = await pageText(redDoc, 2), redP3 = await pageText(redDoc, 3);
await redDoc.destroy();
check("Echtes Schwaerzen: GEHEIM auf Seite 2 aus Datei entfernt", !/GEHEIM|KLAIRTEXT|Seite 2/.test(redP2), JSON.stringify(redP2));
check("Echtes Schwaerzen: Rest unangetastet", /Normaler Inhalt 2/.test(redP2) && /Seite 1 KLAIRTEXT GEHEIM/.test(redP1) && /Seite 3 KLAIRTEXT GEHEIM/.test(redP3));

/* ---------- 10) Kopf-/Fusszeile mit Bates ---------- */
await call("blattgold_header_footer", {
  input: fixture, footM: "Seite {seite} von {seiten}", footR: "{bates}", headR: "AKTE", bates: { prefix: "E2E-", start: 7 },
});
const hfText = await extractTextOf(join(dirname(fixture), "fixture-kopffusszeile.pdf"));
check("Kopf-/Fusszeile: {seite} + {bates} ersetzt", /Seite 1 von 3/.test(hfText) && /E2E-000009/.test(hfText));

/* ---------- 11) Wasserzeichen ---------- */
await call("blattgold_watermark", { input: fixture, text: "VERTRAULICH", opacity: 30, angle: 45 });
const wmText = await extractTextOf(join(dirname(fixture), "fixture-wasserzeichen.pdf"));
check("Wasserzeichen: Text extractierbar", /VERTRAULICH/.test(wmText));

/* ---------- 12) Metadaten ---------- */
await call("blattgold_metadata", { input: fixture, set: { title: "E2E Titel", author: "Vibe" } });
const meta = (await ops_info(join(dirname(fixture), "fixture-metadaten.pdf"))).metadata;
check("Metadaten: Titel + Autor gesetzt", meta.title === "E2E Titel" && meta.author === "Vibe", JSON.stringify(meta));
await call("blattgold_metadata", { input: fixture, remove: true, overwrite: true });
const metaR = (await ops_info(join(dirname(fixture), "fixture-metadaten.pdf"))).metadata;
check("Metadaten: remove leert Felder", !metaR.title && !metaR.author, JSON.stringify(metaR));

/* ---------- 13) Lesezeichen ---------- */
await call("blattgold_bookmarks", { input: fixture, bookmarks: [{ title: "Start", page: 1 }, { title: "Ende", page: 3 }] });
const bmDoc = await pdfjs.getDocument({ data: new Uint8Array(await readFile(join(dirname(fixture), "fixture-lesezeichen.pdf"))), verbosity: 0 }).promise;
const outline = await bmDoc.getOutline();
check("Lesezeichen: Outline in Datei", !!outline && outline.length === 2 && outline[0].title === "Start",
  outline ? outline.map((o) => o.title).join(", ") : "keine");

/* ---------- 14) Passwortschutz ---------- */
await call("blattgold_protect", { input: fixture, password: "test1234" });
const prot = join(dirname(fixture), "fixture-geschuetzt.pdf");
let pwOk = false, pwBlocked = false;
try { await extractTextOf(prot, "test1234"); pwOk = true; } catch { }
try { await extractTextOf(prot, ""); } catch { pwBlocked = true; }
check("Passwortschutz: oeffnet mit Passwort, blockiert ohne", pwOk && pwBlocked, `ok=${pwOk} blocked=${pwBlocked}`);

/* ---------- 15) Anhaenge ---------- */
await call("blattgold_attachments", { input: fixture, add: [anhang] });
const atts = await ops_readAttachments(join(dirname(fixture), "fixture-anhaenge.pdf"));
check("Anhaenge: Datei eingebettet", atts.length === 1 && atts[0].name === "anhang.txt", JSON.stringify(atts.map((a) => a.name)));
async function ops_readAttachments(f) {
  const r = await call("blattgold_attachments", { input: f });
  return r.structuredContent.attachments;
}

/* ---------- 16) Fehler-TXT: fehlende Seite -> verstaendliche Meldung ---------- */
let errText = "";
try { await call("blattgold_delete_pages", { input: fixture, pages: [99], out: join(dirname(fixture), "fixture-fehler.pdf") }); }
catch (e) { errText = e.message; }
check("Fehlermeldung: fehlende Seite erklaert", /existiert nicht/.test(errText), errText.slice(0, 90));

await client.close();
await rm(tmp, { recursive: true, force: true }).catch(() => {});
console.log(`\n${passed} OK, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
