/* Blattgold – 100 % lokaler PDF-Editor im Browser.
   Made in Europe with Mistral AI. */

"use strict";

/* ---------- Konstanten & State ---------- */

const PDFJS_VERSION = "3.11.174";
pdfjsLib.GlobalWorkerOptions.workerSrc =
  `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.js`;

const { PDFDocument, StandardFonts, rgb, degrees, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList } = PDFLib;
const PDFLibCore = PDFLib; /* Original-Bibliothek einfrieren — Cantoo tauscht window.PDFLib aus */

const state = {
  bytes: null,            // Uint8Array der aktuell geladenen PDF
  pdfDoc: null,           // pdf.js Dokument
  pageAnnotations: [],    // pro Seitenindex: Array von Annotationen (PDF-Koordinaten)
  tool: "select",
  color: "#1F2328",
  size: 12,
  scale: 1.0,
  currentPage: 0,
  signatureDataUrl: null,
  pendingImage: null,     // DataURL, die beim nächsten Klick platziert wird
  pendingStamp: null,     // Stempel-Konfiguration, die beim nächsten Klick platziert wird
  extractedText: null,
  extractionPromise: null,
  rendering: false,
  dirty: false,
  search: null,    // { query, matches: [{page,x,y,w,h}], current }
  textItems: {},   // pro Seite: Textzeilen aus dem Original (für Klick-auf-Text-Bearbeitung)
  sel: [],         // Mehrfachauswahl: [{ page, idx }]
  formFields: [],  // AcroForm-Felder: [{ page, name, type, x, y, w, h, options, multiline, maxLength, radioValue, readOnly }]
  formValues: {},  // aktueller Wert je Feldname
  outline: null,   // Lesezeichen: [{ title, page }]
  tabs: [],        // geöffnete Dokumente (Tab-Snapshots)
  activeTabId: null,
  fillOn: false,
  fillColor: "#FDE68A",
  highlightColor: "#FACC15",
  lineWidth: 2,
};

/* „dirty“ als Eigenschaft: jede Änderung aktualisiert die Statusanzeige in der Kopfleiste */
{
  let dirty = false;
  Object.defineProperty(state, "dirty", {
    get: () => dirty,
    set: (v) => {
      v = !!v;
      if (v) state.changeSeq = (state.changeSeq || 0) + 1;
      if (v === dirty) return;
      dirty = v;
      updateChrome();
    },
    enumerable: true,
  });
}

let dragThumb = null; // Seitenbild, das gerade per Drag & Drop sortiert wird

/* ---------- Undo / Redo (eine gemeinsame History fuer Annotations- und
   Dokument-Aenderungen; Eintraege mit 'bytes' stellen die ganze Datei her) ---------- */

const history = { stack: [], pos: -1 };
const DOC_SNAPSHOT_LIMIT = 10;

function snap() {
  return JSON.stringify(state.pageAnnotations);
}

function resetHistory() {
  history.stack = [{ ann: snap(), bytes: state.bytes ? state.bytes.slice(0) : null }];
  history.pos = 0;
  updateChrome();
}

function pushHistory() {
  history.stack = history.stack.slice(0, history.pos + 1);
  history.stack.push({ ann: snap(), bytes: null });
  trimHistory();
  history.pos = history.stack.length - 1;
  updateChrome();
}

/* Nach einer Byte-Aenderung (Wasserzeichen, Kopf-/Fusszeile, OCR, Seitenoperation, …):
   vorherige Bytes am bisherigen Top-Eintrag sichern, neuen Zustand als Byte-Eintrag pushen. */
function pushDocHistory(oldBytes) {
  history.stack = history.stack.slice(0, history.pos + 1);
  const prev = history.stack[history.pos];
  if (prev && !prev.bytes && oldBytes) prev.bytes = oldBytes.slice(0);
  history.stack.push({ ann: snap(), bytes: state.bytes.slice(0) });
  trimHistory();
  history.pos = history.stack.length - 1;
  updateChrome();
}

function trimHistory() {
  while (history.stack.filter((e) => e.bytes).length > DOC_SNAPSHOT_LIMIT) {
    const i = history.stack.findIndex((e) => e.bytes);
    history.stack.splice(i, 1);
  }
  while (history.stack.length > 60) history.stack.shift();
}

/* Billiger Vergleich: Laenge + Kopf + Schwanz reichen praktisch aus */
function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const n = Math.min(2048, a.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  for (let i = 0; i < n; i++) if (a[a.length - 1 - i] !== b[b.length - 1 - i]) return false;
  return true;
}

async function restoreHistoryEntry(entry) {
  if (entry.bytes && !sameBytes(state.bytes, entry.bytes)) {
    state.bytes = entry.bytes;
    state.pageAnnotations = JSON.parse(entry.ann);
    setSelection(null);
    state.extractedText = null;
    state.extractionPromise = null;
    await loadDocument(true);
    state.currentPage = Math.min(state.currentPage, state.pdfDoc.numPages - 1);
    updatePageLabel();
    renderOutline();
    state.dirty = history.pos > 0;
    updateChrome();
    state.pageAnnotations.forEach((_, i) => updateThumbBadge(i));
  } else {
    applySnapshot(entry.ann);
  }
}

/* Mehrere schnelle Aktionen (z. B. Pfeiltasten) zu einem Undo-Schritt zusammenfassen */
let lastCoalesce = null;
function pushHistoryCoalesced(tag) {
  const now = Date.now();
  if (lastCoalesce && lastCoalesce.tag === tag && now - lastCoalesce.t < 900 && history.pos > 0
    && !history.stack[history.pos].bytes) {
    history.stack.splice(history.pos, 1);
  }
  lastCoalesce = { tag, t: now };
  pushHistory();
}

let pairSeq = 0; /* koppelt Ersatz-Text mit seiner Abdeckung */

function applySnapshot(json) {
  state.pageAnnotations = JSON.parse(json);
  setSelection(null);
  redrawAllOverlays();
  state.pageAnnotations.forEach((_, i) => updateThumbBadge(i));
  state.dirty = history.pos > 0;
  updateChrome();
}

function undo() {
  if (!state.bytes || history.pos <= 0) {
    toastInfo("Nichts rückgängig zu tun.");
    return;
  }
  history.pos--;
  updateChrome();
  restoreHistoryEntry(history.stack[history.pos]).catch((err) => console.error(err));
}

function redo() {
  if (!state.bytes || history.pos >= history.stack.length - 1) {
    toastInfo("Nichts wiederherzustellen.");
    return;
  }
  history.pos++;
  updateChrome();
  restoreHistoryEntry(history.stack[history.pos]).catch((err) => console.error(err));
}

/* ---------- DOM ---------- */

const $ = (id) => document.getElementById(id);
const viewer = $("viewer");
const dropZone = $("dropZone");
const loading = $("loading");
const fileInput = $("fileInput");
const imageInput = $("imageInput");
const mergeInput = $("mergeInput");
const thumbList = $("thumbList");

/* ---------- Hilfe: Farbwandlung ---------- */

function hexToRgb(hex) {
  const m = hex.replace("#", "");
  return rgb(
    parseInt(m.substring(0, 2), 16) / 255,
    parseInt(m.substring(2, 4), 16) / 255,
    parseInt(m.substring(4, 6), 16) / 255
  );
}

/* ---------- Datei öffnen ---------- */

async function openFile(file) {
  if (!file || file.type !== "application/pdf") {
    alert("Bitte eine gültige PDF-Datei auswählen.");
    return;
  }
  loading.classList.remove("hidden");
  try {
    const buffer = await file.arrayBuffer();
    if (state.bytes) captureCurrentTab();
    state.bytes = new Uint8Array(buffer);
    state.fileName = file.name;
    state.pageAnnotations = [];
    state.sel = [];
    state.formValues = {};
    state.extractedText = null;
    state.extractionPromise = null;
    state.currentPage = 0;
    state.savedAt = null;
    setTool("select");
    await loadDocument();
    state.activeTabId = "t" + tabSeq++;
    state.tabs.push({
      id: state.activeTabId, name: state.fileName, bytes: state.bytes,
      annotations: state.pageAnnotations, formValues: { ...state.formValues },
      outline: state.outline, currentPage: state.currentPage, savedAt: null, dirty: false,
    });
    renderTabs();
    dropZone.classList.add("hidden");
    viewer.classList.remove("hidden");
  } catch (err) {
    console.error(err);
    alert("Die PDF-Datei konnte nicht geöffnet werden: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
}

async function loadDocument(keepHistory = false) {
  /* Beobachter des alten Dokuments zuerst stoppen, sonst rendern sie Seiten eines bereits zerstörten Dokuments */
  if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
  if (lazyObserver) { lazyObserver.disconnect(); lazyObserver = null; }
  if (state.pdfDoc) state.pdfDoc.destroy();
  state.pdfDoc = await pdfjsLib.getDocument({ data: state.bytes.slice(0) }).promise;
  state.textItems = {};
  state.pendingImage = null;  /* ausstehende Platzierungen nicht ueber Dokumentgrenzen tragen */
  state.pendingStamp = null;
  state.formFields = [];
  try { state.formFields = await parseFormFields(); }
  catch (err) { console.warn("Formularfelder konnten nicht gelesen werden:", err); }
  state.outline = null;
  try { state.outline = await readOutline(); }
  catch (err) { console.warn("Lesezeichen konnten nicht gelesen werden:", err); }
  if (state.pageAnnotations.length !== state.pdfDoc.numPages) {
    const ann = state.pageAnnotations;
    state.pageAnnotations = Array.from(
      { length: state.pdfDoc.numPages },
      (_, i) => ann[i] || []
    );
  }
  state.dirty = false;
  state.search = null;
  updateSearchUI();
  if (!keepHistory) resetHistory();
  viewer.dataset.pageIn = "1";
  await renderAll();
  await renderThumbs();
  renderOutline();
  updateChrome();
}

/* ---------- Formularfelder (AcroForm) ---------- */

async function parseFormFields() {
  const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
  const form = pdf.getForm();
  const pageRefs = new Map(pdf.getPages().map((p, i) => [p.ref, i]));
  const out = [];
  for (const f of form.getFields()) {
    const name = f.getName();
    let type = "text", options = [], multiline = false, maxLength = 0;
    let value = "";
    if (f instanceof PDFTextField) {
      type = "text";
      multiline = f.isMultiline();
      maxLength = f.getMaxLength() || 0;
      value = f.getText() || "";
    } else if (f instanceof PDFCheckBox) {
      type = "checkbox";
      value = f.isChecked();
    } else if (f instanceof PDFRadioGroup) {
      type = "radio";
      options = f.getOptions();
      value = f.getSelected() || "";
    } else if (f instanceof PDFDropdown) {
      type = "dropdown";
      options = f.getOptions();
      value = (f.getSelected() || [])[0] || "";
    } else if (f instanceof PDFOptionList) {
      type = "dropdown";
      options = f.getOptions();
      value = (f.getSelected() || [])[0] || "";
    } else {
      continue;
    }
    if (!(name in state.formValues)) state.formValues[name] = value;
    const widgets = f.acroField.getWidgets();
    widgets.forEach((w, wi) => {
      let page = 0;
      try { page = pageRefs.get(w.P()) ?? 0; } catch { page = 0; }
      const r = w.getRectangle();
      out.push({
        name, type, page,
        x: r.x, y: r.y, w: r.width, h: r.height,
        options, multiline, maxLength,
        radioValue: type === "radio" ? (options[wi] ?? String(wi)) : undefined,
        readOnly: f.isReadOnly(),
      });
    });
  }
  return out;
}

function applyFormValues(pdf) {
  const names = state.formValues ? Object.keys(state.formValues) : [];
  if (!names.length) return;
  let form;
  try { form = pdf.getForm(); } catch { return; }
  for (const name of names) {
    const val = state.formValues[name];
    try {
      const f = form.getField(name);
      if (f instanceof PDFTextField) f.setText(String(val ?? ""));
      else if (f instanceof PDFCheckBox) { val ? f.check() : f.uncheck(); }
      else if (f instanceof PDFRadioGroup) { if (val) f.select(val); }
      else if (f instanceof PDFDropdown) { if (val) f.select(val); }
      else if (f instanceof PDFOptionList) { if (val) f.select(val); }
    } catch (err) { console.warn("Formularfeld \"" + name + "\" konnte nicht gesetzt werden:", err); }
  }
  try { form.updateFieldAppearances(); } catch (err) { console.warn("Formular-Optik konnte nicht aktualisiert werden:", err); }
}

function buildFormLayer(rec) {
  const layer = document.createElement("div");
  layer.className = "form-layer" + (state.tool !== "select" ? " pointer-off" : "");
  const fields = state.formFields.filter((f) => f.page === rec.i);
  for (const f of fields) {
    const [x1, y1] = rec.viewport.convertToViewportPoint(f.x, f.y);
    const [x2, y2] = rec.viewport.convertToViewportPoint(f.x + f.w, f.y + f.h);
    const left = Math.min(x1, x2), top = Math.min(y1, y2);
    const wpx = Math.max(4, Math.abs(x2 - x1)), hpx = Math.max(4, Math.abs(y2 - y1));
    let el;
    if (f.type === "text") {
      el = document.createElement(f.multiline ? "textarea" : "input");
      if (!f.multiline) el.type = "text";
      el.value = state.formValues[f.name] ?? "";
      if (f.maxLength) el.maxLength = f.maxLength;
      el.style.fontSize = Math.max(9, Math.min(hpx * 0.62, 18)) + "px";
      el.addEventListener("input", () => {
        state.formValues[f.name] = el.value;
        state.dirty = true;
      });
    } else if (f.type === "checkbox") {
      el = document.createElement("input");
      el.type = "checkbox";
      el.checked = state.formValues[f.name] === true;
      el.style.width = Math.min(hpx, wpx) + "px";
      el.style.height = Math.min(hpx, wpx) + "px";
      el.addEventListener("change", () => {
        state.formValues[f.name] = el.checked;
        state.dirty = true;
      });
    } else if (f.type === "radio") {
      el = document.createElement("input");
      el.type = "radio";
      el.name = "formradio_" + f.name;
      el.value = f.radioValue ?? "";
      el.checked = state.formValues[f.name] === f.radioValue;
      el.style.width = Math.min(hpx, wpx) + "px";
      el.style.height = Math.min(hpx, wpx) + "px";
      el.addEventListener("change", () => {
        state.formValues[f.name] = f.radioValue;
        state.dirty = true;
      });
    } else {
      el = document.createElement("select");
      for (const opt of f.options) {
        const o = document.createElement("option");
        o.value = opt; o.textContent = opt;
        el.appendChild(o);
      }
      if (state.formValues[f.name]) el.value = state.formValues[f.name];
      el.style.fontSize = Math.max(9, Math.min(hpx * 0.62, 16)) + "px";
      el.addEventListener("change", () => {
        state.formValues[f.name] = el.value;
        state.dirty = true;
      });
    }
    el.className = "form-field";
    if (f.readOnly) el.readOnly = true, el.disabled = true;
    el.style.left = left + "px";
    el.style.top = top + "px";
    el.style.width = wpx + "px";
    el.style.height = hpx + "px";
    layer.appendChild(el);
  }
  return layer;
}

/* ---------- Rendering ---------- */

/* Seiten werden erst gerendert, wenn sie sichtbar sind (schnell bei großen Dokumenten) */
let lazyObserver = null;
let thumbObserver = null;

async function renderPageNow(rec) {
  if (rec.done) return;
  rec.done = true;
  try {
    await rec.page.render({ canvasContext: rec.ctx, viewport: rec.viewport }).promise;
    drawAnnotations(rec.i, rec.overlay, rec.viewport);
    drawSelection(rec.overlay, rec.viewport, state.scale, rec.i);
  } catch (err) {
    console.warn("Seite " + (rec.i + 1) + " konnte nicht gerendert werden:", err);
  }
}

async function renderAll() {
  if (state.rendering) { state.pendingRender = true; return; }
  state.rendering = true;
  try {

  /* Scroll-Position über das Zoomen hinweg bewahren (verankert auf der obersten sichtbaren Seite) */
  const scroller = viewer.parentElement;
  let anchor = null;
  if (viewer.children.length && scroller) {
    const vTop = scroller.getBoundingClientRect().top;
    let best = null, bestDist = Infinity;
    viewer.querySelectorAll(".page-wrap").forEach((w) => {
      const d = Math.abs(w.getBoundingClientRect().top - vTop);
      if (d < bestDist) { bestDist = d; best = w; }
    });
    if (best) anchor = { pageIndex: +best.dataset.pageIndex, offset: best.getBoundingClientRect().top - vTop };
  }

  viewer.innerHTML = "";
  if (lazyObserver) lazyObserver.disconnect();

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pageEls = [];

  for (let i = 0; i < state.pdfDoc.numPages; i++) {
    const page = await state.pdfDoc.getPage(i + 1);
    const viewport = page.getViewport({ scale: state.scale });

    const wrap = document.createElement("div");
    wrap.className = "page-wrap";
    wrap.dataset.pageIndex = i;
    if (viewer.dataset.pageIn === "1") {
      wrap.classList.add("page-in");
      wrap.style.animationDelay = Math.min(i * 24, 216) + "ms";
    }
    wrap.style.width = viewport.width + "px";
    wrap.style.containIntrinsicSize = "auto " + viewport.width + "px " + (viewport.height + 28) + "px";

    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = viewport.width + "px";
    canvas.style.height = viewport.height + "px";
    wrap.appendChild(canvas);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    const overlay = document.createElement("canvas");
    overlay.className = "annot-canvas";
    overlay.width = Math.floor(viewport.width * dpr);
    overlay.height = Math.floor(viewport.height * dpr);
    overlay.style.width = viewport.width + "px";
    overlay.style.height = viewport.height + "px";
    const octx = overlay.getContext("2d");
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    wrap.appendChild(overlay);

    if (state.formFields.length) wrap.appendChild(buildFormLayer({ i, viewport }));

    const label = document.createElement("div");
    label.className = "page-label";
    label.textContent = `Seite ${i + 1} / ${state.pdfDoc.numPages}`;
    wrap.appendChild(label);

    viewer.appendChild(wrap);
    attachOverlayHandlers(overlay, i, page, viewport, state.scale);
    pageEls.push({ wrap, page, viewport, canvas, ctx, overlay, i, done: false });

    const thumb = thumbList.querySelector(`[data-page-index="${i}"]`);
    if (thumb) thumb.classList.toggle("active", i === state.currentPage);
  }
  delete viewer.dataset.pageIn; /* Fade-in nur beim ersten Aufbau nach dem Oeffnen */

  /* Sichtbare Seiten sofort rendern, den Rest beim Scrollen nachreichen */
  lazyObserver = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const rec = pageEls.find((r) => r.wrap === en.target);
        if (rec) {
          lazyObserver.unobserve(rec.wrap);
          renderPageNow(rec);
        }
      }
    },
    { root: scroller, rootMargin: "600px 0px" }
  );
  const scTop = scroller ? scroller.getBoundingClientRect().top : 0;
  const scBottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
  for (const rec of pageEls) {
    const r = rec.wrap.getBoundingClientRect();
    if (r.top < scBottom + 600 && r.bottom > scTop - 600) renderPageNow(rec);
    else lazyObserver.observe(rec.wrap);
  }

  if (anchor && scroller) {
    const el = viewer.querySelector(`.page-wrap[data-page-index="${anchor.pageIndex}"]`);
    if (el) {
      /* sofort springen, nicht smooth — hier wird nur die Zoom-Position wiederhergestellt */
      const prevBehavior = scroller.style.scrollBehavior;
      scroller.style.scrollBehavior = "auto";
      scroller.scrollTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - anchor.offset;
      scroller.style.scrollBehavior = prevBehavior;
    }
  }
  updateZoomLabel();
  } finally {
    state.rendering = false;
    if (state.pendingRender) { state.pendingRender = false; renderAll(); }
  }
}

function getOverlayCtx(overlay) {
  const ctx = overlay.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/* Bild-Cache: Data-URLs werden nur einmal dekodiert, nicht bei jedem Neuzeichnen */
const imgCache = new Map();
function primeImageCache(dataUrl, img) {
  if (dataUrl && !imgCache.has(dataUrl)) imgCache.set(dataUrl, img);
  if (imgCache.size > 24) imgCache.delete(imgCache.keys().next().value);
}
function drawCachedImage(ctx, dataUrl, x, y, w, h) {
  let img = imgCache.get(dataUrl);
  if (!img) {
    img = new Image();
    img.onload = () => { if (state.pdfDoc) redrawAllOverlays(); };
    img.src = dataUrl;
    primeImageCache(dataUrl, img);
  }
  if (img.complete && img.naturalWidth > 0) ctx.drawImage(img, x, y, w, h);
}

/* Zeigt bereits vorgenommene Annotationen auf dem Overlay */
function drawAnnotations(pageIndex, overlay, viewport) {
  const ctx = getOverlayCtx(overlay);
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  const anns = state.pageAnnotations[pageIndex] || [];
  for (const a of anns) {
    if (a.type === "draw") {
      if (!a.points || a.points.length < 2) continue;
      const pts = a.points.map((p) => viewport.convertToViewportPoint(p[0], p[1]));
      ctx.strokeStyle = a.color;
      ctx.lineWidth = a.width * state.scale;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.stroke();
    } else if (a.type === "highlight" || a.type === "whiteout" || a.type === "redact") {
      ctx.fillStyle = a.type === "highlight" ? a.color + "59"
        : (a.color || (a.type === "redact" ? "#000000" : "#ffffff"));
      if (a.angle !== undefined) {
        const [rx, ry] = viewport.convertToViewportPoint(a.x, a.y);
        ctx.save();
        ctx.translate(rx, ry);
        ctx.rotate(-a.angle);
        ctx.fillRect(0, -a.h * state.scale, a.w * state.scale, a.h * state.scale);
        ctx.restore();
      } else {
        const [x, yTop] = viewport.convertToViewportPoint(a.x, a.y + a.h);
        ctx.fillRect(x, yTop, a.w * state.scale, a.h * state.scale);
      }
    } else if (a.type === "text") {
      ctx.fillStyle = a.color;
      ctx.font = fontFor(a, state.scale);
      if (a.angle !== undefined) {
        const [bx, by] = viewport.convertToViewportPoint(a.x, a.y);
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(-a.angle);
        ctx.textBaseline = "alphabetic";
        a.text.split("\n").forEach((line, k) => ctx.fillText(line, 0, k * a.size * state.scale * 1.25));
        ctx.restore();
      } else {
        const [x, y] = viewport.convertToViewportPoint(a.x, a.y);
        ctx.textBaseline = "top";
        a.text.split("\n").forEach((line, k) => ctx.fillText(line, x, y + k * a.size * state.scale * 1.25));
      }
    } else if (a.type === "rect" || a.type === "ellipse") {
      const [x, yTop] = viewport.convertToViewportPoint(a.x, a.y + a.h);
      ctx.strokeStyle = a.color;
      ctx.lineWidth = (a.lineWidth || 1) * state.scale;
      if (a.type === "rect") {
        if (a.fill) {
          ctx.fillStyle = a.fill;
          ctx.fillRect(x, yTop, a.w * state.scale, a.h * state.scale);
        }
        ctx.strokeRect(x, yTop, a.w * state.scale, a.h * state.scale);
      } else {
        ctx.beginPath();
        ctx.ellipse(
          x + (a.w * state.scale) / 2, yTop + (a.h * state.scale) / 2,
          Math.abs(a.w * state.scale) / 2, Math.abs(a.h * state.scale) / 2,
          0, 0, Math.PI * 2
        );
        if (a.fill) {
          ctx.fillStyle = a.fill;
          ctx.fill();
        }
        ctx.stroke();
      }
    } else if (a.type === "line" || a.type === "arrow") {
      const [x1, y1] = viewport.convertToViewportPoint(a.x1, a.y1);
      const [x2, y2] = viewport.convertToViewportPoint(a.x2, a.y2);
      ctx.strokeStyle = a.color;
      ctx.lineWidth = (a.lineWidth || 1) * state.scale;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (a.type === "arrow") {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const len = Math.max(9, (a.lineWidth || 1) * state.scale * 3.2);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - len * Math.cos(ang - 0.42), y2 - len * Math.sin(ang - 0.42));
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - len * Math.cos(ang + 0.42), y2 - len * Math.sin(ang + 0.42));
        ctx.stroke();
      }
    } else if (a.type === "measure") {
      const [x1, y1] = viewport.convertToViewportPoint(a.x1, a.y1);
      const [x2, y2] = viewport.convertToViewportPoint(a.x2, a.y2);
      strokeMeasure(ctx, x1, y1, x2, y2, a.color, (a.lineWidth || 1) * state.scale);
      drawMeasureLabel(
        ctx, (x1 + x2) / 2, (y1 + y2) / 2,
        measureLabelPt(a.x1, a.y1, a.x2, a.y2), a.color, state.scale
      );
    } else if (a.type === "image") {
      const [x, yTop] = viewport.convertToViewportPoint(a.x, a.y + a.h);
      drawCachedImage(ctx, a.dataUrl, x, yTop, a.w * state.scale, a.h * state.scale);
    }
  }

  const s = state.search;
  if (s && s.matches.length) {
    for (let k = 0; k < s.matches.length; k++) {
      const m = s.matches[k];
      if (m.page !== pageIndex) continue;
      ctx.fillStyle = k === s.current ? "#F59E0B80" : "#FDE04766";
      if (m.angle !== undefined) {
        const [rx, ry] = viewport.convertToViewportPoint(m.x, m.y);
        ctx.save();
        ctx.translate(rx, ry);
        ctx.rotate(-m.angle);
        ctx.fillRect(0, -m.h * state.scale, m.w * state.scale, m.h * state.scale);
        if (k === s.current) {
          ctx.strokeStyle = "#D97706";
          ctx.lineWidth = 1;
          ctx.strokeRect(0, -m.h * state.scale, m.w * state.scale, m.h * state.scale);
        }
        ctx.restore();
      } else {
        const [x, yTop] = viewport.convertToViewportPoint(m.x, m.y + m.h);
        ctx.fillRect(x, yTop, m.w * state.scale, m.h * state.scale);
        if (k === s.current) {
          ctx.strokeStyle = "#D97706";
          ctx.lineWidth = 1;
          ctx.strokeRect(x, yTop, m.w * state.scale, m.h * state.scale);
        }
      }
    }
  }
}

/* ---------- Overlay-Interaktion ---------- */

function overlayPos(overlay, e) {
  const rect = overlay.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

function bboxOfAnnotation(a, viewport, scale) {
  let corners;
  if (a.type === "draw") {
    corners = a.points;
  } else if (a.angle !== undefined) {
    const cos = Math.cos(a.angle), sin = Math.sin(a.angle);
    let w, h;
    if (a.type === "text") {
      const ls = a.text.split("\n");
      w = Math.max(...ls.map((l) => l.length)) * a.size * 0.62;
      h = ls.length * a.size * 1.25;
    } else {
      w = a.w; h = a.h;
    }
    const ux = -sin * h, uy = cos * h;
    corners = [
      [a.x, a.y],
      [a.x + cos * w, a.y + sin * w],
      [a.x + cos * w + ux, a.y + sin * w + uy],
      [a.x + ux, a.y + uy],
    ];
  } else if (a.type === "text") {
    const lines = a.text.split("\n");
    const w = Math.max(...lines.map((l) => l.length)) * a.size * 0.62;
    const h = lines.length * a.size * 1.25;
    corners = [[a.x, a.y], [a.x + w, a.y], [a.x, a.y - h], [a.x + w, a.y - h]];
  } else if (a.type === "line" || a.type === "arrow" || a.type === "measure") {
    corners = [[a.x1, a.y1], [a.x2, a.y2]];
  } else {
    corners = [[a.x, a.y], [a.x + a.w, a.y], [a.x, a.y + a.h], [a.x + a.w, a.y + a.h]];
  }
  const vp = corners.map((c) => viewport.convertToViewportPoint(c[0], c[1]));
  const xs = vp.map((p) => p[0]);
  const ys = vp.map((p) => p[1]);
  return {
    x: Math.min(...xs), y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}

function hitTestAnnotation(pageIndex, viewport, scale, px, py) {
  const anns = state.pageAnnotations[pageIndex] || [];
  for (let i = anns.length - 1; i >= 0; i--) {
    const b = bboxOfAnnotation(anns[i], viewport, scale);
    const pad = anns[i].type === "draw" ? 8 : 4;
    if (px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad) return i;
  }
  return -1;
}

function moveAnnotation(a, dx, dy) {
  if (a.type === "draw") {
    a.points = a.points.map((p) => [p[0] + dx, p[1] + dy]);
  } else if (a.type === "line" || a.type === "arrow" || a.type === "measure") {
    a.x1 += dx; a.y1 += dy;
    a.x2 += dx; a.y2 += dy;
  } else {
    a.x += dx;
    a.y += dy;
  }
}

/* Verschiebt Ersatz-Text zusammen mit seiner Abdeckung */
function movePaired(pageIndex, a, dx, dy) {
  moveAnnotation(a, dx, dy);
  if (a.pair !== undefined) {
    const partner = (state.pageAnnotations[pageIndex] || []).find((x) => x !== a && x.pair === a.pair);
    if (partner) moveAnnotation(partner, dx, dy);
  }
}

/* Hält Annotationen auf der Seite (nichts verschwindet halb außerhalb) */
function clampAnnotation(a, pw, ph) {
  const cx = (v) => Math.min(Math.max(v, 0), pw);
  const cy = (v) => Math.min(Math.max(v, 0), ph);
  if (a.type === "draw") {
    a.points = a.points.map((p) => [cx(p[0]), cy(p[1])]);
  } else if (a.type === "line" || a.type === "arrow" || a.type === "measure") {
    a.x1 = cx(a.x1); a.y1 = cy(a.y1);
    a.x2 = cx(a.x2); a.y2 = cy(a.y2);
  } else if (a.angle === undefined && a.w !== undefined) {
    a.x = cx(a.x);
    a.y = cy(a.y);
    a.w = Math.max(0, Math.min(a.w, pw - a.x));
    a.h = Math.max(0, Math.min(a.h, ph - a.y));
  } else {
    a.x = cx(a.x);
    a.y = cy(a.y);
  }
}

function setSelection(items) {
  const prev = state.sel;
  state.sel = items ? items.filter(Boolean) : [];
  return prev && prev.length ? prev : null;
}

function drawSelection(overlay, viewport, scale, pageIndex) {
  const ctx = getOverlayCtx(overlay);
  for (const sel of state.sel) {
    if (sel.page !== pageIndex) continue;
    const a = (state.pageAnnotations[pageIndex] || [])[sel.idx];
    if (!a) continue;
    const b = bboxOfAnnotation(a, viewport, scale);
    ctx.save();
    ctx.strokeStyle = "#2563EB";
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
    ctx.restore();
  }
}

function shapeLineWidth() {
  return state.lineWidth;
}

/* Schriftfamilie des Originals übernehmen (pdf.js meldet serif/sans-serif/monospace) */
function familyStack(family) {
  if (family === "serif") return "Georgia, 'Times New Roman', serif";
  if (family === "mono") return "'Courier New', monospace";
  return "Arial, Helvetica, sans-serif";
}

function isBold(a) {
  return a.bold !== undefined ? a.bold : !a.family;
}

function fontFor(a, scale) {
  return `${isBold(a) ? "bold " : ""}${a.size * scale}px ${familyStack(a.family)}`;
}

/* Hintergrundfarbe neben der Textzeile abtasten, damit die Abdeckung unsichtbar ist */
function sampleBackground(overlay, hit, viewport) {
  try {
    const canvas = overlay.parentElement.querySelector("canvas");
    if (!canvas) return "#ffffff";
    const dpr = canvas.width / viewport.width;
    const ctx = canvas.getContext("2d");
    const pts = [
      [hit.x - 4, hit.y + hit.fs * 0.35],
      [hit.x + hit.w + 4, hit.y + hit.fs * 0.35],
    ];
    let r = 0, g = 0, b = 0;
    for (const [px, py] of pts) {
      const [vx, vy] = viewport.convertToViewportPoint(px, py);
      const sx = Math.max(0, Math.min(canvas.width - 1, Math.round(vx * dpr)));
      const sy = Math.max(0, Math.min(canvas.height - 1, Math.round(vy * dpr)));
      const d = ctx.getImageData(sx, sy, 1, 1).data;
      r += d[0]; g += d[1]; b += d[2];
    }
    const n = pts.length;
    const hex = (v) => Math.round(v / n).toString(16).padStart(2, "0");
    return "#" + hex(r) + hex(g) + hex(b);
  } catch {
    return "#ffffff";
  }
}

function attachOverlayHandlers(overlay, pageIndex, page, viewport, scale) {
  let drag = null;
  let currentPoints = [];

  const pw = viewport.width / scale, ph = viewport.height / scale;
  const toPdf = (x, y) => {
    const [px, py] = viewport.convertToPdfPoint(x, y);
    return [Math.min(Math.max(px, 0), pw), Math.min(Math.max(py, 0), ph)];
  };

  const redraw = () => {
    drawAnnotations(pageIndex, overlay, viewport);
    drawSelection(overlay, viewport, scale, pageIndex);
  };

  /* Stempel-Vorschau: halbtransparent am Cursor mitfahren, solange ein Stempel platziert wird */
  const drawStampPreview = (p) => {
    const st = state.pendingStamp;
    if (!st) return;
    redraw();
    const ctx = getOverlayCtx(overlay);
    const ang = st.angle ? (st.angle * Math.PI) / 180 : 0;
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = st.color;
    ctx.font = fontFor({ family: "sans", bold: true, size: st.size }, state.scale);
    ctx.translate(p.x, p.y);
    ctx.rotate(-ang);
    ctx.textBaseline = "alphabetic";
    ctx.fillText(st.text, 0, 0);
    ctx.restore();
  };
  overlay.addEventListener("pointermove", (e) => {
    if (state.pendingStamp && state.tool === "select" && !drag) {
      e.preventDefault();
      drawStampPreview(overlayPos(overlay, e));
    }
  });
  overlay.addEventListener("pointerleave", () => {
    if (state.pendingStamp && state.tool === "select") redraw();
  });

  overlay.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    overlay.setPointerCapture(e.pointerId);
    const p = overlayPos(overlay, e);

    if (state.pendingStamp && state.tool === "select") {
      placeStamp(overlay, p, pageIndex, viewport);
      return;
    }
    if (state.tool === "text") {
      openTextAt(overlay, p, pageIndex, viewport, scale);
      return;
    }
    if (state.tool === "image") {
      if (state.pendingImage) placeImage(overlay, p, pageIndex, viewport);
      else imageInput.click();
      return;
    }
    if (state.tool === "signature") {
      if (state.signatureDataUrl) placeSignature(overlay, p, pageIndex, viewport);
      else openSignatureModal(() => placeSignature(overlay, p, pageIndex, viewport));
      return;
    }
    if (["draw", "highlight", "whiteout", "redact", "rect", "ellipse", "line", "arrow", "measure"].includes(state.tool)) {
      drag = { mode: state.tool, start: p };
      currentPoints = [p];
      return;
    }

    const idx = hitTestAnnotation(pageIndex, viewport, scale, p.x, p.y);
    if (idx >= 0 && e.shiftKey) {
      const wasSel = state.sel.some((s) => s.page === pageIndex && s.idx === idx);
      setSelection(wasSel
        ? state.sel.filter((s) => !(s.page === pageIndex && s.idx === idx))
        : [...state.sel, { page: pageIndex, idx }]);
    } else if (idx >= 0) {
      const already = state.sel.some((s) => s.page === pageIndex && s.idx === idx);
      if (!already) setSelection([{ page: pageIndex, idx }]);
    } else {
      setSelection([]);
    }
    redraw();
    if (idx >= 0 && state.sel.some((s) => s.page === pageIndex)) {
      drag = { mode: "move", start: p, moved: false };
    }
  });

  overlay.addEventListener("pointermove", (e) => {
    const p = overlayPos(overlay, e);

    if (!drag) {
      if (state.tool === "select") {
        overlay.style.cursor =
          hitTestAnnotation(pageIndex, viewport, scale, p.x, p.y) >= 0 ? "move" : "default";
      }
      return;
    }

    if (drag.mode === "draw") {
      currentPoints.push(p);
      if (currentPoints.length >= 2) {
        const q = currentPoints[currentPoints.length - 2];
        const ctx = getOverlayCtx(overlay);
        ctx.strokeStyle = state.color;
        ctx.lineWidth = shapeLineWidth() * scale;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(q.x, q.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    } else if (drag.mode === "move") {
      const a1 = viewport.convertToPdfPoint(drag.start.x, drag.start.y);
      const a2 = viewport.convertToPdfPoint(p.x, p.y);
      const dx = a2[0] - a1[0], dy = a2[1] - a1[1];
      for (const s of state.sel) {
        if (s.page !== pageIndex) continue;
        const moved = state.pageAnnotations[pageIndex][s.idx];
        if (moved) {
          movePaired(pageIndex, moved, dx, dy);
          clampAnnotation(moved, pw, ph);
        }
      }
      drag.start = p;
      drag.moved = true;
      redraw();
      state.dirty = true;
    } else if (drag.mode === "highlight" || drag.mode === "whiteout" || drag.mode === "redact") {
      redraw();
      const ctx = getOverlayCtx(overlay);
      ctx.fillStyle = drag.mode === "highlight" ? state.highlightColor + "59"
        : drag.mode === "redact" ? "#000000" : "#ffffff";
      ctx.fillRect(Math.min(drag.start.x, p.x), Math.min(drag.start.y, p.y), Math.abs(p.x - drag.start.x), Math.abs(p.y - drag.start.y));
    } else if (drag.mode === "rect" || drag.mode === "ellipse") {
      redraw();
      const ctx = getOverlayCtx(overlay);
      const x = Math.min(drag.start.x, p.x);
      const y = Math.min(drag.start.y, p.y);
      const w = Math.abs(p.x - drag.start.x);
      const h = Math.abs(p.y - drag.start.y);
      ctx.strokeStyle = state.color;
      ctx.lineWidth = shapeLineWidth() * scale;
      if (drag.mode === "rect") {
        if (state.fillOn) {
          ctx.fillStyle = state.fillColor;
          ctx.fillRect(x, y, w, h);
        }
        ctx.strokeRect(x, y, w, h);
      } else {
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (state.fillOn) {
          ctx.fillStyle = state.fillColor;
          ctx.fill();
        }
        ctx.stroke();
      }
    } else if (drag.mode === "line" || drag.mode === "arrow") {
      redraw();
      const ctx = getOverlayCtx(overlay);
      ctx.strokeStyle = state.color;
      ctx.lineWidth = shapeLineWidth() * scale;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(drag.start.x, drag.start.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      if (drag.mode === "arrow") {
        const ang = Math.atan2(p.y - drag.start.y, p.x - drag.start.x);
        const len = Math.max(9, shapeLineWidth() * scale * 3.2);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - len * Math.cos(ang - 0.42), p.y - len * Math.sin(ang - 0.42));
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - len * Math.cos(ang + 0.42), p.y - len * Math.sin(ang + 0.42));
        ctx.stroke();
      }
    } else if (drag.mode === "measure") {
      redraw();
      const ctx = getOverlayCtx(overlay);
      drawMeasurePreview(ctx, viewport, scale, drag.start, p, state.color, shapeLineWidth());
    }
  });

  overlay.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    const p = overlayPos(overlay, e);

    if (d.mode === "move") {
      if (d.moved) pushHistory();
      return;
    }

    if (d.mode === "draw") {
      if (currentPoints.length >= 2) {
        const pdfPoints = currentPoints.map((pt) => toPdf(pt.x, pt.y));
        state.pageAnnotations[pageIndex].push({
          type: "draw",
          points: pdfPoints,
          color: state.color,
          width: shapeLineWidth(),
        });
        setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
        pushHistory();
      }
      currentPoints = [];
    } else if (d.mode === "highlight" || d.mode === "whiteout" || d.mode === "redact") {
      const x = Math.min(d.start.x, p.x);
      const y = Math.min(d.start.y, p.y);
      const w = Math.abs(p.x - d.start.x);
      const h = Math.abs(p.y - d.start.y);
      if (w > 3 && h > 3) {
        const [px, py] = toPdf(x, y + h);
        const [px2] = toPdf(x + w, y);
        state.pageAnnotations[pageIndex].push({
          type: d.mode,
          x: px, y: py,
          w: px2 - px, h: h / scale,
          color: d.mode === "whiteout" ? "#ffffff" : d.mode === "redact" ? "#000000" : state.highlightColor,
        });
        setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
        pushHistory();
      }
    } else if (d.mode === "rect" || d.mode === "ellipse") {
      const x = Math.min(d.start.x, p.x);
      const y = Math.min(d.start.y, p.y);
      const w = Math.abs(p.x - d.start.x);
      const h = Math.abs(p.y - d.start.y);
      if (w > 3 && h > 3) {
        const [x1, y1] = toPdf(x, y + h);
        const [x2, y2] = toPdf(x + w, y);
        state.pageAnnotations[pageIndex].push({
          type: d.mode,
          x: x1, y: y1, w: x2 - x1, h: y2 - y1,
          color: state.color,
          lineWidth: shapeLineWidth(),
          ...(state.fillOn ? { fill: state.fillColor } : {}),
        });
        setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
        pushHistory();
      }
    } else if (d.mode === "line" || d.mode === "arrow") {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > 6) {
        const [x1, y1] = toPdf(d.start.x, d.start.y);
        const [x2, y2] = toPdf(p.x, p.y);
        state.pageAnnotations[pageIndex].push({
          type: d.mode,
          x1, y1, x2, y2,
          color: state.color,
          lineWidth: shapeLineWidth(),
        });
        setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
        pushHistory();
      }
    } else if (d.mode === "measure") {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > 6) {
        const [x1, y1] = toPdf(d.start.x, d.start.y);
        const [x2, y2] = toPdf(p.x, p.y);
        state.pageAnnotations[pageIndex].push({
          type: "measure",
          x1, y1, x2, y2,
          color: state.color,
          lineWidth: shapeLineWidth(),
        });
        setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
        pushHistory();
      }
    } else {
      return;
    }

    drawAnnotations(pageIndex, overlay, viewport);
    drawSelection(overlay, viewport, scale, pageIndex);
    updateThumbBadge(pageIndex);
    state.dirty = true;
  });

  overlay.addEventListener("dblclick", (e) => {
    if (state.tool !== "select") return;
    const p = overlayPos(overlay, e);
    const idx = hitTestAnnotation(pageIndex, viewport, scale, p.x, p.y);
    if (idx < 0) return;
    const a = state.pageAnnotations[pageIndex][idx];
    if (a.type !== "text") return;
    openTextInput(overlay, p, pageIndex, viewport, scale, a, idx);
  });
}

/* --- Text-Werkzeug ---
   Klick auf bestehenden Text: Original wird überdeckt, editierbarer Ersatz
   an gleicher Stelle eingefügt. Klick auf freie Fläche: neuer Text. */

async function getTextItems(pageIndex) {
  if (state.textItems[pageIndex]) return state.textItems[pageIndex];
  const page = await state.pdfDoc.getPage(pageIndex + 1);
  const content = await page.getTextContent();
  const styles = content.styles || {};
  const normFamily = (ff) => (ff === "serif" ? "serif" : ff === "monospace" ? "mono" : "sans");

  const items = [];
  for (const it of content.items) {
    if (!it.str || !it.str.trim()) continue;
    const [a, b] = it.transform;
    const fs = Math.hypot(a, b) || Math.abs(it.transform[3]) || it.height || 12;
    items.push({
      x: it.transform[4], y: it.transform[5],
      w: it.width || 0, fs,
      angle: Math.atan2(b, a),
      family: normFamily(styles[it.fontName] && styles[it.fontName].fontFamily),
      str: it.str,
    });
  }

  const lines = [];
  for (const t of items) {
    const sin = Math.sin(t.angle), cos = Math.cos(t.angle);
    let line = lines.find((L) => {
      if (Math.abs(L.angle - t.angle) > 0.06) return false;
      const dx = t.x - L.x, dy = t.y - L.y;
      return Math.abs(dx * -sin + dy * cos) < Math.max(2, L.fs * 0.5);
    });
    if (!line) {
      line = { x: t.x, y: t.y, fs: t.fs, angle: t.angle, family: t.family, items: [] };
      lines.push(line);
    }
    if (t.fs > line.fs) line.fs = t.fs;
    line.items.push(t);
  }

  const result = [];
  for (const L of lines) {
    const sin = Math.sin(L.angle), cos = Math.cos(L.angle);
    const along = (t) => (t.x - L.x) * cos + (t.y - L.y) * sin;
    const sorted = L.items.slice().sort((p, q) => along(p) - along(q));
    const segs = [];
    for (const t of sorted) {
      const start = along(t);
      const last = segs[segs.length - 1];
      if (last && start - last.end < Math.max(2 * L.fs, 10)) {
        last.end = Math.max(last.end, start + t.w);
        last.items.push(t);
      } else {
        segs.push({ start, end: start + t.w, items: [t] });
      }
    }
    for (const seg of segs) {
      result.push({
        x: L.x + seg.start * cos,
        y: L.y + seg.start * sin,
        w: seg.end - seg.start,
        fs: L.fs,
        angle: L.angle,
        family: L.family,
        text: seg.items.map((i) => i.str).join(""),
      });
    }
  }
  const out = result.filter((L) => L.text.trim());
  state.textItems[pageIndex] = out;
  return out;
}

/* Tintendichte (Anteil Schrift-Pixel) in einem Zeilenbereich messen */
function measureInkDensity(canvas, hit, viewport, bgHex) {
  try {
    const dpr = canvas.width / viewport.width;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const cos = Math.cos(hit.angle), sin = Math.sin(hit.angle);
    const h = hit.fs * 1.3;
    const ox = hit.x + sin * hit.fs * 0.3, oy = hit.y - cos * hit.fs * 0.3;
    const corners = [
      [ox, oy],
      [ox + cos * hit.w, oy + sin * hit.w],
      [ox + cos * hit.w - sin * h, oy + sin * hit.w + cos * h],
      [ox - sin * h, oy + cos * h],
    ];
    const vp = corners.map((c) => viewport.convertToViewportPoint(c[0], c[1]));
    const xs = vp.map((p) => p[0] * dpr), ys = vp.map((p) => p[1] * dpr);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const x1 = Math.min(canvas.width, Math.ceil(Math.max(...xs))), y1 = Math.min(canvas.height, Math.ceil(Math.max(...ys)));
    if (x1 - x0 < 2 || y1 - y0 < 2) return 0;
    const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const m = bgHex.replace("#", "");
    const br = parseInt(m.substring(0, 2), 16), bg = parseInt(m.substring(2, 4), 16), bb = parseInt(m.substring(4, 6), 16);
    let ink = 0, total = 0;
    for (let i = 0; i < img.length; i += 4) {
      if (img[i + 3] < 40) continue;
      total++;
      if (Math.hypot(img[i] - br, img[i + 1] - bg, img[i + 2] - bb) > 110) ink++;
    }
    return total > 0 ? ink / total : 0;
  } catch {
    return 0;
  }
}

/* Farbe des Originaltexts aus den gerenderten Pixeln der Zeile bestimmen */
function sampleTextInk(overlay, hit, viewport, bgHex) {
  const fallback = () => {
    const m = bgHex.replace("#", "");
    const lum = 0.299 * parseInt(m.substring(0, 2), 16) + 0.587 * parseInt(m.substring(2, 4), 16) + 0.114 * parseInt(m.substring(4, 6), 16);
    return { color: lum < 110 ? "#F4F4F2" : "#191308", density: 0 };
  };
  try {
    const canvas = overlay.parentElement.querySelector("canvas");
    if (!canvas) return fallback();
    const dpr = canvas.width / viewport.width;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const cos = Math.cos(hit.angle), sin = Math.sin(hit.angle);
    const h = hit.fs * 1.3;
    const ox = hit.x + sin * hit.fs * 0.3, oy = hit.y - cos * hit.fs * 0.3;
    const corners = [
      [ox, oy],
      [ox + cos * hit.w, oy + sin * hit.w],
      [ox + cos * hit.w - sin * h, oy + sin * hit.w + cos * h],
      [ox - sin * h, oy + cos * h],
    ];
    const vp = corners.map((c) => viewport.convertToViewportPoint(c[0], c[1]));
    const xs = vp.map((p) => p[0] * dpr), ys = vp.map((p) => p[1] * dpr);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const x1 = Math.min(canvas.width, Math.ceil(Math.max(...xs))), y1 = Math.min(canvas.height, Math.ceil(Math.max(...ys)));
    if (x1 - x0 < 2 || y1 - y0 < 2) return fallback();
    const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const m = bgHex.replace("#", "");
    const br = parseInt(m.substring(0, 2), 16), bg = parseInt(m.substring(2, 4), 16), bb = parseInt(m.substring(4, 6), 16);
    let maxD = 0;
    let inkCount = 0;
    let total = 0;
    const cands = [];
    for (let i = 0; i < img.length; i += 4) {
      if (img[i + 3] < 40) continue;
      total++;
      const d = Math.hypot(img[i] - br, img[i + 1] - bg, img[i + 2] - bb);
      if (d > maxD) maxD = d;
      if (d > 110) { inkCount++; cands.push([img[i], img[i + 1], img[i + 2], d]); }
    }
    if (!cands.length || maxD < 60) return fallback();
    const strong = cands.filter((c) => c[3] >= Math.max(110, maxD * 0.75));
    let r = 0, g = 0, b = 0;
    for (const c of strong) { r += c[0]; g += c[1]; b += c[2]; }
    const hex = (v) => Math.round(v / strong.length).toString(16).padStart(2, "0");
    return { color: "#" + hex(r) + hex(g) + hex(b), density: total > 0 ? inkCount / total : 0 };
  } catch {
    return fallback();
  }
}

async function openTextAt(overlay, p, pageIndex, viewport, scale) {
  /* Eigener (bereits eingefügter) Text hat Vorrang: direkt bearbeiten statt doppeln */
  const own = hitTestAnnotation(pageIndex, viewport, scale, p.x, p.y);
  if (own >= 0) {
    const a = state.pageAnnotations[pageIndex][own];
    if (a && a.type === "text") {
      openTextInput(overlay, p, pageIndex, viewport, scale, a, own);
      return;
    }
  }

  const [px, py] = viewport.convertToPdfPoint(p.x, p.y);
  let hit = null;
  try {
    const lines = await getTextItems(pageIndex);
    hit = lines.find((L) => {
      const cos = Math.cos(L.angle), sin = Math.sin(L.angle);
      const dx = px - L.x, dy = py - L.y;
      const along = dx * cos + dy * sin;
      const perp = dx * -sin + dy * cos;
      return along >= -2 && along <= L.w + 2 && perp >= -L.fs * 0.35 && perp <= L.fs * 0.9;
    });
  } catch (err) {
    console.warn("Texterkennung fehlgeschlagen:", err);
  }

  if (hit) {
    const anns = state.pageAnnotations[pageIndex];
    const pre = JSON.stringify(anns);
    const cos = Math.cos(hit.angle), sin = Math.sin(hit.angle);
    const ox = hit.x - cos + hit.fs * 0.3 * sin;
    const oy = hit.y - sin - hit.fs * 0.3 * cos;
    const bg = sampleBackground(overlay, hit, viewport);
    const ink = sampleTextInk(overlay, hit, viewport, bg);
    const pair = ++pairSeq;
    anns.unshift({
      type: "whiteout",
      x: ox, y: oy,
      w: hit.w + 2, h: hit.fs * 1.3,
      angle: hit.angle,
      color: bg,
      pair,
    });
    anns.push({
      type: "text",
      x: hit.x, y: hit.y,
      text: hit.text,
      size: hit.fs,
      color: ink.color,
      family: hit.family,
      bold: false,
      angle: hit.angle,
      pair,
    });
    state.dirty = true;
    updateThumbBadge(pageIndex);
    drawAnnotations(pageIndex, overlay, viewport);
    const a = anns[anns.length - 1];
    /* Fettheit selbstkalibrieren: ist der dargestellte Ersatz duenner als das Original? */
    const replDensity = measureInkDensity(overlay, hit, viewport, bg);
    if (ink.density > 0.03 && replDensity > 0.03) {
      if (replDensity < ink.density * 0.8) a.bold = true;
      else if (replDensity > ink.density * 1.3) a.bold = false;
      drawAnnotations(pageIndex, overlay, viewport);
    }
    openTextInput(overlay, p, pageIndex, viewport, scale, a, anns.length - 1, () => {
      state.pageAnnotations[pageIndex] = JSON.parse(pre);
      redrawOverlay(pageIndex);
      updateThumbBadge(pageIndex);
    });
  } else {
    openTextInput(overlay, p, pageIndex, viewport, scale);
  }
}

function openTextInput(overlay, p, pageIndex, viewport, scale, existing = null, existingIdx = -1, onCancel = null) {
  if (overlay.parentElement.querySelector(".text-input-float")) return;
  const input = document.createElement("textarea");
  input.className = "text-input-float";
  input.rows = 1;
  const color = existing ? existing.color : state.color;
  const size = existing ? existing.size : state.size;
  if (existing) {
    const [vx, vy] = viewport.convertToViewportPoint(existing.x, existing.y);
    const lift = existing.angle !== undefined ? existing.size * scale * 0.85 : 0;
    input.style.left = vx + "px";
    input.style.top = (vy - lift) + "px";
    input.value = existing.text;
  } else {
    input.style.left = p.x + "px";
    input.style.top = p.y + "px";
  }
  input.style.color = color;
  input.style.fontSize = Math.max(8, size * scale) + "px";
  input.style.fontFamily = familyStack(existing ? existing.family : "sans");
  input.style.fontWeight = existing && isBold(existing) ? "700" : "400";
  overlay.parentElement.appendChild(input);
  input.focus();
  if (existing) input.select();

  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    const text = input.value.trim();
    input.remove();
    if (!text) { if (existing && onCancel) onCancel(); return; }
    if (existing && text === existing.text.trim()) { if (onCancel) onCancel(); return; }
    if (existing) {
      existing.text = text;
    } else {
      const [px, py] = viewport.convertToPdfPoint(p.x, p.y);
      state.pageAnnotations[pageIndex].push({
        type: "text",
        x: px, y: py,
        text,
        size: state.size,
        color: state.color,
        family: "sans",
        bold: false,
      });
      setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
    }
    drawAnnotations(pageIndex, overlay, viewport);
    drawSelection(overlay, viewport, scale, pageIndex);
    updateThumbBadge(pageIndex);
    state.dirty = true;
    pushHistory();
  };

  const cancel = () => {
    done = true;
    input.remove();
    if (onCancel) onCancel();
  };

  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
  });
  input.style.height = input.scrollHeight + "px";
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      commit();
    }
    if (e.key === "Escape") cancel();
  });
  input.addEventListener("blur", commit);
}

/* --- Bild-Werkzeug --- */

imageInput.addEventListener("change", async () => {
  const file = imageInput.files[0];
  imageInput.value = "";
  if (!file) return;
  state.pendingImage = await fileToDataUrl(file);
  if (state.pdfDoc) setTool("image");
  toastInfo("Klicke auf die Seite, um das Bild zu platzieren.");
});

function placeImage(overlay, p, pageIndex, viewport) {
  const img = new Image();
  img.onload = () => {
    primeImageCache(state.pendingImage, img);
    const scale = Math.min(1, 200 / img.width);
    const w = img.width * scale;
    const h = img.height * scale;
    const pw = viewport.width / state.scale, ph = viewport.height / state.scale;
    /* Klickpunkt zunaechst in PDF-Punkt umrechnen: p.y ist Screen-px, h ist PDF-Einheit */
    const raw = viewport.convertToPdfPoint(p.x, p.y);
    const px = Math.min(Math.max(raw[0], 0), Math.max(0, pw - w));
    const py = Math.min(Math.max(raw[1] - h, 0), Math.max(0, ph - h));
    state.pageAnnotations[pageIndex].push({
      type: "image",
      x: px, y: py, w, h,
      dataUrl: state.pendingImage,
      format: state.pendingImage.startsWith("data:image/png") ? "png" : "jpg",
    });
    state.pendingImage = null;
    setTool("select");
    drawAnnotations(pageIndex, overlay, viewport);
    updateThumbBadge(pageIndex);
    state.dirty = true;
    pushHistory();
  };
  img.src = state.pendingImage;
}

function placeStamp(overlay, p, pageIndex, viewport) {
  const st = state.pendingStamp;
  state.pendingStamp = null;
  if (!st) return;
  const [px, py] = viewport.convertToPdfPoint(p.x, p.y);
  if (!state.pageAnnotations[pageIndex]) state.pageAnnotations[pageIndex] = [];
  state.pageAnnotations[pageIndex].push({
    type: "text",
    text: st.text,
    x: px,
    y: py,
    size: st.size,
    color: st.color,
    family: "sans",
    bold: true,
    angle: st.angle ? (st.angle * Math.PI) / 180 : 0,
  });
  setSelection([{ page: pageIndex, idx: state.pageAnnotations[pageIndex].length - 1 }]);
  drawAnnotations(pageIndex, overlay, viewport);
  updateThumbBadge(pageIndex);
  state.dirty = true;
  pushHistory();
  updateChrome();
  toastInfo("Stempel platziert.");
}

/* --- Messwerkzeug: Laenge in PDF-Punkt → cm --- */
function measureLabelPt(x1, y1, x2, y2) {
  const cm = (Math.hypot(x2 - x1, y2 - y1) * 2.54) / 72;
  return cm.toFixed(2).replace(".", ",") + " cm";
}

function strokeMeasure(ctx, x1, y1, x2, y2, color, widthPx) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = widthPx;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  const r = Math.max(2.5, widthPx * 1.4);
  for (const [ex, ey] of [[x1, y1], [x2, y2]]) {
    ctx.beginPath();
    ctx.arc(ex, ey, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMeasureLabel(ctx, mx, my, text, color, scale) {
  const fs = Math.max(10, Math.round(11 * scale));
  ctx.font = `600 ${fs}px system-ui, sans-serif`;
  const tw = ctx.measureText(text).width;
  const padX = 4, padY = 3, lh = fs + padY * 2;
  const bx = mx - tw / 2 - padX, by = my - lh - 8;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(bx, by, tw + padX * 2, lh, 4) : ctx.rect(bx, by, tw + padX * 2, lh);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  ctx.fillText(text, bx + padX, by + padY);
}

function drawMeasurePreview(ctx, viewport, scale, start, cur, color, lineWidth) {
  const [x1, y1] = viewport.convertToViewportPoint(
    ...viewport.convertToPdfPoint(start.x, start.y)
  );
  const [x2, y2] = viewport.convertToViewportPoint(
    ...viewport.convertToPdfPoint(cur.x, cur.y)
  );
  strokeMeasure(ctx, x1, y1, x2, y2, color, lineWidth * scale);
  const [px1, py1] = viewport.convertToPdfPoint(start.x, start.y);
  const [px2, py2] = viewport.convertToPdfPoint(cur.x, cur.y);
  drawMeasureLabel(
    ctx, (x1 + x2) / 2, (y1 + y2) / 2,
    measureLabelPt(px1, py1, px2, py2), color, scale
  );
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

/* --- Unterschrift --- */

const sigPad = $("sigPad");
let sigCtx = sigPad.getContext("2d");
let sigDrawing = false;
let sigCallback = null;

function openSignatureModal(onDone) {
  sigCallback = onDone || null;
  $("signatureModal").classList.remove("hidden");
  clearSig();
}

function clearSig() {
  sigCtx.clearRect(0, 0, sigPad.width, sigPad.height);
}

sigPad.addEventListener("pointerdown", (e) => {
  sigDrawing = true;
  sigCtx.lineWidth = 2.5;
  sigCtx.lineCap = "round";
  sigCtx.strokeStyle = "#111";
  const r = sigPad.getBoundingClientRect();
  sigCtx.beginPath();
  sigCtx.moveTo((e.clientX - r.left) * (sigPad.width / r.width), (e.clientY - r.top) * (sigPad.height / r.height));
});
sigPad.addEventListener("pointermove", (e) => {
  if (!sigDrawing) return;
  const r = sigPad.getBoundingClientRect();
  sigCtx.lineTo((e.clientX - r.left) * (sigPad.width / r.width), (e.clientY - r.top) * (sigPad.height / r.height));
  sigCtx.stroke();
});
window.addEventListener("pointerup", () => { sigDrawing = false; });

$("btnSigClear").addEventListener("click", clearSig);
$("btnSigCancel").addEventListener("click", () => {
  $("signatureModal").classList.add("hidden");
  sigCallback = null;
});
$("btnSigOk").addEventListener("click", () => {
  state.signatureDataUrl = sigPad.toDataURL("image/png");
  $("signatureModal").classList.add("hidden");
  if (sigCallback) { const cb = sigCallback; sigCallback = null; cb(); }
  else setTool("signature");
});

function placeSignature(overlay, p, pageIndex, viewport) {
  const img = new Image();
  img.onload = () => {
    primeImageCache(state.signatureDataUrl, img);
    const w = 160;
    const h = w * (img.height / img.width);
    const pw = viewport.width / state.scale, ph = viewport.height / state.scale;
    /* Klickpunkt zunaechst in PDF-Punkt umrechnen: p.y ist Screen-px, h ist PDF-Einheit */
    const raw = viewport.convertToPdfPoint(p.x, p.y);
    const px = Math.min(Math.max(raw[0], 0), Math.max(0, pw - w));
    const py = Math.min(Math.max(raw[1] - h, 0), Math.max(0, ph - h));
    state.pageAnnotations[pageIndex].push({
      type: "image",
      x: px, y: py, w, h,
      dataUrl: state.signatureDataUrl,
      format: "png",
    });
    setTool("select");
    drawAnnotations(pageIndex, overlay, viewport);
    updateThumbBadge(pageIndex);
    state.dirty = true;
    pushHistory();
  };
  img.src = state.signatureDataUrl;
}

/* ---------- Speichern (pdf-lib) ---------- */

async function buildPdfBytes() {
    const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    applyFormValues(pdf);
    writeOutline(pdf);
    const fonts = {
      sans: await pdf.embedFont(StandardFonts.Helvetica),
      sansBold: await pdf.embedFont(StandardFonts.HelveticaBold),
      serif: await pdf.embedFont(StandardFonts.TimesRoman),
      serifBold: await pdf.embedFont(StandardFonts.TimesRomanBold),
      mono: await pdf.embedFont(StandardFonts.Courier),
      monoBold: await pdf.embedFont(StandardFonts.CourierBold),
    };
    const pages = pdf.getPages();

    /* Echtes Schwärzen: Text in geschwärzten Bereichen wirklich aus dem
       Content-Stream entfernen (vor dem Zeichnen der schwarzen Boxen) */
    for (let i = 0; i < pages.length; i++) {
      const rects = (state.pageAnnotations[i] || [])
        .filter((a) => a.type === "redact")
        .map((a) => ({
          x0: Math.min(a.x, a.x + a.w), x1: Math.max(a.x, a.x + a.w),
          y0: Math.min(a.y, a.y + a.h), y1: Math.max(a.y, a.y + a.h),
        }));
      if (rects.length) {
        try { await redactPageTexts(pdf, i, rects); }
        catch (err) { console.warn("Schwärzen der Seite " + (i + 1) + " fehlgeschlagen:", err); }
      }
    }

    for (let i = 0; i < state.pageAnnotations.length && i < pages.length; i++) {
      const page = pages[i];
      for (const a of state.pageAnnotations[i]) {
        if (a.type === "text") {
          const font = fonts[`${a.family || "sans"}${isBold(a) ? "Bold" : ""}`];
          const color = hexToRgb(a.color);
          if (a.angle !== undefined) {
            const rot = degrees((a.angle * 180) / Math.PI);
            const sin = Math.sin(a.angle), cos = Math.cos(a.angle);
            a.text.split("\n").forEach((line, k) => {
              const off = -k * a.size * 1.25;
              page.drawText(escapeWinAnsi(line), {
                x: a.x + off * -sin,
                y: a.y + off * cos,
                size: a.size,
                font,
                color,
                rotate: rot,
              });
            });
          } else {
            a.text.split("\n").forEach((line, k) => {
              page.drawText(escapeWinAnsi(line), {
                x: a.x,
                y: a.y - a.size - k * a.size * 1.25,
                size: a.size,
                font,
                color,
              });
            });
          }
        } else if (a.type === "draw") {
          for (let k = 1; k < a.points.length; k++) {
            page.drawLine({
              start: { x: a.points[k - 1][0], y: a.points[k - 1][1] },
              end: { x: a.points[k][0], y: a.points[k][1] },
              thickness: a.width,
              color: hexToRgb(a.color),
              lineCap: 1,
            });
          }
        } else if (a.type === "highlight") {
          page.drawRectangle({
            x: a.x, y: a.y, width: a.w, height: a.h,
            ...(a.angle !== undefined ? { rotate: degrees((a.angle * 180) / Math.PI) } : {}),
            color: hexToRgb(a.color), opacity: 0.35,
          });
        } else if (a.type === "whiteout") {
          page.drawRectangle({
            x: a.x, y: a.y, width: a.w, height: a.h,
            ...(a.angle !== undefined ? { rotate: degrees((a.angle * 180) / Math.PI) } : {}),
            color: hexToRgb(a.color || "#ffffff"), opacity: 1,
          });
        } else if (a.type === "redact") {
          page.drawRectangle({
            x: a.x, y: a.y, width: a.w, height: a.h,
            color: hexToRgb(a.color || "#000000"), opacity: 1,
          });
        } else if (a.type === "rect") {
          page.drawRectangle({
            x: a.x, y: a.y, width: a.w, height: a.h,
            ...(a.fill ? { color: hexToRgb(a.fill) } : {}),
            borderColor: hexToRgb(a.color),
            borderWidth: a.lineWidth || 1,
          });
        } else if (a.type === "ellipse") {
          page.drawEllipse({
            x: a.x + a.w / 2, y: a.y + a.h / 2,
            xScale: a.w / 2, yScale: a.h / 2,
            ...(a.fill ? { color: hexToRgb(a.fill) } : {}),
            borderColor: hexToRgb(a.color),
            borderWidth: a.lineWidth || 1,
          });
        } else if (a.type === "line") {
          page.drawLine({
            start: { x: a.x1, y: a.y1 }, end: { x: a.x2, y: a.y2 },
            thickness: a.lineWidth || 1,
            color: hexToRgb(a.color),
            lineCap: 1,
          });
        } else if (a.type === "arrow") {
          const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
          const len = Math.max(9, (a.lineWidth || 1) * 3.2);
          page.drawLine({
            start: { x: a.x1, y: a.y1 }, end: { x: a.x2, y: a.y2 },
            thickness: a.lineWidth || 1,
            color: hexToRgb(a.color),
            lineCap: 1,
          });
          for (const s of [-0.42, 0.42]) {
            page.drawLine({
              start: { x: a.x2, y: a.y2 },
              end: { x: a.x2 - len * Math.cos(ang + s), y: a.y2 - len * Math.sin(ang + s) },
              thickness: a.lineWidth || 1,
              color: hexToRgb(a.color),
              lineCap: 1,
            });
          }
        } else if (a.type === "measure") {
          const mColor = hexToRgb(a.color);
          const mWidth = a.lineWidth || 1;
          page.drawLine({
            start: { x: a.x1, y: a.y1 }, end: { x: a.x2, y: a.y2 },
            thickness: mWidth, color: mColor, lineCap: 1,
          });
          const dot = Math.max(1.5, mWidth * 1.4);
          for (const [ex, ey] of [[a.x1, a.y1], [a.x2, a.y2]]) {
            page.drawCircle({ x: ex, y: ey, size: dot, color: mColor });
          }
          const mx = (a.x1 + a.x2) / 2, my = (a.y1 + a.y2) / 2;
          const label = measureLabelPt(a.x1, a.y1, a.x2, a.y2);
          const font = fonts.sans;
          const tw = font.widthOfTextAtSize(label, 9);
          page.drawRectangle({
            x: mx - tw / 2 - 3, y: my + 5, width: tw + 6, height: 13,
            color: rgb(1, 1, 1), opacity: 0.92,
            borderColor: mColor, borderWidth: 0.5,
          });
          page.drawText(escapeWinAnsi(label), {
            x: mx - tw / 2, y: my + 8, size: 9, font, color: mColor,
          });
        } else if (a.type === "image") {
          const b64 = a.dataUrl.split(",")[1];
          const imgBytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const img = a.format === "png"
            ? await pdf.embedPng(imgBytes)
            : await pdf.embedJpg(imgBytes);
          page.drawImage(img, { x: a.x, y: a.y, width: a.w, height: a.h });
        }
      }
    }

    return await pdf.save({ updateFieldAppearances: false });
}

async function savePdf() {
  if (!state.bytes) return;
  loading.classList.remove("hidden");
  try {
    const out = await buildPdfBytes();
    downloadBytes(out, suggestFilename("bearbeitet"));
    showSaveStamp();
    state.savedAt = Date.now();
    state.dirty = false;
    updateChrome();
  } catch (err) {
    console.error(err);
    alert("Fehler beim Speichern: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
}

async function saveWithPassword(pw) {
  if (!state.bytes) return;
  loading.classList.remove("hidden");
  try {
    const out = await buildPdfBytes();
    const enc = await encryptPdfBytes(out, pw);
    downloadBytes(enc, suggestFilename("geschützt"));
    showSaveStamp();
    state.savedAt = Date.now();
    state.dirty = false;
    updateChrome();
  } catch (err) {
    console.error(err);
    alert("Fehler beim Speichern: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
}

const CANTOO_URL = "https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.5.0/dist/pdf-lib.min.js";
let cantooPromise = null;

function loadCantooLib() {
  if (window.__blattgoldCantoo) return Promise.resolve(window.__blattgoldCantoo);
  if (!cantooPromise) {
    cantooPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = CANTOO_URL;
      script.onload = () => resolve(window.PDFLib);
      script.onerror = () => reject(new Error("Schutz-Bibliothek konnte nicht geladen werden (offline?)"));
      document.head.appendChild(script);
    }).then((lib) => {
      window.__blattgoldCantoo = lib;
      window.PDFLib = PDFLibCore; /* globales pdf-lib wiederherstellen */
      return lib;
    }).catch((err) => {
      cantooPromise = null;
      throw err;
    });
  }
  return cantooPromise;
}

async function encryptPdfBytes(bytes, password) {
  const lib = await loadCantooLib();
  const doc = await lib.PDFDocument.load(bytes);
  await doc.encrypt({
    userPassword: password,
    ownerPassword: password,
    permissions: { printing: "highResolution", copying: false, modifying: false },
  });
  return await doc.save();
}

function escapeWinAnsi(s) {
  return s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
          .replace(/\u2013|\u2014/g, "-").replace(/\u2026/g, "...")
          .replace(/\u20AC/g, "EUR")
          .replace(/[^\x00-\xFF]/g, "");
}

/* ---------- Echtes Schwärzen: Text aus dem Content-Stream entfernen ---------- */

/* Matrix-Multiplikation (Spaltenvektor-Konvention): Ergebnis = m × n */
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

/* Durchläuft einen Content-Stream und entfernt Textanzeige-Operatoren (Tj, TJ, ', "),
   deren Position in einem der Schwärzungs-Rechtecke liegt. Gibt den neuen Stream zurück. */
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
      /* Inline-Bild unangetastet durchreichen (bis ID … EI) */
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
    if (op === "ET") {
      flush(op);
      continue;
    }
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
      /* Drop, sobald IRGENDEIN Teil des Textlaufs ein Rechteck schneidet
         (Zeilen-Granularitaet: lieber zu viel entfernen als Text uebersehen) */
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

/* Entfernt Text in den Schwärzungs-Rechtecken aus dem Content-Stream der Seite.
   rects: [{ x0, x1, y0, y1 }] in PDF-Koordinaten. Gibt true zurück, wenn geändert. */
async function redactPageTexts(pdf, pageIndex, rects) {
  const { PDFName, PDFRef, PDFArray, PDFRawStream } = PDFLibCore;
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

function suggestFilename(suffix) {
  if (!state.fileName) return `dokument-${suffix}.pdf`;
  const base = state.fileName.replace(/\.pdf$/i, "");
  return `${base}-${suffix}.pdf`;
}

/* Signaturmoment: der Präge-Stempel */

function showSaveStamp() {
  const stamp = $("saveStamp");
  if (!stamp) return;
  stamp.querySelector(".save-stamp-date").textContent =
    new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  stamp.classList.remove("hidden");
  stamp.style.animation = "none";
  void stamp.offsetWidth;
  stamp.style.animation = "";
  clearTimeout(stamp._t);
  stamp._t = setTimeout(() => stamp.classList.add("hidden"), 1500);
}

function toastInfo(message) {
  let t = document.querySelector(".toast");
  if (!t) {
    t = document.createElement("div");
    t.className = "toast";
    document.body.appendChild(t);
  }
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 5000);
}

function downloadBytes(bytes, filename, type) {
  const blob = new Blob([bytes], { type: type || "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------- Seitenoperationen (sofort wirksam, pdf-lib) ---------- */

async function rebuildPdf(op) {
  const oldBytes = state.bytes;
  loading.classList.remove("hidden");
  try {
    const src = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    const copied = await PDFDocument.create();
    let indices = src.getPageIndices();

    if (op.kind === "delete") {
      indices = indices.filter((i) => i !== op.index);
    } else if (op.kind === "move") {
      const i = op.index;
      const j = i + op.dir;
      if (j < 0 || j >= indices.length) { loading.classList.add("hidden"); return; }
      [indices[i], indices[j]] = [indices[j], indices[i]];
    } else if (op.kind === "rotate") {
      const page = src.getPage(op.index);
      const current = page.getRotation().angle || 0;
      page.setRotation(degrees((current + op.delta + 360) % 360));
    } else if (op.kind === "duplicate") {
      indices = indices.slice();
      indices.splice(op.index + 1, 0, op.index);
    } else if (op.kind === "reorder") {
      indices = op.order;
    }

    if (op.kind === "merge") {
      for (const bytes of op.files) {
        const other = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const mergedPages = await copied.copyPages(other, other.getPageIndices());
        mergedPages.forEach((p) => copied.addPage(p));
      }
    } else if (op.kind === "insertBlank") {
      const copiedPages = await copied.copyPages(src, indices);
      for (let i = 0; i < copiedPages.length; i++) {
        copied.addPage(copiedPages[i]);
        if (i === op.index) copied.addPage([595.28, 841.89]);
      }
    } else {
      const copiedPages = await copied.copyPages(src, indices);
      copiedPages.forEach((p) => copied.addPage(p));
    }

    const out = await copied.save();
    state.bytes = out;

    const ann = state.pageAnnotations;
    if (op.kind === "delete") {
      ann.splice(op.index, 1);
    } else if (op.kind === "move") {
      const i = op.index, j = i + op.dir;
      [ann[i], ann[j]] = [ann[j], ann[i]];
    } else if (op.kind === "merge") {
      while (ann.length < copied.getPageCount()) ann.push([]);
    } else if (op.kind === "insertBlank") {
      ann.splice(op.index + 1, 0, []);
    } else if (op.kind === "duplicate") {
      ann.splice(op.index + 1, 0, JSON.parse(JSON.stringify(ann[op.index] || [])));
    } else if (op.kind === "reorder") {
      state.pageAnnotations = op.order.map((i) => ann[i] || []);
    }
    state.extractedText = null;
    state.extractionPromise = null;

    await loadDocument(true);
    state.currentPage = Math.min(state.currentPage, state.pdfDoc.numPages - 1);
    pushDocHistory(oldBytes);
    updatePageLabel();
  } catch (err) {
    console.error(err);
    alert("Seitenoperation fehlgeschlagen: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
}

/* ---------- Thumbnails ---------- */

async function renderThumbs() {
  thumbList.innerHTML = "";
  if (thumbObserver) thumbObserver.disconnect();
  const items = [];
  for (let i = 0; i < state.pdfDoc.numPages; i++) {
    const page = await state.pdfDoc.getPage(i + 1);
    const tdpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssViewport = page.getViewport({ scale: 0.25 });
    const viewport = page.getViewport({ scale: 0.25 * tdpr });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = Math.floor(cssViewport.width) + "px";

    const wrap = document.createElement("div");
    wrap.className = "thumb" + (i === state.currentPage ? " active" : "");
    wrap.dataset.pageIndex = i;
    wrap.appendChild(canvas);
    const label = document.createElement("div");
    label.className = "thumb-label";
    label.textContent = i + 1;
    wrap.appendChild(label);

    if ((state.pageAnnotations[i] || []).length) {
      const badge = document.createElement("span");
      badge.className = "thumb-annot-badge";
      badge.textContent = state.pageAnnotations[i].length;
      wrap.appendChild(badge);
    }

    wrap.tabIndex = 0;
    wrap.setAttribute("role", "button");
    wrap.setAttribute("aria-label", `Seite ${i + 1}`);
    wrap.addEventListener("click", () => {
      state.currentPage = i;
      scrollToPage(i);
      markActiveThumb();
      setSidebarOpen(false);
    });
    wrap.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); wrap.click(); }
    });

    wrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let active = false;

      const onMove = (ev) => {
        if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return;
        active = true;
        dragThumb = i;
        wrap.classList.add("dragging");
        const over = document.elementFromPoint(ev.clientX, ev.clientY);
        const t = over && over.closest ? over.closest(".thumb") : null;
        thumbList.querySelectorAll(".thumb").forEach((el) =>
          el.classList.toggle("drop-target", !!t && el === t && +el.dataset.pageIndex !== i));
      };

      const onUp = (ev) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        wrap.classList.remove("dragging");
        thumbList.querySelectorAll(".thumb").forEach((el) => el.classList.remove("drop-target"));
        if (!active) { dragThumb = null; return; }
        const over = document.elementFromPoint(ev.clientX, ev.clientY);
        const t = over && over.closest ? over.closest(".thumb") : null;
        dragThumb = null;
        const target = t ? +t.dataset.pageIndex : null;
        if (target === null || target === i) return;
        const n = state.pdfDoc.numPages;
        const order = Array.from({ length: n }, (_, k) => k);
        order.splice(target, 0, order.splice(i, 1)[0]);
        state.currentPage = target;
        rebuildPdf({ kind: "reorder", order });
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    thumbList.appendChild(wrap);
    items.push({ wrap, page, viewport, canvas, i, done: false });
  }

  thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const rec = items.find((r) => r.wrap === en.target);
        if (rec && !rec.done) {
          rec.done = true;
          thumbObserver.unobserve(rec.wrap);
          try {
            rec.page
              .render({ canvasContext: rec.canvas.getContext("2d"), viewport: rec.viewport })
              .promise
              .catch((err) => console.warn("Thumbnail fehlgeschlagen:", err));
          } catch (err) {
            console.warn("Thumbnail fehlgeschlagen:", err);
          }
        }
      }
    },
    { root: $("panelPages"), rootMargin: "400px 0px" }
  );
  items.forEach((r) => thumbObserver.observe(r.wrap));
}

function updateThumbBadge(pageIndex) {
  const thumb = thumbList.querySelector(`[data-page-index="${pageIndex}"]`);
  if (!thumb) return;
  let badge = thumb.querySelector(".thumb-annot-badge");
  const count = (state.pageAnnotations[pageIndex] || []).length;
  if (count > 0) {
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "thumb-annot-badge";
      thumb.appendChild(badge);
    }
    badge.textContent = count;
  } else if (badge) badge.remove();
}

function scrollToPage(i) {
  const wrap = viewer.querySelector(`.page-wrap[data-page-index="${i}"]`);
  if (wrap) {
    const scroller = viewer.parentElement;
    const top = wrap.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 16;
    scroller.scrollTo({ top, behavior: "smooth" });
  }
  updatePageLabel();
  updatePageIndicator();
}

function goToPage(i) {
  if (!state.pdfDoc) return;
  const n = state.pdfDoc.numPages;
  i = Math.max(0, Math.min(n - 1, i));
  state.currentPage = i;
  scrollToPage(i);
  markActiveThumb();
}

function updatePageIndicator() {
  const input = $("pageInput");
  const n = state.pdfDoc ? state.pdfDoc.numPages : 0;
  if (document.activeElement !== input) input.value = n ? state.currentPage + 1 : "–";
  $("pageTotal").textContent = "/ " + (n || "–");
  $("btnPrevPage").disabled = !n || state.currentPage <= 0;
  $("btnNextPage").disabled = !n || state.currentPage >= n - 1;
}

/* Kopfleiste, Undo/Redo und dokumentabhängige Knöpfe aktuell halten */
function updateChrome() {
  const hasDoc = !!state.pdfDoc;
  document.body.classList.toggle("no-doc", !hasDoc);
  document.querySelectorAll(".needs-doc").forEach((b) => { b.disabled = !hasDoc; });
  const canUndo = hasDoc && history.pos > 0;
  const canRedo = hasDoc && history.pos < history.stack.length - 1;
  $("btnUndo").disabled = !canUndo;
  $("btnRedo").disabled = !canRedo;
  const info = $("docInfo");
  info.hidden = !hasDoc;
  if (hasDoc) {
    const name = state.fileName || "Dokument.pdf";
    $("docName").textContent = name;
    $("docName").title = name;
    const st = $("docStatus");
    st.textContent = state.dirty ? "Ungespeichert" : state.savedAt ? "Gespeichert" : "Unverändert";
    st.title = state.dirty ? "Es gibt Änderungen, die noch nicht gespeichert wurden" : "";
    st.classList.toggle("dirty", !!state.dirty);
    document.title = (state.dirty ? "• " : "") + name + " – Blattgold";
  } else {
    document.title = "Blattgold – PDFs bearbeiten im Browser";
  }
  updatePageIndicator();
}

function updatePageLabel() {
  document.querySelectorAll(".page-wrap").forEach((w) => {
    const i = +w.dataset.pageIndex;
    w.querySelector(".page-label").textContent =
      `Seite ${i + 1} / ${state.pdfDoc ? state.pdfDoc.numPages : 0}`;
  });
}

/* ---------- Werkzeuge / Toolbar ---------- */

function setTool(tool) {
  const prevSel = setSelection(null);
  if (prevSel) new Set(prevSel.map((s) => s.page)).forEach((p) => redrawOverlay(p));
  state.tool = tool;
  document.querySelectorAll(".tool").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === tool);
    b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
  });
  $("toolbar").dataset.tool = tool;
  $("colorPicker").value = tool === "highlight" ? state.highlightColor : state.color;
  viewer.querySelectorAll(".annot-canvas").forEach((o) => {
    o.style.cursor = tool === "select" ? "default" : tool === "text" ? "text" : "crosshair";
  });
  viewer.querySelectorAll(".form-layer").forEach((l) =>
    l.classList.toggle("pointer-off", tool !== "select"));
}

document.querySelectorAll(".tool").forEach((btn) =>
  btn.addEventListener("click", () => {
    const t = btn.dataset.tool;
    if (t === "signature" && !state.signatureDataUrl) {
      openSignatureModal();
      return;
    }
    setTool(t);
  }));

$("colorPicker").addEventListener("input", (e) => {
  if (state.tool === "highlight") state.highlightColor = e.target.value;
  else state.color = e.target.value;
});
$("sizePicker").addEventListener("change", (e) => { state.size = +e.target.value; });
$("fillPicker").addEventListener("input", (e) => { state.fillColor = e.target.value; });
$("btnFillToggle").addEventListener("click", (e) => {
  state.fillOn = !state.fillOn;
  e.currentTarget.setAttribute("aria-pressed", String(state.fillOn));
  e.currentTarget.classList.toggle("active", state.fillOn);
});
$("lineWidth").addEventListener("input", (e) => {
  state.lineWidth = +e.target.value;
  $("lineWidthVal").textContent = e.target.value + " px";
});

$("btnZoomIn").addEventListener("click", () => zoom(0.2));
$("btnZoomOut").addEventListener("click", () => zoom(-0.2));

function zoom(delta) {
  zoomTo(state.scale + delta);
}

function zoomTo(f) {
  if (!state.pdfDoc) return;
  state.scale = Math.min(3, Math.max(0.4, f));
  renderAll();
}

async function fitWidth() {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(state.currentPage + 1);
  const base = page.getViewport({ scale: 1 }).width;
  const wrap = document.querySelector(".viewer-wrap");
  zoomTo((wrap.clientWidth - 64) / base);
}

$("btnFitWidth").addEventListener("click", fitWidth);
$("zoomLabel").addEventListener("click", () => zoomTo(1));
$("zoomLabel").title = "Klick: 100 %";

function updateZoomLabel() {
  $("zoomLabel").textContent = Math.round(state.scale * 100) + " %";
}

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea, select")) return;
  const map = {
    "1": "select", "2": "text", "3": "draw", "4": "highlight", "5": "whiteout",
    "6": "rect", "7": "line", "8": "arrow", "9": "ellipse", "0": "image",
    "u": "signature", "U": "signature", "r": "redact", "R": "redact",
    "m": "measure", "M": "measure",
  };
  if (map[e.key]) {
    if (map[e.key] === "signature" && !state.signatureDataUrl) openSignatureModal();
    else setTool(map[e.key]);
  }
  if (e.key === "Escape") {
    if (!$("signatureModal").classList.contains("hidden")) {
      $("signatureModal").classList.add("hidden");
      sigCallback = null;
    }
    if (!$("protectModal").classList.contains("hidden")) {
      $("protectModal").classList.add("hidden");
    }
    ["optimizeModal", "hfModal", "watermarkModal", "metaModal", "stampModal", "ocrModal", "attachModal"].forEach((id) => $(id).classList.add("hidden"));
    closeDocMenu();
    $("exportModal").classList.add("hidden");
    setSidebarOpen(false);
    state.pendingImage = null;
    state.pendingStamp = null;
    setTool("select");
  }
  if ((e.key === "Delete" || e.key === "Backspace") && state.sel.length) {
    e.preventDefault();
    const pages = new Set(state.sel.map((s) => s.page));
    for (const page of pages) {
      const anns = state.pageAnnotations[page];
      if (!anns) continue;
      const doomed = new Set(
        state.sel.filter((s) => s.page === page).map((s) => s.idx)
      );
      for (const idx of [...doomed]) {
        const a = anns[idx];
        if (!a) continue;
        if (a.pair !== undefined) {
          const wi = anns.findIndex((w) => w !== a && w.pair === a.pair);
          if (wi >= 0) doomed.add(wi);
        }
      }
      const sorted = [...doomed].sort((x, y) => y - x);
      for (const idx of sorted) anns.splice(idx, 1);
      redrawOverlay(page);
      updateThumbBadge(page);
    }
    setSelection([]);
    state.dirty = true;
    pushHistory();
  }
  if (state.sel.length && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    const dy = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
    const pages = new Set(state.sel.map((s) => s.page));
    for (const page of pages) {
      for (const s of state.sel) {
        if (s.page !== page) continue;
        const a = state.pageAnnotations[page] && state.pageAnnotations[page][s.idx];
        if (a) movePaired(page, a, dx, dy);
      }
      redrawOverlay(page);
    }
    state.dirty = true;
    pushHistoryCoalesced(`nudge:${[...pages].join(",")}`);
  }
  if ((e.key === "PageDown" || e.key === "PageUp") && state.pdfDoc && !e.target.closest(".modal")) {
    e.preventDefault();
    goToPage(state.currentPage + (e.key === "PageDown" ? 1 : -1));
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "d" && state.sel.length) {
    e.preventDefault();
    const pages = new Set(state.sel.map((s) => s.page));
    const newSel = [];
    for (const page of pages) {
      const anns = state.pageAnnotations[page];
      if (!anns) continue;
      const srcs = state.sel.filter((s) => s.page === page).map((s) => ({ s, a: anns[s.idx] })).filter((x) => x.a && x.a.type !== "whiteout");
      if (!srcs.length) continue;
      let insertAt = Math.max(...srcs.map((x) => x.s.idx)) + 1;
      for (const { a } of srcs) {
        const clone = JSON.parse(JSON.stringify(a));
        if (clone.pair !== undefined) delete clone.pair;
        moveAnnotation(clone, 10, -10);
        anns.splice(insertAt, 0, clone);
        newSel.push({ page, idx: insertAt });
        insertAt++;
      }
      redrawOverlay(page);
      updateThumbBadge(page);
    }
    if (newSel.length) {
      setSelection(newSel);
      state.dirty = true;
      pushHistory();
    }
  }
  if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    savePdf();
  }
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  }
  if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
  }
  if (mod && e.key.toLowerCase() === "f") {
    e.preventDefault();
    openSearch();
  }
  if (mod && e.key.toLowerCase() === "o") {
    e.preventDefault();
    fileInput.click();
  }
});

/* ---------- Topbar-Aktionen ---------- */

$("btnOpen").addEventListener("click", () => fileInput.click());
$("btnOpenEmpty").addEventListener("click", () => fileInput.click());
$("btnNew").addEventListener("click", newBlankPdf);
$("btnNewEmpty").addEventListener("click", newBlankPdf);
$("btnSave").addEventListener("click", savePdf);
$("btnProtect").addEventListener("click", () => {
  if (!state.bytes) { alert("Bitte zuerst eine PDF öffnen."); return; }
  $("pw1").value = "";
  $("pw2").value = "";
  $("protectModal").classList.remove("hidden");
  $("pw1").focus();
});
$("btnProtectCancel").addEventListener("click", () => $("protectModal").classList.add("hidden"));
$("btnProtectOk").addEventListener("click", () => {
  const p1 = $("pw1").value, p2 = $("pw2").value;
  if (!p1) { alert("Bitte ein Passwort eingeben."); return; }
  if (p1 !== p2) { alert("Die Passwörter stimmen nicht überein."); return; }
  $("protectModal").classList.add("hidden");
  saveWithPassword(p1);
});
$("btnMerge").addEventListener("click", () => {
  if (!state.bytes) { alert("Bitte zuerst eine PDF öffnen."); return; }
  mergeInput.click();
});
$("btnUndo").addEventListener("click", undo);
$("btnRedo").addEventListener("click", redo);

async function newBlankPdf() {
  loading.classList.remove("hidden");
  try {
    if (state.bytes) captureCurrentTab();
    const pdf = await PDFDocument.create();
    pdf.addPage([595.28, 841.89]);
    state.bytes = await pdf.save();
    state.fileName = "unbenannt.pdf";
    state.pageAnnotations = [[]];
    state.extractedText = null;
    state.extractionPromise = null;
    state.currentPage = 0;
    setSelection(null);
    state.savedAt = null;
    await loadDocument();
    state.activeTabId = "t" + tabSeq++;
    state.tabs.push({
      id: state.activeTabId, name: state.fileName, bytes: state.bytes,
      annotations: state.pageAnnotations, formValues: { ...state.formValues },
      outline: state.outline, currentPage: state.currentPage, savedAt: null, dirty: false,
    });
    renderTabs();
    dropZone.classList.add("hidden");
    viewer.classList.remove("hidden");
    setTool("text");
  } catch (err) {
    console.error(err);
    alert("Leeres Dokument konnte nicht erstellt werden: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
}

document.querySelector(".viewer-wrap").addEventListener("wheel", (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 0.1 : -0.1);
}, { passive: false });

async function redrawOverlay(pageIndex, overlay) {
  if (!state.pdfDoc) return;
  const wrap = viewer.querySelector(`.page-wrap[data-page-index="${pageIndex}"]`);
  overlay = overlay || (wrap && wrap.querySelector(".annot-canvas"));
  if (!overlay) return;
  const page = await state.pdfDoc.getPage(pageIndex + 1);
  const viewport = page.getViewport({ scale: state.scale });
  drawAnnotations(pageIndex, overlay, viewport);
  drawSelection(overlay, viewport, state.scale, pageIndex);
}

function redrawAllOverlays() {
  if (!state.pdfDoc) return;
  viewer.querySelectorAll(".page-wrap").forEach((wrap) => {
    redrawOverlay(+wrap.dataset.pageIndex);
  });
}

function markActiveThumb() {
  document.querySelectorAll(".thumb").forEach((t) =>
    t.classList.toggle("active", +t.dataset.pageIndex === state.currentPage));
  updatePageIndicator();
}

/* ---------- Dokument-Suche (Strg + F) ---------- */

function openSearch() {
  const input = $("searchInput");
  input.focus();
  input.select();
}

function clearSearch() {
  state.search = null;
  $("searchInput").value = "";
  updateSearchUI();
  redrawAllOverlays();
}

function updateSearchUI() {
  const s = state.search;
  const el = $("searchCount");
  if (!el) return;
  const sr = $("btnSearchRedact");
  if (sr) sr.hidden = !(s && s.matches.length);
  el.textContent = s && s.query
    ? (s.matches.length ? `${Math.min(s.current + 1, s.matches.length)}/${s.matches.length}` : "0")
    : "";
}

function searchStep(dir) {
  const s = state.search;
  if (!s || !s.matches.length) return;
  s.current = (s.current + dir + s.matches.length) % s.matches.length;
  updateSearchUI();
  redrawAllOverlays();
  const target = s.matches[s.current].page;
  state.currentPage = target;
  scrollToPage(target);
  markActiveThumb();
}

let searchToken = 0;

async function runSearch(q) {
  const token = ++searchToken;
  if (!q || !state.pdfDoc) {
    state.search = null;
    updateSearchUI();
    redrawAllOverlays();
    return;
  }
  const needle = q.toLowerCase();
  const matches = [];
  /* Von der aktuellen Seite aus suchen, damit der erste Treffer nahe der Sicht liegt */
  const numPages = state.pdfDoc.numPages;
  const startPage = Math.min(Math.max(0, state.currentPage), Math.max(0, numPages - 1));
  for (let k = 0; k < numPages; k++) {
    const i = (startPage + k) % numPages;
    const lines = await getTextItems(i);
    for (const L of lines) {
      const hay = L.text.toLowerCase();
      let from = hay.indexOf(needle);
      while (from !== -1) {
        const cos = Math.cos(L.angle), sin = Math.sin(L.angle);
        const o1 = L.w * (from / L.text.length);
        const o2 = L.w * ((from + needle.length) / L.text.length);
        matches.push({
          page: i,
          x: L.x + cos * o1 + sin * L.fs * 0.25,
          y: L.y + sin * o1 - cos * L.fs * 0.25,
          w: o2 - o1,
          h: L.fs * 1.3,
          angle: L.angle,
        });
        from = hay.indexOf(needle, from + needle.length);
      }
    }
    if (token !== searchToken) return;
  }
  state.search = { query: q, matches, current: matches.length ? 0 : -1 };
  updateSearchUI();
  redrawAllOverlays();
  if (matches.length) {
    state.currentPage = matches[0].page;
    scrollToPage(matches[0].page);
    markActiveThumb();
  }
}

$("searchInput").addEventListener("input", (e) => {
  const input = e.target;
  clearTimeout(input._t);
  input._t = setTimeout(() => runSearch(input.value.trim()), 280);
});
$("searchInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    searchStep(e.shiftKey ? -1 : 1);
  }
  if (e.key === "Escape") {
    clearSearch();
    e.target.blur();
  }
});
$("btnSearchPrev").addEventListener("click", () => searchStep(-1));
$("btnSearchNext").addEventListener("click", () => searchStep(1));

$("btnPageDelete").addEventListener("click", () => {
  if (!state.pdfDoc) return;
  if (state.pdfDoc.numPages <= 1) { alert("Die letzte Seite kann nicht gelöscht werden."); return; }
  if (confirm(`Seite ${state.currentPage + 1} wirklich löschen?`)) {
    rebuildPdf({ kind: "delete", index: state.currentPage });
  }
});
$("btnRotLeft").addEventListener("click", () => state.pdfDoc && rebuildPdf({ kind: "rotate", index: state.currentPage, delta: -90 }));
$("btnRotRight").addEventListener("click", () => state.pdfDoc && rebuildPdf({ kind: "rotate", index: state.currentPage, delta: 90 }));
$("btnPageUp").addEventListener("click", () => {
  if (state.currentPage > 0) {
    const target = state.currentPage - 1;
    rebuildPdf({ kind: "move", index: state.currentPage, dir: -1 }).then(() => {
      state.currentPage = target; scrollToPage(target); markActiveThumb();
    });
  }
});
$("btnPageDown").addEventListener("click", () => {
  if (state.pdfDoc && state.currentPage < state.pdfDoc.numPages - 1) {
    const target = state.currentPage + 1;
    rebuildPdf({ kind: "move", index: state.currentPage, dir: 1 }).then(() => {
      state.currentPage = target; scrollToPage(target); markActiveThumb();
    });
  }
});
$("btnPageDup").addEventListener("click", () => {
  if (state.pdfDoc) rebuildPdf({ kind: "duplicate", index: state.currentPage });
});
$("btnPageBlank").addEventListener("click", () => {
  if (state.pdfDoc) rebuildPdf({ kind: "insertBlank", index: state.currentPage });
});

/* ---------- Seitenbereich exportieren ---------- */

$("btnPageExport").addEventListener("click", () => {
  if (!state.pdfDoc) return;
  $("exportFrom").value = 1;
  $("exportTo").value = state.pdfDoc.numPages;
  $("exportModal").classList.remove("hidden");
  $("exportFrom").focus();
  $("exportFrom").select();
});
$("btnExportCancel").addEventListener("click", () => $("exportModal").classList.add("hidden"));
$("btnExportOk").addEventListener("click", exportPages);
$("exportModal").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); exportPages(); }
  if (e.key === "Escape") $("exportModal").classList.add("hidden");
});

async function exportPages() {
  const total = state.pdfDoc.numPages;
  const from = Math.max(1, Math.min(total, +$("exportFrom").value || 1));
  const to = Math.max(from, Math.min(total, +$("exportTo").value || from));
  $("exportModal").classList.add("hidden");
  loading.classList.remove("hidden");
  try {
    const src = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const range = Array.from({ length: to - from + 1 }, (_, k) => from - 1 + k);
    const pages = await out.copyPages(src, range);
    pages.forEach((p) => out.addPage(p));
    downloadBytes(await out.save(), suggestFilename(`seite-${from}-${to}`));
    showSaveStamp();
  } catch (err) {
    console.error(err);
    alert("Export fehlgeschlagen: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
}

mergeInput.addEventListener("change", async () => {
  const files = Array.from(mergeInput.files).map((f) => f.arrayBuffer());
  mergeInput.value = "";
  if (!files.length) return;
  const buffers = await Promise.all(files);
  await rebuildPdf({ kind: "merge", files: buffers.map((b) => new Uint8Array(b)) });
});

/* ---------- Drag & Drop ---------- */

["dragenter", "dragover"].forEach((ev) =>
  window.addEventListener(ev, (e) => {
    if (dragThumb !== null) return;
    e.preventDefault();
    dropZone.classList.toggle("dragover", true);
    const hint = $("dropHint");
    if (hint) hint.classList.toggle("hidden", !state.bytes);
  }));
["dragleave", "drop"].forEach((ev) =>
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    if (ev === "dragleave" && e.relatedTarget) return;
    dropZone.classList.remove("dragover");
    const hint = $("dropHint");
    if (hint) hint.classList.add("hidden");
  }));
window.addEventListener("drop", (e) => {
  if (dragThumb !== null) { e.preventDefault(); return; }
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) openFile(file);
});

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (file) openFile(file);
});

/* ---------- Sidebar-Tabs ---------- */

document.querySelectorAll(".sidebar-tabs .tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    document.querySelectorAll(".sidebar-tabs .tab").forEach((t) => {
      t.classList.remove("active");
      t.setAttribute("aria-selected", "false");
    });
    tab.classList.add("active");
    tab.setAttribute("aria-selected", "true");
    $("panelPages").classList.toggle("hidden", tab.dataset.tab !== "pages");
    $("panelOutline").classList.toggle("hidden", tab.dataset.tab !== "outline");
    $("panelInfo").classList.toggle("hidden", tab.dataset.tab !== "info");
  }));

/* ---------- Scroll → aktuelle Seite ---------- */

let curPageRaf = 0;
viewer.parentElement.addEventListener("scroll", () => {
  if (curPageRaf) return;
  curPageRaf = requestAnimationFrame(() => {
    curPageRaf = 0;
    const wraps = viewer.querySelectorAll(".page-wrap");
    let best = 0, bestDist = Infinity;
    wraps.forEach((w) => {
      const d = Math.abs(w.getBoundingClientRect().top);
      if (d < bestDist) { bestDist = d; best = +w.dataset.pageIndex; }
    });
    if (best !== state.currentPage) {
      state.currentPage = best;
      document.querySelectorAll(".thumb").forEach((t) =>
        t.classList.toggle("active", +t.dataset.pageIndex === best));
      updatePageIndicator();
      const th = thumbList.querySelector(`.thumb[data-page-index="${best}"]`);
      if (th && !thumbList.querySelector(".thumb.dragging")) th.scrollIntoView({ block: "nearest" });
    }
  });
}, { passive: true });

/* ---------- Seitennavigation ---------- */

$("btnPrevPage").addEventListener("click", () => goToPage(state.currentPage - 1));
$("btnNextPage").addEventListener("click", () => goToPage(state.currentPage + 1));
$("pageInput").addEventListener("focus", (e) => e.target.select());
$("pageInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const n = parseInt(e.target.value, 10);
    if (Number.isFinite(n)) goToPage(n - 1);
    e.target.blur();
  }
  if (e.key === "Escape") e.target.blur();
});
$("pageInput").addEventListener("blur", updatePageIndicator);

/* =========================================================
   Dokument-Werkzeuge (Runde 1)
   Optimieren · Kopf-/Fusszeile · Wasserzeichen · Metadaten ·
   Lesezeichen · Tabs · Autosave (IndexedDB) + Zuletzt verwendet
   ========================================================= */

let tabSeq = 1;

function openModal(id) { $(id).classList.remove("hidden"); }
function closeModal(id) { $(id).classList.add("hidden"); }

async function applyDocBytes(newBytes, message) {
  const keepOutline = state.outline;
  const oldBytes = state.bytes;
  state.bytes = newBytes;
  await loadDocument(true);
  if (keepOutline && keepOutline.length) state.outline = keepOutline;
  renderOutline();
  state.dirty = true;
  const tab = state.tabs.find((t) => t.id === state.activeTabId);
  if (tab) {
    tab.bytes = newBytes;
    tab.dirty = true;
    tab.outline = state.outline;
    tab.annotations = state.pageAnnotations;
    renderTabs();
  }
  pushDocHistory(oldBytes);
  updateChrome();
  if (message) toastInfo(message);
}

/* ---------- Lesezeichen (Outline) ---------- */

async function readOutline() {
  if (!state.pdfDoc) return null;
  const outline = await state.pdfDoc.getOutline();
  if (!outline || !outline.length) return null;
  const out = [];
  for (const item of outline) {
    let page = 0;
    try {
      let dest = item.dest;
      if (typeof dest === "string") dest = await state.pdfDoc.getDestination(dest);
      if (Array.isArray(dest) && dest[0]) page = await state.pdfDoc.getPageIndex(dest[0]);
    } catch (err) { /* Lesezeichen ohne Ziel überspringen */ }
    out.push({ title: item.title || "Lesezeichen", page });
  }
  return out.length ? out : null;
}

function writeOutline(pdf) {
  const items = state.outline;
  if (!items || !items.length) return;
  const { PDFName, PDFHexString } = PDFLibCore;
  const context = pdf.context;
  const pages = pdf.getPages();
  if (!pages.length) return;
  const outlinesRef = context.nextRef();
  const clean = items
    .map((it) => ({
      title: String(it.title || "Lesezeichen"),
      page: Math.max(0, Math.min(pages.length - 1, it.page | 0)),
    }))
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
}

function renderOutline() {
  const list = $("outlineList");
  if (!list) return;
  list.innerHTML = "";
  const items = Array.isArray(state.outline) ? state.outline : [];
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "outline-empty";
    li.textContent = "Keine Lesezeichen. Mit \u201e+ Lesezeichen" + "\u201c" + " die aktuelle Seite hinzufügen — beim Speichern landen sie in der Datei.";
    list.appendChild(li);
    return;
  }
  items.forEach((bm, i) => {
    const li = document.createElement("li");
    const title = document.createElement("span");
    title.className = "bm-title";
    title.textContent = bm.title;
    title.title = "Klicken: zur Seite springen · Doppelt klicken: umbenennen";
    title.addEventListener("click", () => {
      state.currentPage = bm.page;
      scrollToPage(bm.page);
      markActiveThumb();
    });
    title.addEventListener("dblclick", () => {
      const t = prompt("Lesezeichen umbenennen", bm.title);
      if (t === null) return;
      bm.title = t.trim() || bm.title;
      state.dirty = true;
      renderOutline();
      updateChrome();
    });
    const page = document.createElement("span");
    page.className = "bm-page";
    page.textContent = "S. " + (bm.page + 1);
    const del = document.createElement("button");
    del.className = "bm-act";
    del.textContent = "🗑";
    del.title = "Lesezeichen entfernen";
    del.addEventListener("click", () => {
      state.outline.splice(i, 1);
      state.dirty = true;
      renderOutline();
      updateChrome();
    });
    li.append(title, page, del);
    list.appendChild(li);
  });
}

$("btnBookmarkAdd").addEventListener("click", () => {
  if (!state.pdfDoc) return;
  if (!Array.isArray(state.outline)) state.outline = [];
  if (state.outline.some((b) => b.page === state.currentPage)) {
    toastInfo("Diese Seite hat bereits ein Lesezeichen.");
    return;
  }
  state.outline.push({ title: "Seite " + (state.currentPage + 1), page: state.currentPage });
  state.dirty = true;
  renderOutline();
  updateChrome();
});

/* ---------- Kopf-/Fusszeile & Seitenzahlen ---------- */

function expandPlaceholders(tpl, n, total, name, bates) {
  return String(tpl || "")
    .replaceAll("{seite}", String(n))
    .replaceAll("{seiten}", String(total))
    .replaceAll("{datum}", new Date().toLocaleDateString("de-DE"))
    .replaceAll("{dateiname}", name)
    .replaceAll("{bates}", bates || "");
}

async function applyHeaderFooter(cfg) {
  const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const size = Math.min(24, Math.max(6, cfg.size || 10));
  const color = hexToRgb(cfg.color || "#6B7280");
  const total = pages.length;
  const name = (state.fileName || "Dokument.pdf").replace(/\.pdf$/i, "");
  const batesCfg = cfg.bates || null;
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
    };
    draw(cfg.headL, "left", height - 28);
    draw(cfg.headM, "center", height - 28);
    draw(cfg.headR, "right", height - 28);
    draw(cfg.footL, "left", 20);
    draw(cfg.footM, "center", 20);
    draw(cfg.footR, "right", 20);
  });
  await applyDocBytes(await pdf.save(), "Kopf- und Fußzeilen eingefügt.");
}

/* ---------- Wasserzeichen ---------- */

async function applyWatermark(cfg) {
  const text = (cfg.text || "").trim();
  if (!text) { toastInfo("Bitte einen Wasserzeichen-Text eingeben."); return; }
  const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = pdf.getPages();
  const size = Math.min(160, Math.max(12, cfg.size || 52));
  const color = hexToRgb(cfg.color || "#DC2626");
  const angle = Number(cfg.angle) || 0;
  const opacity = Math.min(1, Math.max(0.05, (cfg.opacity || 20) / 100));
  pages.forEach((page, i) => {
    const n = i + 1;
    if (cfg.range === "odd" && n % 2 === 0) return;
    if (cfg.range === "even" && n % 2 === 1) return;
    const { width, height } = page.getSize();
    const tw = font.widthOfTextAtSize(text, size);
    page.drawText(escapeWinAnsi(text), {
      x: width / 2 - (tw * Math.cos((angle * Math.PI) / 180)) / 2,
      y: height / 2 - (tw * Math.sin((angle * Math.PI) / 180)) / 2 - size / 2,
      size,
      font,
      color,
      rotate: degrees(angle),
      opacity,
    });
  });
  await applyDocBytes(await pdf.save(), "Wasserzeichen eingefügt.");
}

/* ---------- Metadaten ---------- */

async function openMetadataModal() {
  if (!state.bytes) return;
  try {
    const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    $("metaTitleIn").value = pdf.getTitle() || "";
    $("metaAuthor").value = pdf.getAuthor() || "";
    $("metaSubject").value = pdf.getSubject() || "";
    $("metaKeywords").value = pdf.getKeywords() || "";
  } catch (err) { console.warn("Metadaten konnten nicht gelesen werden:", err); }
  openModal("metaModal");
}

async function applyMetadata(remove) {
  const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
  if (remove) {
    pdf.setTitle("");
    pdf.setAuthor("");
    pdf.setSubject("");
    pdf.setKeywords([]);
    pdf.setCreator("Blattgold");
    pdf.setProducer("Blattgold");
  } else {
    pdf.setTitle($("metaTitleIn").value.trim());
    pdf.setAuthor($("metaAuthor").value.trim());
    pdf.setSubject($("metaSubject").value.trim());
    pdf.setKeywords($("metaKeywords").value.split(",").map((s) => s.trim()).filter(Boolean));
    pdf.setProducer("Blattgold");
  }
  if (remove) {
    try { pdf.catalog.delete(PDFLibCore.PDFName.of("Metadata")); } catch (err) { /* keine XMP vorhanden */ }
  }
  await applyDocBytes(await pdf.save(), remove ? "Metadaten entfernt." : "Metadaten gespeichert.");
}

/* ---------- Optimieren (Dateigroesse) ---------- */

/* PNG-Predictors (Filter-Typen 0-4) aus einem dekomprimierten Bildstrom rueckrechnen */
function undoPngPredictor(data, width, height, colors) {
  const bpp = colors;
  const stride = width * colors + 1;
  if (data.length < stride * height) throw new Error("Bild-Daten unvollständig");
  const out = new Uint8Array(width * colors * height);
  const prev = new Uint8Array(width * colors);
  for (let y = 0; y < height; y++) {
    const ft = data[y * stride];
    const rowStart = y * stride + 1;
    const cur = out.subarray(y * width * colors, (y + 1) * width * colors);
    for (let x = 0; x < width * colors; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = data[rowStart + x];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      cur[x] = v & 0xff;
    }
    prev.set(cur);
  }
  return out;
}

async function optimizePdf(cfg) {
  const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
  const context = pdf.context;
  const { PDFName, PDFRawStream, PDFDict } = PDFLibCore;
  const before = state.bytes.length;
  let replaced = 0;
  const maxDim = Number(cfg.maxDim) || 0;
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    const subtype = dict.get(PDFName.of("Subtype"));
    if (!subtype || subtype.toString() !== "/Image") continue;
    const filter = dict.get(PDFName.of("Filter"));
    const filterStr = filter ? filter.toString() : "";
    const isJpeg = filterStr.includes("DCTDecode");
    const isFlate = !isJpeg && (filterStr === "" || filterStr === "/FlateDecode");
    if (!isJpeg && !isFlate) continue;
    if (dict.get(PDFName.of("SMask"))) continue; /* Transparenz nicht antasten */
    const mask = dict.get(PDFName.of("ImageMask"));
    if (mask && mask.toString() === "true") continue;
    const cs = dict.get(PDFName.of("ColorSpace"));
    const csStr = cs ? cs.toString() : "";
    if (csStr !== "/DeviceRGB" && csStr !== "/DeviceGray") continue;
    const wN = dict.get(PDFName.of("Width"));
    const hN = dict.get(PDFName.of("Height"));
    if (!wN || !hN) continue;
    const width = wN.asNumber();
    const height = hN.asNumber();
    if (isFlate) {
      const bpcN = dict.get(PDFName.of("BitsPerComponent"));
      if (bpcN && bpcN.asNumber() !== 8) continue;
      if (dict.get(PDFName.of("Decode"))) continue; /* nicht-standard Dekodierung */
    }
    try {
      let bmp;
      if (isJpeg) {
        bmp = await createImageBitmap(new Blob([obj.contents], { type: "image/jpeg" }));
      } else {
        /* Flate/PNG: rohe Pixel dekodieren (inkl. Predictor) und auf Canvas bringen */
        let raw = await inflateData(obj.contents);
        const colors = csStr === "/DeviceGray" ? 1 : 3;
        let parms = dict.get(PDFName.of("DecodeParms"));
        if (parms && !(parms instanceof PDFDict)) parms = context.lookup(parms);
        let predictor = 1, parmColors = colors;
        if (parms) {
          const p = parms.get(PDFName.of("Predictor"));
          predictor = p ? p.asNumber() : 1;
          const cN = parms.get(PDFName.of("Colors"));
          if (cN) parmColors = cN.asNumber();
        }
        if (predictor >= 10) raw = undoPngPredictor(raw, width, height, parmColors);
        else if (predictor !== 1) continue;
        if (raw.length < width * parmColors * height) continue;
        const srcCanvas = document.createElement("canvas");
        srcCanvas.width = width;
        srcCanvas.height = height;
        const sc = srcCanvas.getContext("2d");
        const imgData = sc.createImageData(width, height);
        const px = imgData.data;
        if (parmColors === 3) {
          for (let q = 0, o = 0; q < width * height * 3; q += 3, o += 4) {
            px[o] = raw[q]; px[o + 1] = raw[q + 1]; px[o + 2] = raw[q + 2]; px[o + 3] = 255;
          }
        } else {
          for (let q = 0, o = 0; q < width * height; q++, o += 4) {
            px[o] = px[o + 1] = px[o + 2] = raw[q]; px[o + 3] = 255;
          }
        }
        sc.putImageData(imgData, 0, 0);
        bmp = srcCanvas;
      }
      let tw = width, th = height;
      if (maxDim > 0 && Math.max(width, height) > maxDim) {
        const f = maxDim / Math.max(width, height);
        tw = Math.max(1, Math.round(width * f));
        th = Math.max(1, Math.round(height * f));
      }
      const canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      const c2 = canvas.getContext("2d");
      c2.fillStyle = "#ffffff";
      c2.fillRect(0, 0, tw, th);
      c2.drawImage(bmp, 0, 0, tw, th);
      if (bmp.close) bmp.close();
      const outBlob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", (cfg.quality || 70) / 100));
      if (!outBlob) continue;
      const outBytes = new Uint8Array(await outBlob.arrayBuffer());
      if (outBytes.length >= obj.contents.length) continue;
      const newDict = context.obj({
        Type: PDFName.of("XObject"),
        Subtype: PDFName.of("Image"),
        Width: tw,
        Height: th,
        ColorSpace: csStr === "/DeviceGray" ? PDFName.of("DeviceGray") : PDFName.of("DeviceRGB"),
        BitsPerComponent: 8,
        Filter: PDFName.of("DCTDecode"),
        Length: outBytes.length,
      });
      context.assign(ref, PDFRawStream.of(newDict, outBytes));
      replaced++;
    } catch (err) {
      console.warn("Bild konnte nicht optimiert werden:", err);
    }
  }
  if (cfg.stripMeta) {
    try {
      pdf.setTitle("");
      pdf.setAuthor("");
      pdf.setSubject("");
      pdf.setKeywords([]);
      pdf.setCreator("Blattgold");
      pdf.setProducer("Blattgold");
      pdf.catalog.delete(PDFName.of("Metadata"));
    } catch (err) { /* ignorieren */ }
  }
  const outBytes = await pdf.save();
  const kb = (n) => (n / 1024).toFixed(0) + " KB";
  const el = $("optResult");
  if (el) {
    el.textContent = replaced
      ? `${replaced} Bild${replaced === 1 ? "" : "er"} optimiert · ${kb(before)} → ${kb(outBytes.length)}`
      : `Keine optimierbaren Bilder gefunden · ${kb(outBytes.length)}`;
  }
  await applyDocBytes(outBytes, "PDF optimiert.");
}

/* ---------- Dokument-Menue ---------- */

function closeDocMenu() {
  $("docMenu").classList.add("hidden");
  $("btnDocMenu").setAttribute("aria-expanded", "false");
}

$("btnDocMenu").addEventListener("click", (e) => {
  e.stopPropagation();
  const willOpen = $("docMenu").classList.contains("hidden");
  $("docMenu").classList.toggle("hidden", !willOpen);
  $("btnDocMenu").setAttribute("aria-expanded", String(willOpen));
});

document.addEventListener("pointerdown", (e) => {
  if ($("docMenu").classList.contains("hidden")) return;
  const btn = $("btnDocMenu");
  if ($("docMenu").contains(e.target) || e.target === btn || btn.contains(e.target)) return;
  closeDocMenu();
});

$("menuOptimize").addEventListener("click", () => {
  closeDocMenu();
  if (!state.bytes) return;
  window.__optDone = false;
  $("btnOptimizeOk").textContent = "Optimieren";
  $("optResult").textContent = "";
  openModal("optimizeModal");
});
$("menuHeaderFooter").addEventListener("click", () => { closeDocMenu(); if (state.bytes) openModal("hfModal"); });
$("menuWatermark").addEventListener("click", () => { closeDocMenu(); if (state.bytes) openModal("watermarkModal"); });
$("menuMetadata").addEventListener("click", () => { closeDocMenu(); openMetadataModal(); });
$("menuOutline").addEventListener("click", () => {
  closeDocMenu();
  const tab = document.querySelector('.sidebar-tabs .tab[data-tab="outline"]');
  if (tab) tab.click();
});

/* ---------- Modal-Verdrahtung ---------- */

$("optQuality").addEventListener("input", (e) => { $("optQVal").textContent = e.target.value; });
$("wmOpacity").addEventListener("input", (e) => { $("wmOpacityVal").textContent = e.target.value; });

$("btnOptimizeCancel").addEventListener("click", () => closeModal("optimizeModal"));
$("btnOptimizeOk").addEventListener("click", async () => {
  if (window.__optDone) { closeModal("optimizeModal"); return; }
  const btn = $("btnOptimizeOk");
  btn.disabled = true;
  try {
    await optimizePdf({
      quality: +$("optQuality").value,
      maxDim: +$("optMaxDim").value,
      stripMeta: $("optStripMeta").checked,
    });
    window.__optDone = true;
    btn.textContent = "Fertig";
  } catch (err) {
    console.error(err);
    $("optResult").textContent = "Fehler: " + err.message;
  } finally {
    btn.disabled = false;
  }
});

$("btnHfCancel").addEventListener("click", () => closeModal("hfModal"));
$("btnHfOk").addEventListener("click", async () => {
  const btn = $("btnHfOk");
  btn.disabled = true;
  try {
    await applyHeaderFooter({
      headL: $("hfHeadL").value, headM: $("hfHeadM").value, headR: $("hfHeadR").value,
      footL: $("hfFootL").value, footM: $("hfFootM").value, footR: $("hfFootR").value,
      size: +$("hfSize").value, color: $("hfColor").value, range: $("hfRange").value,
      bates: $("hfBates").checked
        ? { prefix: $("hfBatesPrefix").value.trim(), start: Math.max(0, +$("hfBatesStart").value || 1) }
        : null,
    });
    closeModal("hfModal");
  } catch (err) {
    console.error(err);
    alert("Kopf-/Fußzeile fehlgeschlagen: " + err.message);
  } finally {
    btn.disabled = false;
  }
});

$("btnWmCancel").addEventListener("click", () => closeModal("watermarkModal"));
$("btnWmOk").addEventListener("click", async () => {
  const btn = $("btnWmOk");
  btn.disabled = true;
  try {
    await applyWatermark({
      text: $("wmText").value, size: +$("wmSize").value, color: $("wmColor").value,
      opacity: +$("wmOpacity").value, angle: +$("wmAngle").value, range: $("wmRange").value,
    });
    closeModal("watermarkModal");
  } catch (err) {
    console.error(err);
    alert("Wasserzeichen fehlgeschlagen: " + err.message);
  } finally {
    btn.disabled = false;
  }
});

$("btnMetaCancel").addEventListener("click", () => closeModal("metaModal"));
$("btnMetaOk").addEventListener("click", async () => {
  const btn = $("btnMetaOk");
  btn.disabled = true;
  try { await applyMetadata(false); closeModal("metaModal"); }
  catch (err) { console.error(err); alert("Metadaten fehlgeschlagen: " + err.message); }
  finally { btn.disabled = false; }
});
$("btnMetaRemove").addEventListener("click", async () => {
  const btn = $("btnMetaRemove");
  btn.disabled = true;
  try { await applyMetadata(true); closeModal("metaModal"); }
  catch (err) { console.error(err); alert("Metadaten entfernen fehlgeschlagen: " + err.message); }
  finally { btn.disabled = false; }
});

["optimizeModal", "hfModal", "watermarkModal", "metaModal", "stampModal", "ocrModal", "attachModal"].forEach((id) => {
  const m = $(id);
  m.addEventListener("pointerdown", (e) => {
    if (e.target !== m) return;
    m.classList.add("hidden");
  });
});

/* ---------- Stempel ---------- */

$("stampPreset").addEventListener("change", (e) => {
  if (e.target.value) $("stampText").value = e.target.value;
});

$("btnStampCancel").addEventListener("click", () => closeModal("stampModal"));
$("btnStampPlace").addEventListener("click", () => {
  const text = $("stampText").value.trim();
  if (!text) { toastInfo("Bitte einen Stempel-Text eingeben."); return; }
  state.pendingStamp = {
    text,
    color: $("stampColor").value,
    size: Math.min(90, Math.max(20, +$("stampSize").value || 44)),
    angle: +$("stampAngle").value || 0,
  };
  closeModal("stampModal");
  setTool("select");
  toastInfo("Klicke auf die Seite, um den Stempel zu platzieren (Esc bricht ab).");
});

$("menuStempel").addEventListener("click", () => {
  closeDocMenu();
  if (!state.bytes) return;
  openModal("stampModal");
});

/* ---------- OCR — Text auf Scans erkennen (Tesseract, lokal im Browser) ---------- */

const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
let ocrAbort = false;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = TESSERACT_URL;
    s.onload = () => (window.Tesseract ? resolve() : reject(new Error("OCR-Bibliothek unvollständig")));
    s.onerror = () => reject(new Error("OCR-Bibliothek konnte nicht geladen werden (offline?)"));
    document.head.appendChild(s);
  });
}

function ocrProgress(status, frac) {
  const el = $("ocrStatus");
  if (el) el.textContent = status;
  const bar = $("ocrBar");
  if (bar) bar.style.width = Math.round(Math.min(1, Math.max(0, frac)) * 100) + "%";
}

async function runOcr(cfg) {
  if (!state.bytes) return;
  ocrAbort = false;
  await loadTesseract();
  const pagesAll = state.pdfDoc.numPages;
  const targets = cfg.range === "current"
    ? [state.currentPage]
    : Array.from({ length: pagesAll }, (_, i) => i);
  ocrProgress("OCR-Bibliothek wird gestartet …", 0.02);
  const worker = await window.Tesseract.createWorker(cfg.langs || "deu+eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text") {
        ocrProgress("Text wird erkannt …", m.progress || 0);
      }
    },
  });
  try {
    const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const pages = pdf.getPages();
    let linesAdded = 0, pagesDone = 0;
    for (let k = 0; k < targets.length; k++) {
      if (ocrAbort) break;
      const i = targets[k];
      ocrProgress(`Seite ${i + 1} von ${targets[targets.length - 1] + 1} wird gelesen …`, k / Math.max(1, targets.length));
      const jsPage = await state.pdfDoc.getPage(i + 1);
      const viewport = jsPage.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const c2 = canvas.getContext("2d", { willReadFrequently: true });
      c2.fillStyle = "#ffffff";
      c2.fillRect(0, 0, canvas.width, canvas.height);
      await jsPage.render({ canvasContext: c2, viewport }).promise;
      const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
      /* Bounding-Boxen liegen im Viewport-Raum (Skalierung + Drehung inklusive);
         convertToPdfPoint mappt sie in PDF-Koordinaten — funktioniert damit auch
         auf gedrehten Seiten (die Zeile wird mitgedreht gezeichnet). */
      const walk = (blocks) => {
        for (const b of blocks || []) {
          for (const par of b.paragraphs || []) {
            for (const line of par.lines || []) {
              const text = (line.words || []).map((w) => w.text).join(" ").trim();
              if (!text) continue;
              const bb = (line.words || []).reduce(
                (acc, w) => !acc ? w.bbox : {
                  x0: Math.min(acc.x0, w.bbox.x0), y0: Math.min(acc.y0, w.bbox.y0),
                  x1: Math.max(acc.x1, w.bbox.x1), y1: Math.max(acc.y1, w.bbox.y1),
                },
                null
              );
              if (!bb) continue;
              /* Bild-Koordinaten haben y=0 oben; bb.y1 ist die Unterkante ≈ Grundlinie */
              const p0 = viewport.convertToPdfPoint(bb.x0, bb.y1); /* Zeilenanfang */
              const p1 = viewport.convertToPdfPoint(bb.x1, bb.y1); /* Zeilenende */
              const pT = viewport.convertToPdfPoint(bb.x0, bb.y0); /* Oberkante */
              const wPt = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
              const hPt = Math.hypot(pT[0] - p0[0], pT[1] - p0[1]);
              const size = Math.max(4, hPt * 0.85);
              const ang = (Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180) / Math.PI;
              pages[i].drawText(escapeWinAnsi(text), {
                x: p0[0], y: p0[1], size, font, color: rgb(0, 0, 0), opacity: 0,
                rotate: degrees(Math.round(ang)),
              });
              linesAdded++;
            }
          }
        }
      };
      walk(data.blocks);
      pagesDone++;
    }
    if (ocrAbort) { ocrProgress("Abgebrochen.", 0); return; }
    ocrProgress("Speichern …", 0.98);
    await applyDocBytes(
      await pdf.save(),
      linesAdded > 0
        ? `OCR fertig: ${linesAdded} Textzeilen auf ${pagesDone} Seite${pagesDone === 1 ? "" : "n"} erkannt — das Dokument ist jetzt durchsuchbar (Strg+F), kopierbar und schwärzbar.`
        : `OCR fertig, aber kein Text erkannt (0 Zeilen auf ${pagesDone} Seite${pagesDone === 1 ? "" : "n"}). Mögliche Ursachen: leere Seiten, sehr kleine oder unscharfe Schrift.`
    );
  } finally {
    worker.terminate().catch(() => {});
    ocrProgress("", 0);
  }
}

$("menuOcr").addEventListener("click", () => {
  closeDocMenu();
  if (!state.bytes) return;
  ocrProgress("", 0);
  openModal("ocrModal");
});
$("btnOcrCancel").addEventListener("click", () => { ocrAbort = true; closeModal("ocrModal"); });
$("btnOcrOk").addEventListener("click", async () => {
  const btn = $("btnOcrOk");
  btn.disabled = true;
  try {
    await runOcr({ langs: $("ocrLangs").value, range: $("ocrRange").value });
    closeModal("ocrModal");
  } catch (err) {
    console.error(err);
    ocrProgress("Fehler: " + err.message, 0);
    alert("OCR fehlgeschlagen: " + err.message);
  } finally {
    btn.disabled = false;
  }
});

/* ---------- Suche → Schwärzen ---------- */

$("btnSearchRedact").addEventListener("click", () => {
  const s = state.search;
  if (!s || !s.matches.length) return;
  let added = 0;
  for (const m of s.matches) {
    if (!state.pageAnnotations[m.page]) state.pageAnnotations[m.page] = [];
    state.pageAnnotations[m.page].push({
      type: "redact", x: m.x, y: m.y, w: m.w, h: m.h,
      angle: m.angle || 0, color: "#000000",
    });
    added++;
  }
  setSelection(null);
  state.search = null;
  $("searchInput").value = "";
  updateSearchUI();
  redrawAllOverlays();
  state.dirty = true;
  updateChrome();
  toastInfo(`${added} Treffer zum Schwärzen markiert — Speichern entfernt den Text wirklich aus der Datei.`);
});

/* ---------- Tabs für mehrere Dokumente ---------- */

function captureCurrentTab() {
  if (!state.bytes) return;
  let tab = state.tabs.find((t) => t.id === state.activeTabId);
  if (!tab) {
    tab = { id: state.activeTabId || "t" + tabSeq++ };
    state.tabs.push(tab);
    state.activeTabId = tab.id;
  }
  Object.assign(tab, {
    name: state.fileName || "Dokument.pdf",
    bytes: state.bytes,
    annotations: state.pageAnnotations,
    formValues: { ...state.formValues },
    outline: state.outline,
    currentPage: state.currentPage,
    savedAt: state.savedAt,
    dirty: state.dirty,
  });
}

async function restoreTab(tab) {
  state.activeTabId = tab.id;
  state.bytes = tab.bytes;
  state.fileName = tab.name;
  state.pageAnnotations = tab.annotations || [];
  state.formValues = tab.formValues || {};
  state.currentPage = tab.currentPage || 0;
  state.savedAt = tab.savedAt ?? null;
  state.sel = [];
  setTool("select");
  state.extractedText = null;
  state.extractionPromise = null;
  state.search = null;
  loading.classList.remove("hidden");
  try {
    await loadDocument();
    state.outline = tab.outline || null;
    renderOutline();
    state.dirty = !!tab.dirty;
    updateChrome();
    dropZone.classList.add("hidden");
    viewer.classList.remove("hidden");
  } finally {
    loading.classList.add("hidden");
  }
}

async function switchTab(id) {
  if (id === state.activeTabId) return;
  if (state.bytes) captureCurrentTab();
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab || !tab.bytes) return;
  try {
    await restoreTab(tab);
  } catch (err) {
    console.error(err);
    alert("Dokument konnte nicht angezeigt werden: " + err.message);
  }
  renderTabs();
}

async function closeTab(id) {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab) return;
  state.tabs = state.tabs.filter((t) => t.id !== id);
  if (id !== state.activeTabId) { renderTabs(); return; }
  state.activeTabId = null;
  try {
    await idbPut({
      id: tab.id,
      name: tab.name,
      bytes: tab.bytes,
      annotations: tab.annotations || [],
      formValues: tab.formValues || {},
      outline: tab.outline || null,
      updatedAt: Date.now(),
    });
    pruneRecents();
  } catch (err) { console.warn("Autosave fehlgeschlagen:", err); }
  const next = state.tabs[state.tabs.length - 1];
  if (next) {
    try { await restoreTab(next); }
    catch (err) { console.error(err); }
  } else {
    closeAllDocs();
  }
  renderTabs();
  renderRecents();
}

function closeAllDocs() {
  if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
  if (lazyObserver) { lazyObserver.disconnect(); lazyObserver = null; }
  if (state.pdfDoc) state.pdfDoc.destroy();
  state.pdfDoc = null;
  state.bytes = null;
  state.fileName = null;
  state.pageAnnotations = [];
  state.formFields = [];
  state.formValues = {};
  state.outline = null;
  state.extractedText = null;
  state.extractionPromise = null;
  state.search = null;
  state.sel = [];
  state.currentPage = 0;
  state.dirty = false;
  state.savedAt = null;
  state.pendingImage = null;
  state.pendingStamp = null;
  setTool("select");
  viewer.innerHTML = "";
  thumbList.innerHTML = "";
  viewer.classList.add("hidden");
  dropZone.classList.remove("hidden");
  updateSearchUI();
  renderRecents();
  updateChrome();
}

function renderTabs() {
  const strip = $("tabStrip");
  const bar = $("docTabs");
  if (!strip || !bar) return;
  bar.classList.toggle("hidden", state.tabs.length === 0);
  strip.innerHTML = "";
  for (const t of state.tabs) {
    const el = document.createElement("div");
    el.className = "doc-tab" + (t.id === state.activeTabId ? " active" : "");
    el.title = t.name || "Dokument.pdf";
    const name = document.createElement("span");
    name.className = "doc-tab-name";
    name.textContent = t.name || "Dokument.pdf";
    el.appendChild(name);
    if (t.dirty) {
      const dot = document.createElement("span");
      dot.className = "tab-dirty";
      dot.textContent = "•";
      el.appendChild(dot);
    }
    const close = document.createElement("button");
    close.className = "tab-close";
    close.textContent = "×";
    close.title = "Schließen";
    close.addEventListener("click", (e) => { e.stopPropagation(); closeTab(t.id); });
    el.appendChild(close);
    el.addEventListener("click", () => switchTab(t.id));
    strip.appendChild(el);
  }
}

$("btnTabNew").addEventListener("click", () => fileInput.click());

/* ---------- Autosave (IndexedDB) + Zuletzt verwendet ---------- */

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("blattgold", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("docs")) {
        req.result.createObjectStore("docs", { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(doc) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("docs", "readwrite");
    tx.objectStore("docs").put(doc);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function idbAll() {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("docs", "readonly");
    const req = tx.objectStore("docs").getAll();
    req.onsuccess = () => { db.close(); resolve(req.result || []); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

async function idbDelete(id) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("docs", "readwrite");
    tx.objectStore("docs").delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function pruneRecents() {
  try {
    const all = await idbAll();
    all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const doc of all.slice(8)) await idbDelete(doc.id);
  } catch (err) { /* IndexedDB nicht verfügbar */ }
}

let lastAutosaveSeq = -1;
async function autosaveNow() {
  if (!state.bytes || !state.dirty || !state.activeTabId) return;
  if (state.changeSeq === lastAutosaveSeq) return; /* nichts geaendert seit dem letzten Autosave */
  try {
    await idbPut({
      id: state.activeTabId,
      name: state.fileName || "Dokument.pdf",
      bytes: state.bytes,
      annotations: state.pageAnnotations,
      formValues: { ...state.formValues },
      outline: state.outline || null,
      updatedAt: Date.now(),
    });
    pruneRecents();
    lastAutosaveSeq = state.changeSeq;
  } catch (err) { console.warn("Autosave fehlgeschlagen:", err); }
}
setInterval(autosaveNow, 4000);

async function renderRecents() {
  const list = $("recentsList");
  const wrapEl = $("recentsWrap");
  if (!list || !wrapEl) return;
  let all = [];
  try { all = await idbAll(); } catch (err) { /* keine IndexedDB */ }
  all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  all = all.slice(0, 8);
  wrapEl.classList.toggle("hidden", all.length === 0);
  list.innerHTML = "";
  for (const doc of all) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "r-name";
    name.textContent = doc.name || "Dokument.pdf";
    name.title = name.textContent;
    const date = document.createElement("span");
    date.className = "r-date";
    try { date.textContent = new Date(doc.updatedAt).toLocaleString("de-DE"); }
    catch (err) { date.textContent = ""; }
    const open = document.createElement("button");
    open.className = "r-open";
    open.textContent = "Öffnen";
    open.addEventListener("click", () => restoreRecent(doc));
    const del = document.createElement("button");
    del.className = "r-del";
    del.textContent = "🗑";
    del.title = "Aus der Liste entfernen";
    del.addEventListener("click", async () => {
      try { await idbDelete(doc.id); } catch (err) { /* ignorieren */ }
      renderRecents();
    });
    li.append(name, date, open, del);
    list.appendChild(li);
  }
}

async function restoreRecent(doc) {
  if (!doc || !doc.bytes) { renderRecents(); return; }
  if (state.bytes) captureCurrentTab();
  const tab = {
    id: doc.id || "t" + tabSeq++,
    name: doc.name,
    bytes: doc.bytes,
    annotations: doc.annotations || [],
    formValues: doc.formValues || {},
    outline: doc.outline || null,
    currentPage: 0,
    savedAt: null,
    dirty: true,
  };
  const existing = state.tabs.findIndex((t) => t.id === tab.id);
  if (existing !== -1) state.tabs.splice(existing, 1);
  state.tabs.push(tab);
  loading.classList.remove("hidden");
  try {
    await restoreTab(tab);
  } catch (err) {
    console.error(err);
    alert("Gespeichertes Dokument konnte nicht geöffnet werden: " + err.message);
  } finally {
    loading.classList.add("hidden");
  }
  renderTabs();
  renderRecents();
}

renderRecents();

/* ---------- Seitenleiste auf schmalen Bildschirmen ---------- */

function setSidebarOpen(open) {
  const sb = $("sidebar");
  if (!sb.classList.contains("open") && !open) return;
  sb.classList.toggle("open", open);
  $("sidebarBackdrop").classList.toggle("show", open);
  $("btnSidebar").setAttribute("aria-expanded", String(open));
}
$("btnSidebar").addEventListener("click", () => setSidebarOpen(!$("sidebar").classList.contains("open")));
$("sidebarBackdrop").addEventListener("click", () => setSidebarOpen(false));

/* Modals: Klick auf den abgedunkelten Hintergrund schließt */
["exportModal", "signatureModal", "protectModal"].forEach((id) => {
  const m = $(id);
  m.addEventListener("pointerdown", (e) => {
    if (e.target !== m) return;
    m.classList.add("hidden");
    if (id === "signatureModal") sigCallback = null;
  });
});

updateChrome();

/* =========================================================
   Mistral AI – „Chat mit dem Dokument"
   Der API-Schlüssel bleibt ausschließlich im Browser (localStorage).
   Anfragen gehen direkt an api.mistral.ai (EU/Frankreich).
   ========================================================= */

const MISTRAL_API = "https://api.mistral.ai/v1/chat/completions";
const MISTRAL_MODEL = "mistral-small-latest";
const MAX_TEXT_CHARS = 24000;

const aiDrawer = $("aiDrawer");
const aiChat = $("aiChat");
const aiInput = $("aiInput");

$("aiKeyInput").value = localStorage.getItem("blattgold.mistralKey") || "";
$("aiKeyInput").addEventListener("change", (e) => {
  localStorage.setItem("blattgold.mistralKey", e.target.value.trim());
});

$("btnAi").addEventListener("click", () => {
  aiDrawer.classList.toggle("hidden");
  $("btnAi").setAttribute("aria-expanded", String(!aiDrawer.classList.contains("hidden")));
  if (!aiDrawer.classList.contains("hidden")) (($("aiKeyInput").value ? aiInput : $("aiKeyInput"))).focus();
  if (!aiDrawer.classList.contains("hidden") && !aiChat.children.length) {
    addAiMsg("bot", state.pdfDoc
      ? "Bereit. Stelle Fragen zum geöffneten Dokument oder lass es zusammenfassen."
      : "Öffne zuerst ein Dokument – dann kann ich Fragen zum Inhalt beantworten und zusammenfassen.");
  }
});
$("btnAiClose").addEventListener("click", () => {
  aiDrawer.classList.add("hidden");
  $("btnAi").setAttribute("aria-expanded", "false");
});

function addAiMsg(role, text) {
  const div = document.createElement("div");
  div.className = "ai-msg " + role;
  div.textContent = text;
  aiChat.appendChild(div);
  aiChat.scrollTop = aiChat.scrollHeight;
  return div;
}

async function getDocumentText() {
  if (state.extractedText !== null) return state.extractedText;
  if (!state.extractionPromise) {
    state.extractionPromise = (async () => {
      let text = "";
      for (let i = 1; i <= state.pdfDoc.numPages; i++) {
        const page = await state.pdfDoc.getPage(i);
        const content = await page.getTextContent();
        text += `\n\n--- Seite ${i} ---\n` +
          content.items.map((it) => it.str).join(" ");
        if (text.length > MAX_TEXT_CHARS) break;
      }
      state.extractedText = text.slice(0, MAX_TEXT_CHARS);
      return state.extractedText;
    })();
  }
  return state.extractionPromise;
}

async function askMistral(userMessage, extraSystem) {
  const key = ($("aiKeyInput").value || "").trim();
  if (!key) throw new Error("Bitte zuerst deinen Mistral API-Schlüssel eingeben.");
  if (!state.pdfDoc) throw new Error("Bitte zuerst eine PDF öffnen.");

  const docText = await getDocumentText();
  const res = await fetch(MISTRAL_API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: MISTRAL_MODEL,
      messages: [
        {
          role: "system",
          content:
            `Du bist ein hilfreicher Assistent für PDF-Dokumente. Antworte auf Deutsch. ` +
            `Hier ist der Text des Dokuments:\n${docText}`,
        },
        ...(extraSystem ? [extraSystem] : []),
        { role: "user", content: userMessage },
      ],
      temperature: 0.3,
    }),
  });

  if (res.status === 401) throw new Error("API-Schlüssel ungültig (401). Prüfe den Schlüssel auf console.mistral.ai.");
  if (res.status === 429) throw new Error("Rate-Limit erreicht (429). Bitte kurz warten und erneut versuchen.");
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Mistral API Fehler ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.choices && data.choices[0] && data.choices[0].message.content) || "(leere Antwort)";
}

$("aiForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = aiInput.value.trim();
  if (!q) return;
  aiInput.value = "";
  addAiMsg("user", q);
  const thinking = addAiMsg("bot", "Denke nach …");
  try {
    thinking.textContent = await askMistral(q);
  } catch (err) {
    thinking.className = "ai-msg error";
    thinking.textContent = "Fehler: " + err.message;
  }
});

$("btnSummarize").addEventListener("click", async () => {
  addAiMsg("user", "Bitte fasse das Dokument zusammen.");
  const thinking = addAiMsg("bot", "Erstelle Zusammenfassung …");
  try {
    thinking.textContent = await askMistral(
      "Fasse dieses Dokument in übersichtlichen Stichpunkten auf Deutsch zusammen. Nenne Titel, Hauptinhalt und wichtige Details.",
      { role: "system", content: "Antworte kompakt mit Markdown-ähnlichen Stichpunkten." }
    );
  } catch (err) {
    thinking.className = "ai-msg error";
    thinking.textContent = "Fehler: " + err.message;
  }
});

/* ---------- Vor ungeladenen Änderungen warnen ---------- */

window.addEventListener("beforeunload", (e) => {
  if (state.dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

/* ---------- Messwerkzeug-Hinweis ist im Tool selbst; hier: Dateianhaenge ---------- */

let attachWorking = [];

function mimeForName(name) {
  const ext = (String(name).split(".").pop() || "").toLowerCase();
  const map = {
    pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv",
    json: "application/json", xml: "application/xml", html: "text/html",
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    zip: "application/zip",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    mp3: "audio/mpeg", mp4: "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

function formatBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(".", ",") + " KB";
  return (n / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}

function renderAttachList() {
  const ul = $("attachList");
  ul.innerHTML = "";
  if (!attachWorking.length) {
    const li = document.createElement("li");
    li.className = "attach-empty";
    li.textContent = "Keine Anhänge in dieser PDF.";
    ul.appendChild(li);
    return;
  }
  attachWorking.forEach((it, i) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "attach-name";
    name.textContent = it.name;
    name.title = it.name;
    const size = document.createElement("span");
    size.className = "attach-size";
    size.textContent = formatBytes(it.bytes.length);
    const dl = document.createElement("button");
    dl.className = "btn attach-btn";
    dl.textContent = "Herunterladen";
    dl.addEventListener("click", () => downloadBytes(it.bytes, it.name, mimeForName(it.name)));
    const rm = document.createElement("button");
    rm.className = "btn attach-btn";
    rm.textContent = "Entfernen";
    rm.addEventListener("click", () => { attachWorking.splice(i, 1); renderAttachList(); });
    li.append(name, size, dl, rm);
    ul.appendChild(li);
  });
}

$("menuAttach").addEventListener("click", async () => {
  closeDocMenu();
  if (!state.pdfDoc) return;
  attachWorking = [];
  try {
    const atts = await state.pdfDoc.getAttachments();
    for (const key of Object.keys(atts || {})) {
      const a = atts[key];
      attachWorking.push({ name: a.filename || key, bytes: a.content });
    }
  } catch (err) { console.warn("Anhänge lesen fehlgeschlagen:", err); }
  renderAttachList();
  openModal("attachModal");
});

$("btnAttachAdd").addEventListener("click", () => $("attachInput").click());
$("attachInput").addEventListener("change", async (e) => {
  for (const f of e.target.files) {
    const buf = new Uint8Array(await f.arrayBuffer());
    attachWorking.push({ name: f.name, bytes: buf });
  }
  e.target.value = "";
  renderAttachList();
});
$("btnAttachCancel").addEventListener("click", () => closeModal("attachModal"));
$("btnAttachApply").addEventListener("click", async () => {
  const btn = $("btnAttachApply");
  btn.disabled = true;
  try {
    const pdf = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    const { PDFName: PN, PDFDict: PD } = PDFLibCore;
    const names = pdf.catalog.lookupMaybe(PN.of("Names"), PD);
    if (names) names.delete(PN.of("EmbeddedFiles"));
    pdf.catalog.delete(PN.of("AF"));
    for (const it of attachWorking) {
      await pdf.attach(it.bytes, it.name, {
        mimeType: mimeForName(it.name),
        creationDate: new Date(),
        modificationDate: new Date(),
      });
    }
    await applyDocBytes(
      await pdf.save(),
      attachWorking.length ? `Anhänge aktualisiert (${attachWorking.length}).` : "Anhänge entfernt."
    );
    closeModal("attachModal");
  } catch (err) {
    console.error(err);
    alert("Anhänge fehlgeschlagen: " + err.message);
  } finally { btn.disabled = false; }
});

/* ---------- Text-Export (.txt) ---------- */

$("menuExportText").addEventListener("click", async () => {
  closeDocMenu();
  if (!state.pdfDoc) return;
  loading.classList.remove("hidden");
  try {
    const parts = [];
    for (let i = 0; i < state.pdfDoc.numPages; i++) {
      const lines = await getTextItems(i);
      parts.push(`— Seite ${i + 1} —`, ...lines.map((l) => l.text), "");
    }
    const name = (state.fileName || "dokument").replace(/\.pdf$/i, "");
    downloadBytes(new TextEncoder().encode(parts.join("\n")), name + ".txt", "text/plain");
    toastInfo("Text exportiert.");
  } finally {
    loading.classList.add("hidden");
  }
});

/* ---------- PWA: Installation & Offline ---------- */

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

let installPromptEvent = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPromptEvent = e;
  $("btnInstall").classList.remove("hidden");
});
window.addEventListener("appinstalled", () => {
  installPromptEvent = null;
  $("btnInstall").classList.add("hidden");
  toastInfo("Blattgold wurde als App installiert.");
});
$("btnInstall").addEventListener("click", async () => {
  if (!installPromptEvent) return;
  installPromptEvent.prompt();
  try {
    const choice = await installPromptEvent.userChoice;
    if (choice && choice.outcome === "accepted") toastInfo("Blattgold wird installiert …");
  } catch { /* Nutzer geschlossen */ }
  installPromptEvent = null;
  $("btnInstall").classList.add("hidden");
});
