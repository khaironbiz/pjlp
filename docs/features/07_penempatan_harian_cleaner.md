# Spesifikasi & Rencana Fitur 07: Penempatan Tugas Harian Cleaner

Dokumen ini mendokumentasikan spesifikasi bisnis, alur kerja, skema data Firestore, aturan keamanan, standar UX **Mobile-First**, serta rencana implementasi untuk modul **Penempatan Tugas Harian Cleaner (`cleaner_placements`)**.

> **Status Dokumen**: Terimplementasi & Terverifikasi (`npm test` 20/20 lulus, `npm run build` sukses dengan lazy-chunk `CleanerPlacementView` termasuk Rekap Gedung & Lantai).

---

## 1. Tujuan & Ruang Lingkup

Modul ini menjembatani **Roster Shift Cleaner (`shift_rosters`)** dengan **Laporan Kebersihan Cleaner (`cleaner_reports`)** melalui pencatatan pembagian ruangan harian per petugas Cleaner dan per shift.

Ruang lingkup fitur:
1. **Penugasan Penempatan Harian oleh Manajemen**: Manajemen (dan Admin) dapat menugaskan satu atau beberapa ruangan kepada petugas Cleaner untuk tanggal **hari ini maupun H+1 (besok)** pada shift tertentu, lengkap dengan catatan tugas.
2. **Pengajuan Mandiri oleh Cleaner ("Penempatan Saya Hari Ini")**: Petugas dengan role `cleaner` dapat mengajukan sendiri beberapa ruangan yang dikerjakan hari ini. **Meskipun belum disetujui (`proposed`), Cleaner tetap dapat langsung melakukan checklist kebersihan di ruangan-ruangan tersebut.**
3. **Persetujuan oleh Manajemen & Supervisor**: Pengajuan Cleaner dapat disetujui atau ditolak oleh **Manajemen**, **Supervisor** (termasuk langsung setelah melihat hasil laporan kebersihan di `CleanerHistoryView`), maupun **Admin**.
4. **Dukungan Skenario Backup Mendadak (Tambahan Ruangan)**: Jika Cleaner yang sudah berstatus `assigned` diminta mem-backup ruangan lain di tengah shift, Cleaner tetap dapat mengajukan tambahan ruangan dan langsung mengisi checklist di ruangan tersebut untuk diverifikasi Supervisor/Manajemen.
5. **Percepatan Input Harian**:
   - **Salin Penempatan Kemarin** (per shift) untuk Manajemen.
   - **Pakai Ruangan Terakhir** untuk Cleaner.
6. **Monitoring Area Kosong & Progres Realisasi**:
   - Highlight **Ruangan Belum Ter-cover (Kosong)** dan tampilan **jumlah ruangan (beban kerja) per Cleaner**.
   - Sinkronisasi progres realisasi laporan kebersihan (`cleaner_reports`) langsung pada kartu penempatan (contoh: `3/4 ruangan sudah lapor`).
7. **Integrasi Lintas Modul**: Terhubung dengan `shift_rosters` (deteksi shift & alur otomatis setelah konfirmasi kehadiran di `MyRosterSection`), `cleaner_reports` (shortcut ruangan di `CleanerFormView` & persetujuan di `CleanerHistoryView`), `audit_logs`, serta Backup & Restore di Admin.

---

## 2. Aktor & Hak Akses (RBAC)

| Peran (`role`) | Lihat Penempatan Harian | Beri / Ubah Tugas Penempatan (`assigned`) | Ajukan "Penempatan Saya Hari Ini" (`proposed`) & Tambahan Ruangan | Setujui / Tolak Pengajuan (`approved` / `rejected`) | Salin Penempatan Kemarin |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Admin** | Semua | Ya (H-0, H+1, bebas tanggal) | Ya (untuk pengujian/bantuan) | Ya | Ya |
| **Manajemen** | Semua | Ya (hari ini & H+1 / tanggal terpilih) | Tidak | Ya (bisa ubah ruangan & setujui) | Ya |
| **Supervisor** | Semua | Tidak | Tidak | **Ya** (dari layar Penempatan Cleaner maupun langsung setelah melihat hasil laporan di `CleanerHistoryView`) | Tidak |
| **Ka.Ru** | Semua (*read-only*) | Tidak | Tidak | Tidak | Tidak |
| **Cleaner** | Milik sendiri | Tidak | **Ya** (fokus hari ini / H-0; tetap bisa checklist sebelum disetujui) | Tidak | Tidak (memiliki tombol *Pakai Ruangan Terakhir*) |

**Aturan Multi-Cleaner per Ruangan**:
- **1 ruangan diperbolehkan dikerjakan oleh lebih dari 1 Cleaner** pada shift yang sama (untuk area luas seperti IGD, koridor besar, atau poliklinik padat).
- Tampilan Manajemen/Supervisor menampilkan indikator jumlah petugas pada setiap ruangan agar pembagian tetap terpantau dan seimbang.

---

## 3. Alur Kerja & Siklus Status

```mermaid
flowchart TD
    A["Awal Shift / H-1 Sore"] --> B{"Sumber Penempatan"}

    B -->|"Manajemen / Admin"| C["Buka Sub-tab Penempatan Cleaner"]
    C --> C1["Salin Penempatan Kemarin / Pilih Cleaner & Multi-Ruangan"]
    C1 --> D["Simpan Penugasan (status: assigned)"]

    B -->|"Cleaner (My Roster / Laporan Cleaner)"| E["Konfirmasi Hadir di My Roster"]
    E --> E1{"Sudah Ada Penempatan?"}
    E1 -->|"Belum"| F["Klik Ajukan Penempatan Saya Hari Ini"]
    F --> F1["Pilih Multi-Ruangan (atau Pakai Ruangan Terakhir) + Catatan"]
    F1 --> G["Simpan Pengajuan (status: proposed)"]
    E1 -->|"Sudah (assigned)"| H["Lihat Daftar Ruangan Tugas Hari Ini"]

    D --> H
    G --> H2["Tampil Shortcut Ruangan Tugas (Badge: Menunggu Persetujuan)"]

    H -->|"Ada Backup Mendadak"| I["Klik Ajukan Tambahan Ruangan (status -> proposed)"]
    I --> H2

    H & H2 --> J["Cleaner Langsung Isi Checklist Kebersihan di CleanerFormView (cleaner_reports)"]
    J --> K["Kirim Laporan Kebersihan"]

    K --> L["Supervisor / Manajemen Tinjau di CleanerHistoryView atau CleanerPlacementView"]
    G & I --> L
    L --> M{"Keputusan Review Penempatan"}
    M -->|"Setujui (atau Sekalian saat Approve Laporan)"| N["status: approved"]
    M -->|"Ubah Ruangan & Setujui"| N
    M -->|"Tolak (Catatan Wajib)"| O["status: rejected (Cleaner dapat Ajukan Ulang)"]
```

### 3.1. Definisi Status Penempatan

| Status | `source` | Deskripsi | Aksi yang Tersedia |
| :--- | :--- | :--- | :--- |
| `assigned` | `management_assigned` | Ditugaskan langsung oleh Manajemen/Admin (langsung aktif). | Cleaner bisa langsung checklist atau mengajukan tambahan ruangan (*backup*). Manajemen/Admin bisa ubah/hapus. |
| `proposed` | `cleaner_proposed` *(atau `management_assigned` yang ditambah ruangan oleh cleaner)* | Diajukan Cleaner dan menunggu persetujuan. **Tidak memblokir checklist.** | Cleaner bisa langsung checklist, mengubah pilihan ruangan, atau membatalkan pengajuan (jika asli usulan sendiri). Manajemen/Supervisor/Admin bisa menyetujui atau menolak. |
| `approved` | `cleaner_proposed` / `management_assigned` | Disetujui oleh Manajemen, Supervisor, atau Admin. | Aktif & terkunci untuk edit Cleaner (kecuali Manajemen/Admin mengubahnya). |
| `rejected` | `cleaner_proposed` | Ditolak dengan catatan wajib (`reviewNote`). | Cleaner melihat alasan penolakan dan dapat menekan **Ajukan Ulang** (status kembali ke `proposed`). |

---

## 4. Rincian Fitur & Perilaku UI

### 4.1. Sisi Cleaner
1. **Integrasi Otomatis di `MyRosterSection.svelte` (Kartu Jadwal Hari Ini)**:
   - Khusus role `cleaner`, setelah mengonfirmasi **Hadir** (atau pada kartu Jadwal Hari Ini):
     - Jika sudah ada penempatan (`assigned` / `approved` / `proposed`): tampil daftar chip ruangan tugas hari ini beserta badge status penempatan, progres laporan per ruangan (`Belum Dicek` / `Draft` / `Terkirim ✓` / `Disetujui ✓`), serta tombol **"Mulai Checklist"** pada tiap ruangan.
     - Jika belum ada penempatan: tampil ajakan menonjol **"Ajukan Penempatan Saya Hari Ini"**.
2. **Shortcut & Panel Ringkas di `CleanerFormView.svelte`**:
   - Di bagian atas form checklist, tampil strip/kartu **"Ruangan Tugas Hari Ini"** yang memuat seluruh ruangan dari dokumen `cleaner_placements` aktif (termasuk yang masih `proposed`).
   - Mengetuk salah satu chip/kartu ruangan langsung memilih `unitId` tersebut di form checklist, tanpa harus mencari manual di dropdown seluruh unit rumah sakit.
   - Tersedia tombol **"Ajukan / Tambah Ruangan Hari Ini"** untuk membuka modal pemilih ruangan.
3. **Modal Pemilih Multi-Ruangan (`CleanerPlacementPickerModal.svelte`)**:
   - Dipakai bersama oleh Cleaner dan Manajemen.
   - Fitur di dalam modal:
     - Tombol cepat **"Pakai Ruangan Terakhir"** (khusus Cleaner, mengambil daftar ruangan dari penempatan terakhir Cleaner tersebut atau fallback `user.units`).
     - Pencarian ruangan real-time (`.input-field`).
     - Filter Gedung / Lantai berupa pill horizontal (`overflow-x-auto flex-nowrap`).
     - Chip ruangan terpilih di bagian atas (bisa dihapus dengan 1 ketukan).
     - Daftar kartu checkbox ruangan dikelompokkan per **Gedung → Lantai** (`py-3`, checkbox `w-5 h-5`, `touch-manipulation`).
     - Kolom catatan opsional (contoh: *"Backup rekan izin di Lt. 2"*).
     - Jika penempatan sebelumnya sudah `assigned` oleh Manajemen dan Cleaner menambah ruangan baru, ruangan bawaan Manajemen ditandai dengan badge `Tugas Manajemen` dan tambahan baru ditandai `Tambahan / Backup` sehingga status berubah menjadi `proposed` agar mudah ditinjau Supervisor/Manajemen.
   - **Batasan Tanggal Cleaner**: Pengajuan mandiri Cleaner dikunci ke **hari ini (H-0)** untuk mencegah salah tanggal.

### 4.2. Sisi Manajemen & Admin (`CleanerPlacementView.svelte`)
Diakses melalui:
- Sub-tab baru **"Penempatan Cleaner"** di [ShiftOpsView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/ShiftOpsView.svelte) *(halaman default Manajemen)*, lazy-loaded via dynamic `import()`.
- Pintasan / sub-mode di [RosterView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/RosterView.svelte) saat tab `Roster Cleaner` aktif.

Komponen & aksi utama:
1. **Kontrol Periode & Aksi Cepat**:
   - Pemilih **Tanggal** (default hari ini; mendukung **hari ini & besok / H+1** serta riwayat tanggal sebelumnya) dan **Shift** (mengikuti konfigurasi shift role `cleaner`).
   - Tombol **"Salin Penempatan Kemarin"** (khusus Manajemen/Admin): menyalin seluruh penempatan `assigned`/`approved` dari tanggal `H-1` pada shift yang sama ke tanggal terpilih (hanya untuk cleaner yang belum punya penempatan di tanggal tujuan, dengan dialog konfirmasi ringkasan jumlah data yang disalin).
   - Tombol **"+ Beri Tugas Penempatan"** (khusus Manajemen/Admin).
   - Tombol **"Salin Rekap WA"** untuk membagikan daftar penempatan harian ke grup WhatsApp operasional.
2. **4 Kartu Ringkasan KPI Harian**:
   - **Cleaner Terjadwal** (dari `shift_rosters` role `cleaner`) & jumlah yang sudah ditempatkan.
   - **Menunggu Persetujuan** (`proposed` — highlight amber jika > 0).
   - **Ruangan Belum Ter-cover** (highlight merah/amber jika > 0).
   - **Realisasi Laporan Kebersihan** (mis. `18/24 ruangan sudah lapor`).
3. **Panel "Ruangan Belum Ada Cleaner (Kosong)"**:
   - Menampilkan chip ruangan aktif yang belum masuk ke penempatan mana pun pada tanggal & shift terpilih.
   - Khusus Manajemen/Admin, mengetuk chip ruangan langsung membuka modal penugasan dengan ruangan tersebut sudah terpilih (*prefilled*).
4. **Antrean Pengajuan Cleaner (`proposed`)**:
   - Daftar kartu mobile-first menampilkan nama Cleaner, daftar ruangan yang diajukan (beserta penanda bila ada ruangan tambahan di luar penugasan awal), catatan Cleaner, dan **status laporan kebersihan yang sudah dikirim** pada ruangan tersebut.
   - Tombol aksi: **Setujui**, **Ubah & Setujui** (khusus Manajemen/Admin), dan **Tolak** (dialog SweetAlert2 dengan input alasan wajib).
5. **Daftar Penempatan Harian & Rekap Gedung/Lantai (3 Mode Tampilan)**:
   - **Per Petugas**: Menampilkan nama Cleaner (dengan badge `★ Terjadwal` bila ada di roster), **jumlah ruangan (beban kerja)**, daftar ruangan + status laporan masing-masing, status penempatan, dan aksi Edit/Review/Hapus.
   - **Per Ruangan**: Menampilkan setiap ruangan beserta daftar Cleaner yang bertugas (memudahkan identifikasi ruangan dengan >1 Cleaner maupun ruangan kosong) serta status laporan kebersihan.
   - **Rekap Gedung & Lantai (`CleanerBuildingRecapSection.svelte`)**:
     - Mendukung 3 periode: **Harian**, **Bulanan**, dan **Tahunan** (dengan rincian 12 bulan Jan–Des).
     - Menampilkan jumlah Cleaner per **Gedung** dan per **Lantai** lengkap dengan rincian per shift (**Pagi / Sore / Malam** sesuai jadwal shift role `cleaner`), deduplikasi Cleaner multi-ruangan, **penanda & catatan otomatis Cleaner lintas lantai / lintas gedung** (agar total unik gedung tetap transparan saat 1 Cleaner bertugas di >1 lantai), filter Gedung, tombol **Unduh CSV (UTF-8 BOM)**, dan **Salin Rekap WA**.
     - Strip ringkas **Sebaran Cleaner per Gedung (P / S / M)** juga langsung tampil di bagian atas tampilan harian.
   - Tampilan responsif: **card list vertikal di mobile (`md:hidden`)** dan **tabel di desktop (`hidden md:block`)**.

### 4.3. Sisi Supervisor di `CleanerHistoryView.svelte`
- Pada daftar dan modal detail **Laporan Kebersihan** (`cleaner_reports`):
  - Menampilkan badge/banner info penempatan harian Cleaner pada `date` + `shiftCode` tersebut (termasuk penanda bila ruangan laporan tersebut adalah usulan mandiri / di luar penugasan awal Manajemen).
  - Jika penempatan Cleaner berstatus `proposed`:
    - Tersedia tombol langsung **"✓ Setujui Penempatan Hari Ini"** di modal detail laporan.
    - Pada dialog konfirmasi **"Setujui & Kunci Laporan"**, disediakan opsi centang *(default aktif)* **"Sekalian setujui penempatan harian Cleaner ini"** agar Supervisor cukup 1 langkah setelah meninjau hasil laporan.

---

## 5. Skema Data Firestore, Indeks & Aturan Keamanan

### 5.1. Koleksi `cleaner_placements/{placementId}`
ID dokumen deterministik: `{YYYY-MM-DD}__{shiftCode}__{cleanerUid}`.

```json
{
  "placementId": "2027-01-01__P__uidCleaner1",
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shiftCode": "P",
  "shiftLabel": "Pagi (P)",
  "cleaner": {
    "uid": "uidCleaner1",
    "name": "Ahmad Fauzi",
    "nip": "19920101..."
  },
  "unitIds": ["igd", "radiologi", "farmasi"],
  "units": [
    {
      "unitId": "igd",
      "unitName": "IGD",
      "building": "Gedung A",
      "floor": "Lt. 1",
      "addedBy": "management | cleaner"
    }
  ],
  "baseAssignedUnitIds": ["igd", "radiologi"],
  "source": "management_assigned | cleaner_proposed",
  "status": "assigned | proposed | approved | rejected",
  "note": "Backup area Farmasi karena rekan shift izin",
  "assignedBy": {
    "uid": "uidMgmt",
    "name": "Koordinator PJLP",
    "role": "manajemen"
  },
  "assignedAt": "2027-01-01T06:00:00.000Z",
  "proposedAt": "2027-01-01T07:15:00.000Z",
  "reviewedBy": {
    "uid": "uidSpv",
    "name": "Ns. Budi Santoso",
    "role": "supervisor"
  },
  "reviewedAt": "2027-01-01T13:30:00.000Z",
  "reviewNote": "Laporan kebersihan lengkap dan sesuai",
  "createdAt": "2027-01-01T06:00:00.000Z",
  "updatedAt": "2027-01-01T13:30:00.000Z",
  "serverUpdatedAt": "Timestamp"
}
```

- **`baseAssignedUnitIds`**: Menyimpan daftar `unitId` asli yang ditugaskan Manajemen (jika ada), sehingga bila Cleaner mengajukan tambahan ruangan (*backup*), UI dapat membedakan mana ruangan penugasan awal dan mana ruangan tambahan.
- **Mode Fallback Lokal (tanpa Firebase)**: Disimpan di `localStorage` dengan key `pjlp_local_cleaner_placements_v1`.
- **Audit Log (`audit_logs`)**: Mencatat aksi `ASSIGN_CLEANER_PLACEMENT`, `PROPOSE_CLEANER_PLACEMENT`, `APPROVE_CLEANER_PLACEMENT`, `REJECT_CLEANER_PLACEMENT`, `COPY_CLEANER_PLACEMENTS`, dan `DELETE_CLEANER_PLACEMENT`.

### 5.2. Indeks Komposit (`firestore.indexes.json`)
Tambahan indeks pada koleksi `cleaner_placements`:
1. `(date ASC, shiftCode ASC)` — untuk memuat matriks penempatan harian per shift.
2. `(year ASC, month ASC, date DESC)` — untuk rekap bulanan dan backup/export.
3. `(cleaner.uid ASC, date DESC)` — untuk memuat riwayat & tombol *"Pakai Ruangan Terakhir"* milik Cleaner.

### 5.3. Aturan Keamanan (`firestore.rules`)
```javascript
match /cleaner_placements/{placementId} {
  allow read: if (isActiveUser() && resource.data.cleaner.uid == request.auth.uid)
    || hasRole(['admin', 'manajemen', 'supervisor', 'karu']);

  allow create: if hasRole(['admin', 'manajemen'])
    || (hasRole(['cleaner'])
        && request.resource.data.cleaner.uid == request.auth.uid
        && request.resource.data.source == 'cleaner_proposed'
        && request.resource.data.status == 'proposed');

  allow update: if hasRole(['admin', 'manajemen'])
    || (hasRole(['supervisor'])
        && request.resource.data.cleaner.uid == resource.data.cleaner.uid
        && request.resource.data.date == resource.data.date
        && request.resource.data.shiftCode == resource.data.shiftCode
        && request.resource.data.status in ['approved', 'rejected']
        && request.resource.data.diff(resource.data).affectedKeys()
             .hasOnly(['status', 'reviewedBy', 'reviewedAt', 'reviewNote', 'updatedAt', 'serverUpdatedAt']))
    || (hasRole(['cleaner'])
        && resource.data.cleaner.uid == request.auth.uid
        && resource.data.status in ['proposed', 'rejected', 'assigned']
        && request.resource.data.cleaner.uid == resource.data.cleaner.uid
        && request.resource.data.date == resource.data.date
        && request.resource.data.shiftCode == resource.data.shiftCode
        && request.resource.data.status == 'proposed');

  allow delete: if hasRole(['admin', 'manajemen'])
    || (hasRole(['cleaner'])
        && resource.data.cleaner.uid == request.auth.uid
        && resource.data.source == 'cleaner_proposed'
        && resource.data.status == 'proposed');
}
```
> **Catatan Keamanan**: Aturan di atas memastikan:
> - Cleaner hanya dapat membuat/mengubah dokumen miliknya sendiri dan tidak pernah bisa mengatur status langsung ke `approved` atau `assigned`.
> - Saat Cleaner sudah berstatus `assigned` lalu mengajukan tambahan ruangan (*backup*), status berubah ke `proposed` untuk ditinjau Manajemen/Supervisor, dan Cleaner tidak bisa menghapus penugasan asli Manajemen (`source == 'management_assigned'`).
> - Supervisor hanya dapat mengubah field terkait review/persetujuan (`status`, `reviewedBy`, `reviewedAt`, `reviewNote`, timestamp) tanpa mengubah identitas cleaner, tanggal, atau daftar ruangan secara sepihak.

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

Seluruh komponen baru wajib mematuhi standar Mobile-First proyek PJLP:
1. **Layout 360px+ Tanpa Horizontal Scroll**: Tidak ada lebar tetap besar di mobile; gunakan `w-full sm:w-auto`, `min-w-0`, dan `flex-1`.
2. **Daftar Responsif**: Matriks penempatan harian (Per Petugas & Per Ruangan) menggunakan **card list vertikal di mobile (`md:hidden`)** dan **tabel di desktop (`hidden md:block`)**.
3. **Target Sentuh Nyaman (40–44px)**: Checkbox pemilihan ruangan `w-5 h-5` dalam kartu `py-3` dengan `touch-manipulation`; tombol aksi utama `w-full sm:w-auto`; tombol SweetAlert2 menumpuk vertikal di mobile (`flex-col sm:flex-row`).
4. **Input & Tab Ramah Mobile**: Input pencarian memakai `.input-field` (`text-base sm:text-sm`); filter Gedung/Lantai dan tab mode memakai `overflow-x-auto flex-nowrap sm:flex-wrap` + `whitespace-nowrap shrink-0`.

---

## 7. Pemetaan File & Rencana Implementasi

| Tahap | Aksi | File | Peran |
| :---: | :---: | :--- | :--- |
| 1 | **Baru** | `src/services/cleanerPlacementService.js` | Service murni JS (Firestore + fallback `localStorage`): CRUD `cleaner_placements`, `assignCleanerPlacement`, `proposeCleanerPlacement`, `reviewCleanerPlacement`, `copyPlacementsFromDate`, `getLatestCleanerPlacement`, kalkulasi coverage ruangan & progres laporan, formatter Rekap WA |
| 1 | **Baru** | `tests/cleanerPlacementService.test.js` | Unit test Vitest: validasi payload, alur status (`assigned`/`proposed`/`approved`/`rejected`), skenario backup tambahan ruangan, salin dari kemarin, dan kalkulasi ruangan kosong / coverage |
| 2 | **Edit** | [firestore.rules](file:///c:/xampp/htdocs/rspon/pjlp/firestore.rules) & [firestore.indexes.json](file:///c:/xampp/htdocs/rspon/pjlp/firestore.indexes.json) | Menambahkan aturan keamanan dan indeks komposit `cleaner_placements` |
| 3 | **Baru** | `src/components/CleanerPlacementPickerModal.svelte` | Modal multi-pilih ruangan mobile-first (search, filter Gedung/Lantai, chip terpilih, tombol *Pakai Ruangan Terakhir*, penanda ruangan tambahan/backup) |
| 3 | **Baru** | `src/components/CleanerBuildingRecapSection.svelte` | Rekap jumlah Cleaner per Gedung & per Lantai (Harian, Bulanan, Tahunan) lengkap dengan rincian shift P/S/M, ekspor CSV, dan salin WA |
| 3 | **Baru** | `src/views/CleanerPlacementView.svelte` | Halaman operasional Manajemen/Admin/Supervisor: KPI harian, strip sebaran Gedung, panel ruangan kosong, antrean pengajuan, form penugasan, tombol *Salin Kemarin*, daftar Per Petugas, Per Ruangan, Rekap Gedung & Lantai, dan *Salin Rekap WA* |
| 4 | **Edit** | [MyRosterSection.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/MyRosterSection.svelte) | Menambahkan kartu **"Penempatan Saya Hari Ini"** otomatis setelah konfirmasi hadir (atau pada Jadwal Hari Ini khusus role `cleaner`) |
| 4 | **Edit** | [CleanerFormView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerFormView.svelte) | Menampilkan shortcut **"Ruangan Tugas Hari Ini"** (termasuk status `proposed`) + progres checklist per ruangan + tombol ajukan/tambah ruangan |
| 4 | **Edit** | [CleanerHistoryView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerHistoryView.svelte) | Menampilkan info penempatan pada laporan Cleaner serta tombol/opsi **Setujui Penempatan** langsung oleh Supervisor/Manajemen setelah melihat hasil laporan |
| 5 | **Edit** | [ShiftOpsView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/ShiftOpsView.svelte) & [RosterView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roster/RosterView.svelte) | Integrasi sub-tab **Penempatan Cleaner** (lazy-loaded via dynamic `import()`) dan pintasan dari tab `Roster Cleaner` |
| 5 | **Edit** | [BackupSection.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/admin/BackupSection.svelte) & [adminService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/adminService.js) | Menyertakan koleksi `cleaner_placements` pada fitur Backup & Restore |

---

## 8. Rencana Verifikasi & Pengujian

1. **Unit Testing (`npm test`)**:
   - Menjalankan Vitest untuk `cleanerPlacementService.test.js` dan seluruh test suite existing agar tidak ada regresi.
2. **Build Verification (`npm run build`)**:
   - Memastikan kompilasi Svelte 5 + Vite bersih tanpa warning runes (`state_referenced_locally`, dll.) dan lazy-loading `CleanerPlacementView.svelte` terpisah dari bundle awal.
3. **Skenario Uji Manual (Mobile 360px & Desktop)**:
   - Manajemen memberi tugas penempatan harian (hari ini & H+1) + menguji tombol **Salin Penempatan Kemarin**.
   - Cleaner mengajukan **Penempatan Saya Hari Ini** (multi-ruangan & tombol **Pakai Ruangan Terakhir**) → langsung mengisi & mengirim checklist kebersihan di ruangan tersebut meski status masih `proposed`.
   - Cleaner yang sudah `assigned` mengajukan **Tambahan Ruangan (Backup)** → status menjadi `proposed` → langsung checklist di ruangan tambahan.
   - Supervisor melihat hasil laporan di `CleanerHistoryView` → menyetujui laporan sekaligus menyetujui penempatan harian Cleaner (`approved`).
   - Verifikasi panel **Ruangan Belum Ter-cover**, mode tampilan Per Petugas vs Per Ruangan, dan salin Rekap WA.
