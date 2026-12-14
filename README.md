# Sorbit — arsip pengembangan

Fork AionUi yang dikembangkan menjadi **Sorbit**: aplikasi agen AI berbahasa Indonesia
yang berjalan di VPS pribadi (Tailscale).

## Isi

- `packages/`, `mobile/`, `docs/`, `tests/` — kode aplikasi Sorbit.
- `operasional/scripts/` — skrip pendamping:
  - `sorbit-kirim` — kotak unduh bertanda tangan untuk mengirim berkas ke HP Bos.
  - `sorbit-baca` — membaca halaman lewat sesi browser Bos (CDP, read-only).
  - `sorbit-cek-proyek` — ringkasan bid dan balasan klien Projects.co.id.
  - `sorbit-browser.sh` — Chromium profil tetap + noVNC.
  - `sorbit-restart-aman.sh` — restart layanan tanpa mematikan agen.
  - `sorbit-dorong` — menyalin hasil kerja ke repo ini lalu mendorong ke GitHub.
  - `aion-helper` — pembungkus CLI aioncore.
  - `unduh-server.py` — layanan unduhan bertanda tangan (127.0.0.1:8795).
- `operasional/extensions/` — extension Sorbit: Brankas (vault rahasia) dan Peramban Bos.

## Memperbarui arsip

```
sorbit-dorong "pesan commit"
```

## Catatan

Rahasia tidak disimpan di repositori ini: kata sandi, kunci API, dan frasa sandi Brankas
berada di luar (Bitwarden kedua dan berkas mode 600 di VPS).

Aplikasi asal: AionUi (Apache-2.0).
