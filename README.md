# MedikaCore POS

Sistem Manajemen & Operasional Apotik Privat (Real-Time).

## Struktur
```
index.html
css/styles.css
js/tailwind-config.js
js/01-setup.js … js/10-main.js   (urutan load penting, jangan diubah)
```

## Menjalankan
File JS dimuat lewat Babel Standalone sehingga harus dibuka lewat server
(GitHub Pages, `npx serve`, atau `python -m http.server`), bukan dobel-klik `index.html`.
