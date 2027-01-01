# Spesifikasi & Rencana Fitur 03: Rencana & Realisasi Kegiatan Harian (Daily Activity Plan)

Dokumen ini mendokumentasikan spesifikasi teknis, alur kerja, skema data, dan aturan keamanan untuk modul **Perencanaan & Realisasi Kegiatan Harian (`daily_activity_plans`)** bagi seluruh peran operasional PJLP.

---

## 1. Tujuan & Ruang Lingkup

Modul ini digunakan oleh petugas PJLP (`asper`, `cleaner`, `porter`, `pramu_saji`, `keamanan`, `supervisor`) untuk mencatat **target kegiatan awal shift** (Perencanaan) dan **capaian akhir shift** (Realisasi) berbasis master **Uraian Tugas (`role_tasks`)**, lalu diverifikasi oleh Supervisor, Kepala Ruangan (Ka.Ru), atau Admin.

Ruang lingkup fitur:
1. **Tahap 1 — Perencanaan Awal Shift**: Memilih kegiatan dari master `role_tasks` sesuai role, menentukan target kuantitas (`plannedQty`), dan mencatat catatan perencanaan.
2. **Tahap 2 — Realisasi & Laporan Akhir Shift**: Mengisi kuantitas realisasi (`actualQty`) per kegiatan, menghitung persentase capaian otomatis (`achievementPct`), mengisi detail khusus per role (`ROLE_EXTRA_FIELDS`), melampirkan foto bukti terkompresi, serta menyimpan sebagai draft (`draft_realization`) atau mengirim laporan (`submitted`).
3. **Riwayat Pribadi Terintegrasi**: Petugas dapat meninjau hingga 10 laporan kegiatan terakhirnya langsung dari kartu Daily Plan (termasuk status persetujuan & catatan revisi).
4. **Verifikasi & Monitoring Atasan**: Supervisor, Ka.Ru, dan Admin dapat meninjau laporan kegiatan PJLP bulanan di `historyView.js` lalu menyetujui (`approved`) atau meminta revisi (`revision`).
5. **Integrasi Lintas Modul**:
   - **Roster (`rosterView.js`)**: Kartu Daily Plan **hanya terbuka** setelah petugas mengonfirmasi **Hadir (`confirmed`)** pada shift hari ini.
   - **Master Uraian Tugas (`roleTaskAdminView.js`)**: Sumber daftar kegiatan (`role_tasks/{roleId}`) beserta kategori (`Rutin` / `Tambahan`), satuan (`unitLabel`), dan `defaultQty`.
   - **Laporan Supervisor (`formView.js`) & Admin (`adminView.js`)**: Monitoring ringkasan kegiatan harian dan backup/restore koleksi `daily_activity_plans`.

---

## 2. Aktor & Hak Akses (RBAC)

| Peran (`role`) | Isi Perencanaan & Realisasi | Lihat Laporan | Verifikasi (`approved` / `revision`) | Hapus Laporan |
| :--- | :---: | :--- | :---: | :---: |
| **Asper, Cleaner, Porter, Pramu Saji, Keamanan** | Ya (milik sendiri setelah konfirmasi hadir di Roster; terkunci di UI saat `approved`) | Hanya milik sendiri (`uid == auth.uid`) | Tidak | Milik sendiri (di Firestore Rules) |
| **Supervisor** | Ya (milik sendiri di Kartu Penugasan Roster Supervisor setelah konfirmasi hadir) | Semua laporan PJLP (di `historyView.js`) | Ya | Milik sendiri |
| **Ka.Ru** | Tidak via UI utama | Semua laporan PJLP | Ya | Tidak |
| **Manajemen** | Tidak | Semua laporan PJLP (*read-only*) | Tidak | Tidak |
| **Admin** | Ya | Semua laporan PJLP | Ya | Ya |

---

## 3. Alur Kerja & Fitur Utama

```mermaid
flowchart TD
    A["Petugas Buka Tab Roster / My Roster"] --> B["Konfirmasi Kehadiran Shift = Hadir"]
    B --> C["Kartu Daily Activity Plan Terbuka (dailyPlanView.js)"]
    C --> D["Muat Master Uraian Tugas dari role_tasks/{roleId}"]
    D --> E["Mode 1: Perencanaan Awal Shift"]
    E --> E1["Centang Kegiatan (Rutin/Tambahan) + Atur Target Qty (-/+)"]
    E1 --> E2["Simpan Perencanaan → Status: planned"]
    E2 --> F["Mode 2: Realisasi & Laporan Akhir Shift"]
    F --> F1["Isi Realisasi Qty (-/+ atau 'Samakan Realisasi = Target')"]
    F1 --> F2["Isi Detail Khusus Role (ROLE_EXTRA_FIELDS) & Foto Bukti"]
    F2 --> G{"Aksi Simpan"}
    G -->|"Simpan Draft"| H["Status: draft_realization"]
    G -->|"Kirim Laporan Akhir Shift"| I["Status: submitted"]
    I --> J["Verifikasi oleh Supervisor / Ka.Ru / Admin (historyView.js)"]
    J -->|"Setujui"| K["Status: approved (Terkunci di UI)"]
    J -->|"Minta Revisi + Catatan"| L["Status: revision"]
    L -->|"Petugas Perbaiki & Kirim Ulang"| F
```

### 3.1. Mode 1: Perencanaan (`activeMode === 'plan'`)
- Menampilkan seluruh item aktif dari `role_tasks/{roleId}` (jika kosong, menampilkan peringatan untuk meminta Admin mengisi menu *Master Users → Uraian Tugas*).
- **Aksi Cepat**: Tombol **"Pilih Semua Rutin"** (mencentang semua item berkategori `Rutin`) dan **"Bersihkan"**.
- **Kontrol Target Qty**: Input angka (`min="1"`, `max="999"`, `inputmode="numeric"`) dengan tombol stepper `−` / `+` (`.stepper-btn`) dan tampilan satuan (`pasien`, `bed`, `area`, `kali`, `set`, dll.).
- **Ringkasan Live**: Menampilkan jumlah kegiatan dipilih dan total target Qty secara real-time saat checkbox/angka berubah.
- **Status Tersimpan**: Menyimpan dengan status `planned` (atau mempertahankan `draft_realization` jika sebelumnya sudah masuk tahap draft realisasi).

### 3.2. Mode 2: Realisasi & Laporan Akhir Shift (`activeMode === 'realization'`)
- Hanya dapat diisi jika petugas sudah menyimpan **Perencanaan** terlebih dahulu; jika belum, menampilkan tombol pengarah *"← Isi Perencanaan Dulu"*.
- **Perhitungan Capaian (`computePlanMetrics`)**:
  $$\text{achievementPct} = \min\left(200,\; \text{round}\left(\frac{\sum \text{actualQty}}{\sum \text{plannedQty}} \times 100\right)\right)$$
- **Aksi Cepat**: Tombol **"✓ Samakan Realisasi = Target"** untuk mengisi semua `actualQty = plannedQty` dalam satu ketukan.
- **Detail Khusus per Role (`ROLE_EXTRA_FIELDS`)**:
  - `cleaner`: Area/Ruangan Dibersihkan (`text`), Status Alat & Chemical (`select`: Cukup / Hampir Habis / Perlu Refill).
  - `asper`: Ruangan/Unit Tugas (`text`), Catatan Koordinasi Perawat (`text`).
  - `pramu_saji`: Sesi Distribusi Makanan (`select`), Catatan Ketepatan Diet / Komplain (`text`).
  - `porter`: Fokus Layanan Pengantaran (`select`), Kendala Jalur / Lift / Respon (`text`).
  - `keamanan`: Pos / Area Jaga (`text`), Log Insiden / Temuan Keamanan (`text`).
  - `supervisor`: Area Supervisi (`text`), Catatan Evaluasi Shift (`text`).
- **Foto Bukti**: Opsional 1 foto (`accept="image/*" capture="environment"`), diunggah melalui `fileService.js` (dikompresi ke JPEG di Firebase Storage + metadata di koleksi `files`, menyimpan `photoFileId` dan menautkan `entityId` via `attachFilesToEntity`). Data lama yang memakai `photoBase64` tetap didukung secara *backward-compatible*.
- **Multi-Shift**: Jika petugas mengonfirmasi hadir pada ≥2 shift di hari yang sama, tersedia dropdown `#plan-shift-selector` untuk berpindah antar shift secara independen.
- **Pencatatan Audit**: Setiap simpan/kirim/verifikasi dicatat ke `audit_logs` (`SAVE_DAILY_ACTIVITY_PLAN`, `SAVE_DAILY_ACTIVITY_DRAFT`, `SUBMIT_DAILY_ACTIVITY_REPORT`, `APPROVE_DAILY_ACTIVITY`, `REVISION_DAILY_ACTIVITY`).

---

## 4. Skema Data Firestore & Aturan Keamanan

### 4.1. Koleksi `daily_activity_plans/{planId}`
ID dokumen deterministik (`getDailyPlanDocId`): `{roleId}__{YYYY-MM-DD}__{shiftCode}__{uid}`.

```json
{
  "planId": "asper__2027-01-01__P__uid123",
  "date": "2027-01-01",
  "roleId": "asper",
  "shiftCode": "P",
  "shiftLabel": "Pagi",
  "shiftStart": "07:00",
  "shiftEnd": "14:00",
  "uid": "uid123",
  "userName": "Nama Petugas",
  "items": [
    {
      "taskId": "asper-1",
      "title": "Membantu personal hygiene pasien",
      "unitLabel": "pasien",
      "category": "Rutin",
      "plannedQty": 5,
      "actualQty": 5,
      "checked": true
    }
  ],
  "totalTasks": 1,
  "totalQty": 5,
  "totalPlannedQty": 5,
  "totalActualQty": 5,
  "achievementPct": 100,
  "note": "Fokus bed 1-6",
  "realizationNote": "Semua target tercapai",
  "roleExtras": {
    "workUnit": "Rawat Inap Lt.4",
    "nurseCoordination": "Lancar"
  },
  "photoFileId": "fileId123",
  "photoBase64": "",
  "photoName": "bukti.jpg",
  "status": "planned | draft_realization | submitted | approved | revision",
  "submittedAt": "ISOString",
  "verifiedByUid": "uidSpv",
  "verifiedByName": "Ns. Budi",
  "verifiedByRole": "supervisor",
  "verifiedAt": "ISOString",
  "verificationNote": "",
  "updatedAt": "ISOString",
  "serverUpdatedAt": "Timestamp"
}
```

- **Fallback Mode Lokal**: Disimpan di `localStorage` dengan key `pjlp_local_daily_plans_v1`.
- **Query Firestore**:
  - Per user per tanggal: `where('date', '==', date), where('roleId', '==', cleanRole), where('uid', '==', uid)`.
  - Bulanan (`queryDailyActivityPlans`): range query `where('date', '>=', startISO), where('date', '<=', endISO)` lalu filter `roleId`/`uid`/`status` di klien.
  - Riwayat pribadi (`getUserRecentActivityPlans`): `where('uid', '==', uid)` lalu sort descending di klien (ambil maksimal 10–15 item terbaru).

### 4.2. Aturan Keamanan (`firestore.rules`)
```javascript
match /daily_activity_plans/{planId} {
  allow read: if (isActiveUser() && resource.data.uid == request.auth.uid)
    || hasRole(['admin', 'karu', 'manajemen', 'supervisor']);
  allow create: if hasRole(['admin'])
    || (isActiveUser()
        && request.resource.data.uid == request.auth.uid
        && request.resource.data.status in ['planned', 'draft_realization', 'submitted']);
  allow update: if hasRole(['admin', 'karu', 'supervisor'])
    || (isActiveUser()
        && resource.data.uid == request.auth.uid
        && resource.data.status != 'approved'
        && request.resource.data.uid == resource.data.uid
        && request.resource.data.status in ['planned', 'draft_realization', 'submitted']);
  allow delete: if hasRole(['admin'])
    || (isActiveUser()
        && resource.data.uid == request.auth.uid
        && resource.data.status != 'approved');
}
```

---

## 5. Pemetaan Kode

| Kategori | File | Peran |
| :--- | :--- | :--- |
| **View** | [DailyPlanView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/DailyPlanView.svelte) | Komponen kartu Daily Plan Svelte 5 memakai `QtyStepper.svelte` & `fileService.js` (Mode Perencanaan, Mode Realisasi, Foto Bukti, dan Riwayat Saya) |
| **Service** | [activityService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/activityService.js) | CRUD `daily_activity_plans` & `role_tasks`, `ROLE_EXTRA_FIELDS`, `SAMPLE_ROLE_TASKS`, `compressEvidencePhoto`, `computePlanMetrics`, `verifyDailyActivityPlan` |
| **Integrasi** | [rosterView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/rosterView.js) | Menampilkan kartu Daily Plan untuk staf lapangan & supervisor setelah konfirmasi hadir |
| **Integrasi** | [HistoryView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/HistoryView.svelte) | Daftar monitoring & verifikasi (`approved` / `revision`) laporan kegiatan PJLP bulanan (Svelte 5) |
| **Integrasi** | [roleTaskAdminView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/roleTaskAdminView.js), [formView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/formView.js), [adminView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/adminView.js), [adminService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/adminService.js) | Pengelolaan master `role_tasks`, referensi metrik kegiatan, serta backup/restore |

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

Modul ini sudah mengikuti standar mobile-first secara konsisten:
- **Input Qty Ramah Ibu Jari**: Menggunakan `inputmode="numeric"`, ukuran teks `text-base sm:text-sm` (mencegah auto-zoom iOS Safari), dan tombol stepper `−` / `+` (`.stepper-btn`) baik di Mode Perencanaan maupun Realisasi.
- **Target Sentuh Nyaman**: Checkbox `w-5 h-5`, tombol mode & aksi `touch-manipulation`, `py-2.5`/`py-3`, dan tombol submit `w-full sm:w-auto`.
- **Tab Mode Horizontal**: Bar switcher `1. Perencanaan` / `2. Realisasi` / `Riwayat Laporan Saya` memakai `flex-nowrap overflow-x-auto` dengan `whitespace-nowrap shrink-0`.
- **Kamera Langsung di HP**: Input foto memakai atribut `accept="image/*" capture="environment"`.

---

## 7. Catatan Teknis & Potensi Pengembangan

Hasil audit kode menemukan beberapa hal yang dapat diperbaiki pada iterasi berikutnya:
1. **~~Migrasi Foto Bukti dari Base64 Inline ke `fileService.js`~~ *(Sudah Diperbaiki)***:
   - Upload foto baru di `dailyPlanView.js` kini menggunakan `fileService.js` (`photoFileId` + `attachFilesToEntity` + `deleteFileRecord`), sementara tampilan di `dailyPlanView.js` dan `historyView.js` tetap *backward-compatible* dengan `photoBase64` lama.
2. **~~Ketidaksesuaian Key `localStorage` pada Restore (`adminService.js`)~~ *(Sudah Diperbaiki)***:
   - Key restore lokal di `adminService.js` kini telah disamakan menjadi `pjlp_local_daily_plans_v1` sesuai `activityService.js`.
3. **~~Ketidaksesuaian Signature Callback `onPlanSaved`~~ *(Sudah Diperbaiki)***:
   - Callback `onPlanSaved` di `rosterView.js` telah diselaraskan menjadi `(savedPlan)` mengikuti pemanggilan dari `dailyPlanView.js`.
4. **~~Penguncian Status `approved` di Level `firestore.rules`~~ *(Sudah Diperbaiki)***:
   - `firestore.rules` kini memblokir pemilik untuk mengubah atau menghapus dokumen `daily_activity_plans` yang sudah `approved` serta membatasi status yang dapat ditulis pemilik hanya pada `['planned', 'draft_realization', 'submitted']`.
