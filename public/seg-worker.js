// Hapus background di Web Worker supaya halaman tidak macet saat model jalan.
// Model: ISNet general int8 (MIT, imgly; versi kuantisasi xrds), ~42 MB, diunduh sekali
// lalu disimpan cache browser oleh Transformers.js.
const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js";
const MODEL = "xrds/isnet-general-onnx-int8";

let segP;
let report = () => {};

async function hasGpu() {
  try {
    return !!(await navigator.gpu?.requestAdapter());
  } catch {
    return false;
  }
}

function load() {
  segP ??= (async () => {
    const { pipeline, RawImage } = await import(TRANSFORMERS);
    const opts = { dtype: "q8", progress_callback: (p) => report(p) };
    let device = (await hasGpu()) ? "webgpu" : "wasm";
    let seg;
    try {
      seg = await pipeline("background-removal", MODEL, { ...opts, device });
    } catch (e) {
      if (device === "wasm") throw e;
      device = "wasm"; // sebagian GPU HP gagal di WebGPU, pakai CPU
      seg = await pipeline("background-removal", MODEL, { ...opts, device });
    }
    return { seg, RawImage, device };
  })().catch((e) => {
    segP = undefined; // boleh dicoba lagi
    throw e;
  });
  return segP;
}

self.onmessage = async ({ data: { id, width, height, pixels } }) => {
  const files = new Map();
  report = (p) => {
    if (p.status !== "progress" || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let a = 0, b = 0;
    for (const [l, t] of files.values()) { a += l; b += t; }
    self.postMessage({ id, status: `Mengunduh model sekali saja: ${(a / 1e6).toFixed(0)} / ${(b / 1e6).toFixed(0)} MB` });
  };
  try {
    const { seg, RawImage, device } = await load();
    self.postMessage({ id, status: device === "webgpu" ? "Memproses…" : "Memproses, sebentar…" });
    const out = await seg(new RawImage(new Uint8ClampedArray(pixels), width, height, 4));
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) mask[i] = out.data[i * 4 + 3];
    self.postMessage({ id, mask }, [mask.buffer]);
  } catch (e) {
    self.postMessage({ id, error: e?.message || String(e) });
  }
};
