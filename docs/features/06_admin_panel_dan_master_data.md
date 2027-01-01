# Spesifikasi & Rencana Fitur 06: Admin Panel Lanjutan & Master Data

Dokumen ini mendokumentasikan spesifikasi teknis, struktur sub-modul, skema data, dan aturan keamanan untuk **Panel Admin (`adminView.js`)**, **Master Instalasi (`installationService.js`)**, serta **Pengaturan Sistem, Audit Log, dan Backup/Restore (`adminService.js`)**.

*(Catatan: Untuk sub-tab yang sudah memiliki dokumen spesifikasi tersendiri, lihat [04_registrasi_token_guest.md](./04_registrasi_token_guest.md) untuk **Token & Validasi**, [05_role_dan_tugas.md](./05_role_dan_tugas.md) untuk **Role & Uraian Tugas**, serta [plan_laporan_supervisor_v2.md](../plan_laporan_supervisor_v2.md) untuk **Instrumen Inspeksi**.)*

---

## 1. Tujuan & Ruang Lingkup

Panel Admin merupakan pusat kendali (*control plane*) aplikasi PJLP yang dikelompokkan menjadi **4 menu utama** (total **16 sub-tab** pada `ADMIN_SECTION_SUBTABS` di `adminView.js`):

| Menu Utama (`section`) | Sub-Tab (`id`) | Ringkasan Fungsi |
| :--- | :--- | :--- |
| **1. `admin_dashboard`** | `dashboard` | Ringkasan statistik sistem, pendaftar pending, status backup terakhir, dan pintasan cepat ke sub-tab admin |
| **2. `admin_rooms`** | `monitoring` | Monitoring harian status pelaporan shift, kegiatan PJLP, dan kepatuhan per unit |
| | `units` | Master Ruangan (`unit_configs`): Gedung/Lantai, Instalasi, Ploting SDM (`staffingPlot`), Zona Cleaner (`cleanerLocations`), dan ceklis unit |
| | `instruments` | Master Instrumen Penilaian Kualitas Pelayanan v2 (`instrumentAdminView.js`) |
| | `locations` | Master Hirarki **Gedung & Lantai** dinamis (`app_settings/location_config`) |
| | `installations` | Master Instalasi RS (`installations`), seeding default, dan aktivasi/nonaktif |
| **3. `admin_users`** | `users` | Manajemen pengguna aktif, multi-role, penugasan unit, dan undangan email (`user_invites`) |
| | `tokens` | Manajemen Token Registrasi Publik & Validasi Guest (`tokenManagementView.js`) |
| | `roles` | Manajemen Role & 9 Permission Granular + flag `isPjlpService` (`roleService.js`) |
| | `tasks` | Master Uraian Tugas per Role (`roleTaskAdminView.js`) |
| **4. `admin_data`** | `shifts` | Pengaturan Jam Jaga & Durasi Istirahat per Role (`app_settings/role_shift_schedules` + sync `shift_schedules`) |
| | `audit` | Log Audit Aktivitas Pengguna (`audit_logs`) dengan filter & batas tampilan |
| | `announcement` | Banner Pengumuman Global (`app_settings/announcement`: level `info` / `warning` / `danger`) |
| | `backup` | Ekspor Backup JSON/CSV, Restore JSON, dan Riwayat Backup/Restore lengkap dengan IP klien |
| | `institution` | Profil Institusi, Logo (kompresi Data URL), Penandatangan Cetak, dan Penunjukan **Koordinator PJLP + Delegasi** |
| | `holidays` | Master Hari Libur Nasional / Cuti Bersama / Instansi (`app_settings/holidays`) |

---

## 2. Aktor & Hak Akses (RBAC)

| Peran (`role`) | Akses Panel Admin | Baca Pengaturan Publik / Sistem (`app_settings`) | Tulis `audit_logs` | Baca `audit_logs` |
| :--- | :---: | :--- | :---: | :---: |
| **Admin** | Penuh (seluruh 4 menu & 16 sub-tab) | Baca & Tulis penuh | Ya | Ya |
| **Manajemen (Koordinator PJLP / Delegasi)** | Tidak via Panel Admin | Baca `app_settings` (identitas koordinator di `institution_profile` memberi hak khusus di `shift_briefings`, `shift_incidents`, `facility_issues`) | Ya | Tidak |
| **User Aktif Lain** (`karu`, `supervisor`, staf PJLP) | Tidak | Baca `app_settings`, `installations`, `unit_configs` (*read-only*) | Ya (hanya `actorUid == auth.uid`, *append-only*) | Tidak |
| **Publik / Guest** | Tidak | Hanya `get` pada `app_settings/institution_profile` (untuk menampilkan nama & logo instansi di halaman Login, Register, dan Guest) | Tidak | Tidak |

---

## 3. Alur Kerja & Fitur Utama

```mermaid
flowchart TD
    A["Admin Login → Menu Admin (4 Section)"] --> B["admin_rooms: Master Lokasi & Ruangan"]
    B --> B1["Atur Gedung & Lantai (location_config) + Instalasi (installations)"]
    B1 --> B2["Atur Master Ruangan (unit_configs): Ploting SDM & Zona Cleaner"]
    B2 --> B3["Monitoring Harian Kepatuhan Laporan"]

    A --> C["admin_users: SDM & Akses"]
    C --> C1["Kelola Users, Multi-Role, Unit & Email Invites (user_invites)"]
    C --> C2["Token & Validasi Guest / Role / Uraian Tugas"]

    A --> D["admin_data: Konfigurasi & Keamanan Sistem"]
    D --> D1["Jam Jaga per Role (role_shift_schedules) + Hari Libur (holidays)"]
    D --> D2["Profil Institusi, Logo & Koordinator PJLP (institution_profile)"]
    D --> D3["Pengumuman Global (announcement)"]
    D --> D4["Audit Log (audit_logs) & Backup/Restore JSON + Riwayat IP"]
```

### 3.1. Master Instalasi & Hirarki Lokasi (`installationService.js` + `adminService.js`)
- **Master Instalasi (`installations`)**: Menyimpan daftar instalasi rumah sakit (`installationId`, `name`, `code`, `headName`, `description`, `active`), mendukung `seedDefaultInstallationsToFirestore()` (hanya menambah yang belum ada tanpa menimpa data eksisting) dan toggle aktif/nonaktif.
- **Hirarki Gedung & Lantai (`app_settings/location_config`)**: Mengelola daftar Gedung (default `A`, `B`, `C`) dan Lantai (default `SB` + `1–16`) secara dinamis melalui `normalizeLocationConfig` & `setDynamicLocationConfig`. Seluruh dropdown ruangan di aplikasi otomatis dikelompokkan berdasarkan Gedung → Lantai (`renderGroupedUnitOptions`).

### 3.2. Profil Institusi, Branding & Koordinator PJLP (`app_settings/institution_profile`)
- **Branding Publik**: `appName`, `institutionName`, `unitSubtitle`, `logoUrl` (dikompresi otomatis di browser via `compressLogoImageToDataUrl`, maks. 256px, PNG transparan dengan fallback WebP/JPEG bila > 260 KB), `address`, `contact`, serta metadata penandatangan cetak (`signatoryTitle`, `signatoryName`, `signatoryNip`, `printFooterNote`).
- **Koordinator PJLP & Delegasi (`pjlpCoordinator`)**: Menunjuk user ber-role `manajemen` sebagai Koordinator PJLP utama (`uid`, `name`, `nip`, `title`) beserta opsional delegasi (`delegateUid`, `delegateName`). Identitas ini dibaca langsung oleh `isUserPjlpCoordinator()` di frontend dan fungsi `isPjlpCoordinator()` di `firestore.rules` untuk membuka kewenangan validasi handover shift v2, insiden, dan sarpras.

### 3.3. Jam Jaga per Role & Window Input Shift (`app_settings/role_shift_schedules`)
- Mendukung konfigurasi shift kustom per role (`code`, `label`, `start`, `end`, `breakMinutes`) lengkap dengan perhitungan durasi lintas tengah malam (`computeShiftDurations`: `grossHours`, `breakHours`, `effectiveHours`).
- Khusus untuk role `supervisor`, perubahan shift `P`/`S`/`M` otomatis disinkronkan ke dokumen legacy `app_settings/shift_schedules` agar `getShiftInputWindow` (dengan *grace period* `SHIFT_INPUT_GRACE_HOURS = 2` jam setelah shift berakhir) dan `getCurrentShiftForTime` tetap konsisten.

### 3.4. Hari Libur, Pengumuman & Audit Log
- **Hari Libur (`app_settings/holidays`)**: Daftar tanggal libur bertipe `nasional`, `cuti_bersama`, atau `instansi`, dilengkapi generator default hari libur tetap Indonesia (`getDefaultIndonesiaHolidays(year)`).
- **Pengumuman (`app_settings/announcement`)**: Banner global aktif/nonaktif dengan tingkat urgensi (`info`, `warning`, `danger`) yang tampil di header aplikasi.
- **Audit Log (`audit_logs`)**: Bersifat *append-only* (`allow update, delete: if false` di Firestore Rules), mencatat `action`, `target`, `detail`, `actorUid`, `actorName`, `actorRole`, `timestamp`, dan opsional `ipAddress`. Dilengkapi cache memori 1 menit (`AUDIT_CACHE_TTL_MS`).

### 3.5. Backup & Restore Sistem (`getExtraBackupCollections` & `restoreSystemBackup`)
- **Backup JSON**: Mengekspor master data (`roles`, `installations`, `units`), data operasional (`shift_reports`, `shift_rosters`, `role_tasks`, `daily_activity_plans`, `registration_tokens`, `cleaner_reports`, `facility_issues`, `shift_briefings`, `field_inspections`, `shift_incidents`, `inspection_instruments`), serta seluruh `app_settings`.
- **Riwayat Backup/Restore (`app_settings/backup_history`)**: Menyimpan hingga 200 entri riwayat terakhir lengkap dengan alamat IP klien (`getClientIpAddress` via `api.ipify.org`, timeout 2,5 detik) dalam 1 dokumen agar hemat *read* Firestore.

---

## 4. Skema Data Firestore & Aturan Keamanan

### 4.1. Koleksi `installations/{installationId}`
```json
{
  "installationId": "igd",
  "name": "Instalasi Gawat Darurat",
  "code": "IGD",
  "headName": "dr. ...",
  "description": "",
  "active": true,
  "updatedAt": "Timestamp"
}
```

### 4.2. Koleksi `app_settings/{docId}`
Dokumen konfigurasi yang dikelola:
- `app_settings/institution_profile`: Branding, logo Data URL, penandatangan cetak, dan `pjlpCoordinator`.
- `app_settings/location_config`: `{ buildings: [...], floors: [...] }`.
- `app_settings/shift_schedules`: Jadwal legacy `P`/`S`/`M` supervisor.
- `app_settings/role_shift_schedules`: `{ byRole: { supervisor: [...], cleaner: [...], ... } }`.
- `app_settings/announcement`: `{ active, message, level, updatedBy, updatedAt }`.
- `app_settings/holidays`: `{ items: [{ date, name, type }], updatedBy, updatedAt }`.
- `app_settings/backup_history`: `{ items: [{ id, type, format, target, detail, actorUid, actorName, actorRole, ipAddress, timestamp }] }`.

### 4.3. Koleksi `audit_logs/{logId}` & `user_invites/{email}`
- **`audit_logs/{logId}`**: `{ action, target, detail, actorUid, actorName, actorRole, ipAddress?, timestamp, createdAt }`.
- **`user_invites/{email}`**: `{ email, role, roles?, units, active, ... }` (untuk pra-pendaftaran user terverifikasi email Google/Auth).

### 4.4. Ringkasan Aturan Keamanan (`firestore.rules`)
- `installations/{installationId}` & `unit_configs/{unitId}`: `read` oleh `isActiveUser()`, `write` hanya `admin`.
- `app_settings/{docId}`: `get` untuk `docId == 'institution_profile'` (publik) atau `isActiveUser()`, `list` untuk `isActiveUser()`, `write` hanya `admin`.
- `audit_logs/{logId}`: `read` hanya `admin`, `create` oleh `isActiveUser()` dengan `actorUid == request.auth.uid`, `update` & `delete` selalu `false`.
- `user_invites/{email}`: `read` oleh pemilik email (`authEmailLower() == email`) atau `admin`, `write` hanya `admin`.

### 4.5. Strategi Caching & Fallback Lokal (`adminService.js`)
- `settingsCache` in-memory dengan TTL **5 menit** (`SETTINGS_CACHE_TTL_MS`) untuk `institution_profile`, `location_config`, `holidays`, dan `backup_history`, ditambah cache sinkron di `localStorage` untuk profil institusi agar branding tampil instan saat *load*.
- Fallback mode lokal menggunakan `localStorage` (`pjlp_local_installations_v1`, `pjlp_local_institution_profile_v1`, `pjlp_local_location_config_v1`, `pjlp_local_shift_schedules_v1`, `pjlp_local_role_shift_schedules_v1`, `pjlp_local_announcement_v1`, `pjlp_local_holidays_v1`, `pjlp_local_audit_logs_v1`, `pjlp_local_backup_history_v1`).

---

## 5. Pemetaan Kode

| Kategori | File | Peran |
| :--- | :--- | :--- |
| **View Utama** | [AdminView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/admin/AdminView.svelte) | Shell 4 section & 16 sub-tab Admin dengan *lazy-loading* (`import()`) |
| **Sub-View `admin/`** | `AdminDashboardSection`, `MonitoringSection`, `UnitsSection`, `LocationsSection`, `InstallationsSection`, `UsersSection`, `RolesSection`, `ShiftsSection`, `AuditSection`, `AnnouncementSection`, `BackupSection`, `InstitutionSection`, `HolidaysSection` | 13 komponen sub-tab modular Svelte 5 di `src/views/admin/` |
| **Sub-View Terpisah** | [TokenManagementView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/TokenManagementView.svelte), [RoleTaskAdminView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/RoleTaskAdminView.svelte), [InstrumentAdminView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/InstrumentAdminView.svelte) | 3 sub-tab Svelte 5 yang juga di-*lazy-load* langsung oleh `AdminView.svelte` |
| **Service** | [adminService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/adminService.js) | Pengaturan sistem (`app_settings`), Koordinator PJLP, shift window/durasi, audit log, riwayat IP, dan backup/restore |
| **Service** | [installationService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/installationService.js) | CRUD & seeding Master Instalasi (`installations`) |
| **Data** | [defaultUnits.js](file:///c:/xampp/htdocs/rspon/pjlp/src/data/defaultUnits.js) | Default Gedung/Lantai, Instalasi, 15+ Ruangan, Ploting SDM, dan helper `renderGroupedUnitOptions` |

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

- Panel Admin mayoritas diakses lewat PC/desktop, namun tetap dapat diakses via HP dengan beberapa catatan:
  - Sub-view yang sudah dipecah (`roleTaskAdminView.js`, `instrumentAdminView.js`) sudah memiliki pola card mobile + tabel desktop serta tab horizontal scrollable.
  - Di dalam `adminView.js`, bar sub-tab dan sebagian tabel/daftar (Users, Monitoring, Audit Log, Backup History) masih mengandalkan `overflow-x-auto` dan tombol berukuran kecil (`text-xs px-2.5 py-1`). Pemecahan per sub-tab pada rencana migrasi ([svelte-migration-plan.md](../migration/svelte-migration-plan.md)) menjadi momentum ideal untuk menyeragamkan kontrol sentuh mobile.

---

## 7. Catatan Teknis & Potensi Pengembangan

Hasil audit kode menemukan beberapa hal penting yang perlu ditindaklanjuti:
1. **~~Restore Koleksi Laporan Supervisor v2 Belum Tersedia di `restoreSystemBackup()`~~ *(Sudah Diperbaiki)***:
   - `restoreSystemBackup()` dan `getExtraBackupCollections()` (mode lokal) di [adminService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/adminService.js) kini telah mendukung backup dan restore penuh untuk `shift_briefings`, `field_inspections`, `shift_incidents`, dan `inspection_instruments`.
2. **~~Ketidaksesuaian Key `localStorage` pada Backup/Restore Mode Lokal~~ *(Sudah Diperbaiki)***:
   - Key lokal `pjlp_local_reg_tokens_v1` (termasuk field `token`) dan `pjlp_local_daily_plans_v1` di `adminService.js` telah diselaraskan dengan `registrationService.js` dan `activityService.js`.
3. **~~Modularisasi `adminView.js` (5.212 baris)~~ *(Sudah Diperbaiki)***:
   - `adminView.js` telah dipecah menjadi [AdminView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/admin/AdminView.svelte) + 13 komponen sub-tab *lazy-loaded* di `src/views/admin/` serta 3 sub-view Svelte 5 lainnya, sehingga seluruh 16 sub-tab terpisah dalam chunk masing-masing.
4. **Ketergantungan Layanan Eksternal IP (`api.ipify.org`)**:
   - `getClientIpAddress()` memanggil API publik `ipify.org` dengan timeout 2,5 detik dan fallback ke `window.location.hostname`. Di jaringan intranet RS yang membatasi akses internet luar, pemanggilan ini bisa selalu *timeout* 2,5 detik pada aksi backup pertama per sesi; dapat dipertimbangkan toggle atau pengurangan timeout.
