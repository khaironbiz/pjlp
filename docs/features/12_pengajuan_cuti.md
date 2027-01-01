# Spesifikasi Fitur 12: Pengajuan & Manajemen Cuti

> Status: **TERIMPLEMENTASI** — Service, unit test Vitest, aturan Firestore/Storage & index komposit, Master Cuti Admin, serta UI Svelte 5 Mobile-First telah aktif. Melengkapi [02_roster_jadwal_shift.md](./02_roster_jadwal_shift.md) dan [06_admin_panel_dan_master_data.md](./06_admin_panel_dan_master_data.md).

## 1. Jenis Cuti & Batas Default (`app_settings/leave_config`)

| Kode | Jenis Cuti | Batas Default | Aturan Khusus |
| :---: | :--- | :--- | :--- |
| `CT` | **Cuti Tahunan** | Maks. **12 hari / tahun** | Kuota tahunan kalender; tidak boleh lintas tahun dalam 1 pengajuan |
| `CS` | **Cuti Sakit** | Maks. **2 hari** (non-rawat) | Jika **dirawat inap**, wajib unggah **bukti dirawat** (JPG/PNG/WebP/PDF, maks. 5 MB), batas menjadi **2 bulan kalender** |
| `CM` | **Cuti Melahirkan** | Maks. **3 bulan kalender** | Inklusif (contoh: 10 Januari s.d. 10 April) |
| `CAP` | **Cuti Alasan Penting** | Maks. **5 hari** | Per pengajuan |

Seluruh batasan dan status aktif dapat diubah sewaktu-waktu oleh Admin pada menu **Admin → Data & Konfigurasi → Master Cuti** (`LeaveMasterSection.svelte`).

## 2. Perhitungan Durasi: Pegawai Shift vs Non-Shift

- Kategori kerja pegawai disimpan pada field `users/{uid}.isShiftWorker` (diatur Admin di menu **Users**, default `true` / Shift).
- **Pegawai Shift**: satuan hari dihitung penuh sebagai **hari kalender** (termasuk Sabtu, Minggu, dan tanggal merah).
- **Pegawai Non-Shift**: **Sabtu, Minggu, dan tanggal merah** (dari Master Hari Libur `app_settings/holidays`) otomatis **tidak dihitung** dalam durasi cuti.
- **Satuan Bulan** (`CM` 3 bulan & `CS` dirawat 2 bulan): dihitung berdasarkan **bulan kalender inklusif** (`addMonthsISO`).

## 3. Alur Persetujuan & Penempatan Pegawai

- Pengajuan mandiri **mewajibkan pegawai sudah memiliki ruangan penempatan (`units`)**.
- **Admin**: menyetujui/menolak seluruh role & dapat **input langsung daftar pegawai cuti** (status langsung `approved` tanpa antrean approval).
- **Manajemen Role**: menyetujui/menolak sesuai `managedRoles` (`canManageRole`).
- **Kepala Ruangan (Ka.Ru)**: menyetujui/menolak cuti pegawai yang memiliki ruangan penempatan (`units`) beririsan dengan ruangan kelolaan Ka.Ru.

## 4. Integrasi Jadwal Dinas (`shift_rosters`)

- Saat cuti disetujui atau diinput langsung oleh Admin, slot shift pegawai **tetap dipertahankan** dan sistem menulis metadata `leaves.{uid}` pada dokumen `shift_rosters/{docId}` untuk setiap tanggal dalam rentang cuti.
- Badge keterangan cuti (`CT`, `CS`, `CM`, `CAP`) ditampilkan pada:
  - `RosterByDateSection.svelte` (daftar harian & tabel bulanan)
  - `RosterMatrixSection.svelte` (matriks 10 hari mobile & desktop)
- Saat cuti yang sudah disetujui dibatalkan/dihapus oleh Admin, entri `leaves.{uid}` otomatis dihapus dari `shift_rosters`.

## 5. Skema Data & Keamanan

- **Koleksi `leave_requests/{id}`**: `uid`, `employeeName`, `roleId`, `units`, `isShiftWorker`, `year`, `leaveType`, `leaveLabel`, `shortLabel`, `startDate`, `endDate`, `durationDays`, `calendarDays`, `excludedWeekendDays`, `excludedHolidayDays`, `isHospitalized`, `proofFile`, `reason`, `source` (`self | admin_direct`), `status` (`pending | approved | rejected | cancelled`), `decision`.
- **Storage `/leave_docs/{uid}/{fileName}`**: bukti dirawat/surat dokter (maks. 5 MB, JPG/PNG/WebP/PDF).
- **Index komposit (`firestore.indexes.json`)**: `(uid, year, status)`, `(roleId, status, createdAt)`, `(status, startDate)`.
- **Audit Log**: `SAVE_LEAVE_CONFIG`, `CREATE_LEAVE_REQUEST`, `APPROVE_LEAVE_REQUEST`, `REJECT_LEAVE_REQUEST`, `CANCEL_LEAVE_REQUEST`, `ADMIN_CREATE_LEAVE`, `DELETE_LEAVE_REQUEST`.

## 6. Pemetaan Kode

- Service & Test: [leaveService.js](../../src/services/leaveService.js), [leaveService.test.js](../../src/services/__tests__/leaveService.test.js)
- Master Cuti Admin: [LeaveMasterSection.svelte](../../src/views/admin/LeaveMasterSection.svelte), [AdminView.svelte](../../src/views/admin/AdminView.svelte)
- Kategori Shift/Non-Shift User: [authService.js](../../src/services/authService.js), [UsersSection.svelte](../../src/views/admin/UsersSection.svelte)
- UI Pengajuan/Persetujuan/Input Admin & Badge Roster: [LeaveSection.svelte](../../src/views/roster/LeaveSection.svelte), [RosterView.svelte](../../src/views/roster/RosterView.svelte), [MyRosterSection.svelte](../../src/views/roster/MyRosterSection.svelte), [RosterByDateSection.svelte](../../src/views/roster/RosterByDateSection.svelte), [RosterMatrixSection.svelte](../../src/views/roster/RosterMatrixSection.svelte)
