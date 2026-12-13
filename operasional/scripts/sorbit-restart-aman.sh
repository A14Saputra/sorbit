#!/usr/bin/env bash
# sorbit-restart-aman.sh — Restart sorbit-web.service TANPA mematikan agen Sorbit.
#
# Kenapa dibutuhkan:
#   Agen Sorbit (Hermes CLI) berjalan di dalam proses sorbit-web.service. Kalau agen
#   menjalankan `systemctl --user restart sorbit-web.service` secara langsung, systemd
#   mematikan seluruh cgroup layanan — termasuk agen itu sendiri — sehingga muncul
#   "Agent killed" tepat setelah izin disetujui.
#
# Solusi:
#   Perintah restart dijalankan sebagai layanan transien (systemd-run) yang berada di
#   LUAR cgroup sorbit-web.service, dengan jeda beberapa detik agar giliran agen
#   selesai dan pesan terakhir terkirim dulu sebelum layanan berhenti.
#
# Penting:
#   Perubahan FRONT-END (terjemahan/UI) TIDAK memerlukan restart sama sekali.
#   Server menyajikan berkas dari disk secara langsung, jadi cukup `bun run package`
#   lalu minta Bos memuat ulang halaman._restart ini hanya untuk perubahan backend_
#   (berkas layanan, konfigurasi aioncore, dll.).
#
# Pakai:
#   sorbit-restart-aman.sh          # restart dengan jeda 5 detik (bawaan)
#   sorbit-restart-aman.sh 10       # restart dengan jeda 10 detik
set -euo pipefail

JEDA="${1:-5}"
UNIT="sorbit-web.service"
log() { echo "[sorbit-restart-aman] $*"; }

# Validasi jeda harus angka
if ! [[ "$JEDA" =~ ^[0-9]+$ ]]; then
  log "Jeda harus berupa angka (detik). Diterima: '$JEDA'. Memakai 5."
  JEDA=5
fi

# Jalankan restart sebagai layanan transien di luar cgroup agen, tertunda JEDA detik.
# --collect unit transien dibersihkan otomatis setelah selesai.
systemd-run --user --unit="sorbit-restart-$(date +%s)" --collect -- \
  bash -c "sleep $JEDA && systemctl --user restart $UNIT"

log "Restart dijadwalkan dalam $JEDA detik lewat layanan transien (agen tidak ikut mati)."
log "Peringatan: setelah restart, koneksi obrolan Sorbit terputus sesaat; Bos memuat ulang halaman."