# Cara Kerja Brankas Bos (Sorbit)

Brankas ini ada di aplikasi Sorbit milik Bos, letaknya di **Pengaturan › Sistem › Brankas**.
Isinya disimpan di VPS Bos sendiri (`~/.brankas/`), bukan di layanan pihak lain.

---

## 1. Isinya apa saja?

| Jenis | Contoh | Yang bisa dilihat agen AI |
|---|---|---|
| Login (akun situs) | situs + nama pengguna + sandi | Nama, situs, dan nama pengguna. **Sandi tidak pernah sampai ke agen.** |
| Kartu debit/kredit | nomor kartu, masa berlaku, CVV | Nama pemegang, empat angka terakhir, dan masa berlaku. Nomor penuh dan CVV hanya terisi setelah Bos menekan "Izinkan bayar 5 menit". |
| Kontak | alamat, nomor HP, email | Lengkap, karena memang bukan rahasia. |

---

## 2. Cara mengisinya

**a. Langsung di aplikasi**
- Bos buka **Pengaturan › Sistem › Brankas**, tekan **Buka brankas**, masukkan frasa sandi.
- Tekan **+ Tambah** untuk entri baru, atau **Ubah** pada entri yang sudah ada.

**b. Lewat form aman (tautan sekali pakai)**
- Agen membuat tautan `…/brankas-api/form/<token>` yang berlaku 15 menit.
- Siapa pun yang membuka tautan itu bisa mengetik rahasia di halaman tersebut; isinya masuk langsung ke brankas dan **tidak pernah muncul di obrolan**.
- Ada dua pilihan: simpan permanen, atau **sekali pakai** (entri dihapus otomatis begitu nilainya dipakai sekali).

**c. Sandi baru yang dibuat brankas**
- Tekan **Sandi baru**, isi nama, situs, dan nama pengguna.
- Brankas membuat sandi acak 16–64 karakter lalu langsung menyimpannya. Sandinya tidak ditampilkan di layar; ambil lewat **Salin sandi** pada entri itu.
- Agen tidak pernah mengarang sandi sendiri; yang membuat adalah brankas.

**d. Kontak**
- Agen boleh menambah dan memperbarui kontak langsung, karena isinya bukan rahasia.

---

## 3. "Lihat tanpa tahu isinya": bagaimana bisa?

Saat agen membuka daftar brankas, yang muncul hanya **data pengenal**:
- nama entri, jenis, situs/domain, nama pengguna, empat angka terakhir kartu;
- **kode isian** (fill reference), semacam nama panggilan untuk nilai rahasianya, misalnya `vault_dcae4044_sandi`. Kode ini **bukan** sandinya.

Jadi agen tahu "ada login Vikey untuk bos@mail.com", tetapi tidak tahu sandinya. Setiap entri juga punya catatan **"Kapan dipakai"**, misalnya "akun bot, bukan akun pribadi", dan agen wajib mengikuti catatan itu.

---

## 4. Cara agen AI memakainya

```
Bos minta: "login ke situs X"
   -> agen cek brankas: ada login untuk situs X?
   -> agen membuka halaman login di peramban
   -> agen menyerahkan KODE ISIAN, lalu brankas yang menempelkan nilai asli ke kolom
   -> login berhasil, sandi tetap tidak terlihat oleh AI
```

Pengaman bawaan:
- **Terkunci ke situs:** login hanya mau diisi di domain yang tersimpan. Kalau halaman login ada di domain lain, brankas menolak dan mencatat `tolak-isi` di audit; agen harus minta izin Bos dulu.
- **Kartu:** baru diisi setelah Bos menekan **Izinkan bayar 5 menit**. Kata "ya" di obrolan tidak cukup. Izin berlaku 5 menit dan hanya untuk satu entri.
- **OTP/2FA:** tidak pernah disimpan. Bos sendiri yang mengetik, lewat form aman atau langsung di layar.
- **Pemisahan lingkup:** tiket yang dipakai halaman Pengaturan tidak bisa dipakai agen, dan sebaliknya. Agen juga tidak punya perintah untuk menghapus entri atau mengganti sandi.

---

## 5. Yang hanya bisa Bos lakukan sendiri

- Mengganti sandi, nama pengguna, situs, atau nomor kartu sebuah entri.
- Menghapus login atau kartu.
- Memberi izin pemakaian kartu.

Yang bisa dibantu agen: menyimpan kontak, memperbarui alamat/HP/email, mengganti nama entri dan catatan "Kapan dipakai", membuat tautan form aman, serta meminta brankas membuat sandi baru.

---

## 6. Di mana datanya, dan seberapa aman

| Berkas | Isi | Keterangan |
|---|---|---|
| `~/.brankas/vault.enc` | seluruh isi brankas | AES-256-GCM, kunci dari frasa sandi (scrypt, n=2^15) |
| `~/.brankas/meta.json` | salt dan parameter KDF | bukan rahasia |
| `~/.brankas/pending.enc` | antrean dari form/chat | dienkripsi kunci mesin |
| `~/.brankas/machine.key` | kunci mesin | hanya untuk antrean pending, bukan isi brankas |
| `~/.brankas/agen.tiket` | tiket berlingkup agen | dibuat saat Bos membuka brankas, hangus saat dikunci |
| `~/.brankas/audit.log` | catatan buka/isi/tolak | tanpa isi rahasia |

- **Frasa sandi tidak disimpan di mana pun.** Kalau lupa, isi brankas tidak bisa dipulihkan.
- Layanan hanya mendengarkan di `127.0.0.1:8799`; akses dari HP lewat Sorbit memakai jalur `/brankas-api/`.
- Setelah 15 menit tanpa aktivitas, sesi terkunci sendiri.
- Salah frasa 5 kali membuat percobaan ditahan 30 detik.

---

## 7. Aturan emas

1. Sandi dan kode OTP **jangan diketik di obrolan biasa**. Pakai form aman atau halaman Pengaturan.
2. Isi catatan "Kapan dipakai" bila sebuah login bisa rancu, supaya agen tidak salah pakai.
3. Ganti atau hapus sandi hanya lewat **Pengaturan › Sistem › Brankas**.
4. Simpan frasa sandi di Bitwarden kedua, bukan di chat, bukan di berkas mana pun di VPS.
