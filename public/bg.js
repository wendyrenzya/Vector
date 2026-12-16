// Penghubung ke seg-worker.js: model jalan di thread terpisah, halaman tetap responsif.
let worker;
let next = 0;
const jobs = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker("/seg-worker.js", { type: "module" });
  worker.onmessage = ({ data }) => {
    const job = jobs.get(data.id);
    if (!job) return;
    if (data.status) return job.onStatus(data.status);
    jobs.delete(data.id);
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.mask);
  };
  worker.onerror = (e) => {
    for (const job of jobs.values()) job.reject(new Error(e.message || "Worker berhenti"));
    jobs.clear();
    worker.terminate();
    worker = undefined;
  };
  return worker;
}

// Kembalikan mask (Uint8Array, 1 byte per piksel, 255 = objek) seukuran canvas sumber.
export function segment(source, onStatus) {
  const { width, height } = source;
  const pixels = source.getContext("2d").getImageData(0, 0, width, height).data.buffer;
  return new Promise((resolve, reject) => {
    const id = ++next;
    jobs.set(id, { resolve, reject, onStatus });
    getWorker().postMessage({ id, width, height, pixels }, [pixels]);
  });
}
