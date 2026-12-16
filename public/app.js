import { createVTracer } from "/vendor/vtracer/index.js";
import { segment } from "/bg.js";

const MAX_SIDE = 2048;
const MIN_SIDE = 600; // gambar lebih kecil dari ini diperbesar dulu supaya kurvanya halus
const UPSCALE_TO = 800;
const MAX_UPSCALE = 4;
const MAX_ZOOM = 16;
const ACCEPT = ["image/png", "image/jpeg", "image/webp"];

const drop = document.getElementById("drop");
const input = document.getElementById("file");
const preview = document.getElementById("preview");
const info = document.getElementById("info");
const tabs = document.getElementById("tabs");
const out = document.getElementById("out");
const status = document.getElementById("status");
const panes = [...document.querySelectorAll(".panes .pane")];
const zlevel = document.getElementById("zlevel");
const dl = document.getElementById("dl");
const dlPdf = document.getElementById("dlpdf");
const modeEl = document.getElementById("mode");
const sliders = {
  colors: document.getElementById("colors"),
  threshold: document.getElementById("threshold"),
  speckle: document.getElementById("speckle"),
  smooth: document.getElementById("smooth"),
};

const tracer = createVTracer();
let runId = 0;
let timer = 0;
let lastSvg = "";
let baseName = "imaji";
const view = { s: 1, x: 0, y: 0 };

// Hitung ukuran akhir: sisi panjang dibatasi MAX_SIDE, rasio dijaga.
export function fitSize(w, h, max = MAX_SIDE) {
  const long = Math.max(w, h);
  if (long <= max) return { w, h, scaled: false };
  const k = max / long;
  return { w: Math.round(w * k), h: Math.round(h * k), scaled: true };
}

// Hanya untuk mode B/W: gambar kecil diperbesar dulu supaya kurvanya halus.
// Mode warna tidak diperbesar, karena penghalusan membuat pita gradasi di tepi
// bentuk yang membengkakkan jumlah path.
function upscaleFactor(w, h) {
  const long = Math.max(w, h);
  return long < MIN_SIDE ? Math.min(MAX_UPSCALE, Math.ceil(UPSCALE_TO / long)) : 1;
}

function bwPixels() {
  const { width, height } = preview;
  const k = upscaleFactor(width, height);
  if (k === 1) return { id: preview.getContext("2d").getImageData(0, 0, width, height), k };
  const c = document.createElement("canvas");
  c.width = width * k;
  c.height = height * k;
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(preview, 0, 0, c.width, c.height);
  return { id: g.getImageData(0, 0, c.width, c.height), k };
}

async function load(file) {
  if (!ACCEPT.includes(file.type)) {
    info.textContent = "Format tidak didukung. Gunakan PNG, JPG, atau WebP.";
    return;
  }
  const bmp = await createImageBitmap(file);
  const size = fitSize(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, size.w, size.h);
  bmp.close();

  info.textContent = size.scaled
    ? `${file.name}: diperkecil ke ${size.w}×${size.h}px`
    : `${file.name}: ${size.w}×${size.h}px`;
  baseName = file.name.replace(/\.[^.]+$/, "") || "imaji";
  tabs.hidden = false;
  setBgSource(canvas);
  setVecSource(canvas);
  showTab("bgtab");
  drop.classList.add("small");
  drop.querySelector("span").textContent = "Ganti gambar";
  cut.scrollIntoView({ behavior: "smooth", block: "center" });
  removeBg();
}

// Sumber untuk tab vektor: gambar asli, atau hasil hapus background.
function setVecSource(canvas) {
  const { width: w, height: h } = canvas;
  preview.width = w;
  preview.height = h;
  const g = preview.getContext("2d");
  g.clearRect(0, 0, w, h);
  g.drawImage(canvas, 0, 0);
  for (const p of panes) p.style.aspectRatio = `${w} / ${h}`;
  lastSvg = "";
  dl.disabled = dlPdf.disabled = true;
  view.s = 1;
  view.x = view.y = 0;
  applyView();
  schedule(0);
}

// Rapikan SVG VTracer: buang DOCTYPE, width/height = ukuran gambar asli,
// viewBox = ruang koordinat hasil trace (beda kalau gambar diperbesar dulu).
// VTracer tidak menulis viewBox sama sekali, tanpanya SVG tidak ikut skala.
function finalizeSvg(svg, tw, th, w, h) {
  return svg
    .replace(/<!DOCTYPE[^>]*>/i, "")
    .replace(/<svg\b[^>]*>/, (tag) =>
      tag
        .replace(/\s(width|height|viewBox)="[^"]*"/g, "")
        .replace(/>$/, ` width="${w}" height="${h}" viewBox="0 0 ${tw} ${th}">`),
    );
}

function applyView() {
  const w = panes[0].clientWidth;
  const h = panes[0].clientHeight;
  view.x = Math.min(0, Math.max(w * (1 - view.s), view.x));
  view.y = Math.min(0, Math.max(h * (1 - view.s), view.y));
  const t = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
  preview.style.transform = t;
  out.style.transform = t;
  for (const p of panes) p.style.touchAction = view.s > 1 ? "none" : "pan-y";
  zlevel.textContent = `${Math.round(view.s * 100)}%`;
}

// Zoom di titik (px, py) relatif terhadap pane, titik itu tetap di tempatnya.
function zoomAt(px, py, factor) {
  const s = Math.min(MAX_ZOOM, Math.max(1, view.s * factor));
  const k = s / view.s;
  view.x = px - (px - view.x) * k;
  view.y = py - (py - view.y) * k;
  view.s = s;
  applyView();
}

function zoomCenter(factor) {
  zoomAt(panes[0].clientWidth / 2, panes[0].clientHeight / 2, factor);
}

// Opsi VTracer dari slider. Kehalusan 0 berarti simplify mati.
function optionsFrom(v) {
  return {
    preset: "poster",
    maxColors: v.colors,
    filterSpeckle: v.speckle,
    simplify: v.smooth > 0 ? v.smooth / 10 : null,
  };
}

function schedule(delay = 300) {
  clearTimeout(timer);
  timer = setTimeout(trace, delay);
}

// Ubah ke hitam/putih dulu dengan ambang dari slider.
// Piksel transparan dianggap putih.
function binarize(id, threshold) {
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = lum * a + 255 * (1 - a) < threshold ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  return id;
}

// Mode warna: tepi setengah transparan dari hasil hapus background membawa sisa
// warna latar dan jadi garis tipis di vektor, jadi alpha dibuat tegas (0 atau 255).
function hardAlpha(id) {
  const d = id.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] < 128 ? 0 : 255;
  return id;
}

async function trace() {
  const id = ++runId;
  const bw = modeEl.value === "bw";
  const { width, height } = preview;
  const { id: imgData, k } = bw
    ? bwPixels()
    : { id: hardAlpha(preview.getContext("2d").getImageData(0, 0, width, height)), k: 1 };
  const values = Object.fromEntries(
    Object.entries(sliders).map(([k, el]) => [k, Number(el.value)]),
  );
  status.textContent = "Memproses…";
  const t0 = performance.now();
  try {
    let svg;
    if (bw) {
      svg = await tracer.convertPixels(binarize(imgData, values.threshold).data, imgData.width, imgData.height, {
        preset: "bw",
        binaryThreshold: 128, // gambar sudah hitam/putih murni dari binarize()
        filterSpeckle: values.speckle * k,
      });
    } else {
      svg = await tracer.convertPixels(imgData.data, width, height, {
        ...optionsFrom(values),
        onProgress: ({ phase, fraction }) => {
          if (id === runId) status.textContent = `Memproses (${phase}) ${Math.round(fraction * 100)}%`;
        },
      });
    }
    if (id !== runId) return; // hasil basi, ada proses yang lebih baru
    lastSvg = finalizeSvg(svg, imgData.width, imgData.height, width, height);
    URL.revokeObjectURL(out.src);
    out.src = URL.createObjectURL(new Blob([lastSvg], { type: "image/svg+xml" }));
    dl.disabled = dlPdf.disabled = false;
    const paths = (lastSvg.match(/<path/g) || []).length;
    status.textContent = `${paths} path, ${(lastSvg.length / 1024).toFixed(1)} KB, ${Math.round(performance.now() - t0)} ms${k > 1 ? `, diperbesar ${k}×` : ""}`;
  } catch (e) {
    if (id === runId) status.textContent = `Gagal: ${e.message}`;
  }
}

for (const [name, el] of Object.entries(sliders)) {
  el.addEventListener("input", () => {
    document.getElementById(`o-${name}`).textContent = el.value;
    schedule();
  });
}

document.getElementById("zin").addEventListener("click", () => zoomCenter(2));
document.getElementById("zout").addEventListener("click", () => zoomCenter(0.5));
document.getElementById("zfit").addEventListener("click", () => {
  view.s = 1;
  view.x = view.y = 0;
  applyView();
});
dl.addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lastSvg], { type: "image/svg+xml" }));
  a.download = `${baseName}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// jsPDF dan svg2pdf.js (UMD) dimuat sekali, hanya saat PDF pertama diminta.
let pdfLibs;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`gagal memuat ${src}`));
    document.head.append(s);
  });
}
function loadPdfLibs() {
  pdfLibs ??= loadScript("/vendor/jspdf/jspdf.umd.min.js")
    .then(() => loadScript("/vendor/svg2pdf/svg2pdf.umd.min.js"))
    .catch((e) => { pdfLibs = undefined; throw e; }); // boleh dicoba lagi
  return pdfLibs;
}

// PDF vektor: ukuran halaman = ukuran gambar asli (1 px CSS = 0,75 pt).
dlPdf.addEventListener("click", async () => {
  dlPdf.disabled = true;
  try {
    await loadPdfLibs();
    const w = preview.width * 0.75;
    const h = preview.height * 0.75;
    const doc = new window.jspdf.jsPDF({ unit: "pt", format: [w, h], orientation: w > h ? "l" : "p" });
    const el = new DOMParser().parseFromString(lastSvg, "image/svg+xml").documentElement;
    const host = document.createElement("div"); // svg2pdf perlu elemen yang ada di dokumen
    host.style.cssText = "position:absolute;left:-99999px;top:0";
    host.append(el);
    document.body.append(host);
    try {
      await window.svg2pdf.svg2pdf(el, doc, { x: 0, y: 0, width: w, height: h });
    } finally {
      host.remove();
    }
    doc.save(`${baseName}.pdf`);
  } catch (e) {
    status.textContent = `Gagal membuat PDF: ${e.message}`;
  } finally {
    dlPdf.disabled = !lastSvg;
  }
});

for (const pane of panes) {
  pane.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = pane.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.002));
  }, { passive: false });
  pane.addEventListener("pointerdown", (e) => {
    pane.setPointerCapture(e.pointerId);
    pane.dataset.drag = `${e.clientX},${e.clientY}`;
  });
  pane.addEventListener("pointermove", (e) => {
    if (!pane.dataset.drag) return;
    const [x0, y0] = pane.dataset.drag.split(",").map(Number);
    view.x += e.clientX - x0;
    view.y += e.clientY - y0;
    pane.dataset.drag = `${e.clientX},${e.clientY}`;
    applyView();
  });
  const end = () => delete pane.dataset.drag;
  pane.addEventListener("pointerup", end);
  pane.addEventListener("pointercancel", end);
  pane.addEventListener("dblclick", () => document.getElementById("zfit").click());
}
window.addEventListener("resize", applyView);

modeEl.addEventListener("change", () => {
  for (const el of document.querySelectorAll("#tools [data-mode]")) {
    el.hidden = el.dataset.mode !== modeEl.value;
  }
  schedule(0);
});

function pick(files) {
  if (files && files[0]) load(files[0]).catch(() => {
    info.textContent = "Gagal membaca gambar.";
  });
}

input.addEventListener("change", () => pick(input.files));
document.getElementById("sample").addEventListener("click", async () => {
  const blob = await (await fetch("/contoh.png")).blob();
  pick([new File([blob], "contoh.png", { type: "image/png" })]);
});
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  pick(e.dataTransfer.files);
});

// ---------- Tab ----------
function showTab(id) {
  for (const b of tabs.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.tab === id));
  for (const s of ["bgtab", "vectab"]) document.getElementById(s).hidden = s !== id;
  if (id === "vectab") applyView();
}
tabs.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) showTab(b.dataset.tab);
});

// ---------- Hapus background ----------
const cut = document.getElementById("cut");
const bgrun = document.getElementById("bgrun");
const bgstatus = document.getElementById("bgstatus");
const bgfill = document.getElementById("bgfill");
const bgcolor = document.getElementById("bgcolor");
const brushbar = document.getElementById("brushbar");
const brush = document.getElementById("brush");
const bsize = document.getElementById("bsize");
const bgundo = document.getElementById("bgundo");
const bgdl = document.getElementById("bgdl");
const tovec = document.getElementById("tovec");
let orig; // canvas gambar asli
let mask; // 1 byte per piksel, 255 = objek, 0 = latar
let undo = [];
let frame = 0;
let bgJob = 0;
const cutPane = cut.parentElement;

function setBgSource(canvas) {
  bgJob++;
  cancelAnimationFrame(frame);
  cutPane.classList.remove("busy");
  orig = canvas;
  mask = null;
  undo = [];
  cut.width = canvas.width;
  cut.height = canvas.height;
  cut.getContext("2d").drawImage(canvas, 0, 0);
  brushbar.hidden = true;
  brush.value = "";
  cutPane.classList.remove("painting");
  bgrun.hidden = true;
  bgdl.disabled = tovec.disabled = bgundo.disabled = true;
  bgstatus.textContent = "";
}

// Objek tanpa latar (latar transparan).
function cutout() {
  const { width: w, height: h } = orig;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  g.drawImage(orig, 0, 0);
  const id = g.getImageData(0, 0, w, h);
  for (let i = 0; i < mask.length; i++) id.data[i * 4 + 3] = (id.data[i * 4 + 3] * mask[i]) / 255;
  g.putImageData(id, 0, 0);
  return c;
}

function withFill(c) {
  const fill = bgfill.value === "custom" ? bgcolor.value : bgfill.value;
  if (!fill) return c;
  const o = document.createElement("canvas");
  o.width = c.width;
  o.height = c.height;
  const g = o.getContext("2d");
  g.fillStyle = fill;
  g.fillRect(0, 0, o.width, o.height);
  g.drawImage(c, 0, 0);
  return o;
}

function render() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const g = cut.getContext("2d");
    g.clearRect(0, 0, cut.width, cut.height);
    g.drawImage(withFill(cutout()), 0, 0);
  });
}

// Animasi ala remove.bg: garis menyapu dari kiri ke kanan, di belakangnya latar
// langsung hilang dan terisi kotak-kotak transparan (latar .pane).
function reveal(done) {
  const g = cut.getContext("2d");
  const { width: w, height: h } = cut;
  const t0 = performance.now();
  const ms = 1100;
  const step = (now) => {
    const t = Math.min(1, (now - t0) / ms);
    const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    const x = Math.round(e * (w + 40)) - 20;
    g.clearRect(0, 0, w, h);
    g.drawImage(done, 0, 0);
    if (x < w) g.drawImage(orig, Math.max(0, x), 0, w - Math.max(0, x), h, Math.max(0, x), 0, w - Math.max(0, x), h);
    if (t < 1) {
      const lw = Math.max(2, w / 300);
      const glow = g.createLinearGradient(x - lw * 12, 0, x + lw * 2, 0);
      glow.addColorStop(0, "rgba(255,255,255,0)");
      glow.addColorStop(1, "rgba(255,255,255,.55)");
      g.fillStyle = glow;
      g.fillRect(x - lw * 12, 0, lw * 14, h);
      g.fillStyle = "#fff";
      g.fillRect(x - lw / 2, 0, lw, h);
      frame = requestAnimationFrame(step);
    }
  };
  frame = requestAnimationFrame(step);
}

async function removeBg() {
  const job = bgJob;
  bgrun.hidden = true;
  cutPane.classList.add("busy");
  bgstatus.textContent = "Menyiapkan…";
  try {
    const m = await segment(orig, (s) => { if (job === bgJob) bgstatus.textContent = s; });
    if (job !== bgJob) return;
    mask = Uint8ClampedArray.from(m);
    undo = [];
    cutPane.classList.remove("busy");
    reveal(withFill(cutout()));
    brushbar.hidden = false;
    bgdl.disabled = tovec.disabled = false;
    bgstatus.textContent = "Selesai. Rapikan dengan kuas kalau ada bagian yang meleset.";
  } catch (e) {
    if (job !== bgJob) return;
    cutPane.classList.remove("busy");
    bgstatus.textContent = `Gagal: ${e.message}`;
    bgrun.hidden = false;
  }
}
bgrun.addEventListener("click", removeBg);

bgfill.addEventListener("change", () => {
  bgcolor.hidden = bgfill.value !== "custom";
  if (mask) render();
});
bgcolor.addEventListener("input", () => mask && render());
brush.addEventListener("change", () => cutPane.classList.toggle("painting", !!brush.value));

// Kuas: ukuran slider dalam px layar, dikonversi ke px gambar.
function paint(x0, y0, x1, y1, r, v) {
  const w = cut.width;
  const h = cut.height;
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (r / 2)));
  for (let s = 0; s <= steps; s++) {
    const cx = x0 + ((x1 - x0) * s) / steps;
    const cy = y0 + ((y1 - y0) * s) / steps;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) mask[y * w + x] = v;
      }
    }
  }
}

let last = null;
function toImage(e) {
  const rect = cut.getBoundingClientRect();
  const k = cut.width / rect.width;
  return { x: (e.clientX - rect.left) * k, y: (e.clientY - rect.top) * k, r: (Number(bsize.value) / 2) * k };
}
cut.addEventListener("pointerdown", (e) => {
  if (!brush.value || !mask) return;
  cut.setPointerCapture(e.pointerId);
  undo.push(mask.slice());
  if (undo.length > 20) undo.shift();
  bgundo.disabled = false;
  last = toImage(e);
  paint(last.x, last.y, last.x, last.y, last.r, brush.value === "erase" ? 0 : 255);
  render();
});
cut.addEventListener("pointermove", (e) => {
  if (!last) return;
  const p = toImage(e);
  paint(last.x, last.y, p.x, p.y, p.r, brush.value === "erase" ? 0 : 255);
  last = p;
  render();
});
for (const ev of ["pointerup", "pointercancel"]) cut.addEventListener(ev, () => { last = null; });
bgundo.addEventListener("click", () => {
  if (!undo.length) return;
  mask = undo.pop();
  bgundo.disabled = !undo.length;
  render();
});

bgdl.addEventListener("click", () => {
  withFill(cutout()).toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${baseName}-imaji.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");
});

tovec.addEventListener("click", () => {
  setVecSource(withFill(cutout()));
  showTab("vectab");
});
