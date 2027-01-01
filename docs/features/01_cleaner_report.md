# Spesifikasi & Rencana Fitur 01: Laporan Kebersihan Cleaner & Kerusakan Fasilitas

Dokumen ini mendokumentasikan spesifikasi teknis, alur kerja, skema data, dan aturan keamanan untuk modul **Laporan Kebersihan Cleaner**, **Pelaporan Kerusakan Fasilitas (`facility_issues`)**, serta **Riwayat & Rekap Kinerja Cleaner**.

---

## 1. Tujuan & Ruang Lingkup

Modul ini digunakan oleh petugas **Cleaner** untuk mendokumentasikan pelaksanaan pembersihan per sub-ruangan (*location*) di tiap unit rumah sakit pada setiap shift, melaporkan kerusakan fisik/fasilitas yang ditemukan di lapangan, serta menyediakan alat verifikasi dan evaluasi kinerja bagi **Supervisor**, **Kepala Ruangan (Ka.Ru)**, **Manajemen**, dan **Admin**.

Ruang lingkup fitur:
1. **Checklist Kebersihan per Sub-Ruangan (`cleaner_reports`)**: Pencatatan status kebersihan parameter dasar & khusus per tipe area, foto bukti terkompresi, status stok alat/chemical, dan catatan *handover*.
2. **Laporan Kerusakan Fasilitas (`facility_issues`)**: Eskalasi langsung dari item checklist bermasalah atau input mandiri kerusakan sarpras (dengan deteksi duplikasi laporan aktif di lokasi yang sama) untuk ditindaklanjuti ke IPSRS/teknisi.
3. **Verifikasi & Kunci Laporan**: Approval (`approved` + `locked: true`) atau permintaan revisi (`revision` + catatan wajib) oleh Supervisor/Ka.Ru/Admin.
4. **Rekap & KPI Kinerja Cleaner**: Perhitungan skor kinerja otomatis (0–100), grafik perbandingan & tren harian (Chart.js), ekspor CSV UTF-8 BOM, dan salin ringkasan WhatsApp.
5. **Integrasi Lintas Modul**: Terhubung dengan `shift_rosters` (deteksi shift otomatis & kepatuhan roster), `unit_configs.cleanerLocations` (master zona/sub-ruangan), `files` (manajemen foto), `audit_logs`, dan Tahap 2 Inspeksi Lapangan Supervisor (`FieldInspectionView.svelte`).

---

## 2. Aktor & Hak Akses (RBAC)

| Peran (`role`) | Input Checklist & Lapor Kerusakan | Lihat Laporan & Kerusakan | Verifikasi (`approved`/`revision`) & Update Status Kerusakan | Hapus Laporan / Kerusakan | Akses Rekap Kinerja Tim |
| :--- | :---: | :--- | :---: | :---: | :---: |
| **Cleaner** | Ya (milik sendiri; bisa edit selama `verification.locked == false`) | Hanya milik sendiri (`isPersonalOnly: true`), + lihat `facility_issues` | Tidak (hanya bisa update `facility_issues` sendiri saat status `open` di Firestore Rules) | Hanya `cleaner_reports` milik sendiri berstatus `draft` | Hanya Kartu Kinerja Pribadi |
| **Supervisor** | Tidak via tab cleaner (bisa buat `facility_issues` via Inspeksi Lapangan) | Semua laporan & kerusakan (via tab **Laporan → Cleaner**) | Ya (verifikasi `cleaner_reports` & update tindak lanjut `facility_issues`) | Tidak | Ya |
| **Ka.Ru** | Tidak via tab cleaner | Semua laporan & kerusakan (via tab **Laporan → Cleaner**) | Ya | Tidak | Ya |
| **Manajemen** | Tidak | Baca semua (*read-only*, kecuali Koordinator PJLP dapat update `facility_issues`) | Hanya Koordinator PJLP untuk `facility_issues` | Tidak | Ya |
| **Admin** | Ya (dapat mengakses tab `cleaner_form` & `cleaner_history`) | Semua | Ya | Ya (permanen) | Ya |

**Navigasi di `src/main.js`:**
- Untuk `role === 'cleaner'`: tampil tab **Laporan Cleaner** (`cleaner_form`) dan **Kinerja Saya** (`cleaner_history` dengan `isPersonalOnly: true`).
- Untuk `supervisor`, `karu`, `manajemen`, `admin`: modul riwayat, verifikasi, kerusakan fasilitas, dan rekap kinerja diakses melalui sub-tab pada `historyView.js` (memanggil `renderCleanerHistoryView` dengan `isPersonalOnly: false`).

---

## 3. Alur Kerja & Fitur Utama

```mermaid
flowchart TD
    A["Cleaner Buka Tab Laporan Cleaner"] --> B["Auto-deteksi Shift dari Roster (shift_rosters)"]
    B --> C["Pilih Tanggal, Shift & Ruangan (unit_configs)"]
    C --> D["Muat Sub-Ruangan (cleanerLocations / Template Standar)"]
    D --> E["Isi Checklist per Sub-Ruangan (Baik / Bermasalah + Foto Maks 4)"]
    E -->|"Ada Kerusakan Fisik"| F["Eskalasi ke Form Kerusakan Fasilitas (facility_issues)"]
    F --> F1["Cek Peringatan Duplikasi Isu Aktif di Lokasi Sama"]
    F1 --> F2["Kirim Tiket Kerusakan (Kategori, Urgensi, Foto Maks 3)"]
    E --> G["Isi Status Alat/Chemical & Catatan Handover"]
    G --> H{"Aksi Simpan"}
    H -->|"Simpan Draft"| I["Status: draft (Bisa dilanjutkan)"]
    H -->|"Kirim Laporan"| J["Status: submitted (Menunggu Verifikasi)"]
    J --> K["Verifikasi oleh Supervisor / Ka.Ru / Admin"]
    K -->|"Setujui & Kunci"| L["Status: approved (locked = true)"]
    K -->|"Minta Revisi (Catatan Wajib)"| M["Status: revision (hadRevision = true)"]
    M -->|"Cleaner Perbaiki & Kirim Ulang"| E
    L & F2 --> N["Agregasi Otomatis ke Rekap Kinerja Cleaner & Grafik"]
```

### 3.1. Form Checklist Kebersihan (`cleanerFormView.js` — Mode `checklist`)
- **Identitas Tugas**:
  - Tanggal (default hari ini), Shift (diambil dari konfigurasi shift role `cleaner` dan auto-detect dari `shift_rosters` bila terjadwal), dan Ruangan/Unit (memprioritaskan unit yang ditugaskan ke user dengan tanda `★`, dikelompokkan per Gedung → Lantai via `renderGroupedUnitOptions`).
  - Jika Admin belum mengatur `cleanerLocations` di `unit_configs`, sistem otomatis memakai template standar (`buildTemplateCleanerLocations`) dan menampilkan banner informasi.
- **Parameter Checklist per Tipe Lokasi (`CLEANER_LOCATION_TYPES`)**:
  - **4 Parameter Inti** (*core*): Kondisi Lantai, Kondisi Dinding, Kondisi Langit-langit, Aroma / Bau.
  - **Parameter Tambahan per Tipe**:
    - `ruang_tindakan`: Permukaan/Kaca/Meja, Tempat Sampah Medis & Non-Medis.
    - `toilet`: Kloset/Urinoir & Wastafel, Stok Tisu & Sabun Cuci Tangan, Tempat Sampah Toilet.
    - `ruang_rawat`: Kaca/Jendela & Tirai, Tempat Sampah Medis & Non-Medis.
    - `koridor`: Kaca/Pintu & Kursi Tunggu, Tempat Sampah Umum.
    - `tps_limbah`: Bak Spoelhoek & Saluran Air, Pemilahan & Kebersihan Wadah Limbah.
    - `umum`: Hanya 4 parameter inti.
- **Percepatan Input**:
  - Tombol **"✓ Tandai Semua Lokasi Baik"** (mengisi semua parameter `pending` menjadi `ok`).
  - Tombol **"Semua Baik ✓"** per kartu sub-ruangan.
  - Filter pill berdasarkan **Zona (`zoneGroup`)** dan **Status** (`Semua`, `Belum Dicek`, `Ada Temuan`).
  - Jika item dipilih `⚠ Bermasalah`, muncul input keterangan singkat dan tombol eskalasi **"🔧 Buat Laporan Kerusakan Fasilitas →"** yang otomatis mengisi (*prefill*) form kerusakan fasilitas beserta `sourceReportId` dan foto lokasi terkait.
- **Foto Bukti**: Maksimal **4 foto per sub-ruangan**, otomatis dikompresi ke JPEG (`maxWidth: 960`, `quality: 0.72`) via `fileService.js`.
- **Alat, Chemical & Handover**: Pilihan cepat (`Cukup`, `Hampir Habis`, `Perlu Refill` + rincian kebutuhan bila tidak cukup) serta catatan handover (dengan pengingat *Zero Patient PII*).
- **Validasi Kirim**: Minimal 1 lokasi selesai dicek untuk `submitted`; jika belum 100% lokasi dicek, muncul dialog konfirmasi (`confirmDialog`).

### 3.2. Form Laporan Kerusakan Fasilitas (`cleanerFormView.js` — Mode `issue`)
- Pilihan Ruangan & Sub-Ruangan (atau `+ Lokasi Lainnya` untuk input manual).
- **Deteksi Duplikasi Aktif**: Secara otomatis memanggil `getActiveFacilityIssuesForLocation(unitId, locationId)` untuk menampilkan peringatan jika sudah ada tiket kerusakan berstatus belum `resolved` di lokasi tersebut.
- **Field**: Titik spesifik (opsional), Kategori (`Air & Sanitasi`, `Listrik & Lampu`, `Bangunan / Plafon / Lantai`, `Pintu / Jendela / Kunci`, `AC / Ventilasi`, `Lainnya`), Tingkat Urgensi (`Ringan`, `Sedang`, `Darurat`), Deskripsi wajib (maks. 600 karakter), dan maksimal **3 foto bukti**.
- **Alur Status Tindak Lanjut (`FACILITY_ISSUE_STATUSES`)**:
  `open` (Dilaporkan) → `forwarded` (Diteruskan ke IPSRS) → `in_progress` (Dalam Perbaikan) → `resolved` (Selesai Diperbaiki).

### 3.3. Riwayat, Verifikasi & Rekap Kinerja (`cleanerHistoryView.js`)
Terdiri dari 3 sub-tab (Cleaner hanya melihat sub-tab 1 & 2 + Kartu Kinerja Pribadi):
1. **Laporan Kebersihan**: Filter bulan/tahun/unit/status (`Semua`, `Menunggu Verifikasi`, `Disetujui`, `Perlu Revisi`, `Ada Temuan`), modal detail lengkap dengan foto bukti, tombol Edit (milik sendiri selama belum dikunci), Verifikasi (`Setujui & Kunci` / `Revisi`), Hapus (Admin), dan Unduh CSV.
2. **Kerusakan Fasilitas**: Filter `Aktif / Belum Selesai`, `Selesai`, `Semua`; modal lihat foto bukti; modal **Update Tindak Lanjut** (status, PIC/IPSRS, catatan); dan Unduh CSV.
3. **Rekap Kinerja Cleaner** *(Supervisor / Ka.Ru / Manajemen / Admin)*:
   - **Formula Skor Kinerja (0–100)** di `computeCleanerPerformanceRecap`:
     $$\text{Skor} = \text{round}(0.40 \times \text{Kelengkapan Zona} + 0.30 \times \text{Kepatuhan Roster} + 0.30 \times \text{Approval Mutu})$$
     - **Kelengkapan Zona (40%)**: Rata-rata `summary.completionPct` seluruh laporan petugas pada bulan tersebut.
     - **Kepatuhan Roster (30%)**: Persentase laporan terkirim (`submitted`/`approved`/`revision`) dibanding total jadwal shift pada `shift_rosters` role `cleaner` (maks. 100%; *fallback* 100% jika roster belum diisi dan sudah ada laporan terkirim).
     - **Approval Mutu (30%)**: Persentase laporan yang disetujui tanpa pernah direvisi (`firstPassApprovedCount / (approvedCount + revisionCount)`). Jika ada laporan terkirim namun belum ada yang diverifikasi, default sementara `85%`.
   - **Predikat (`getPerformanceGrade`)**:
     - `≥ 90`: **Sangat Baik**
     - `75 – 89`: **Baik**
     - `60 – 74`: **Cukup**
     - `< 60`: **Perlu Pembinaan**
   - **Visualisasi & Ekspor**: Grafik batang perbandingan skor (Top 10 Cleaner), grafik garis tren kelengkapan kebersihan harian (Chart.js), tabel peringkat petugas, ringkasan per ruangan, tombol **Salin Ringkasan WA**, dan **Unduh CSV Rekap Kinerja**.

---

## 4. Skema Data Firestore & Aturan Keamanan

### 4.1. Koleksi `cleaner_reports/{reportId}`
ID dokumen deterministik: `{unitId}__{YYYY-MM-DD}__{shiftCode}__{cleanerUid}`.

```json
{
  "reportId": "igd__2027-01-01__P__uid123",
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shiftCode": "P",
  "shiftLabel": "Pagi (P)",
  "unitId": "igd",
  "unitName": "IGD",
  "zoneGroup": "ALL",
  "cleaner": {
    "uid": "uid123",
    "name": "Nama Petugas",
    "nip": "19900101..."
  },
  "locations": [
    {
      "locationId": "igd-triase",
      "locationName": "Ruang Triase",
      "locationType": "ruang_tindakan",
      "zoneGroup": "Zona A",
      "checkedAt": "2027-01-01T08:00:00.000Z",
      "status": "clean | issue | pending",
      "checks": [
        { "id": "lantai", "label": "Kondisi Lantai", "status": "ok | issue | pending", "note": "" }
      ],
      "photoFileIds": ["fileId1"]
    }
  ],
  "supplies": {
    "status": "Cukup | Hampir Habis | Perlu Refill",
    "neededItems": ""
  },
  "handoverNote": "",
  "summary": {
    "totalLocations": 6,
    "checkedLocations": 6,
    "cleanLocations": 5,
    "issueLocations": 1,
    "totalChecks": 36,
    "okChecks": 35,
    "issueChecks": 1,
    "completionPct": 100
  },
  "status": "draft | submitted | approved | revision",
  "hadRevision": false,
  "verification": {
    "locked": false,
    "verifiedByUid": null,
    "verifiedByName": null,
    "verifiedByRole": null,
    "verifiedAt": null,
    "note": ""
  },
  "submittedAt": "ISOString | null",
  "createdAt": "ISOString",
  "updatedAt": "ISOString",
  "serverUpdatedAt": "Timestamp"
}
```

### 4.2. Koleksi `facility_issues/{issueId}`
ID dokumen auto-ID Firestore.

```json
{
  "issueId": "autoId",
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shiftCode": "P",
  "unitId": "igd",
  "unitName": "IGD",
  "locationId": "igd-triase",
  "locationName": "Ruang Triase",
  "spotDetail": "Wastafel sebelah kiri",
  "category": "Air & Sanitasi",
  "urgency": "Ringan | Sedang | Darurat",
  "description": "Keran wastafel bocor deras",
  "photoFileIds": ["fileId1"],
  "sourceReportId": "igd__2027-01-01__P__uid123",
  "reportedBy": { "uid": "uid123", "name": "Nama Petugas", "role": "cleaner" },
  "status": "open | forwarded | in_progress | resolved",
  "resolution": {
    "forwardedTo": "IPSRS",
    "updatedByUid": "uidSpv",
    "updatedByName": "Supervisor A",
    "note": "Sudah dibuatkan tiket IPSRS",
    "resolvedAt": "ISOString | null"
  },
  "createdAt": "ISOString",
  "updatedAt": "ISOString",
  "serverCreatedAt": "Timestamp",
  "serverUpdatedAt": "Timestamp"
}
```

### 4.3. Koleksi Pendukung & Fallback Lokal
- **`files/{fileId}`** & **Firebase Storage `files/{year}/{month}/{unitId}/{fileId}.{ext}`**: Menyimpan metadata dan file foto terkompresi (batas ukuran 5 MB, tipe `image/(jpeg|png|webp)`). Bila Firebase Storage gagal, `fileService.js` memiliki fallback kompresi ulang (`maxWidth: 800`, `quality: 0.62`, maks. 650 KB) ke `firestore_inline`.
- **Fallback Mode Lokal (tanpa Firebase)**: Menggunakan `localStorage` dengan key `pjlp_local_cleaner_reports_v1`, `pjlp_local_facility_issues_v1`, dan `pjlp_local_files_v1`.

### 4.4. Indeks Firestore (`firestore.indexes.json`)
- `cleaner_reports`: `(year ASC, month ASC, date DESC)` dan `(unitId ASC, year ASC, month ASC)`.
- `facility_issues`: `(year ASC, month ASC, createdAt DESC)` dan `(unitId ASC, status ASC)`.

### 4.5. Ringkasan Aturan Keamanan (`firestore.rules` & `storage.rules`)
- **`cleaner_reports`**:
  - `read`: Pemilik (`cleaner.uid == auth.uid`) atau `admin`, `manajemen`, `supervisor`, `karu`.
  - `create`: `admin`, atau `cleaner` dengan `cleaner.uid == auth.uid` dan `verification.locked == false`.
  - `update`: `admin`, `supervisor`, `karu`, atau `cleaner` pemilik selama `verification.locked == false` (baik sebelum maupun sesudah update).
  - `delete`: `admin`, atau `cleaner` pemilik selama `status == 'draft'`.
- **`facility_issues`**:
  - `read`: Pelapor atau `admin`, `manajemen`, `supervisor`, `karu`, `cleaner`.
  - `create`: `admin` atau user aktif dengan `reportedBy.uid == auth.uid`.
  - `update`: `admin`, `supervisor`, `karu`, `isPjlpCoordinator()`, atau pelapor saat `status == 'open'`.
  - `delete`: Hanya `admin`.

---

## 5. Pemetaan Kode

| Kategori | File | Peran |
| :--- | :--- | :--- |
| **View** | [CleanerFormView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerFormView.svelte) | UI input checklist per sub-ruangan & form pelaporan kerusakan fasilitas (Svelte 5) |
| **View** | [CleanerHistoryView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerHistoryView.svelte) | UI riwayat laporan, verifikasi, tindak lanjut kerusakan, kartu kinerja pribadi & rekap kinerja tim (Svelte 5, Chart.js, CSV, WA) |
| **Service** | [cleanerReportService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/cleanerReportService.js) | CRUD `cleaner_reports`, agregasi `summary`, verifikasi, dan engine perhitungan KPI `computeCleanerPerformanceRecap` |
| **Service** | [facilityIssueService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/facilityIssueService.js) | CRUD `facility_issues`, daftar status, query filter, dan cek isu aktif per lokasi |
| **Service** | [fileService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/fileService.js) | Kompresi gambar di browser, upload ke Storage/Firestore, cache URL in-memory |
| **Data** | [defaultUnits.js](file:///c:/xampp/htdocs/rspon/pjlp/src/data/defaultUnits.js) | Konstanta `DEFAULT_CLEANER_CHECK_ITEMS`, `CLEANER_LOCATION_TYPES`, `FACILITY_ISSUE_CATEGORIES`, `FACILITY_ISSUE_URGENCIES`, dan `buildTemplateCleanerLocations` |
| **Integrasi** | [App.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/App.svelte), [HistoryView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/HistoryView.svelte), [FieldInspectionView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/FieldInspectionView.svelte), [UnitsSection.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/admin/UnitsSection.svelte) | Routing tab cleaner, embed riwayat cleaner untuk supervisor/karu/manajemen, *spot-check* di Inspeksi Lapangan v2, serta backup/mapping zona di Admin |

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

Implementasi saat ini sudah menerapkan prinsip mobile-first:
- **Navigasi & Filter Horizontal**: Tab mode (`Checklist` / `Lapor Kerusakan`), filter zona, dan filter status menggunakan `flex-nowrap overflow-x-auto` + `whitespace-nowrap shrink-0`.
- **Accordion per Sub-Ruangan**: Hanya 1 lokasi yang dibuka secara default agar halaman tidak terlalu panjang di layar HP.
- **Target Sentuh Nyaman**: Tombol aksi status (`Baik/Bersih`, `Bermasalah`), tombol pilihan chemical/urgensi, dan tombol submit memakai `touch-manipulation`, `py-2.5`/`py-3`, serta `w-full sm:w-auto`.
- **Tampilan Daftar Responsif**: Daftar laporan kebersihan & peringkat kinerja memakai **card list vertikal di mobile (`md:hidden`)** dan **tabel di desktop (`hidden md:block`)**.
- **Dialog SweetAlert2**: Tombol konfirmasi verifikasi & update kerusakan menumpuk vertikal di mobile (`flex-col sm:flex-row`).

---

## 7. Catatan Teknis & Potensi Pengembangan

Hasil audit kode menunjukkan beberapa hal yang dapat disempurnakan pada iterasi berikutnya:
1. **~~Orphan File Cleanup & Penautan `entityId`~~ *(Sudah Diperbaiki)***:
   - [CleanerFormView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/CleanerFormView.svelte) memanggil `attachFilesToEntity()` setelah `saveCleanerReport` / `createFacilityIssue`, dan memanggil `deleteFileRecord(fileId)` saat foto dihapus dari draft.
2. **~~Dukungan Multi-Role pada Guard Tab (`main.js`)~~ *(Sudah Diperbaiki)***:
   - Guard tab `cleaner_form` dan `cleaner_history` di [router.svelte.js](file:///c:/xampp/htdocs/rspon/pjlp/src/lib/router.svelte.js) & [App.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/App.svelte) kini menggunakan `userHasAnyRole(user, ['cleaner'])`, sehingga user dengan peran ganda yang memiliki `cleaner` di array `roles` otomatis dapat mengakses tab cleaner.
3. **Skalabilitas Query Bulanan *(Sebagian Ditingkatkan)***:
   - `queryCleanerReports` kini memanfaatkan indeks komposit `(unitId, year, month)` ketika `unitId` spesifik dipilih. Untuk filter `uid` bulanan dan `facility_issues`, dapat ditambahkan indeks komposit tambahan bila volume data terus meningkat.
