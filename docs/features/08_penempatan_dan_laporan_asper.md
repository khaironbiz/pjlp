# Spesifikasi & Rencana Fitur 08: Penempatan Harian & Laporan Harian Asper

Dokumen ini mendokumentasikan modul **Penempatan Harian Asper (`asper_placements`)** dan **Laporan Harian Penempatan Asper (`asper_reports`)**. Pola penempatan mengikuti [07_penempatan_harian_cleaner.md](./07_penempatan_harian_cleaner.md).

> **Status Dokumen**: Terimplementasi & Terverifikasi (`npm test` 30/30 lulus, `npm run build` sukses, chunk lazy `AsperPlacementView`). Aturan `firestore.rules` perlu dideploy (`firebase deploy --only firestore:rules`).

---

## 1. Tujuan & Ruang Lingkup

1. **Penempatan**: Asper mengajukan sendiri ruangan tempat bertugas pada shift hari ini (1 atau lebih ruangan, termasuk backup). Manajemen/Admin juga dapat menugaskan Asper (H-0 maupun H+1).
2. **Laporan Harian Penempatan**: Setelah penempatan dibuat, Asper mengisi laporan harian berisi uraian tugas (`role_tasks/asper`) dengan Target & Realisasi, catatan koordinasi perawat, catatan handover/kendala, dan foto bukti (opsional, maks. 3).
3. **Tidak memblokir**: Laporan dapat diisi **sebelum** penempatan disetujui (`proposed`).
4. **Verifikasi**: Ka.Ru, Supervisor, Manajemen, dan Admin menyetujui/menolak penempatan dan menyetujui (`approved` + kunci) atau meminta revisi (`revision`, catatan wajib) atas laporan.

Relasi dengan Daily Plan ([03_daily_plan.md](./03_daily_plan.md)): Daily Plan Asper tetap menjadi target umum shift; laporan ini khusus terikat ke **penempatan ruangan**.

---

## 2. Aktor & Hak Akses (RBAC)

| Peran | Lihat | Ajukan penempatan | Tugaskan / Edit / Hapus | Setujui / Tolak penempatan | Isi laporan | Verifikasi laporan |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Asper** | Milik sendiri | Ya (hari ini) | Tidak (hanya batalkan pengajuan `proposed` sendiri) | Tidak | Ya (milik sendiri, selama belum terkunci) | Tidak |
| **Manajemen** | Semua | Tidak | Ya | Ya | Tidak | Ya |
| **Supervisor** | Semua | Tidak | Tidak | Ya | Tidak | Ya |
| **Ka.Ru** | Semua | Tidak | Tidak | Ya | Tidak | Ya |
| **Admin** | Semua | — | Ya | Ya | Ya | Ya |

---

## 3. Alur & Status

```mermaid
flowchart TD
    A["Asper buka tab Laporan Asper"] --> B{"Sudah ada penempatan?"}
    B -->|"Belum"| C["Ajukan Penempatan (multi-ruangan) → proposed"]
    B -->|"Ditugaskan Manajemen"| D["status: assigned (bisa tambah ruangan backup → proposed)"]
    C --> E["Isi Laporan Harian (tanpa menunggu persetujuan)"]
    D --> E
    E --> F{"Simpan"}
    F -->|"Draft"| G["status: draft"]
    F -->|"Kirim"| H["status: submitted"]
    H --> I["Ka.Ru / Supervisor / Manajemen / Admin tinjau di Operasional Shift → Penempatan Asper"]
    I -->|"Setujui & Kunci"| J["approved (locked)"]
    I -->|"Minta Revisi + catatan"| K["revision → Asper perbaiki & kirim ulang"]
    C --> L["Reviewer: Setujui / Tolak (alasan wajib) penempatan"]
```

- **Status penempatan**: `assigned`, `proposed`, `approved`, `rejected` (label sama dengan modul Cleaner; `source`: `management_assigned` | `asper_proposed`).
- **Status laporan**: `draft`, `submitted`, `approved`, `revision`.

---

## 4. UI (Mobile-First)

- **Asper** — tab baru **"Laporan Asper"** ([AsperReportView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/AsperReportView.svelte)): pemilih shift (auto-deteksi dari roster `asper`), kartu Penempatan Hari Ini, form laporan (checkbox tugas + `QtyStepper` Target/Realisasi, tombol "Pilih Semua Rutin" & "Samakan Realisasi = Target"), foto bukti, Simpan Draft / Kirim, dan riwayat bulan ini. Semua tombol aksi `w-full sm:w-auto`.
- **Manajemen/Supervisor/Ka.Ru/Admin** — sub-tab **"Penempatan Asper"** di Operasional Shift ([AsperPlacementView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/AsperPlacementView.svelte), lazy-loaded): kontrol tanggal (Hari Ini/Besok) & shift, 4 KPI, peringatan Asper terjadwal tanpa penempatan, kartu penempatan (1 kolom di HP, 2 kolom `lg:`), aksi Setujui/Tolak/Ubah & Setujui/Hapus, modal **Tinjau Laporan** (opsi "sekalian setujui penempatan"), dan **Salin Rekap WA**.
- Modal pemilih ruangan memakai ulang [CleanerPlacementPickerModal.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/components/CleanerPlacementPickerModal.svelte) (prop baru `staffLabel`).

---

## 5. Skema Data & Aturan Keamanan

### 5.1. `asper_placements/{YYYY-MM-DD}__{shiftCode}__{asperUid}`
Sama dengan `cleaner_placements`, dengan field `asper: { uid, name, nip }` (pengganti `cleaner`), `units[]` (`addedBy`: `management` | `asper`), `baseAssignedUnitIds`, `source`, `status`, `assignedBy`, `reviewedBy`, `reviewNote`, `year`, `month`.

### 5.2. `asper_reports/{YYYY-MM-DD}__{shiftCode}__{asperUid}`
```json
{
  "reportId": "2027-01-01__P__uidAsper1",
  "date": "2027-01-01", "year": 2027, "month": 1,
  "shiftCode": "P", "shiftLabel": "Pagi (P)",
  "asper": { "uid": "uidAsper1", "name": "Siti", "nip": "" },
  "placementId": "2027-01-01__P__uidAsper1",
  "placementStatus": "proposed",
  "unitIds": ["icu"], "units": [{ "unitId": "icu", "unitName": "ICU" }],
  "items": [{ "taskId": "asper-4", "title": "...", "unitLabel": "bed", "category": "Rutin", "checked": true, "plannedQty": 6, "actualQty": 6 }],
  "summary": { "totalTasks": 1, "totalPlannedQty": 6, "totalActualQty": 6, "achievementPct": 100 },
  "coordinationNote": "", "handoverNote": "", "photoFileIds": [],
  "status": "draft | submitted | approved | revision",
  "hadRevision": false,
  "verification": { "locked": false, "verifiedByUid": null, "verifiedByName": null, "verifiedByRole": null, "verifiedAt": null, "note": "" },
  "submittedAt": null, "createdAt": "ISO", "updatedAt": "ISO", "serverUpdatedAt": "Timestamp"
}
```
`achievementPct = min(200, round(Σ actualQty / Σ plannedQty × 100))` dihitung hanya untuk item `checked`.

### 5.3. `firestore.rules`
- `asper_placements`: pola sama dengan `cleaner_placements`; Asper hanya membuat `source == 'asper_proposed'` & `status == 'proposed'`; Supervisor/Ka.Ru hanya boleh mengubah field review; Manajemen/Admin penuh.
- `asper_reports`: Asper membuat/mengubah milik sendiri selama `verification.locked == false`; Manajemen/Supervisor/Ka.Ru hanya boleh mengubah `status`, `hadRevision`, `verification`, `updatedAt`; hapus hanya draft milik sendiri (atau Admin).
- Tidak ada indeks komposit baru: seluruh query memakai filter persamaan (`date`, `shiftCode`, `asper.uid`, `year`, `month`) dan diurutkan di sisi klien.
- Fallback lokal (tanpa Firebase): `pjlp_local_asper_placements_v1` dan `pjlp_local_asper_reports_v1`.
- Audit log: `PROPOSE_ASPER_PLACEMENT`, `ASSIGN_ASPER_PLACEMENT`, `APPROVE_ASPER_PLACEMENT`, `REJECT_ASPER_PLACEMENT`, `DELETE_ASPER_PLACEMENT`, `SAVE_ASPER_REPORT_DRAFT`, `SUBMIT_ASPER_REPORT`, `APPROVE_ASPER_REPORT`, `REVISION_ASPER_REPORT`.
- Backup & Restore Admin mencakup kedua koleksi.

---

## 6. Peta Kode

| Lapisan | File |
| :--- | :--- |
| Service | [asperPlacementService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/asperPlacementService.js), [asperReportService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/asperReportService.js) |
| View | `AsperReportView.svelte`, `AsperPlacementView.svelte` |
| Routing | `router.svelte.js` (tab `asper_report`), `App.svelte`, `ShiftOpsView.svelte` (stage `asper_placements`) |
| Backup | `adminService.js` (`getExtraBackupCollections`, restore) |
| Tes | [asperPlacement.test.js](file:///c:/xampp/htdocs/rspon/pjlp/tests/asperPlacement.test.js) |

## 7. Catatan & Pengembangan Lanjutan
- Rekap bulanan/tahunan per Gedung & Lantai untuk Asper, serta skor KPI Asper, belum termasuk (dapat meniru `CleanerBuildingRecapSection`).
- Belum ada pintasan di kartu `MyRosterSection`; akses via tab **Laporan Asper**.
- Menyalin penempatan kemarin belum tersedia untuk Asper.
