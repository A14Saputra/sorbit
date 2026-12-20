/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pengingat di dalam halaman saat agent selesai / butuh persetujuan.
 * Berjalan di HTTP biasa (tanpa izin Notification API): judul tab berkedip,
 * bunyi singkat, dan getar. Hanya bekerja selama halaman masih hidup di latar belakang.
 */

export type InPageAlertGate = {
  isElectron: boolean;
  settingEnabled: boolean;
  documentHidden: boolean;
  /** true bila notifikasi browser (HTTPS + izin) sudah aktif, supaya tidak dobel. */
  browserNotificationActive: boolean;
};

export const shouldAlertInPage = (gate: InPageAlertGate): boolean =>
  !gate.isElectron && gate.settingEnabled && gate.documentHidden && !gate.browserNotificationActive;

/** Bunyi dua nada pendek. Gagal diam-diam bila browser memblokir audio. */
export const playChime = (): void => {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.18);
      osc.stop(now + i * 0.18 + 0.18);
    });
    window.setTimeout((): void => {
      void ctx.close().catch((): undefined => undefined);
    }, 700);
  } catch {
    // audio tidak tersedia
  }
};

export const vibrateDevice = (): void => {
  try {
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    // getar tidak didukung
  }
};

/**
 * Mengedipkan judul tab antara judul asli dan `message` sampai pengguna kembali
 * ke halaman. Mengembalikan fungsi untuk menghentikannya lebih awal.
 */
export const startTitleBlink = (message: string): (() => void) => {
  const originalTitle = document.title;
  let showAlert = true;
  const tick = () => {
    document.title = showAlert ? message : originalTitle;
    showAlert = !showAlert;
  };
  tick();
  const timer = window.setInterval(tick, 1000);

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onBack);
    window.removeEventListener('focus', onBack);
    document.title = originalTitle;
  };
  const onBack = () => {
    if (!document.hidden) stop();
  };
  document.addEventListener('visibilitychange', onBack);
  window.addEventListener('focus', onBack);
  return stop;
};
