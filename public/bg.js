// Hapus background di browser: BiRefNet lite versi 512 (MIT) lewat Transformers.js.
// Versi 1024 (onnx-community/BiRefNet_lite-ONNX) kehabisan memori di browser (std::bad_alloc).
// Model (~98 MB fp16) diunduh sekali dari Hugging Face lalu disimpan cache browser.
const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js";
const MODEL = "studioludens/birefnet-lite-512";

let modelP;

// Model fp16 di WebGPU butuh fitur shader-f16; tanpa itu jalankan di CPU (wasm).
async function hasGpuFp16() {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter?.features.has("shader-f16");
  } catch {
    return false;
  }
}

function loadModel(onProgress) {
  modelP ??= (async () => {
    const { AutoModel, AutoProcessor, RawImage } = await import(TRANSFORMERS);
    const device = (await hasGpuFp16()) ? "webgpu" : "wasm";
    const model = await AutoModel.from_pretrained(MODEL, {
      dtype: "fp16",
      device,
      progress_callback: onProgress,
    });
    const processor = await AutoProcessor.from_pretrained(MODEL);
    return { model, processor, RawImage, device };
  })().catch((e) => {
    modelP = undefined; // boleh dicoba lagi
    throw e;
  });
  return modelP;
}

// Kembalikan mask (Uint8ClampedArray, 1 byte per piksel) seukuran canvas sumber.
export async function segment(source, onStatus) {
  const loaded = new Map();
  const { model, processor, RawImage, device } = await loadModel((p) => {
    if (p.status !== "progress" || !p.total) return;
    loaded.set(p.file, [p.loaded, p.total]);
    let a = 0, b = 0;
    for (const [l, t] of loaded.values()) { a += l; b += t; }
    onStatus(`Mengunduh model sekali saja: ${(a / 1e6).toFixed(0)} / ${(b / 1e6).toFixed(0)} MB`);
  });
  onStatus(`Memproses (${device === "webgpu" ? "GPU" : "CPU, bisa agak lama"})…`);
  const { width, height } = source;
  const img = RawImage.fromCanvas(source);
  const { pixel_values } = await processor(img);
  const [logits] = Object.values(await model({ input_image: pixel_values }));
  const mask = await RawImage.fromTensor(logits[0].sigmoid().mul(255).to("uint8")).resize(width, height);
  return mask.data;
}
