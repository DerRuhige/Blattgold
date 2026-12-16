/* Blattgold MCP — PDF-Operationen (Node, pdf-lib + pdf.js).
   Die Algorithmen (echtes Schwaerzen, Lesezeichen, Kopf-/Fusszeilen, Wasserzeichen)
   sind 1:1 aus der Web-App (js/app.js) portiert, damit Agenten dieselben
   Ergebnisse erzielen wie Blattgold im Browser. */
import { PDFDocument, StandardFonts, rgb, degrees,
         PDFName, PDFArray, PDFRef, PDFRawStream, PDFHexString,
         PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList } from "pdf-lib";
import { readFile, writeFile, access } from "fs/promises";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const pdfjs = require("pdfjs-dist/legacy/build/pdf.js");

/* ---------- Datei-Helfer ---------- */

export async function readPdf(path) {
  const data = await readFile(path);
  return PDFDocument.load(data, { ignoreEncryption: true });
}

export async function assertWritable(out, overwrite) {
  try { await access(out); }
  catch { return; /* existiert nicht -> ok */ }
  if (!overwrite) {
    throw new Error(`Zieldatei existiert bereits: ${out}. Gib einen anderen Pfad fuer 'out' an oder setze overwrite=true.`);
  }
}

export async function savePdf(pdf, out) {
  const bytes = await pdf.save();
  await writeFile(out, bytes);
  return { out, bytes: bytes.length };
}

/* ---------- Text (pdf.js) ---------- */

let pdfjsDocCache = null;
export async function openForText(path, password) {
  const data = new Uint8Array(await readFile(path));
  return pdfjs.getDocument({ data, password, verbosity: 0 }).promise;
}

export async function extractText(path, fromPage = 1, toPage = null, password) {
  const doc = await openForText(path, password);
  const to = Math.min(toPage || doc.numPages, doc.numPages);
  const from = Math.max(1, fromPage);
  const pages = [];
  for (let i = from; i <= to; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const lines = [];
    let last = null;
    for (const it of tc.items) {
      if (!it.str) continue;
      const y = it.transform[5];
      if (last !== null && Math.abs(y - last) > 2) lines.push("\n");
      else if (last !== null && lines.length) lines.push(" ");
      lines.push(it.str);
      last = y;
    }
    pages.push({ page: i, text: lines.join("").trim() });
  }
  await doc.destroy();
  return pages;
}

/* ---------- Echtes Schwaerzen (Port aus js/app.js) ---------- */

function escapeWinAnsi(s) {
  return s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
          .replace(/\u2013|\u2014/g, "-").replace(/\u2026/g, "...")
          .replace(/\u20AC/g, "EUR")
          .replace(/[^\x00-\xFF]/g, "");
}

function matMul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function matPoint(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function bytesToLatin1(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function latin1ToBytes(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
}

async function inflateData(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function deflateData(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function scrubContentText(text, rects) {
  const isWhite = (c) => c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\0";
  const isDelim = (c) => "[]<>(){}%/".indexOf(c) >= 0;
  let pos = 0;
  const n = text.length;

  function readToken() {
    while (pos < n && isWhite(text[pos])) pos++;
    if (pos >= n) return null;
    const start = pos;
    const c = text[pos];
    if (c === "(") {
      let depth = 1, j = pos + 1, raw = "(";
      while (j < n && depth > 0) {
        const ch = text[j];
        raw += ch;
        if (ch === "\\") {
          if (j + 1 < n) { raw += text[j + 1]; j += 2; continue; }
        } else if (ch === "(") depth++;
        else if (ch === ")") depth--;
        j++;
      }
      pos = j;
      return { kind: "string", raw, start };
    }
    if (c === "<" && text[pos + 1] === "<") {
      let depth = 0, j = pos;
      while (j < n) {
        if (text[j] === "<" && text[j + 1] === "<") { depth++; j += 2; continue; }
        if (text[j] === ">" && text[j + 1] === ">") { depth--; j += 2; if (!depth) break; continue; }
        if (text[j] === "\\") j++;
        j++;
      }
      pos = j;
      return { kind: "dict", raw: text.slice(start, j), start };
    }
    if (c === "<") {
      let j = text.indexOf(">", pos + 1);
      if (j < 0) j = n;
      pos = j + 1;
      return { kind: "string", raw: text.slice(start, pos), start };
    }
    if (c === "[") {
      let depth = 0, j = pos;
      while (j < n) {
        const ch = text[j];
        if (ch === "\\") { j += 2; continue; }
        if (ch === "(") {
          let d = 1;
          j++;
          while (j < n && d > 0) {
            if (text[j] === "\\") { j += 2; continue; }
            if (text[j] === "(") d++;
            else if (text[j] === ")") d--;
            j++;
          }
          continue;
        }
        if (ch === "[") depth++;
        else if (ch === "]") { depth--; j++; if (!depth) break; continue; }
        j++;
      }
      pos = j;
      return { kind: "array", raw: text.slice(start, j), start };
    }
    if (c === "/") {
      let j = pos + 1;
      while (j < n && !isWhite(text[j]) && !isDelim(text[j])) j++;
      pos = j;
      return { kind: "name", raw: text.slice(start, j), start };
    }
    if (/[+\-.0-9]/.test(c)) {
      let j = pos + 1;
      while (j < n && /[+\-.eE0-9]/.test(text[j])) j++;
      pos = j;
      return { kind: "number", raw: text.slice(start, j), start, value: parseFloat(text.slice(start, j)) };
    }
    let j = pos;
    while (j < n && !isWhite(text[j]) && !isDelim(text[j])) j++;
    pos = j;
    return { kind: "keyword", raw: text.slice(start, j), start };
  }

  const inRects = (px, py) => rects.some(
    (r) => px >= r.x0 - 1 && px <= r.x1 + 1 && py >= r.y0 - 1 && py <= r.y1 + 1
  );

  let out = "";
  let operand = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const gstack = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let fontSize = 0;

  const flush = (op) => {
    out += (operand.length ? operand.join(" ") + " " : "") + op + "\n";
    operand = [];
  };

  let tok;
  while ((tok = readToken()) !== null) {
    if (tok.kind !== "keyword") { operand.push(tok.raw); continue; }
    const op = tok.raw;

    if (op === "BI") {
      let j = text.indexOf("ID", tok.start);
      let end = -1;
      if (j >= 0) {
        j += 2;
        if (j < n) j++;
        while (j < n) {
          if (text[j] === "E" && (j + 1 >= n || isWhite(text[j + 1]))) { end = j; break; }
          j++;
        }
      }
      if (end < 0) end = n;
      out += text.slice(tok.start, Math.min(end + 2, n)) + "\n";
      operand = [];
      pos = Math.min(end + 2, n);
      continue;
    }

    if (op === "q") {
      gstack.push({ ctm, tm, tlm, leading, fontSize });
      flush(op);
      continue;
    }
    if (op === "Q") {
      const s = gstack.pop();
      if (s) { ctm = s.ctm; tm = s.tm; tlm = s.tlm; leading = s.leading; fontSize = s.fontSize; }
      flush(op);
      continue;
    }
    if (op === "cm") {
      const v = operand.map(Number);
      if (v.length >= 6 && v.every((x) => !Number.isNaN(x))) ctm = matMul(v.slice(-6), ctm);
      flush(op);
      continue;
    }
    if (op === "BT") {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = tm.slice();
      flush(op);
      continue;
    }
    if (op === "ET") { flush(op); continue; }
    if (op === "Tf") {
      const v = operand.map(Number).filter((x) => !Number.isNaN(x));
      if (v.length) fontSize = v[v.length - 1];
      flush(op);
      continue;
    }
    if (op === "Tm") {
      const v = operand.map(Number);
      if (v.length >= 6 && v.slice(-6).every((x) => !Number.isNaN(x))) {
        tm = v.slice(-6);
        tlm = tm.slice();
      }
      flush(op);
      continue;
    }
    if (op === "Td" || op === "TD") {
      const v = operand.map(Number);
      if (v.length >= 2 && !v.slice(-2).some(Number.isNaN)) {
        const tx = v[v.length - 2], ty = v[v.length - 1];
        if (op === "TD") leading = -ty;
        tlm = matMul([1, 0, 0, 1, tx, ty], tlm);
        tm = tlm.slice();
      }
      flush(op);
      continue;
    }
    if (op === "T*") {
      tlm = matMul([1, 0, 0, 1, 0, -leading], tlm);
      tm = tlm.slice();
      flush(op);
      continue;
    }

    if (op === "Tj" || op === "TJ" || op === "'" || op === '"') {
      if (op === "'" || op === '"') {
        tlm = matMul([1, 0, 0, 1, 0, -leading], tlm);
        tm = tlm.slice();
      }
      let chars = 0;
      if (op === "TJ") {
        const joined = operand.join(" ");
        const re = /\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>/g;
        let m2;
        while ((m2 = re.exec(joined)) !== null) {
          chars += m2[0][0] === "(" ? m2[0].length - 2 : Math.floor((m2[0].length - 2) / 2);
        }
      } else {
        for (const t of operand) {
          if (t[0] === "(") chars += t.length - 2;
          else if (t[0] === "<") chars += Math.floor((t.length - 2) / 2);
        }
      }
      const etm = matMul(ctm, tm);
      const origin = matPoint(etm, 0, 0);
      const ex = matPoint(etm, 1, 0);
      const len = Math.hypot(ex[0] - origin[0], ex[1] - origin[1]) || 1;
      const ux = (ex[0] - origin[0]) / len, uy = (ex[1] - origin[1]) / len;
      const est = chars * Math.max(fontSize, 1) * 0.55;
      let drop = inRects(origin[0], origin[1]);
      for (let f = 0.08; f <= 1.0001 && !drop; f += 0.08) {
        drop = inRects(origin[0] + ux * est * f, origin[1] + uy * est * f);
      }
      if (drop) operand = [];
      else flush(op);
      continue;
    }

    flush(op);
  }
  if (operand.length) out += operand.join(" ") + "\n";
  return out;
}

async function redactPageTexts(pdf, pageIndex, rects) {
  const page = pdf.getPages()[pageIndex];
  if (!page) return false;
  const context = pdf.context;
  const node = page.node;
  let contents;
  try { contents = node.get(PDFName.of("Contents")); } catch { return false; }
  if (!contents) return false;

  let refs = [];
  if (contents instanceof PDFRef) refs = [contents];
  else if (contents instanceof PDFArray) {
    for (let k = 0; k < contents.size(); k++) refs.push(contents.get(k));
  } else return false;

  let combined = "";
  for (const ref of refs) {
    const stream = context.lookup(ref);
    if (!stream || !stream.dict || stream.contents === undefined) return false;
    const filter = stream.dict.get(PDFName.of("Filter"));
    let needsFlate = false;
    if (filter) {
      const names = filter instanceof PDFArray
        ? filter.asArray().map((f) => (typeof f.asString === "function" ? f.asString() : String(f)))
        : [typeof filter.asString === "function" ? filter.asString() : String(filter)];
      for (const nm of names) {
        if (nm.includes("FlateDecode")) needsFlate = true;
        else if (nm.includes("Decode") || nm.includes("Crypt")) return false;
      }
    }
    let bytes = stream.contents;
    if (needsFlate) {
      try { bytes = await inflateData(bytes); }
      catch { return false; }
    }
    combined += bytesToLatin1(bytes);
  }

  let scrubbed;
  try { scrubbed = scrubContentText(combined, rects); }
  catch { return false; }
  if (scrubbed === combined) return false;

  const deflated = await deflateData(latin1ToBytes(scrubbed));
  const dict = context.obj({ Filter: "FlateDecode", Length: deflated.length });
  const newStream = PDFRawStream.of(dict, deflated);
  const newRef = context.nextRef();
  context.assign(newRef, newStream);
  node.set(PDFName.of("Contents"), newRef);
  return true;
}

/**
 * Schwärzt Bereiche wirklich aus der Datei (Content-Stream-Scrub) und
 * zeichnet die schwarzen Boxen. areas: [{ page (1-basiert), x, y, w, h }]
 * in PDF-Koordinaten (Ursprung unten links, Einheit Punkt).
 */
export async function redact(pdf, areas) {
  const byPage = new Map();
  for (const a of areas) {
    const i = a.page - 1;
    if (!byPage.has(i)) byPage.set(i, []);
    byPage.get(i).push({
      x0: Math.min(a.x, a.x + a.w), x1: Math.max(a.x, a.x + a.w),
      y0: Math.min(a.y, a.y + a.h), y1: Math.max(a.y, a.y + a.h),
    });
  }
  let scrubbed = 0;
  for (const [i, rects] of byPage) {
    try { if (await redactPageTexts(pdf, i, rects)) scrubbed++; }
    catch { /* Seite ueberspringen, Box wird trotzdem gezeichnet */ }
  }
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = pdf.getPages();
  for (const a of areas) {
    const page = pages[a.page - 1];
    if (!page) continue;
    page.drawRectangle({
      x: Math.min(a.x, a.x + a.w), y: Math.min(a.y, a.y + a.h),
      width: Math.abs(a.w), height: Math.abs(a.h), color: rgb(0, 0, 0),
    });
  }
  return { pagesScrubbed: scrubbed, boxes: areas.length };
}

/* ---------- Lesezeichen (Outline) ---------- */

export async function writeBookmarks(pdf, items) {
  if (!items || !items.length) return 0;
  const context = pdf.context;
  const pages = pdf.getPages();
  if (!pages.length) return 0;
  const outlinesRef = context.nextRef();
  const clean = items
    .map((it) => ({ title: String(it.title || "Lesezeichen"), page: Math.max(0, Math.min(pages.length - 1, it.page | 0)) }))
    .slice(0, 200);
  const refs = clean.map(() => context.nextRef());
  clean.forEach((it, i) => {
    const page = pages[it.page];
    const dict = {
      Title: PDFHexString.fromText(it.title),
      Parent: outlinesRef,
      Dest: [page.ref, PDFName.of("XYZ"), 0, page.getHeight(), 0],
    };
    if (i > 0) dict.Prev = refs[i - 1];
    if (i < clean.length - 1) dict.Next = refs[i + 1];
    context.assign(refs[i], context.obj(dict));
  });
  context.assign(outlinesRef, context.obj({
    Type: PDFName.of("Outlines"),
    First: refs[0],
    Last: refs[refs.length - 1],
    Count: clean.length,
  }));
  pdf.catalog.set(PDFName.of("Outlines"), outlinesRef);
  return clean.length;
}

/* ---------- Kopf-/Fusszeile & Wasserzeichen ---------- */

export function expandPlaceholders(tpl, n, total, name, bates) {
  return String(tpl || "")
    .replaceAll("{seite}", String(n))
    .replaceAll("{seiten}", String(total))
    .replaceAll("{datum}", new Date().toLocaleDateString("de-DE"))
    .replaceAll("{dateiname}", name)
    .replaceAll("{bates}", bates || "");
}

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return rgb(0, 0, 0);
  return rgb(
    parseInt(m[1].substring(0, 2), 16) / 255,
    parseInt(m[1].substring(2, 4), 16) / 255,
    parseInt(m[1].substring(4, 6), 16) / 255
  );
}

export async function applyHeaderFooter(pdf, cfg) {
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const size = Math.min(24, Math.max(6, cfg.size || 10));
  const color = hexToRgb(cfg.color || "#6B7280");
  const total = pages.length;
  const name = (cfg.fileName || "Dokument").replace(/\.pdf$/i, "");
  const batesCfg = cfg.bates || null;
  let drawn = 0;
  pages.forEach((page, i) => {
    const n = i + 1;
    if (cfg.range === "odd" && n % 2 === 0) return;
    if (cfg.range === "even" && n % 2 === 1) return;
    const { width, height } = page.getSize();
    const bates = batesCfg
      ? (batesCfg.prefix || "") + String(batesCfg.start + n - 1).padStart(6, "0")
      : "";
    const draw = (tpl, mode, y) => {
      const text = expandPlaceholders(tpl, n, total, name, bates);
      if (!text) return;
      const w = font.widthOfTextAtSize(text, size);
      let x = 28;
      if (mode === "center") x = (width - w) / 2;
      else if (mode === "right") x = width - w - 28;
      page.drawText(escapeWinAnsi(text), { x, y, size, font, color });
      drawn++;
    };
    draw(cfg.headL, "left", height - 28);
    draw(cfg.headM, "center", height - 28);
    draw(cfg.headR, "right", height - 28);
    draw(cfg.footL, "left", 20);
    draw(cfg.footM, "center", 20);
    draw(cfg.footR, "right", 20);
  });
  return drawn;
}

export async function applyWatermark(pdf, cfg) {
  const text = (cfg.text || "").trim();
  if (!text) throw new Error("Bitte einen Wasserzeichen-Text angeben (Parameter 'text').");
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = pdf.getPages();
  const size = Math.min(160, Math.max(12, cfg.size || 52));
  const color = hexToRgb(cfg.color || "#DC2626");
  const angle = Number(cfg.angle) || 0;
  const opacity = Math.min(1, Math.max(0.05, (cfg.opacity || 20) / 100));
  let drawn = 0;
  pages.forEach((page, i) => {
    const n = i + 1;
    if (cfg.range === "odd" && n % 2 === 0) return;
    if (cfg.range === "even" && n % 2 === 1) return;
    const { width, height } = page.getSize();
    const tw = font.widthOfTextAtSize(text, size);
    page.drawText(escapeWinAnsi(text), {
      x: width / 2 - (tw * Math.cos((angle * Math.PI) / 180)) / 2,
      y: height / 2 - (tw * Math.sin((angle * Math.PI) / 180)) / 2 - size / 2,
      size, font, color, rotate: degrees(angle), opacity,
    });
    drawn++;
  });
  return drawn;
}

/* ---------- Annotationen zeichnen ---------- */

export async function drawAnnotations(pdf, annotations) {
  const fonts = {
    sans: await pdf.embedFont(StandardFonts.Helvetica),
    sansBold: await pdf.embedFont(StandardFonts.HelveticaBold),
    serif: await pdf.embedFont(StandardFonts.TimesRoman),
    mono: await pdf.embedFont(StandardFonts.Courier),
  };
  const pages = pdf.getPages();
  let drawn = 0;
  for (const a of annotations) {
    const page = pages[(a.page || 1) - 1];
    if (!page) continue;
    const color = hexToRgb(a.color || "#2563EB");
    const lw = Math.max(0.5, a.lineWidth || 2);
    const common = { borderColor: color, borderWidth: lw, borderOpacity: 1 };
    if (a.type === "text") {
      const lines = String(a.text || "").split("\n");
      const size = Math.min(96, Math.max(4, a.size || 14));
      const font = a.bold ? fonts.sansBold : (a.family === "serif" ? fonts.serif : (a.family === "mono" ? fonts.mono : fonts.sans));
      let y = a.y;
      for (const line of lines) {
        page.drawText(escapeWinAnsi(line), { x: a.x, y, size, font, color });
        y -= size * 1.25;
      }
    } else if (a.type === "rect") {
      page.drawRectangle({ x: a.x, y: a.y, width: a.w, height: a.h,
        color: a.fill ? hexToRgb(a.fill) : undefined,
        opacity: a.fill ? (a.fillOpacity ?? 1) : 0, ...common });
    } else if (a.type === "ellipse") {
      page.drawEllipse({ x: a.x + a.w / 2, y: a.y + a.h / 2, xScale: a.w / 2, yScale: a.h / 2,
        color: a.fill ? hexToRgb(a.fill) : undefined,
        opacity: a.fill ? (a.fillOpacity ?? 1) : 0, ...common });
    } else if (a.type === "highlight") {
      page.drawRectangle({ x: Math.min(a.x, a.x + a.w), y: Math.min(a.y, a.y + a.h),
        width: Math.abs(a.w), height: Math.abs(a.h),
        color: hexToRgb(a.color || "#FDE047"), opacity: a.opacity ?? 0.4 });
    } else if (a.type === "line" || a.type === "arrow") {
      page.drawLine({ start: { x: a.x, y: a.y }, end: { x: a.x2, y: a.y2 },
        color, thickness: lw });
      if (a.type === "arrow") {
        const ang = Math.atan2(a.y2 - a.y, a.x2 - a.x);
        const len = Math.min(14, 4 + lw * 3);
        for (const off of [0.42, -0.42]) {
          page.drawLine({
            start: { x: a.x2, y: a.y2 },
            end: { x: a.x2 - len * Math.cos(ang + off), y: a.y2 - len * Math.sin(ang + off) },
            color, thickness: lw,
          });
        }
      }
    } else {
      throw new Error(`Unbekannter Annotationstyp "${a.type}". Erlaubt: text, rect, ellipse, highlight, line, arrow.`);
    }
    drawn++;
  }
  return drawn;
}

/* ---------- Metadaten ---------- */

export function readMetadata(pdf) {
  return {
    title: pdf.getTitle() || null,
    author: pdf.getAuthor() || null,
    subject: pdf.getSubject() || null,
    keywords: pdf.getKeywords() || null,
    creator: pdf.getCreator() || null,
    producer: pdf.getProducer() || null,
  };
}

export function applyMetadata(pdf, set) {
  if (set.title !== undefined) pdf.setTitle(set.title);
  if (set.author !== undefined) pdf.setAuthor(set.author);
  if (set.subject !== undefined) pdf.setSubject(set.subject);
  if (set.keywords !== undefined) {
    pdf.setKeywords(Array.isArray(set.keywords) ? set.keywords : String(set.keywords).split(",").map((s) => s.trim()).filter(Boolean));
  }
  pdf.setProducer("Blattgold");
}

/* ---------- Passwortschutz (Cantoo, lazy) ---------- */

export async function protectPdf(path, password) {
  let Cantoo;
  try { Cantoo = await import("@cantoo/pdf-lib"); }
  catch {
    throw new Error("Passwortschutz benoetigt @cantoo/pdf-lib. Installiere es mit: npm install --prefix <mcp-Ordner> @cantoo/pdf-lib");
  }
  const data = await readFile(path);
  const pdf = await Cantoo.PDFDocument.load(data, { ignoreEncryption: true });
  pdf.encrypt({
    userPassword: password,
    ownerPassword: password,
    permissions: { printing: "highResolution", copying: false, modifying: false },
  });
  return pdf.save();
}

/* ---------- Anhänge ---------- */

export async function readAttachments(path, password) {
  const doc = await openForText(path, password);
  const atts = await doc.getAttachments();
  const out = Object.keys(atts || {}).map((key) => ({
    name: atts[key].filename || key,
    bytes: (atts[key].content || []).length,
  }));
  await doc.destroy();
  return out;
}
