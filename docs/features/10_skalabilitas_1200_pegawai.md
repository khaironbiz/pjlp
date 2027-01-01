# Skalabilitas 1.200 Pegawai (Optimasi Bertahap)

Dokumen spesifikasi dan pencatatan status optimasi arsitektur untuk mendukung skala operasional **1.200+ pegawai PJLP** dengan biaya baca Firestore rendah dan performa UI mobile yang ringan.

## Status Implementasi

| Tahap | Cakupan | Status |
| :-: | :--- | :--- |
| **Tahap 1** | Optimasi direktori pegawai (`app_settings/users_directory` + cache lokal 10 menit) | ✅ Selesai |
| **Tahap 2** | Paginasi & performa render UI mobile (`UsersSection.svelte`, `RosterMatrixSection.svelte`) | ✅ Selesai |
| **Tahap 3** | Pemisahan konfirmasi kehadiran `shift_rosters` per pegawai (kurangi *write contention*) | ✅ Selesai |
| **Tahap 4** | Perketat privasi `firestore.rules` pada `/users/{uid}` & evaluasi strategi backup | ✅ Selesai |

---

## Tahap 1 — Optimasi Direktori Pegawai

### Masalah Sebelumnya
- Setiap pengguna non-admin yang login atau *refresh* browser memanggil `listActiveUsers()` → `getDocs(collection(db, 'users'))`.
- Pada 1.200 pegawai, 1× login per orang/hari menghasilkan **±1.440.000 reads/hari** hanya untuk memuat daftar nama pegawai.
- Cache memori hanya bertahan 2 menit dan hilang saat *refresh*.

### Solusi
1. **Dokumen Ringkasan `app_settings/users_directory`**
   - Hanya menyimpan proyeksi ringan tanpa data sensitif (`email`, `nip`, `birthDate`, `whatsapp`, `password`):
     ```json
     {
       "version": 1,
       "count": 1200,
       "updatedAt": "2027-01-01T10:00:00.000Z",
       "items": [
         {
           "uid": "...",
           "displayName": "Nama Pegawai",
           "username": "user.name",
           "role": "cleaner",
           "roles": ["cleaner"],
           "units": ["igd"],
           "active": true
         }
       ]
     }
     ```
   - Estimasi ukuran untuk 1.200 pegawai: **±140–180 KB** (jauh di bawah batas Firestore 1 MiB).
2. **Cache Memori + `localStorage` (TTL 10 menit)**
   - Kunci: `pjlp_users_directory_cache_v1`.
   - Menghindari pembacaan ulang ke Firestore saat pengguna berpindah halaman atau melakukan *refresh* dalam rentang 10 menit.
3. **Fallback Aman**
   - Jika `app_settings/users_directory` belum dibuat oleh Admin, `listActiveUsers()` otomatis *fallback* ke `getDocs(collection(db, 'users'))`.
4. **Sinkronisasi Otomatis & Manual**
   - Otomatis (*best effort*) saat Admin menyimpan/menghapus profil user nyata (`saveUserProfile` / `deleteUserProfile`).
   - Saat impor CSV massal, sinkronisasi dilakukan 1× setelah seluruh baris selesai (`{ skipDirectorySync: true }`).
   - Tombol **"Sinkron Direktori"** tersedia di `UsersSection.svelte` (Admin Panel → Pengguna) untuk inisialisasi awal atau pembaruan manual.
5. **Dampak `firestore.rules`**
   - Tidak ada perubahan `firestore.rules`. Aturan `app_settings/{docId}` sudah mengizinkan `get` untuk `isActiveUser()` dan `write` hanya untuk `admin`.

### Catatan Rilis Operasional
Setelah deploy ke lingkungan DEV/Production, **Admin cukup menekan tombol "Sinkron Direktori"** satu kali di menu **Admin → Pengguna** untuk membuat dokumen `app_settings/users_directory` pertama kali.

---

## Tahap 2 — Paginasi & Performa UI Mobile

### Perubahan
1. **`src/views/admin/UsersSection.svelte`**
   - Paginasi sisi klien `25 / 50 / 100` baris per halaman.
   - Reset otomatis ke halaman 1 saat `search`, `filterRole`, `filterStatus`, atau `pageSize` berubah.
   - Tombol `Sebelumnya` / `Berikutnya` ramah sentuhan (`touch-manipulation`, `py-2.5 sm:py-1.5`).
2. **`src/views/roster/RosterMatrixSection.svelte`**
   - Paginasi sisi klien `20 / 40 / 60 / Semua` pegawai per halaman.
   - Perhitungan ringkasan bulanan (`totalShifts`, `effectiveHours`, `detectNightToMorningWarnings`) hanya dijalankan untuk `pagedUsers` pada halaman aktif, sehingga input/filter tetap responsif di HP Android.
   - Rekap jumlah petugas per tanggal (`dailyRecap`) tetap menghitung **seluruh pegawai** pada role tersebut (tidak terpotong paginasi).
   - Reset otomatis ke halaman 1 saat filter/role/bulan berubah; tombol geser urutan ▲/▼ tetap memakai indeks absolut (`pageStartIdx + rowIdx`).
3. **Dampak `firestore.rules` & skema data**: Tidak ada perubahan.

---

## Tahap 3 — Pemisahan Konfirmasi Kehadiran `shift_rosters`

### Masalah Sebelumnya
- `saveRosterAttendanceConfirmation()` menjalankan `runTransaction` pada dokumen induk `shift_rosters/{docId}` dan menimpa seluruh map `confirmations`, sehingga rawan *write contention* saat puluhan/ratusan pegawai konfirmasi bersamaan di jam pergantian shift.

### Solusi
1. **Subcollection Baru**: `shift_rosters/{docId}/attendance_confirmations/{shiftCode}__{uid}`
   - Setiap pegawai menulis dokumen konfirmasinya sendiri via `setDoc` tanpa mengunci dokumen induk `shift_rosters/{docId}`.
2. **Kompatibel Mundur**:
   - `src/stores/app.svelte.js` memeriksa subcollection baru (`getUserAttendanceConfirmationDoc`) lalu *fallback* ke field legacy `rosterDoc.confirmations` (`getUserShiftConfirmation`).
3. **Perubahan `firestore.rules`**:
   - Menambahkan rule `match /attendance_confirmations/{confirmId}` di dalam `match /shift_rosters/{dateId}` (`read`: `isActiveUser()`, `create/update`: pemilik `uid` sendiri dengan `status in ['confirmed', 'declined']`, `delete`: `admin`/`karu`).
   - **Penting saat deploy:** Karena `firestore.rules` berubah, deploy ke DEV/Prod harus menggunakan target penuh (`firebase deploy -P dev`), bukan hanya `--only hosting`.

---

## Tahap 4 — Privasi `/users/{uid}` & Strategi Backup Skala Besar

### Perubahan
1. **`firestore.rules`**
   - Akses `read` pada dokumen penuh `/users/{uid}` diperketat menjadi pemilik akun sendiri (`request.auth.uid == uid`) atau role `['admin', 'manajemen', 'karu', 'supervisor']`.
   - Role lapangan (`cleaner`, `asper`, `porter`, `pramu_saji`, `keamanan`) tidak lagi dapat membaca NIP, email, tanggal lahir, atau WhatsApp pegawai lain; daftar nama ringan tetap tersedia melalui `app_settings/users_directory` (Tahap 1).
2. **`src/views/admin/BackupSection.svelte`**
   - Menambahkan banner informasi strategi backup skala besar yang merekomendasikan **Firestore Scheduled Export (Cloud Storage)** pada paket Blaze saat volume laporan sudah sangat besar.

### Prasyarat Operasional Sebelum Deploy Tahap 4
- Pastikan Admin sudah menekan **"Sinkron Direktori"** satu kali di **Admin → Pengguna** agar `app_settings/users_directory` tersedia sehingga role lapangan tidak mengalami `permission-denied` pada *fallback* lama.
