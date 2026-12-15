// Aset statis dilayani langsung dari public/. Berkas pustaka di /vendor/
// diambil dari jsDelivr (versi dikunci) lalu disajikan same-origin, karena
// vtracer-browser memuat worker.js dan wasm lewat path relatif.
const CDN = "https://cdn.jsdelivr.net/npm/";
const VENDOR = {
  "/vendor/vtracer/index.js": "vtracer-browser@0.0.3/dist/index.js",
  "/vendor/vtracer/worker.js": "vtracer-browser@0.0.3/dist/worker.js",
  "/vendor/vtracer/vtracer_bg.wasm": "vtracer-browser@0.0.3/dist/vtracer_bg.wasm",
  "/vendor/jspdf/jspdf.umd.min.js": "jspdf@4.2.1/dist/jspdf.umd.min.js",
  "/vendor/svg2pdf/svg2pdf.umd.min.js": "svg2pdf.js@2.8.1/dist/svg2pdf.umd.min.js",
};

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const src = VENDOR[path];
    if (!src) return env.ASSETS.fetch(request);
    const res = await fetch(CDN + src, { cf: { cacheTtl: 31536000, cacheEverything: true } });
    if (!res.ok) return new Response("Gagal memuat pustaka", { status: 502 });
    const headers = new Headers(res.headers);
    headers.set("cache-control", "public, max-age=31536000, immutable");
    return new Response(res.body, { status: 200, headers });
  },
};
