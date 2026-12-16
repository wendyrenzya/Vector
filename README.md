# Imaji

Hapus background dan ubah gambar jadi vektor SVG dan PDF, langsung di perangkat pengguna.
Produk Kanino. Web: https://imaji.kanino.dev

## Web (folder `public/`, `src/`)
- Cloudflare Worker + static assets (`wrangler.toml`, worker `imaji`)
- Hapus background: ISNet general int8 (xrds/isnet-general-onnx-int8, turunan imgly/isnet-general-onnx, MIT, Copyright (c) imgly GmbH) lewat Transformers.js di Web Worker (`public/seg-worker.js`). Model ~42 MB diunduh sekali dari Hugging Face lalu disimpan cache browser
- Vektor: VTracer (WASM, MIT), mode warna dan hitam-putih
- Ekspor PDF: svg2pdf.js + jsPDF (MIT)
- Pustaka di `/vendor/` diambil worker dari jsDelivr (versi dikunci di `src/worker.js`)

```
npm install
npm run dev
```

## Deploy
Push ke `main` menjalankan `.github/workflows/deploy.yml` (wrangler deploy ke imaji.kanino.dev).
Butuh secret repo `CLOUDFLARE_API_TOKEN` dan `CLOUDFLARE_ACCOUNT_ID`; tanpa itu langkah deploy dilewati.

## Lisensi
Lihat file LICENSE.
