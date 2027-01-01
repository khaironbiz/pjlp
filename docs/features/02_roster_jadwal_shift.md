# Spesifikasi & Rencana Fitur 02: Roster / Jadwal Shift & Konfirmasi Kehadiran

Dokumen ini mendokumentasikan spesifikasi teknis, alur kerja, skema data, dan aturan keamanan untuk modul **Roster / Jadwal Shift Multi-Role**, **Konfirmasi Kehadiran Shift**, **Checklist Penugasan Ruangan Supervisi**, serta **Laporan Jam Kerja & Jam Kerja Efektif**.

---

## 1. Tujuan & Ruang Lingkup

Modul ini berfungsi sebagai sumber jadwal jaga terpusat bagi 6 peran operasional PJLP (`supervisor`, `cleaner`, `asper`, `pramu_saji`, `porter`, `keamanan`) sekaligus menjadi *trigger* bagi beberapa fitur harian lain di aplikasi.

Ruang lingkup fitur:
1. **Mode Pribadi ("My Roster")**: Tampilan khusus bagi staf lapangan (`cleaner`, `asper`, `pramu_saji`, `porter`, `keamanan`) untuk melihat jadwal shift bulanan pribadi, mengonfirmasi kehadiran hari ini (`Hadir` / `Tidak Hadir` + alasan), membuka shortcut Laporan Cleaner (khusus role `cleaner`), dan mengakses kartu **Perencanaan Kegiatan Hari Ini** (`dailyPlanView.js`) setelah konfirmasi hadir.
2. **Mode Pengelolaan & Monitoring Multi-Role**: Tampilan untuk `admin`, `karu`, `manajemen`, dan `supervisor` dengan 4 mode tampilan utama (ditambah Tukar Jadwal & Penempatan Harian Cleaner):
   - **Berdasarkan Tanggal (`by-date`)**: Input/edit multi-petugas per shift per hari (Admin/Ka.Ru), tabel roster bulanan lengkap dengan status konfirmasi & pembagian ruangan, salin Roster WA, dan unduh CSV.
   - **Matriks 10 Hari (`matrix`)**: Input/edit cepat jadwal dinas dalam bentuk matriks **Nama User × Tanggal** yang dibagi **3 periode (~10 hari)** (`1–10`, `11–20`, `21–akhir bulan`), dengan simpan batch, ringkasan beban bulanan *live* per user, rekap jumlah petugas per tanggal, salin pola dari periode sebelumnya, mode **Dropdown / Klik Cepat** di desktop, serta *soft warning* pola `M → P`. Manajemen & Supervisor dapat mengakses dalam mode *read-only*.
   - **Berdasarkan SDM (`by-sdm`)**: Rekap jadwal & total jam kerja per petugas beserta daftar rekan jaga.
   - **Laporan Jam Kerja (`work-hours`)**: Rekap **Bulanan** & **Tahunan (Jan–Des)** untuk Total Shift, Jam Kerja Kotor, Jam Istirahat, dan **Jam Kerja Efektif**, lengkap dengan ekspor CSV dan cetak PDF.
3. **Checklist Penugasan Ruangan Supervisi (Khusus Supervisor)**: Supervisor yang terjadwal jaga memilih (*claim*) ruangan yang akan disupervisi pada shift tersebut dengan proteksi transaksi Firestore (**1 ruangan hanya boleh diambil 1 supervisor**).
4. **Integrasi Lintas Modul**:
   - **Laporan Supervisor v1 & v2** (`formView.js`, `briefingService.js`, `fieldInspectionView.js`, `reportService.js`): auto-prefill jumlah personil, daftar ruangan penugasan supervisor, penerima *handover* shift berikutnya (`getNextShiftReceiverFromRoster`), serta izin akses ruangan di `firestore.rules` (`isAssignedInRoster`).
   - **Laporan Cleaner** (`cleanerFormView.js`, `cleanerHistoryView.js`): auto-deteksi shift cleaner dan perhitungan KPI **Kepatuhan Roster (30%)**.
   - **Perencanaan Kegiatan Harian** (`dailyPlanView.js`): terbuka otomatis setelah petugas mengonfirmasi **Hadir** pada shift hari ini.
   - **Hari Libur & Jam Shift** (`adminService.js`): menampilkan badge Hari Libur (`state.holidays`) pada form atur jadwal dan mengambil definisi jam shift + durasi istirahat per role dari `getRoleShiftSchedules`.

---

## 2. Aktor & Hak Akses (RBAC)

Peran yang memiliki roster (`ROSTER_ROLES` di `roleService.js`): `supervisor`, `cleaner`, `asper`, `pramu_saji`, `porter`, `keamanan`.

| Peran (`role`) | Mode Tampilan | Buat / Edit / Hapus Jadwal (`shifts`) | Klaim Ruangan Supervisi (`assignments`) | Konfirmasi Kehadiran (`confirmations`) | Lihat Laporan Jam Kerja Semua SDM |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Admin** | Multi-Role penuh | Ya | Ya (jika terjadwal di roster supervisor) | Ya (jika terjadwal) | Ya |
| **Ka.Ru** | Multi-Role penuh | Ya (`canManageRoster`) | Ya (jika terjadwal di roster supervisor) | Ya (jika terjadwal) | Ya |
| **Manajemen** | Multi-Role (*read-only*) | Tidak | Tidak | Tidak | Ya (`canViewAllSupervisors`) |
| **Supervisor** | Multi-Role (*read-only* jadwal) + Kartu Penugasan Ruangan | Tidak | Ya (hanya saat terjadwal pada shift & tanggal terkait) | Ya (milik sendiri) | Hanya milik sendiri |
| **Cleaner, Asper, Pramu Saji, Porter, Keamanan** | **My Roster** (pribadi saja) | Tidak | Tidak | Ya (milik sendiri pada jadwal hari ini) | Hanya ringkasan pribadi di My Roster |

---

## 3. Alur Kerja & Fitur Utama

```mermaid
flowchart TD
    A["Admin / Ka.Ru Buka Tab Roster"] --> B["Pilih Role (ROSTER_ROLES) & Bulan/Tahun"]
    B --> C["Atur Petugas per Shift (Multi-Petugas) & Simpan ke shift_rosters"]
    C --> D{"Akses oleh Petugas Terjadwal"}

    D -->|"Supervisor"| E["Buka Kartu Penugasan Ruangan Supervisi"]
    E --> E1["Konfirmasi Kehadiran (Hadir / Tidak Hadir + Alasan)"]
    E1 -->|"Hadir"| E2["Kartu Daily Activity Plan Supervisor Terbuka"]
    E --> E3["Centang Ruangan Supervisi (1 Ruangan = 1 Supervisor via Transaction)"]
    E3 --> E4["Otomatis Jadi Dasar Akses Ruangan & Inspeksi Lapangan"]

    D -->|"Cleaner / Asper / Porter / Pramu Saji / Keamanan"| F["Buka My Roster (Jadwal Pribadi)"]
    F --> F1["Lihat Jadwal Hari Ini & Ringkasan Jam Efektif"]
    F1 --> F2["Konfirmasi Kehadiran (attendanceConfirmationDialog)"]
    F2 -->|"Hadir"| F3["Buka Perencanaan Kegiatan Hari Ini (dailyPlanView)"]
    F -->|"Khusus Cleaner"| F4["Shortcut Checklist Kebersihan & Lapor Kerusakan"]

    C --> G["Mode Laporan Jam Kerja (Bulanan / Tahunan)"]
    G --> G1["Hitung Jam Kerja, Jam Istirahat & Jam Efektif per Role"]
    G1 --> G2["Ekspor CSV / Cetak PDF / Salin Roster WA"]
```

### 3.1. Mode My Roster (`isPersonalRosterOnly`)
- Menampilkan strip info jam shift & jam efektif sesuai konfigurasi role user.
- **4 Kartu Ringkasan**: Hari Jaga, Total Shift, Total Jam Kerja (kotor), dan Jam Kerja Efektif.
- **Kartu Jadwal Hari Ini**: Mendukung 1 maupun ≥2 shift di hari yang sama (dengan badge peringatan jika multi-shift), tombol **Konfirmasi Kehadiran** / **Ubah Konfirmasi** (SweetAlert2 `attendanceConfirmationDialog`), serta status badge (`✓ Hadir (HH:mm)`, `✗ Tidak Hadir` + alasan, atau `Belum Konfirmasi`).
- **Shortcut Cleaner**: Khusus `role === 'cleaner'`, tampil kartu pintasan langsung ke `cleaner_form` (mode `checklist` dan `issue`).
- **Integrasi Daily Plan**: Memanggil `renderDailyActivityPlanCard` untuk shift hari ini yang sudah dikonfirmasi `confirmed`.
- **Daftar Jadwal Bulanan**: Checkbox filter *"Tampilkan hanya hari jaga"*, tombol **Cetak**, tampilan card vertikal di mobile (`sm:hidden`) dan tabel di desktop (`hidden sm:block`).

### 3.2. Mode Multi-Role (`by-date`, `matrix`, `by-sdm`, `work-hours`)
1. **Tab Role & Strip Jam Shift**:
   - Memilih 1 dari 6 `ROSTER_ROLES` (atau role layanan dinamis `isPjlpService`) dengan jumlah user aktif per role.
   - Strip jam jaga menampilkan jadwal dan durasi (`computeShiftDurations`: `grossHours`, `breakHours`, `effectiveHours`) + tombol cepat *"Atur Shift →"* untuk Admin menuju `admin_data` sub-tab `shifts`.
2. **Halaman Terpisah Penugasan Ruangan Supervisi (`#/supervisor_duty`, khusus role aktif `supervisor`)**:
   - Dipisahkan dari [RosterView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/RosterView.svelte) ke halaman top-level mandiri [SupervisorDutyView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/SupervisorDutyView.svelte) (*lazy-loaded* di `App.svelte`) yang membungkus [SupervisorDutyCard.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/SupervisorDutyCard.svelte).
   - Menu navigasi atas hanya tampil saat role aktif pengguna adalah `supervisor` (`canAccessSupervisorDuty` di `router.svelte.js`), dengan label **`supervisor_duty`**.
   - Memuat data jadwal shift (`getRoleShiftSchedules`) dan roster tanggal aktif (`getRosterByDate`) secara mandiri tanpa bergantung pada `RosterView`.
   - Menggunakan `runTransaction` pada `saveShiftRoomAssignments` untuk menjamin **eksklusivitas ruangan** (jika ruangan sudah diklaim supervisor lain di shift yang sama, transaksi ditolak dengan pesan konflik).
   - Juga menyediakan tombol **Konfirmasi Kehadiran** dan membuka `DailyPlanView` bagi supervisor yang mengonfirmasi hadir, serta tombol pintasan menuju **Operasional Shift** dan **Roster Jaga**.
3. **Mode Berdasarkan Tanggal (`by-date`)**:
   - Form multi-checkbox per shift (untuk Admin/Ka.Ru), menampilkan badge hari libur dari `state.holidays`, tombol hapus jadwal tanggal terpilih, serta pencatatan ke `audit_logs` (`SAVE_ROSTER`, `DELETE_ROSTER`).
   - Tabel bulanan menampilkan petugas, status konfirmasi kehadiran, ruangan supervisi (khusus supervisor), catatan, tombol **Salin Roster WA**, dan **Unduh CSV**.
4. **Mode Matriks 10 Hari (`matrix` — Nama User × Tanggal)**:
   - **Pembagian 3 Periode (~10 Hari)**: Agar kolom tanggal tidak kepanjangan ke samping, 1 bulan dibagi menjadi:
     - Periode 1: Tanggal **1–10** (10 hari)
     - Periode 2: Tanggal **11–20** (10 hari)
     - Periode 3: Tanggal **21–akhir bulan** (8–11 hari sesuai kalender 28/29/30/31)
   - **Kontrol Perubahan Shift**:
     - Admin/Ka.Ru mengganti jenis shift (`-` Libur atau kode shift aktif milik role) langsung pada setiap sel user × tanggal.
     - Di desktop tersedia toggle **Mode Dropdown** (default, aman) dan **Mode Klik Cepat** (1 klik pada sel memutar `- → P → S → M → -`). Di mobile selalu menggunakan `<select>` ramah sentuh.
     - Jika user sebelumnya memiliki *double shift* (≥2 shift di satu tanggal, mis. `P+S`) yang dibuat di mode `by-date`, matriks menampilkan indikator khusus (`P+S`) dan mempertahankannya utuh selama sel tersebut tidak diubah.
   - **Proteksi Anti Salah Klik (Ekstra Ketat)**:
     - Secara default, tab Matriks 10 Hari terbuka dalam kondisi **terkunci (*read-only*)** untuk mencegah perubahan tidak disengaja saat *scroll* atau melihat jadwal.
     - Untuk mulai mengedit, Admin/Ka.Ru menekan tombol **Buka Mode Edit Jadwal** lalu melewati **modal pengingat + verifikasi 4 angka acak** (`inputmode="numeric"`). Mode edit otomatis terkunci kembali saat ganti role/bulan/tahun atau ketika tombol **Kunci Kembali** ditekan.
     - Saat menekan **Simpan Perubahan**, tampil **modal ringkasan perubahan (*diff preview*)** yang memuat daftar perubahan (`Nama · Tanggal: Shift Lama → Shift Baru`) beserta **verifikasi 4 angka acak kedua** sebelum data ditulis ke Firestore.
   - **Simpan Batch & Proteksi Data**:
     - Perubahan dikumpulkan sebagai *draft* lokal (*dirty tracking* per sel & per tanggal) dan disimpan sekaligus lewat tombol **Simpan Perubahan** (`saveRosterDatesBatch` menggunakan `writeBatch` Firestore), lengkap dengan tombol **Reset** dan konfirmasi dialog (`confirmDialog`) bila hendak berpindah periode saat masih ada perubahan belum disimpan.
     - Saat menyimpan, data existing pada dokumen tanggal (`note`, `assignments`, `confirmations`, serta metadata `swappedFrom` pada slot yang tidak berubah) tetap dipertahankan. Mencatat aksi `SAVE_ROSTER_MATRIX` ke `audit_logs`.
   - **Fitur Bantu Operasional**:
     - **Pemilihan Pegawai (Default `All` + Kolom Tambah Pegawai)**: Secara default menampilkan semua pegawai pada role aktif; tersedia kolom dropdown **Tambah Pegawai** untuk memilih 1, 2, atau beberapa pegawai tertentu (tampil sebagai chip yang bisa dihapus satuan + tombol kembali ke **Semua Pegawai**) beserta indikator jumlah (`Menampilkan X dari N`) dan filter cepat **Hanya yang diubah (Draft)** saat mode edit aktif. Jadwal pegawai lain yang tidak dipilih tetap aman saat menyimpan.
     - **Geser Urutan Nama (Naik/Turun & Drag-and-Drop)**: Tersedia tombol `▲`/`▼` (Mobile & Desktop) serta *drag-and-drop* baris (Desktop) untuk mengurutkan posisi nama pegawai sesuai kebutuhan (mis. menyejajarkan pasangan jaga). Urutan kustom tersimpan per role di `localStorage` (`pjlp_roster_matrix_order_v1`) dengan tombol **Reset A–Z**.
     - **Filter Pencarian Nama User** untuk role dengan banyak SDM.
     - **Salin Pola dari Periode Sebelumnya** (Tgl 1–10 → 11–20, atau Tgl 11–20 → 21–akhir bulan) ke *draft* lokal sebelum disimpan (mengikuti pegawai terpilih jika filter multi-pegawai aktif, atau semua pegawai jika mode `All`).
     - **Ringkasan 1 Bulan Penuh (*Live*) per User**: Menampilkan total shift, rincian per kode shift, dan perkiraan **Jam Kerja Efektif** sebulan penuh yang langsung ter-update saat mengedit.
     - **Rekap Jumlah Petugas per Tanggal**: Baris bawah tabel (desktop) dan ringkasan harian (mobile) menampilkan jumlah petugas tiap shift per tanggal dengan penanda amber bila ada shift kosong (`0`).
     - ***Soft Warning* Pola `M → P`**: Penanda visual halus (tanpa memblokir simpan) jika seorang user dijadwalkan shift Malam (`M`) diikuti langsung shift Pagi (`P`) di hari berikutnya.
   - **Akses *Read-Only***: Manajemen dan Supervisor dapat membuka tab Matriks 10 Hari untuk melihat peta jadwal tim 10 harian tanpa tombol ubah/simpan.
5. **Mode Berdasarkan SDM (`by-sdm`)**:
   - Dropdown pilih SDM + tabel rekap seluruh SDM yang dapat diklik untuk berpindah detail.
   - Menampilkan ringkasan total shift per kode shift, jam kerja kotor, jam kerja efektif, serta tabel tanggal jaga lengkap dengan kolom **Rekan Jaga**.
6. **Mode Laporan Jam Kerja (`work-hours`)**:
   - Toggle periode **Bulanan** vs **Tahunan** (`getYearlyRosters`), toggle **Urutan Nama** (**Urutan Matriks** sebagai default agar selaras dengan urutan kustom di Matriks 10 Hari, atau **Jam Kerja ↓** menurun berdasarkan jam efektif terbanyak), filter SDM (untuk `canViewAllSupervisors`), 4 kartu agregat, tabel per petugas, tabel rincian 12 bulan (Jan–Des saat mode Tahunan), ekspor **CSV Jam Kerja**, dan **Cetak PDF**.

---

## 4. Skema Data Firestore & Aturan Keamanan

### 4.1. Koleksi `shift_rosters/{docId}`
Konvensi ID dokumen (`getRosterDocId`):
- Untuk `roleId === 'supervisor'`: `{YYYY-MM-DD}` (kompatibel mundur dengan versi awal).
- Untuk role selain supervisor: `{roleId}__{YYYY-MM-DD}` (contoh: `cleaner__2027-01-01`).

```json
{
  "date": "2027-01-01",
  "roleId": "supervisor",
  "year": 2027,
  "month": 1,
  "shifts": {
    "P": [{ "uid": "uid1", "name": "Ns. Budi Santoso" }],
    "S": [{ "uid": "uid2", "name": "Ns. Siti Aminah" }],
    "M": [{ "uid": "uid3", "name": "Ns. Andi" }]
  },
  "assignments": {
    "P": {
      "igd": { "uid": "uid1", "name": "Ns. Budi Santoso" },
      "icu": { "uid": "uid1", "name": "Ns. Budi Santoso" }
    }
  },
  "confirmations": {
    "P": {
      "uid1": {
        "uid": "uid1",
        "name": "Ns. Budi Santoso",
        "status": "confirmed | declined",
        "reason": "",
        "confirmedAt": "2027-01-01T06:45:00.000Z"
      }
    }
  },
  "note": "Libur nasional Tahun Baru",
  "updatedBy": "Admin",
  "updatedAt": "2027-01-01T06:45:00.000Z",
  "serverUpdatedAt": "Timestamp"
}
```

- **Mode Fallback Lokal**: Jika Firebase tidak dikonfigurasi, data disimpan di `localStorage` dengan key `pjlp_local_rosters_v1`.
- **Query & Indeks**: `getMonthlyRosters` dan `getYearlyRosters` menggunakan filter `where('roleId', '==', targetRole)` dengan 2 *composite index* di `firestore.indexes.json` (`(roleId, year, month)` dan `(roleId, year)`) untuk memangkas *read* Firestore ~80–85%. Terdapat *fallback* otomatis bila index masih dalam proses build.

### 4.2. Aturan Keamanan (`firestore.rules`)
```javascript
match /shift_rosters/{dateId} {
  allow read: if isActiveUser();
  allow create, delete: if hasRole(['admin', 'karu']);
  allow update: if hasRole(['admin', 'karu'])
    || (hasRole(['supervisor'])
        && (!('roleId' in resource.data) || resource.data.roleId == 'supervisor')
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['assignments', 'updatedAt', 'serverUpdatedAt']))
    || (((!('roleId' in resource.data) && hasRole(['supervisor']))
         || ('roleId' in resource.data && hasRole([resource.data.roleId])))
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['confirmations', 'updatedAt', 'serverUpdatedAt']));
}
```
- **Proteksi Granular**:
  - Supervisor hanya boleh mengubah field `assignments` pada dokumen roster `supervisor` (tidak bisa mengubah `shifts`).
  - Petugas tiap role hanya boleh mengubah field `confirmations` pada dokumen roster yang sesuai dengan `roleId`-nya.
  - Fungsi helper `isAssignedInRoster(dateId, shiftCode, unitId)` di `firestore.rules` memakai `shift_rosters/{dateId}.assignments[shiftCode][unitId].uid` untuk mengizinkan supervisor membuat laporan di ruangan yang diklaimnya.

---

## 5. Pemetaan Kode

| Kategori | File | Peran |
| :--- | :--- | :--- |
| **View** | [SupervisorDutyView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/SupervisorDutyView.svelte), [SupervisorDutyCard.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/SupervisorDutyCard.svelte) | Halaman top-level terpisah (`#/supervisor_duty`) untuk konfirmasi kehadiran supervisor, checklist penugasan ruangan eksklusif, dan Daily Plan Supervisor (role aktif `supervisor`) |
| **View** | [RosterView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/RosterView.svelte) (+ `MyRosterSection`, `RosterByDateSection`, `RosterMatrixSection`, `RosterBySdmSection`, `RosterWorkHoursSection`, `rosterHelpers.js`) | UI modular Svelte 5 untuk My Roster (multi-role), tab role dinamis (`isPjlpService`), mode `by-date`, `matrix` (matriks 10 hari), `by-sdm`, dan `work-hours` |
| **Service** | [rosterService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/rosterService.js) | CRUD `shift_rosters`, simpan batch `saveRosterDatesBatch`, normalisasi slot, transaksi `saveShiftRoomAssignments` & `saveRosterAttendanceConfirmation`, `getNextShiftReceiverFromRoster`, backup/restore |
| **Service Pendukung** | [adminService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/adminService.js), [roleService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/roleService.js), [authService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/authService.js) | Jadwal jam shift per role (`getRoleShiftSchedules`, `computeShiftDurations`), `ROSTER_ROLES`, guard `canManageRoster` / `canViewAllSupervisors`, `recordAuditLog` |
| **Integrasi** | [DailyPlanView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/DailyPlanView.svelte), [briefingService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/briefingService.js), [FieldInspectionView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/FieldInspectionView.svelte), [CleanerFormView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerFormView.svelte), [CleanerHistoryView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerHistoryView.svelte), [FormView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/FormView.svelte), [AdminView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/admin/AdminView.svelte) | Konsumsi jadwal shift, penugasan ruangan, dan backup/restore data roster |

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

- **Sudah diterapkan secara menyeluruh di Mode My Roster & Mode Multi-Role (`src/views/roster/`)**:
  - Daftar jadwal bulanan My Roster (`sm:hidden` / `hidden sm:block`) serta tabel `by-date`, `by-sdm`, dan `work-hours` (`md:hidden` / `hidden md:block`) kini memakai **card list vertikal di mobile** dan **tabel di desktop**.
  - Mode **Matriks 10 Hari** (`RosterMatrixSection.svelte`) menggunakan **card vertikal per user** dengan grid 2 kolom (10 tanggal) di mobile (`md:hidden`) dan **tabel matriks kolom tanggal 10 hari** dengan kolom nama *sticky* di desktop (`hidden md:block`).
  - Tab kategori role, tab periode 10 hari (`1–10`, `11–20`, `21–akhir`), dan pemilih mode tampilan menggunakan `overflow-x-auto flex-nowrap sm:flex-wrap` + `whitespace-nowrap shrink-0`.
  - Tombol konfirmasi kehadiran, simpan penugasan, simpan jadwal, simpan matriks batch, serta shortcut Cleaner memakai `w-full sm:w-auto`, `py-2.5`/`py-3`, dan `touch-manipulation`.

---

## 7. Catatan Teknis & Potensi Pengembangan

Hasil audit kode menunjukkan beberapa temuan teknis yang perlu diperhatikan:
1. **~~Bug Pemanggilan Fungsi Tidak Terdefinisi (`renderActiveMode`)~~ *(Sudah Diperbaiki)***:
   - Helper `renderActiveMode()` kini telah ditambahkan di [rosterView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/rosterView.js) sehingga konfirmasi kehadiran supervisor melalui `#btn-duty-confirm-attendance` langsung me-render ulang tampilan mode aktif tanpa error.
2. **Keamanan Multi-User pada Field `confirmations`**:
   - Pada `firestore.rules`, aturan update `confirmations` membatasi agar hanya key `confirmations` yang berubah. Karena kode shift per role bersifat dinamis (bisa di luar `P`/`S`/`M`), Firestore Rules CEL tidak dapat mengiterasi key shift dinamis secara langsung; bila proteksi per-UID di server diperlukan di masa depan, `confirmations` dapat dipindah ke sub-koleksi atau map datar per UID.
3. **~~Skalabilitas Query Tahunan (`getYearlyRosters`)~~ *(Sudah Dioptimasi)***:
   - `getMonthlyRosters` dan `getYearlyRosters` kini memfilter `where('roleId', '==', targetRole)` di sisi Firestore dengan 2 *composite index* di `firestore.indexes.json`. Pastikan dokumen supervisor lama (jika ada yang belum memiliki field `roleId`) sudah di-*backfill* `roleId: 'supervisor'` agar tetap ikut terbaca.
4. **~~Dukungan Multi-Role di Mode Personal~~ *(Sudah Diperbaiki)***:
   - [MyRosterSection.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/MyRosterSection.svelte) kini mendeteksi seluruh role roster yang dimiliki user (`getUserRosterRoles`) dan menampilkan pemilih role bila user memiliki >1 peran operasional, serta mendukung role layanan dinamis (`isPjlpService`).
5. **Integrasi Tukar Jadwal Shift (Shift Swap)**:
   - Terintegrasi dengan fitur [09_tukar_jadwal.md](./09_tukar_jadwal.md) (`shift_swap_requests`): sub-tab **Tukar Jadwal** & tombol `⇄ Tukar` pada jadwal mendatang di `MyRosterSection.svelte`, tab **Tukar Jadwal** di `RosterView.svelte`, penanda `⇄ Tukar` (`swappedFrom`) pada slot roster, serta izin update terbatas pada `shift_rosters` bagi Supervisor saat menyetujui swap non-supervisor.
6. **Laporan Jam Kerja Gabungan Semua Role (`work-hours`)**:
   - [RosterWorkHoursSection.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/RosterWorkHoursSection.svelte) kini menampilkan rekap **lintas seluruh role** secara default (pegawai multi-role tergabung dalam 1 baris dengan badge role terkait) menggunakan helper murni [workHoursHelpers.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/workHoursHelpers.js).
   - Mendukung 5 periode: **Harian**, **Mingguan** (Sen–Min, mendukung lintas bulan), **Bulanan**, **Semesteran** (Sem 1: Jan–Jun, Sem 2: Jul–Des), dan **Tahunan** (rincian 12 bulan).
   - Dilengkapi filter **Role** (`Semua Role` atau role spesifik), kartu ringkasan per role yang bisa diklik, pencarian nama, urutan (`Jam Efektif ↓` / `Nama A–Z`), paginasi mobile-first (`25 / 50 / 100` baris/halaman), serta ekspor **CSV** seluruh hasil filter.
