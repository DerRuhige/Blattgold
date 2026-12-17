/* Blattgold E2E-Suite: startet einen lokalen Server, treibt die App in
   Headless-Chromium und prüft die Kernfunktionen inklusive Schwärzen,
   Passwortschutz, Multi-Select, Seiten-Undo und Lazy-Rendering. */
import http from "http";
import { readFile, mkdir, writeFile } from "fs/promises";
import { extname, join, dirname } from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright";
import pdfLib from "pdf-lib";
const { PDFDocument, StandardFonts, rgb, degrees } = pdfLib;
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const pdfjs = require("pdfjs-dist/legacy/build/pdf.js");

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const tmp = join(__dirname, ".tmp");
const PORT = 8791;

/* ---------- Test-PDFs erzeugen ---------- */

async function generateFixtures() {
  await mkdir(tmp, { recursive: true });

  const stress = await PDFDocument.create();
  const helv = await stress.embedFont(StandardFonts.Helvetica);
  const times = await stress.embedFont(StandardFonts.TimesRoman);
  const p1 = stress.addPage([595, 842]);
  for (let l = 0; l < 10; l++) {
    p1.drawText(`Linke Spalte Zeile ${l + 1}`, { x: 60, y: 760 - l * 22, size: 12, font: helv });
    p1.drawText(`Rechte Spalte Zeile ${l + 1}`, { x: 380, y: 760 - l * 22, size: 12, font: helv });
  }
  const p2 = stress.addPage([595, 842]);
  p2.setRotation(degrees(90));
  p2.drawText("Gedrehte Seite Titel", { x: 60, y: 760, size: 20, font: times });
  const p3 = stress.addPage([595, 842]);
  p3.drawText("Schraeg stehender Text", { x: 100, y: 500, size: 16, font: helv, rotate: degrees(30) });
  p3.drawText("Normaler Text darunter", { x: 100, y: 300, size: 12, font: helv });
  await writeFile(join(tmp, "stress.pdf"), await stress.save());

  const fat = await PDFDocument.create();
  const h = await fat.embedFont(StandardFonts.Helvetica);
  const hb = await fat.embedFont(StandardFonts.HelveticaBold);
  const fp = fat.addPage([595, 842]);
  fp.drawText("Normaler Text", { x: 60, y: 700, size: 14, font: h, color: rgb(0.12, 0.12, 0.12) });
  fp.drawText("Fetter Text", { x: 60, y: 660, size: 14, font: hb, color: rgb(0.05, 0.05, 0.05) });
  await writeFile(join(tmp, "colortest2.pdf"), await fat.save());

  const big = await PDFDocument.create();
  const bh = await big.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 40; i++) {
    const p = big.addPage([595, 842]);
    p.drawText(`Seite ${i + 1} Inhalt`, { x: 60, y: 400, size: 20, font: bh });
  }
  await writeFile(join(tmp, "big.pdf"), await big.save());

  const three = await PDFDocument.create();
  const th = await three.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const tp = three.addPage([595, 842]);
    tp.drawText(`Seite ${i + 1} Inhalt`, { x: 60, y: 400, size: 20, font: th });
  }
  await writeFile(join(tmp, "three.pdf"), await three.save());

  const formPdf = await PDFDocument.create();
  const fpage = formPdf.addPage([595, 842]);
  const fform = formPdf.getForm();
  const ftf = fform.createTextField("e2e.name");
  ftf.setText("Originalwert");
  ftf.addToPage(fpage, { x: 60, y: 700, width: 250, height: 24 });
  const fcb = fform.createCheckBox("e2e.agree");
  fcb.addToPage(fpage, { x: 60, y: 660, width: 14, height: 14 });
  const fdd = fform.createDropdown("e2e.city");
  fdd.addOptions(["Berlin", "Hamburg"]);
  fdd.addToPage(fpage, { x: 60, y: 620, width: 160, height: 22 });
  const frg = fform.createRadioGroup("e2e.color");
  frg.addOptionToPage("rot", fpage, { x: 60, y: 580, width: 12, height: 12 });
  frg.addOptionToPage("blau", fpage, { x: 80, y: 580, width: 12, height: 12 });
  await writeFile(join(tmp, "form.pdf"), await formPdf.save());
}

/* ---------- Statischer Server ---------- */

const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".pdf": "application/pdf" };
const server = http.createServer(async (req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/") p = "/index.html";
  try {
    const data = await readFile(join(root, p));
    res.writeHead(200, { "Content-Type": mime[extname(p)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("404");
  }
});

/* ---------- Prüf-Hilfen ---------- */

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "OK  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
}

async function extractText(file, password) {
  const data = new Uint8Array(await readFile(file));
  const doc = await pdfjs.getDocument({ data, password, verbosity: 0 }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => it.str).join(" "));
  }
  return out.join("\n");
}

function inflateAllStreams(buf) {
  const zlib = require("zlib");
  const s = buf.toString("latin1");
  const re = /stream\r?\n/g;
  let m, cs = "";
  while ((m = re.exec(s)) !== null) {
    const start = m.index + m[0].length;
    const end = buf.indexOf("endstream", start);
    if (end < 0) continue;
    try { cs += zlib.inflateSync(buf.subarray(start, end)).toString("latin1") + "\n"; } catch { /* kein Flate */ }
  }
  return cs;
}

/* ---------- Suite ---------- */

(async () => {
  await generateFixtures();
  await new Promise((r) => server.listen(PORT, r));

  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  let jsErrors = 0;
  page.on("pageerror", (e) => { jsErrors++; console.log("PAGEERROR:", e.message); });
  page.on("dialog", (d) => d.accept().catch(() => {}));

  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
  await page.setInputFiles("#fileInput", join(tmp, "stress.pdf"));
  await page.waitForTimeout(2500);

  const saveB64 = () => page.evaluate(async () => {
    const bytes = await buildPdfBytes();
    let s = "";
    for (let i = 0; i < bytes.length; i += 8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8000));
    return btoa(s);
  });

  /* 1) Schwärzen: UI-Zug + Text wirklich aus der Datei entfernen */
  await page.click('.tool[data-tool="redact"]');
  const box = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  const region = await page.evaluate(async () => {
    const lines = await getTextItems(0);
    const hit = lines.find((l) => l.text.includes("Rechte Spalte Zeile 5"));
    const p = await state.pdfDoc.getPage(1);
    const viewport = p.getViewport({ scale: state.scale });
    const [x1, y1] = viewport.convertToViewportPoint(hit.x - 3, hit.y + hit.fs * 1.1);
    const [x2, y2] = viewport.convertToViewportPoint(hit.x + hit.w + 3, hit.y - hit.fs * 0.35);
    return { x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) };
  });
  await page.mouse.move(box.x + region.x1, box.y + region.y1);
  await page.mouse.down();
  await page.mouse.move(box.x + region.x2, box.y + region.y2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const redactAnns = await page.evaluate(() => state.pageAnnotations[0].filter((a) => a.type === "redact"));
  check("Redact: Annotation erzeugt", redactAnns.length === 1 && redactAnns[0].color === "#000000");

  await page.evaluate(async () => {
    const lines = await getTextItems(0);
    const hit = lines.find((l) => l.text.includes("Linke Spalte Zeile 1"));
    state.pageAnnotations[0].push({ type: "redact", x: hit.x - 2, y: hit.y - hit.fs * 0.35, w: hit.w + 4, h: hit.fs * 1.4, color: "#000000" });
  });
  const redactedFile = join(tmp, "redacted.pdf");
  await writeFile(redactedFile, Buffer.from(await saveB64(), "base64"));
  const txt = await extractText(redactedFile);
  const gone = !/Linke Spalte Zeile 1(?!\d)/.test(txt) && !/Rechte Spalte Zeile 5(?!\d)/.test(txt);
  const kept = txt.includes("Rechte Spalte Zeile 6") && txt.includes("Linke Spalte Zeile 2") && txt.includes("Gedrehte Seite Titel");
  check("Redact: Text aus Content-Stream entfernt", gone && kept, `entfernt=${gone}, Rest erhalten=${kept}`);

  /* 2) Füllfarbe + Strichstärke */
  await page.click('.tool[data-tool="rect"]');
  await page.click("#btnFillToggle"); /* Füll-Optionen sind nur bei Rechteck/Ellipse sichtbar */
  await page.evaluate(() => { state.fillColor = "#FF0000"; });
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 160, { steps: 3 });
  await page.mouse.up();
  await page.evaluate(() => {
    state.lineWidth = 5;
    const el = document.getElementById("lineWidth");
    el.value = "5";
    el.dispatchEvent(new Event("input"));
  });
  await page.click('.tool[data-tool="line"]');
  await page.mouse.move(box.x + 300, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 150, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const shapeInfo = await page.evaluate(() => {
    const anns = state.pageAnnotations[0];
    return {
      fill: (anns.filter((a) => a.type === "rect").pop() || {}).fill,
      lw: (anns.filter((a) => a.type === "line").pop() || {}).lineWidth,
    };
  });
  check("Formen: Füllfarbe + Strichstärke übernommen", shapeInfo.fill === "#FF0000" && shapeInfo.lw === 5, JSON.stringify(shapeInfo));
  const shapeFile = join(tmp, "shapes.pdf");
  await writeFile(shapeFile, Buffer.from(await saveB64(), "base64"));
  const cs = inflateAllStreams(await readFile(shapeFile));
  check("Formen: Füllung + Linienbreite im PDF", cs.includes("1 0 0 rg") && /\b5 w\b/.test(cs));

  /* 3) Mehrfachauswahl */
  await page.evaluate(() => {
    state.pageAnnotations[0].push(
      { type: "text", x: 100, y: 700, text: "AAA", size: 12, color: "#000000", family: "sans", bold: false },
      { type: "text", x: 100, y: 650, text: "BBB", size: 12, color: "#000000", family: "sans", bold: false }
    );
    redrawOverlay(0);
    setSelection([
      { page: 0, idx: state.pageAnnotations[0].length - 2 },
      { page: 0, idx: state.pageAnnotations[0].length - 1 },
    ]);
    redrawOverlay(0);
  });
  const beforeMove = await page.evaluate(() => JSON.stringify(state.pageAnnotations[0].slice(-2)));
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(150);
  const afterMove = await page.evaluate(() => JSON.stringify(state.pageAnnotations[0].slice(-2)));
  check("Multi-Select: gemeinsames Verschieben", beforeMove !== afterMove);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(150);
  const remaining = await page.evaluate(() =>
    state.pageAnnotations[0].filter((a) => a.type === "text" && (a.text === "AAA" || a.text === "BBB")).length
  );
  check("Multi-Select: gemeinsames Löschen", remaining === 0);

  /* 4) Undo/Redo für Seitenoperationen */
  const n0 = await page.evaluate(() => state.pdfDoc.numPages);
  await page.evaluate(() => rebuildPdf({ kind: "delete", index: 1 }));
  await page.waitForTimeout(2500);
  const n1 = await page.evaluate(() => state.pdfDoc.numPages);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(2500);
  const n2 = await page.evaluate(() => state.pdfDoc.numPages);
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(2500);
  const n3 = await page.evaluate(() => state.pdfDoc.numPages);
  check("Seiten-Undo/Redo", n0 === 3 && n1 === 2 && n2 === 3 && n3 === 2, `${n0}→${n1}→${n2}→${n3}`);

  /* 5) Passwortschutz */
  const encB64 = await page.evaluate(async () => {
    const bytes = await buildPdfBytes();
    const enc = await encryptPdfBytes(bytes, "test123");
    let s = "";
    for (let i = 0; i < enc.length; i += 8000) s += String.fromCharCode.apply(null, enc.subarray(i, i + 8000));
    return btoa(s);
  });
  const encFile = join(tmp, "protected.pdf");
  await writeFile(encFile, Buffer.from(encB64, "base64"));
  let pwOk = false, pwBlocked = false;
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await readFile(encFile)), password: "test123", verbosity: 0 }).promise;
    pwOk = doc.numPages > 0;
  } catch { pwOk = false; }
  try {
    await pdfjs.getDocument({ data: new Uint8Array(await readFile(encFile)), verbosity: 0 }).promise;
  } catch (e) { pwBlocked = /password/i.test(e.message || ""); }
  check("Passwortschutz: öffnet mit Passwort, blockiert ohne", pwOk && pwBlocked);

  /* 5b) Formularfelder (AcroForm): anzeigen, ausfuellen, speichern */
  await page.setInputFiles("#fileInput", join(tmp, "form.pdf"));
  await page.waitForTimeout(2500);
  const formCount = await page.evaluate(() => document.querySelectorAll(".form-field").length);
  const prefill = await page.locator(".form-field").first().inputValue();
  check("Formular: Felder erkannt + Vorbelegung", formCount === 5 && prefill === "Originalwert",
    `felder=${formCount}, vorbelegung=${JSON.stringify(prefill)}`);

  await page.click('.tool[data-tool="select"]');
  await page.locator(".form-field").first().fill("E2E Eintrag");
  await page.check('.form-field[type="checkbox"]');
  await page.check('.form-field[type="radio"] >> nth=1');
  const formB64 = await saveB64();
  const formOut = join(tmp, "form_out.pdf");
  await writeFile(formOut, Buffer.from(formB64, "base64"));
  let formVals = null;
  try {
    const fdoc = await PDFDocument.load(await readFile(formOut));
    const ff = fdoc.getForm();
    formVals = {
      text: ff.getTextField("e2e.name").getText(),
      checked: ff.getCheckBox("e2e.agree").isChecked(),
      radio: ff.getRadioGroup("e2e.color").getSelected(),
    };
  } catch (e) { formVals = { error: e.message }; }
  check("Formular: Werte in gespeicherter PDF",
    formVals.text === "E2E Eintrag" && formVals.checked === true && formVals.radio === "blau",
    JSON.stringify(formVals));

  /* 6) Lazy-Rendering bei großen Dokumenten */
  await page.setInputFiles("#fileInput", join(tmp, "big.pdf"));
  await page.waitForFunction(() => document.querySelectorAll(".page-wrap").length === 40, null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  const lazy1 = await page.evaluate(() => {
    const wraps = [...document.querySelectorAll(".page-wrap")];
    const far = wraps[25].querySelector("canvas");
    const d = far.getContext("2d").getImageData(0, 0, far.width, far.height).data;
    let nonWhite = 0;
    for (let i = 0; i < d.length; i += 400) if (d[i] < 250) nonWhite++;
    return { total: wraps.length, farNonWhite: nonWhite };
  });
  check("Lazy-Rendering: entfernte Seiten initially leer", lazy1.total === 40 && lazy1.farNonWhite === 0, JSON.stringify(lazy1));
  await page.evaluate(() => {
    const scroller = document.querySelector("#viewer").parentElement;
    const wrap = document.querySelector('.page-wrap[data-page-index="25"]');
    scroller.scrollTop = wrap.offsetTop;
  });
  let lazy2 = 0, lazyDiag = null;
  for (let t = 0; t < 20; t++) {
    await page.waitForTimeout(500);
    await page.evaluate((t) => {
      const scroller = document.querySelector("#viewer").parentElement;
      const wrap = document.querySelector('.page-wrap[data-page-index="25"]');
      scroller.scrollTop = wrap.offsetTop + (t % 2 ? 40 : 0);
    }, t);
    const res = await page.evaluate(() => {
      const far = document.querySelector('.page-wrap[data-page-index="25"] canvas');
      const scroller = document.querySelector("#viewer").parentElement;
      const wrap = document.querySelector('.page-wrap[data-page-index="25"]');
      if (!far) return { nonWhite: 0, noCanvas: true };
      const d = far.getContext("2d").getImageData(0, 0, far.width, far.height).data;
      let nonWhite = 0;
      for (let i = 0; i < d.length; i += 400) if (d[i] < 250) nonWhite++;
      const r = wrap.getBoundingClientRect(), s = scroller.getBoundingClientRect();
      return { nonWhite, scrollTop: scroller.scrollTop, offsetTop: wrap.offsetTop,
        wrapTop: r.top, scrollerBottom: s.bottom, wrapH: r.height };
    });
    lazy2 = res.nonWhite;
    lazyDiag = res;
    if (lazy2 > 0) break;
  }
  check("Lazy-Rendering: Seite nach Scroll gerendert", lazy2 > 0, `nonWhite=${lazy2} diag=${JSON.stringify(lazyDiag)}`);

  /* 7) Volltextsuche */
  await page.keyboard.press("Control+f");
  let searchCount = 0;
  for (let t = 0; t < 20; t++) {
    await page.fill("#searchInput", "");
    await page.fill("#searchInput", "Inhalt");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    searchCount = await page.evaluate(() => (state.search && state.search.matches.length) || 0);
    if (searchCount > 0) break;
  }
  check("Volltextsuche", searchCount > 0, `Treffer=${searchCount}`);

  /* 8) Text-Ersetzung (Regression) */
  await page.setInputFiles("#fileInput", join(tmp, "colortest2.pdf"));
  await page.waitForTimeout(2500);
  await page.click('.tool[data-tool="text"]');
  const box2 = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  const vp = await page.evaluate(async () => {
    const lines = await getTextItems(0);
    const hit = lines.find((l) => l.text.startsWith("Normaler"));
    const p = await state.pdfDoc.getPage(1);
    const viewport = p.getViewport({ scale: state.scale });
    const [vx, vy] = viewport.convertToViewportPoint(hit.x + hit.w / 2, hit.y + hit.fs * 0.3);
    return [Math.round(vx), Math.round(vy)];
  });
  await page.mouse.click(box2.x + vp[0], box2.y + vp[1]);
  await page.waitForTimeout(700);
  const repl = await page.evaluate(() => ({
    hasWhite: state.pageAnnotations[0].some((a) => a.type === "whiteout"),
    hasText: state.pageAnnotations[0].some((a) => a.type === "text"),
  }));
  const inp = page.locator(".text-input-float");
  await inp.fill("Normaler X");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  check("Text-Ersetzung (Abdeckung + Ersatz)", repl.hasWhite && repl.hasText);

  /* 9) Undo zurück zum Anfang → nicht mehr dirty */
  for (let i = 0; i < 12; i++) {
    if (await page.evaluate(() => history.pos === 0)) break;
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(120);
  }
  const undoState = await page.evaluate(() => ({ pos: history.pos, dirty: state.dirty }));
  check("Undo bis Anfang: dirty=false", undoState.pos === 0 && undoState.dirty === false, JSON.stringify(undoState));

  /* 10) Kopfleiste: Dateiname + Speicherstatus folgen dem Dokument */
  await page.click('.tool[data-tool="rect"]');
  const box3 = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  await page.mouse.move(box3.x + 100, box3.y + 300);
  await page.mouse.down();
  await page.mouse.move(box3.x + 200, box3.y + 360, { steps: 3 });
  await page.mouse.up();
  const chrome = await page.evaluate(() => ({
    name: document.getElementById("docName").textContent,
    status: document.getElementById("docStatus").textContent,
    undo: !document.getElementById("btnUndo").disabled,
    page: document.getElementById("pageTotal").textContent,
  }));
  check("Kopfleiste: Name, Status, Undo", chrome.name === "colortest2.pdf" && chrome.status === "Ungespeichert" && chrome.undo && chrome.page === "/ 1", JSON.stringify(chrome));

  /* 11) Seiten-Undo darf nach dem Öffnen einer anderen Datei nicht das alte Dokument zurückholen */
  await page.evaluate(() => rebuildPdf({ kind: "insertBlank", index: 0 }));
  await page.waitForTimeout(400);
  await page.setInputFiles("#fileInput", join(tmp, "stress.pdf"));
  await page.waitForTimeout(2000);
  const afterOpen = await page.evaluate(() => ({ histLen: history.stack.length, histPos: history.pos, undoDisabled: document.getElementById("btnUndo").disabled }));
  check("Seiten-Undo nach Dateiwechsel zurückgesetzt", afterOpen.histLen <= 1 && afterOpen.histPos === 0 && afterOpen.undoDisabled, JSON.stringify(afterOpen));

  /* 12) Kopf-/Fusszeile, Wasserzeichen, Metadaten, Lesezeichen */
  await page.setInputFiles("#fileInput", join(tmp, "three.pdf"));
  await page.waitForTimeout(2500);
  const openDocMenu = async (item) => {
    await page.click("#btnDocMenu");
    await page.click(`#${item}`);
  };
  await openDocMenu("menuHeaderFooter");
  await page.fill("#hfFootM", "Seite {seite} von {seiten}");
  await page.check("#hfBates");
  await page.fill("#hfBatesPrefix", "E2E-");
  await page.fill("#hfBatesStart", "7");
  await page.fill("#hfFootR", "{bates}");
  await page.click("#btnHfOk");
  await page.waitForTimeout(3000);
  await openDocMenu("menuWatermark");
  await page.fill("#wmText", "VERTRAULICH");
  await page.click("#btnWmOk");
  await page.waitForTimeout(3000);
  await openDocMenu("menuMetadata");
  await page.fill("#metaTitleIn", "E2E Titel");
  await page.click("#btnMetaOk");
  await page.waitForTimeout(3000);
  await page.click('.sidebar-tabs .tab[data-tab="outline"]');
  await page.waitForTimeout(200);
  await page.click("#btnBookmarkAdd");
  await page.evaluate(() => { state.currentPage = 2; });
  await page.click("#btnBookmarkAdd");
  await page.evaluate(() => { state.outline[0].title = "Intro"; });
  await page.waitForTimeout(200);
  const bmList = await page.evaluate(() => document.querySelectorAll("#outlineList li").length);
  const hfFile = join(tmp, "doc_tools.pdf");
  await writeFile(hfFile, Buffer.from(await saveB64(), "base64"));
  const hfTxt = await extractText(hfFile);
  let metaTitle = null;
  try { metaTitle = (await PDFDocument.load(await readFile(hfFile))).getTitle(); } catch (e) { metaTitle = "ERR:" + e.message; }
  let bm = null;
  try {
    const bdoc = await pdfjs.getDocument({ data: new Uint8Array(await readFile(hfFile)), verbosity: 0 }).promise;
    const ol = (await bdoc.getOutline()) || [];
    bm = {
      titles: ol.map((o) => o.title),
      pages: await Promise.all(ol.map(async (o) => {
        let dest = o.dest;
        if (typeof dest === "string") dest = await bdoc.getDestination(dest);
        return dest && dest[0] ? await bdoc.getPageIndex(dest[0]) : -1;
      })),
    };
  } catch (e) { bm = { error: e.message }; }
  check("Kopf-/Fusszeile: Seitenzahlen im Text",
    hfTxt.includes("Seite 1 von 3") && hfTxt.includes("Seite 3 von 3"),
    JSON.stringify(hfTxt.slice(0, 120)));
  check("Wasserzeichen: Text extractierbar", hfTxt.includes("VERTRAULICH"));
  check("Bates-Nummerierung: {bates} mit Praefix inkrementell",
    hfTxt.includes("E2E-000007") && hfTxt.includes("E2E-000008") && hfTxt.includes("E2E-000009"),
    hfTxt.slice(0, 160));
  check("Metadaten: Titel gesetzt", metaTitle === "E2E Titel", String(metaTitle));
  check("Lesezeichen: Titel + Zielseiten in der Datei",
    bmList === 2 && JSON.stringify(bm.titles) === JSON.stringify(["Intro", "Seite 3"]) &&
      JSON.stringify(bm.pages) === JSON.stringify([0, 2]),
    `liste=${bmList}, outline=${JSON.stringify(bm)}`);

  /* 12b) Undo über Dokument-Werkzeuge: Wasserzeichen wird rückgängig gemacht, Redo stellt es wieder her
     (History: Basis → Kopf-/Fusszeile → Wasserzeichen → Metadaten; 2× Ctrl+Z zurück zum Wasserzeichen-Stand davor) */
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(2500);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(2500);
  const afterUndo = await page.evaluate(async () => {
    const d = await pdfjsLib.getDocument({ data: state.bytes.slice(0), verbosity: 0 }).promise;
    let txt = "";
    for (let i = 1; i <= d.numPages; i++) txt += (await (await d.getPage(i)).getTextContent()).items.map((it) => it.str).join(" ");
    await d.destroy();
    return txt;
  });
  check("Dokument-Undo: Ctrl+Z nimmt Wasserzeichen & Metadaten zurück", !afterUndo.includes("VERTRAULICH") && afterUndo.includes("Seite 1 von 3"), JSON.stringify(afterUndo.slice(0, 120)));
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(2500);
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(2500);
  const afterRedo = await page.evaluate(async () => {
    const d = await pdfjsLib.getDocument({ data: state.bytes.slice(0), verbosity: 0 }).promise;
    let txt = "";
    for (let i = 1; i <= d.numPages; i++) txt += (await (await d.getPage(i)).getTextContent()).items.map((it) => it.str).join(" ");
    await d.destroy();
    return txt;
  });
  check("Dokument-Redo: Ctrl+Y stellt Wasserzeichen wieder her", afterRedo.includes("VERTRAULICH"));

  /* 12c) Stempel-Vorschau: halbtransparenter Text folgt dem Cursor, bevor platziert wird */
  await page.evaluate(() => {
    state.pendingStamp = { text: "PRUEFSTEMPEL", size: 24, color: "#DC2626", angle: 0 };
    setTool("select");
  });
  const box4 = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  const coloredPixels = () => page.evaluate(() => {
    const ov = document.querySelector('.page-wrap[data-page-index="0"] .annot-canvas');
    const img = ov.getContext("2d").getImageData(0, 0, ov.width, ov.height).data;
    let n = 0;
    for (let i = 3; i < img.length; i += 4) if (img[i] > 0) n++;
    return n;
  });
  const pxBefore = await coloredPixels();
  await page.mouse.move(box4.x + 150, box4.y + 150, { steps: 3 });
  await page.waitForTimeout(200);
  const pxAfter = await coloredPixels();
  check("Stempel-Vorschau: Text am Cursor sichtbar", pxAfter > pxBefore + 50, `vor=${pxBefore}, nach=${pxAfter}`);
  await page.mouse.move(box4.x + 40, box4.y + 40, { steps: 2 });
  await page.evaluate(() => { state.pendingStamp = null; });

  /* 13) Optimieren: JPEG- und PNG-Bilder neu komprimieren */
  const imgB64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200; canvas.height = 800;
    const c = canvas.getContext("2d");
    c.fillStyle = "#fff"; c.fillRect(0, 0, 1200, 800);
    for (let i = 0; i < 3000; i++) {
      c.fillStyle = `hsl(${Math.random() * 360},60%,${30 + Math.random() * 40}%)`;
      c.fillRect(Math.random() * 1200, Math.random() * 800, 12, 12);
    }
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.95));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const pngBlob = await new Promise((r) => canvas.toBlob(r, "image/png"));
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const pdf = await PDFLib.PDFDocument.create();
    for (let i = 0; i < 3; i++) {
      const img = await pdf.embedJpg(bytes);
      const p = pdf.addPage([595, 842]);
      p.drawImage(img, { x: 47, y: 100, width: 500, height: 640 });
    }
    const pngImg = await pdf.embedPng(pngBytes);
    const pngPage = pdf.addPage([595, 842]);
    pngPage.drawImage(pngImg, { x: 47, y: 100, width: 500, height: 640 });
    const out = await pdf.save();
    let s = "";
    for (let i = 0; i < out.length; i += 8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 8000));
    return btoa(s);
  });
  const imgFile = join(tmp, "img.pdf");
  await writeFile(imgFile, Buffer.from(imgB64, "base64"));
  await page.setInputFiles("#fileInput", imgFile);
  await page.waitForFunction(() => state.fileName === "img.pdf" && state.rendering === false, null, { timeout: 60000 });
  await page.waitForTimeout(1000);
  const sizeBefore = await page.evaluate(() => state.bytes.length);
  await openDocMenu("menuOptimize");
  await page.click("#btnOptimizeOk");
  await page.waitForFunction((before) => state.bytes && state.bytes.length < before, sizeBefore, { timeout: 45000 })
    .catch(() => {});
  await page.waitForTimeout(1500);
  const sizeAfter = await page.evaluate(() => state.bytes.length);
  const optResult = await page.evaluate(() => document.getElementById("optResult").textContent);
  await page.click("#btnOptimizeOk"); /* Jetzt "Fertig": schließt */
  check("Optimieren: JPEG + PNG kleiner, Seitenzahl unveraendert",
    sizeAfter < sizeBefore && (await page.evaluate(() => state.pdfDoc.numPages)) === 4,
    `${sizeBefore} → ${sizeAfter} (${optResult})`);

  /* 14) Volltextsuche → alle Treffer schwaerzen */
  await page.setInputFiles("#fileInput", join(tmp, "stress.pdf"));
  await page.waitForTimeout(2500);
  await page.keyboard.press("Control+f");
  await page.fill("#searchInput", "Spalte");
  let srMatches = 0;
  for (let t = 0; t < 20; t++) {
    await page.waitForTimeout(600);
    srMatches = await page.evaluate(() => (state.search && state.search.matches.length) || 0);
    if (srMatches > 0) break;
  }
  const srBtnVisible = await page.evaluate(() => !document.getElementById("btnSearchRedact").hidden);
  await page.click("#btnSearchRedact");
  await page.waitForTimeout(500);
  const srAnns = await page.evaluate(() => state.pageAnnotations[0].filter((a) => a.type === "redact").length);
  const srFile = join(tmp, "search_redacted.pdf");
  await writeFile(srFile, Buffer.from(await saveB64(), "base64"));
  const srTxt = await extractText(srFile);
  check("Suche-Schwaerzen: Treffer aus Datei entfernt",
    srMatches >= 15 && srBtnVisible && srAnns >= 15 && !srTxt.includes("Spalte") && srTxt.includes("Schraeg stehender Text"),
    `treffer=${srMatches}, anns=${srAnns}, btn=${srBtnVisible}`);

  /* 15) Tabs: Dokumentwechsel behaelt Zustand */
  const stressTabId = await page.evaluate(() => state.activeTabId);
  await page.evaluate(() => {
    state.pageAnnotations[0].push({ type: "text", x: 80, y: 780, text: "TABMARKER", size: 12, color: "#000000", family: "sans", bold: false });
    state.dirty = true;
  });
  await page.setInputFiles("#fileInput", join(tmp, "colortest2.pdf"));
  await page.waitForTimeout(2500);
  const tabInfo = await page.evaluate(() => ({
    shown: !document.getElementById("docTabs").classList.contains("hidden"),
    count: state.tabs.length,
  }));
  await page.evaluate((id) => switchTab(id), stressTabId);
  await page.waitForFunction(() => document.querySelectorAll(".page-wrap").length === 3, null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const marker = await page.evaluate(() => state.pageAnnotations[0].some((a) => a.type === "text" && a.text === "TABMARKER"));
  check("Tabs: zurueckwechseln behaelt Annotationen",
    tabInfo.shown && tabInfo.count >= 4 && marker,
    `${JSON.stringify(tabInfo)} marker=${marker}`);

  /* 16) Autosave (IndexedDB) + Zuletzt verwendet */
  await page.waitForTimeout(5000);
  const idbCount = await page.evaluate(async () => (await idbAll()).length);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  const recents = await page.evaluate(() => ({
    visible: !document.getElementById("recentsWrap").hidden,
    items: document.querySelectorAll("#recentsList li").length,
  }));
  await page.click("#recentsList li .r-open");
  await page.waitForFunction(() => !document.getElementById("viewer").classList.contains("hidden"), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const restored = await page.evaluate(() => ({
    pages: state.pdfDoc ? state.pdfDoc.numPages : 0,
    tabs: state.tabs.length,
  }));
  check("Autosave + Zuletzt verwendet: Wiederherstellung",
    idbCount > 0 && recents.items > 0 && restored.pages > 0 && restored.tabs > 0,
    `idb=${idbCount}, recents=${JSON.stringify(recents)}, restore=${JSON.stringify(restored)}`);

  /* 17) Stempel: Vorlage waehlen, platzieren, in Datei pruefen */
  await page.setInputFiles("#fileInput", join(tmp, "stress.pdf"));
  await page.waitForTimeout(2500);
  await openDocMenu("menuStempel");
  await page.selectOption("#stampPreset", "GEPR\u00dcFT");
  await page.waitForTimeout(200);
  await page.click("#btnStampPlace");
  await page.waitForTimeout(300);
  const stampBox = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  await page.mouse.click(stampBox.x + stampBox.width / 2, stampBox.y + stampBox.height / 2);
  await page.waitForTimeout(300);
  const stampAnn = await page.evaluate(() =>
    state.pageAnnotations[0].some((a) => a.type === "text" && a.text === "GEPR\u00dcFT"));
  const stampFile = join(tmp, "stamped.pdf");
  await writeFile(stampFile, Buffer.from(await saveB64(), "base64"));
  const stampTxt = await extractText(stampFile);
  check("Stempel: platziert und in Datei extractierbar",
    stampAnn && stampTxt.includes("GEPR\u00dcFT"),
    `ann=${stampAnn}, txt=${stampTxt.includes("GEPR\u00dcFT")}`);

  /* 18) OCR: Textebene fuer Scans (Tesseract.js, lokal im Browser) */
  const scanB64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 800; canvas.height = 500;
    const c = canvas.getContext("2d");
    c.fillStyle = "#fff"; c.fillRect(0, 0, 800, 500);
    c.fillStyle = "#000";
    c.font = "bold 72px sans-serif";
    c.fillText("RECHNUNG 2024", 60, 220);
    c.fillText("ACME GMBH", 60, 330);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.95));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const pdf = await PDFLib.PDFDocument.create();
    const img = await pdf.embedJpg(bytes);
    const p = pdf.addPage([595, 842]);
    p.drawImage(img, { x: 47, y: 265, width: 500, height: 312 });
    const out = await pdf.save();
    let s = "";
    for (let i = 0; i < out.length; i += 8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 8000));
    return btoa(s);
  });
  const scanFile = join(tmp, "scan.pdf");
  await writeFile(scanFile, Buffer.from(scanB64, "base64"));
  await page.setInputFiles("#fileInput", scanFile);
  await page.waitForFunction(() => state.fileName === "scan.pdf" && state.rendering === false, null, { timeout: 60000 });
  await openDocMenu("menuOcr");
  await page.selectOption("#ocrLangs", "eng");
  await page.selectOption("#ocrRange", "all");
  await page.click("#btnOcrOk");
  await page.waitForSelector("#ocrModal", { state: "hidden", timeout: 240000 });
  await page.waitForTimeout(1500);
  const ocrFile = join(tmp, "ocr_out.pdf");
  await writeFile(ocrFile, Buffer.from(await saveB64(), "base64"));
  const ocrTxt = await extractText(ocrFile);
  check("OCR: erkannter Text liegt als durchsuchbare Ebene vor",
    /RECHNUNG/.test(ocrTxt) && /2024/.test(ocrTxt),
    JSON.stringify(ocrTxt.slice(0, 160)));

  /* 19) PWA: Manifest, Service Worker, Icons, Install-Button */
  let pwaInfo = null;
  for (let t = 0; t < 20; t++) {
    await page.waitForTimeout(500);
    pwaInfo = await page.evaluate(async () => {
      const link = document.querySelector('link[rel="manifest"]');
      const manifestOk = link ? await fetch(link.getAttribute("href")).then((r) => r.ok).catch(() => false) : false;
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      const swFile = await fetch("/sw.js").then((r) => r.ok).catch(() => false);
      const icon192 = await fetch("/assets/icon-192.png").then((r) => r.ok).catch(() => false);
      const icon512 = await fetch("/assets/icon-512.png").then((r) => r.ok).catch(() => false);
      return {
        manifestLink: !!link, manifestOk, sw: !!reg, swFile, icon192, icon512,
        installHidden: document.getElementById("btnInstall").classList.contains("hidden"),
      };
    });
    if (pwaInfo.sw) break;
  }
  check("PWA: Manifest, Service Worker, Icons",
    pwaInfo.manifestLink && pwaInfo.manifestOk && pwaInfo.sw && pwaInfo.swFile && pwaInfo.icon192 && pwaInfo.icon512,
    JSON.stringify(pwaInfo));

  /* 20) Anhaenge: Datei einbetten und in der gespeicherten PDF verifizieren */
  const attachSrc = join(tmp, "anhang.txt");
  await writeFile(attachSrc, "E2E-Anhang Inhalt 12345");
  await openDocMenu("menuAttach");
  await page.setInputFiles("#attachInput", attachSrc);
  await page.waitForTimeout(400);
  const attachRows = await page.evaluate(() =>
    [...document.querySelectorAll("#attachList li")].filter((li) => !li.classList.contains("attach-empty")).length);
  await page.click("#btnAttachApply");
  await page.waitForTimeout(3000);
  const attachB64 = await saveB64();
  const attachFile = join(tmp, "attached.pdf");
  await writeFile(attachFile, Buffer.from(attachB64, "base64"));
  let attCheck = null;
  try {
    const adoc = await pdfjs.getDocument({ data: new Uint8Array(await readFile(attachFile)), verbosity: 0 }).promise;
    const atts = await adoc.getAttachments();
    const vals = Object.values(atts || {});
    attCheck = {
      names: vals.map((a) => a.filename),
      ok: vals.some((a) => a.filename === "anhang.txt" && Buffer.from(a.content).toString().includes("E2E-Anhang")),
    };
  } catch (e) { attCheck = { error: e.message }; }
  check("Anhaenge: Datei eingebettet + Inhalt korrekt",
    attachRows === 1 && attCheck.ok, `rows=${attachRows}, ${JSON.stringify(attCheck)}`);

  /* 21) Messwerkzeug: Strecke ziehen, Beschriftung in der Datei */
  await page.click('.tool[data-tool="measure"]');
  const mBox = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  await page.mouse.move(mBox.x + 80, mBox.y + 500);
  await page.mouse.down();
  await page.mouse.move(mBox.x + 300, mBox.y + 500, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const measureInfo = await page.evaluate(() => {
    const a = (state.pageAnnotations[0] || []).find((x) => x.type === "measure");
    if (!a) return null;
    return { label: measureLabelPt(a.x1, a.y1, a.x2, a.y2) };
  });
  const measureFile = join(tmp, "measured.pdf");
  await writeFile(measureFile, Buffer.from(await saveB64(), "base64"));
  const measureTxt = await extractText(measureFile);
  check("Messen: Strecke mit cm-Beschriftung in der Datei",
    !!measureInfo && measureTxt.includes(measureInfo.label),
    `ann=${JSON.stringify(measureInfo)}, gefunden=${measureInfo ? measureTxt.includes(measureInfo.label) : false}`);

  /* 22) Text-Export als .txt */
  const [txtDl] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    openDocMenu("menuExportText"),
  ]);
  const txtPath = join(tmp, "export.txt");
  await txtDl.saveAs(txtPath);
  const txtContent = await readFile(txtPath, "utf8");
  check("Text-Export: .txt mit Seiten und erkanntem Text",
    txtContent.includes("Seite 1") && /RECHNUNG/.test(txtContent),
    JSON.stringify(txtContent.slice(0, 100)));

  /* 23) Bild-Platzierung bei Zoom 2: Klickpunkt = Bildoberkante (Screen-px vs PDF-Einheiten) */
  await page.setInputFiles("#fileInput", join(tmp, "stress.pdf"));
  await page.waitForTimeout(2000);
  await page.evaluate(async () => {
    state.scale = 2;
    await renderAll();
    await new Promise((r) => setTimeout(r, 500));
    const cv = document.createElement("canvas");
    cv.width = 200; cv.height = 100;
    const c2 = cv.getContext("2d");
    c2.fillStyle = "#22c55e";
    c2.fillRect(0, 0, 200, 100);
    state.pendingImage = cv.toDataURL("image/png");
    setTool("image");
  });
  const imgBox = await page.locator('.page-wrap[data-page-index="0"]').boundingBox();
  await page.mouse.click(imgBox.x + 100, imgBox.y + 100);
  await page.waitForTimeout(500);
  const imgAnn = await page.evaluate(() => {
    const a = (state.pageAnnotations[0] || []).find((x) => x.type === "image");
    return a ? { x: a.x, y: a.y, w: a.w, h: a.h } : null;
  });
  /* Klick (100,100) bei scale 2 = PDF (50, 792); Bild 200x100 haengt mit der
     Oberkante am Klickpunkt: x=50, y=792-100=692. Der alte Bug haette y=742 geliefert. */
  check("Bild-Platzierung: Klickpunkt bei Zoom 2 = Bildoberkante",
    !!imgAnn && Math.abs(imgAnn.x - 50) < 2 && Math.abs(imgAnn.y - 692) < 2 && imgAnn.w === 200 && imgAnn.h === 100,
    JSON.stringify(imgAnn));

  check("Keine JS-Fehler", jsErrors === 0, `Fehler=${jsErrors}`);

  await browser.close();
  server.close();
  console.log(`\n${passed} OK, ${failed} FAIL`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error("SUITE-FEHLER:", e);
  process.exit(1);
});
