# Spesifikasi & Rencana Fitur 05: Manajemen Role (RBAC) & Master Uraian Tugas PJLP

Dokumen ini mendokumentasikan spesifikasi teknis, alur kerja, skema data, dan aturan keamanan untuk modul **Manajemen Role & Permission (`roles`)** serta **Master Uraian Tugas per Role (`role_tasks`)**.

*(Catatan: Untuk instrumen penilaian kualitas pelayanan supervisor v2 per role PJLP di koleksi `inspection_instruments`, spesifikasinya telah tercakup pada [plan_laporan_supervisor_v2.md](../plan_laporan_supervisor_v2.md) dan diimplementasikan di [instrumentAdminView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/instrumentAdminView.js).)*

---

## 1. Tujuan & Ruang Lingkup

Modul ini memungkinkan Admin mengatur struktur peran (*role*) aplikasi dan daftar kegiatan operasional standar per peran tanpa perlu mengubah kode:
1. **Manajemen Role Dinamis (`roles` di `adminView.js` + `roleService.js`)**:
   - Mengelola 10 role bawaan sistem (`admin`, `karu`, `manajemen`, `supervisor`, `cleaner`, `asper`, `pramu_saji`, `porter`, `keamanan`, `guest`) maupun menambah **role kustom baru** (contoh: `petugas_parkir`).
   - Mengatur **9 izin akses granular (`PERMISSION_DEFINITIONS`)** per role.
   - Menandai flag **`isPjlpService`** agar suatu role (bawaan maupun kustom) otomatis terintegrasi sebagai **Jenis SDM PJLP** di Ploting Ruangan (`unit_configs.staffingPlot`), Master Instrumen (`inspection_instruments`), Tahap 1 Briefing, Tahap 2 Inspeksi Lapangan, dan Rekap Kinerja.
2. **Master Uraian Tugas per Role (`role_tasks` di `roleTaskAdminView.js` + `activityService.js`)**:
   - Mengelola daftar kegiatan rutin dan tambahan untuk setiap role operasional (`ROSTER_ROLES` + role kustom aktif non-manajerial).
   - Menjadi sumber checklist otomatis bagi modul **Perencanaan & Realisasi Kegiatan Harian (`dailyPlanView.js`)** setelah petugas mengonfirmasi kehadiran di Roster.
   - Menyediakan fitur **Muat Contoh Uraian Tugas** (`SAMPLE_ROLE_TASKS`) untuk 6 role bawaan.

---

## 2. Aktor & Hak Akses (RBAC)

| Peran (`role`) | Baca Daftar `roles` & `role_tasks` | Tambah / Edit / Nonaktifkan Role | Hapus Role | Kelola Master Uraian Tugas (`role_tasks`) |
| :--- | :---: | :---: | :---: | :---: |
| **Admin** | Ya | Ya (role `admin` tidak bisa dinonaktifkan & izinnya selalu penuh) | Hanya role kustom (`system: false`); role bawaan tidak bisa dihapus | Ya (tambah, edit, aktif/nonaktif, hapus, seed contoh) |
| **Seluruh User Aktif Lain** (`karu`, `manajemen`, `supervisor`, `cleaner`, `asper`, `pramu_saji`, `porter`, `keamanan`) | Ya (*read-only* untuk resolusi label, izin UI, dan checklist Daily Plan) | Tidak | Tidak | Tidak |
| **Guest** | Tidak (diblokir `isActiveUser()` di Firestore Rules) | Tidak | Tidak | Tidak |

---

## 3. Alur Kerja & Fitur Utama

```mermaid
flowchart TD
    A["Admin Buka Menu Master Users → Role & Hak Akses"] --> B["Kelola Role Bawaan / Buat Role Kustom (roles/{roleId})"]
    B --> B1["Atur 9 Permission Granular (PERMISSION_DEFINITIONS)"]
    B --> B2["Tandai Flag 'isPjlpService' (Bila SDM PJLP Lapangan)"]
    B2 --> B3["Otomatis Muncul di Ploting Ruangan, Instrumen v2, Briefing & Inspeksi"]
    B --> C["Admin Buka Menu Master Users → Uraian Tugas (roleTaskAdminView.js)"]
    C --> D["Pilih Tab Role Operasional"]
    D --> E{"Daftar Masih Kosong?"}
    E -->|"Ya (Role Bawaan)"| E1["Klik 'Muat Contoh Uraian Tugas' (SAMPLE_ROLE_TASKS)"]
    E -->|"Input Manual"| E2["Tambah / Edit Item (Judul, Kategori Rutin/Tambahan, Satuan, Qty Default)"]
    E1 & E2 --> F["Simpan ke role_tasks/{roleId} + Catat ke audit_logs"]
    F --> G["Muncul Otomatis sebagai Checklist di Daily Activity Plan Petugas"]
```

### 3.1. Manajemen Role & Permission (`roleService.js` + `adminView.js`)
- **9 Definisi Izin (`PERMISSION_DEFINITIONS`)**:
  1. `allUnits`: Akses semua ruangan (lintas unit).
  2. `createReport`: Buat laporan shift.
  3. `editOwnReport`: Edit laporan sendiri sebelum dikunci.
  4. `editAnyReport`: Edit semua laporan pada unit aksesnya.
  5. `lockReport`: Setujui, kunci, atau buka kunci laporan.
  6. `deleteReport`: Hapus laporan permanen.
  7. `viewAllSupervisors`: Lihat riwayat & jam kerja semua supervisor.
  8. `manageRoster`: Kelola jadwal roster jaga.
  9. `accessAdminPanel`: Akses panel Admin.
- **Role Bawaan (`DEFAULT_ROLES`)**: 10 role dengan atribut `system: true` (dilindungi dari penghapusan). Role `admin` selalu `active: true`, `isPjlpService: false`, dan seluruh 9 izin bernilai `true`.
- **Role SDM PJLP Dinamis (`getDynamicPjlpServiceRoles`)**:
  - 5 role bawaan (`cleaner`, `keamanan`, `asper`, `porter`, `pramu_saji`) secara default memiliki `isPjlpService: true`.
  - Role kustom dengan `isPjlpService: true` otomatis mendapat warna badge deterministik (`getBadgeClassForRoleId` memakai hash ke 5 palet warna) dan tampil berurutan setelah 5 role bawaan.
- **Auto-Slug & Seeding**: Saat menambah role baru, `roleId` otomatis dibentuk dari nama role (huruf kecil + underscore), dan tersedia tombol **"Seed Role Default"** (`seedDefaultRolesToFirestore`) untuk menyinkronkan 10 role bawaan ke Firestore.
- **Pencatatan Audit**: `ADD_ROLE`, `EDIT_ROLE`, `ACTIVATE_ROLE`, `DEACTIVATE_ROLE`, `DELETE_ROLE`, `SEED_ROLES`.

### 3.2. Master Uraian Tugas per Role (`roleTaskAdminView.js` + `activityService.js`)
- **Pilihan Tab Role**: Menggabungkan 6 `ROSTER_ROLES` + seluruh role kustom aktif (kecuali `admin`, `manajemen`, `guest`, `karu`).
- **Form Tambah / Edit**:
  - `title`: Uraian tugas / kegiatan (wajib).
  - `category`: `Rutin` atau `Tambahan`.
  - `unitLabel`: Satuan kuantitas (mis. `pasien`, `kali`, `bed`, `area`, `set`, `unit`, `ruangan`, `sesi`; default `kali`).
  - `defaultQty`: Target kuantitas bawaan (`1–999`, `inputmode="numeric"`).
- **Aksi per Item**: Edit inline ke form atas, Aktifkan/Nonaktifkan (`active: true/false`), Hapus permanen (dengan `confirmDialog`), serta tombol **Muat Contoh Uraian Tugas** saat daftar masih kosong.
- **Caching**: `getRoleTasks(roleId)` menggunakan *in-memory cache* dengan TTL **5 menit** (`ROLE_TASKS_CACHE_TTL_MS`), yang langsung diperbarui saat `saveRoleTasks()` dipanggil.
- **Pencatatan Audit**: Setiap perubahan dicatat ke `audit_logs` dengan action `UPDATE_ROLE_TASKS`.

---

## 4. Skema Data Firestore & Aturan Keamanan

### 4.1. Koleksi `roles/{roleId}`
```json
{
  "roleId": "cleaner",
  "name": "Cleaner",
  "description": "Petugas kebersihan yang dijadwalkan pada modul Roster Cleaner.",
  "system": true,
  "active": true,
  "isPjlpService": true,
  "permissions": {
    "allUnits": false,
    "createReport": false,
    "editOwnReport": false,
    "editAnyReport": false,
    "lockReport": false,
    "deleteReport": false,
    "viewAllSupervisors": false,
    "manageRoster": false,
    "accessAdminPanel": false
  },
  "updatedAt": "Timestamp"
}
```

### 4.2. Koleksi `role_tasks/{roleId}`
```json
{
  "roleId": "asper",
  "tasks": [
    {
      "taskId": "asper-1",
      "title": "Membantu personal hygiene pasien (mandi, oral hygiene, ganti linen)",
      "unitLabel": "pasien",
      "category": "Rutin",
      "defaultQty": 5,
      "active": true,
      "order": 1
    }
  ],
  "updatedBy": "Administrator",
  "updatedAt": "2027-01-01T08:00:00.000Z",
  "serverUpdatedAt": "Timestamp"
}
```

- **Fallback Mode Lokal**: Disimpan di `localStorage` dengan key `pjlp_local_roles_v1` dan `pjlp_local_role_tasks_v1`.

### 4.3. Aturan Keamanan (`firestore.rules`)
```javascript
match /roles/{roleId} {
  allow read: if isActiveUser();
  allow write: if hasRole(['admin']);
}

match /role_tasks/{roleId} {
  allow read: if isActiveUser();
  allow write: if hasRole(['admin']);
}
```

---

## 5. Pemetaan Kode

| Kategori | File | Peran |
| :--- | :--- | :--- |
| **Service** | [roleService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/roleService.js) | `PERMISSION_DEFINITIONS`, `DEFAULT_ROLES`, `ROSTER_ROLES`, cache role in-memory, `getDynamicPjlpServiceRoles`, `roleHasPermission`, CRUD `roles` |
| **Service** | [activityService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/activityService.js) | `SAMPLE_ROLE_TASKS`, `normalizeRoleTaskItem`, cache & CRUD `role_tasks` (`getRoleTasks`, `saveRoleTasks`) |
| **View** | [RoleTaskAdminView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/RoleTaskAdminView.svelte) | UI manajemen Master Uraian Tugas per role (Svelte 5, termasuk reorder ↑/↓) |
| **View** | [adminView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/adminView.js) | Sub-tab manajemen `roles` (`renderRolesSection`), manajemen jam shift per role, dan backup/restore |
| **Integrasi** | [authService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/authService.js), [dailyPlanView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/dailyPlanView.js), [tokenManagementView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/tokenManagementView.js), [instrumentAdminView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/instrumentAdminView.js), [shiftOpsView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/shiftOpsView.js), [fieldInspectionView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/fieldInspectionView.js) | Evaluasi hak akses UI, checklist Daily Plan, pilihan role token, serta SDM PJLP dinamis pada v2 |

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

- **Master Uraian Tugas (`roleTaskAdminView.js`)** sudah patuh penuh terhadap standar mobile-first:
  - Tab role memakai `flex-nowrap sm:flex-wrap overflow-x-auto` + `whitespace-nowrap shrink-0 touch-manipulation`.
  - Daftar tugas memakai **card list vertikal di mobile (`md:hidden`)** dengan grid 3 tombol aksi (`Edit`, `Nonaktif`, `Hapus`) dan **tabel di desktop (`hidden md:block`)**.
  - Input Qty Default menggunakan `inputmode="numeric"` dan tombol submit `w-full py-2.5`.
- **Manajemen Role (`adminView.js`)**:
  - Checkbox `isPjlpService` sudah memakai `w-5 h-5` dan `touch-manipulation`, namun daftar role & tombol aksinya masih berupa row flex sederhana dengan `py-1` (dapat ditingkatkan ke `py-2` di mobile).

---

## 7. Catatan Teknis & Potensi Pengembangan

Hasil audit kode menunjukkan beberapa poin teknis yang perlu diperhatikan:
1. **Role yang Dikelola untuk `manajemen` (`managedRoles`) *(Sudah Diimplementasikan)***:
   - Dokumen `users/{uid}`, `user_invites/{email}`, dan entri `app_settings/users_directory` menyimpan field `managedRoles: string[]` khusus pengguna dengan role `manajemen` (contoh: `['asper', 'pramu_saji']`).
   - Bersifat **strict / fail-closed**: bila `managedRoles` kosong atau tidak berisi role target, akun `manajemen` tidak memiliki akses mengelola role tersebut dan UI menampilkan pesan agar Admin menambahkan role terkait.
   - Cakupan hak kelola mencakup **Roster (`shift_rosters`)**, **Penempatan Harian (`cleaner_placements`, `asper_placements`)**, serta **Verifikasi/Persetujuan Laporan (`cleaner_reports`, `asper_reports`)** dan ditegakkan di klien (`canManageRole(user, roleId)`) maupun di `firestore.rules`.
2. **Sinkronisasi Permission Dinamis vs `firestore.rules`**:
   - 9 permission di `roles/{roleId}` saat ini dievaluasi di sisi klien (`roleHasPermission`), sedangkan `firestore.rules` masih mengecek `roleId` secara statis (`hasRole(['admin', 'karu'])`, dsb.). Jika Admin memberikan izin `manageRoster` atau `lockReport` ke role kustom, aturan Firestore tetap akan menolaknya kecuali `firestore.rules` juga diselaraskan atau mengecek dokumen `roles`.
2. **Integrasi Role Kustom ke Modul Roster (`ROSTER_ROLES`)**:
   - Role kustom dengan `isPjlpService: true` sudah otomatis terintegrasi ke Ploting Ruangan, Briefing, dan Inspeksi v2, namun `ROSTER_ROLES` di [roleService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/roleService.js#L53-L60) masih statis (6 role bawaan), sehingga role kustom belum otomatis memiliki tab jadwal di `rosterView.js`.
3. **~~Inisialisasi `isPjlpService` pada `setCachedRoles()`~~ *(Sudah Diperbaiki)***:
   - `setCachedRoles()` di [roleService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/roleService.js) kini memanggil `normalizeRoleRecord(r)` saat menginisialisasi `DEFAULT_ROLES`, sehingga properti `isPjlpService` selalu konsisten.
4. **~~Pengurutan Ulang (*Reorder*) Uraian Tugas~~ *(Sudah Diperbaiki)***:
   - `RoleTaskAdminView.svelte` kini menyediakan tombol naik/turun (`↑` / `↓`) di tampilan mobile maupun desktop untuk mengubah urutan tampil uraian tugas.
