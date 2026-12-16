# Imaji

Hapus background dan ubah gambar jadi vektor SVG dan PDF, langsung di perangkat pengguna.
Produk Kanino. Web: https://imaji.kanino.dev

## Web (folder `public/`, `src/`)
- Cloudflare Worker + static assets (`wrangler.toml`, worker `imaji`)
- Hapus background: BiRefNet lite 512 (studioludens/birefnet-lite-512, MIT, Copyright (c) 2024 ZhengPeng, (c) 2026 Studio Ludens V.O.F.) lewat Transformers.js, model diunduh sekali dari Hugging Face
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
