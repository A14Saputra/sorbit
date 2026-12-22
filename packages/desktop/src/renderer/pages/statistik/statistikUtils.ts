/**
 * Utilitas pemformatan & kalkulasi progres kuota untuk Dasbor Statistik (`/statistik`).
 */

export type StatistikBucket = {
  input: number;
  output: number;
  tokens: number;
  cost: number;
  turns: number;
};

export type StatistikBatas = {
  dailyTokens: number;
  monthlyTokens: number;
  dailyCost: number;
  monthlyCost: number;
  notifAktif: boolean;
};

export type TrenHariItem = {
  day: string;
  tokens: number;
  cost: number;
  turns: number;
  pesan: number;
  langkahAlat: number;
};

export type AgenStatItem = {
  id: string;
  nama: string;
  status: 'online' | 'offline' | 'unknown';
  latensiMs: number;
  terakhirSukses: number | null;
  terakhirGagal: number | null;
  pesan7Hari: number;
  alat7Hari: number;
  tokens: number;
  cost: number;
  turns: number;
  modelId: string;
};

export type CronJobStatItem = {
  id: string;
  nama: string;
  enabled: boolean;
  jadwal: string;
  statusTerakhir: string;
  errorTerakhir: string;
  runCount: number;
  lastRunAt: number | null;
  nextRunAt: number | null;
  durasiRataMs: number;
};

export type TopPercakapanItem = {
  id: string;
  judul: string;
  agentName: string;
  modelId: string;
  tokens: number;
  cost: number;
  turns: number;
  pesan: number;
  langkahAlat: number;
  diubah: number;
};

export type StatistikRingkasanResponse = {
  ok: boolean;
  hari: number;
  diperbarui: number;
  currency: string;
  token: {
    hariIni: StatistikBucket;
    bulanIni: StatistikBucket;
    batas: StatistikBatas;
    perModel: Array<{ modelId: string; tokens: number; cost: number; turns: number }>;
  };
  aktivitas7Hari: {
    pesan: number;
    langkahAlat: number;
    total: number;
  };
  trenHarian: TrenHariItem[];
  agen: {
    online: number;
    total: number;
    daftar: AgenStatItem[];
  };
  cron: {
    aktif: number;
    totalJadwal: number;
    totalJalan: number;
    sukses: number;
    gagal: number;
    tingkatSuksesPersen: number;
    totalAutoIzin: number;
    riwayatAutoIzin: Array<{ at: number; jobName: string; title: string; option: string }>;
    jadwal: CronJobStatItem[];
  };
  topPercakapan: TopPercakapanItem[];
};

export type QuotaBarItem = {
  key: string;
  label: string;
  terpakaiText: string;
  batasText: string;
  persen: number;
  status: 'aman' | 'waspada' | 'terlampaui';
};

const compactId = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
const fullId = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

export function formatTokenRingkas(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return fullId.format(Math.round(n));
  return compactId.format(n);
}

export function formatBiaya(amount: number, currency = 'USD'): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: amount < 0.01 ? 4 : 2,
      maximumFractionDigits: amount < 0.01 ? 4 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function formatDurasiSingkat(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const dtk = Math.round(ms / 1000);
  if (dtk < 60) return `${dtk} dtk`;
  const mnt = Math.floor(dtk / 60);
  const sisa = dtk % 60;
  return sisa > 0 ? `${mnt} mnt ${sisa} dtk` : `${mnt} mnt`;
}

export function formatWaktuRelatif(ms: number | null | undefined, nowMs = Date.now()): string {
  if (!ms || !Number.isFinite(ms)) return 'Belum tercatat';
  const diff = nowMs - ms;
  if (diff < 0) {
    const depan = Math.abs(diff);
    const mnt = Math.round(depan / 60_000);
    if (mnt < 60) return `${mnt} mnt lagi`;
    const jam = Math.round(depan / 3_600_000);
    if (jam < 48) return `${jam} jam lagi`;
    return new Date(ms).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
  }
  const mnt = Math.floor(diff / 60_000);
  if (mnt < 1) return 'baru saja';
  if (mnt < 60) return `${mnt} mnt lalu`;
  const jam = Math.floor(mnt / 60);
  if (jam < 24) return `${jam} jam lalu`;
  const hari = Math.floor(jam / 24);
  return `${hari} hr lalu`;
}

export function formatTanggalPendek(isoDay: string): string {
  const parts = isoDay.split('-');
  if (parts.length !== 3) return isoDay;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

export function computeQuotaBars(
  hariIni: StatistikBucket,
  bulanIni: StatistikBucket,
  batas: StatistikBatas,
  currency: string
): QuotaBarItem[] {
  const rows: QuotaBarItem[] = [];
  const tambah = (key: string, label: string, terpakai: number, limit: number, formatFn: (v: number) => string) => {
    if (!limit || limit <= 0) return;
    const persen = Math.round((terpakai / limit) * 100);
    const status: QuotaBarItem['status'] = persen >= 95 ? 'terlampaui' : persen >= 75 ? 'waspada' : 'aman';
    rows.push({
      key,
      label,
      terpakaiText: formatFn(terpakai),
      batasText: formatFn(limit),
      persen,
      status,
    });
  };

  tambah('dailyTokens', 'Token Harian', hariIni.tokens, batas.dailyTokens, formatTokenRingkas);
  tambah('monthlyTokens', 'Token Bulanan', bulanIni.tokens, batas.monthlyTokens, formatTokenRingkas);
  tambah('dailyCost', 'Biaya Harian', hariIni.cost, batas.dailyCost, (v) => formatBiaya(v, currency));
  tambah('monthlyCost', 'Biaya Bulanan', bulanIni.cost, batas.monthlyCost, (v) => formatBiaya(v, currency));
  return rows;
}
