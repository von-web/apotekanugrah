# MedikaCore POS — Sistem Manajemen & Operasional Apotik Privat (Real-Time)

Aplikasi Point of Sale (POS), manajemen stok gudang obat, FEFO (First Expired, First Out), buku catatan resep, dan laporan shift kasir (Z-Report) berbasis web dengan sinkronisasi real-time Firebase.

## Struktur File Proyek

Seluruh file diletakkan di direktori utama (*root*) agar mudah langsung diunggah ke GitHub maupun dijalankan melalui **GitHub Pages** tanpa proses *build* rumit:

- `index.html` — Kerangka utama HTML, konfigurasi Tailwind CSS, dan pemuatan library CDN (React 18, Firebase, GSAP, Lenis, Framer Motion).
- `style.css` — Gaya kustom aplikasi, efek animasi kartu, *scrollbar*, serta mode cetak struk thermal `80mm`.
- `firebase-config.js` — Konfigurasi koneksi Firebase Realtime Database dan normalisasi data.
- `utils.js` — Fungsi utilitas format Rupiah, kalkulator FEFO, kompresi foto otomatis via Canvas, format WhatsApp, dan rekap Shift Kasir (Z-Report).
- `seed-data.js` — Pengaturan default apotik serta data awal obat, transaksi, dan resep.
- `components.js` — Komponen UI yang dapat digunakan ulang (`Icon`, `RevealHeading`, dan pembungkus animasi `motion`).
- `app.js` — Komponen utama aplikasi React (`App`) yang mencakup seluruh 5 tab operasional dan modal interaktif.

## Cara Upload & Deploy di GitHub Pages

1. Buat repositori baru di GitHub (misalnya `medikacore-pos`).
2. Klik **Add file** → **Upload files**, lalu seret (*drag & drop*) semua file ini secara bersamaan ke repositori dan klik **Commit changes**.
3. Buka tab **Settings** → **Pages** di repositori GitHub Anda.
4. Pada bagian **Build and deployment**, pilih **Source: Deploy from a branch**, pilih branch `main` dan folder `/ (root)`, lalu klik **Save**.
5. Tunggu ±1 menit hingga tautan situs aktif muncul.

## Info Akses Default

- **PIN Keamanan Pemilik Default:** `123456` (dapat diubah atau dinonaktifkan melalui tab **Kontrol Pemilik**).
