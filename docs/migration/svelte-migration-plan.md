# Rencana Migrasi PJLP: Vanilla JS → Svelte 5

## Latar Belakang
Sumber kode saat ini:
- `src/main.js` (~800 baris) mengatur state global, tab/navigasi, auth, toast, dan memanggil `render*View()`.
- **18 view** yang dirender manual (template string + DOM), termasuk 4 modul Laporan Supervisor v2 (`shiftOpsView`, `fieldInspectionView`, `shiftHandoverView`, `instrumentAdminView`). Yang terbesar: `adminView.js` (~200 KB), `rosterView.js` (~96 KB), `formView.js` (~77 KB), `cleanerFormView.js` (~60 KB), dan `fieldInspectionView.js`.
- **16 service** Firebase + **4 utils** + unit test **Vitest** (`tests/`). Lapisan ini **tidak bergantung pada UI** dan dipakai ulang langsung tanpa diubah.

Strateginya **bertahap (strangler pattern)**: aplikasi tetap bisa jalan dan di-deploy di setiap fase, lalu view diganti satu per satu.

## User Review Required

> [!IMPORTANT]
> Migrasi memakai **Svelte 5 + Vite (SPA murni, tanpa SvelteKit)**. Hasilnya tetap file statis di `dist/`, jadi konfigurasi Firebase Hosting (`firebase.json`) tidak perlu diubah. SvelteKit tidak diperlukan karena aplikasi tidak butuh SSR.

> [!WARNING]
> `adminView.js` (200 KB) dan `rosterView.js` adalah risiko terbesar. Keduanya akan dipecah menjadi beberapa komponen per sub-tab dan dikerjakan paling akhir.

## Keputusan Arsitektur (Disepakati)
1. **Routing**: Menggunakan **Hash routing** (`#/roster`, `#/admin/users`) agar tombol *Back* di HP dan tautan langsung berfungsi normal.
2. **Bahasa**: Tetap **JavaScript + JSDoc** agar migrasi ringan dan cepat.
3. **Status Progres**:
   - ✅ **Fase 0 (Fondasi)**: Selesai (`svelte@^5`, `@sveltejs/vite-plugin-svelte@^5`, `vite.config.js`, `tailwind.config.js`, `src/lib/LegacyView.svelte`).
   - ✅ **Fase 1 (Shell aplikasi & state)**: Selesai (`src/stores/app.svelte.js`, `src/lib/router.svelte.js`, `src/components/{TabNav,AnnouncementBanner,Toast}.svelte`, `src/App.svelte`, `src/main.js`, `tests/router.test.js`).
   - ✅ **Fase 2 (Komponen UI bersama mobile-first)**: Selesai (`src/components/ui/{Button,InputField,QtyStepper,Badge,Tabs,ResponsiveList,EmptyState,Modal}.svelte`, `src/utils/dialog.js`).
   - ✅ **Fase 3 (Migrasi view sederhana — 7/18 view)**: Selesai (`LoginView.svelte`, `RegisterView.svelte`, `GuestWelcomeView.svelte`, `PreviewView.svelte`, `RoleTaskAdminView.svelte`, `InstrumentAdminView.svelte`, `ReportView.svelte`; seluruh 7 file `.js` lama dihapus).
   - ✅ **Fase 4 (Migrasi view menengah — 12/18 view)**: Selesai (`DailyPlanView.svelte`, `TokenManagementView.svelte`, `HistoryView.svelte`, `CleanerHistoryView.svelte`, `ShiftHandoverView.svelte`; seluruh 5 file `.js` lama dihapus).
   - ✅ **Fase 5 (Migrasi form kompleks & alur v2 — 16/18 view)**: Selesai (`CleanerFormView.svelte`, `FormView.svelte` + `src/lib/reportDefaults.js`, `ShiftOpsView.svelte`, `FieldInspectionView.svelte`; seluruh 4 file `.js` lama dihapus).
   - ✅ **Fase 6 (Migrasi view terbesar — 18/18 view selesai!)**:
     - ✅ **Fase 6A**: `src/views/roster/` (`RosterView`, `MyRosterSection`, `SupervisorDutyCard`, `RosterByDateSection`, `RosterBySdmSection`, `RosterWorkHoursSection`, `rosterHelpers.js`; `rosterView.js` dihapus).
     - ✅ **Fase 6B**: `src/views/admin/` (`AdminView` shell + 16 sub-tab *lazy-loaded*: `AdminDashboardSection`, `MonitoringSection`, `UnitsSection`, `LocationsSection`, `InstallationsSection`, `UsersSection`, `RolesSection`, `ShiftsSection`, `AuditSection`, `AnnouncementSection`, `BackupSection`, `InstitutionSection`, `HolidaysSection`, serta embed langsung `InstrumentAdminView`, `TokenManagementView`, `RoleTaskAdminView`; `adminView.js` dihapus).
   - ✅ **Fase 7 (Bersih-bersih & Audit Akhir)**: Selesai (`LegacyView.svelte` & `mountSvelte.js` dihapus, 0 peringatan compiler Svelte 5, optimasi `manualChunks` di `vite.config.js`, konvensi Svelte 5 ditambahkan di `AGENTS.md`). 🎉 **Migrasi 100% Selesai!**

---

## Proposed Changes

### Fase 0 — Fondasi (tanpa mengubah perilaku)
#### [MODIFY] [package.json](file:///c:/xampp/htdocs/rspon/PJLP/package.json)
- Tambah devDeps: `svelte@^5`, `@sveltejs/vite-plugin-svelte`.
#### [MODIFY] [vite.config.js](file:///c:/xampp/htdocs/rspon/PJLP/vite.config.js)
- Aktifkan plugin `svelte()`.
#### [MODIFY] [tailwind.config.js](file:///c:/xampp/htdocs/rspon/PJLP/tailwind.config.js)
- Tambah `./src/**/*.svelte` ke `content`.
#### [NEW] `src/lib/LegacyView.svelte`
- Pembungkus untuk menjalankan `render*View(container, ctx)` lama di dalam komponen Svelte, dengan pembersihan (cleanup) saat komponen dilepas. Dengan begitu view lama dan view baru bisa hidup berdampingan.

### Fase 1 — Shell aplikasi & state
#### [NEW] `src/stores/app.svelte.js`
- Pindahkan objek `state` dari `main.js` ke state reaktif Svelte 5 (`$state`): `currentUser`, `units`, `roles`, `shiftSchedules`, `announcement`, `institutionProfile`, dan seterusnya.
- Bungkus `subscribeAuth` sebagai sumber data user.
#### [NEW] `src/lib/router.svelte.js`
- Hash router kecil yang dibuat sendiri, termasuk proteksi halaman per peran memakai `canAccessAdminPanel`, `canViewReportRecap`, dan fungsi sejenis.
#### [NEW] `src/App.svelte`, `src/components/{TabNav,Toast,AnnouncementBanner}.svelte`
- Header, tab yang bisa di-scroll horizontal (sesuai AGENTS.md), dan toast.
#### [MODIFY] [main.js](file:///c:/xampp/htdocs/rspon/PJLP/src/main.js)
- Isinya disederhanakan menjadi `mount(App, { target: #app })`. Semua view masih memakai `LegacyView`.

✅ *Checkpoint: aplikasi berperilaku sama persis, tapi sudah berjalan di atas Svelte.*

### Fase 2 — Komponen UI bersama (mobile-first)
#### [NEW] `src/components/ui/`
- `Button`, `InputField`, `QtyStepper` (`inputmode="numeric"` + tombol −/+), `ResponsiveList` (card di mobile, tabel di desktop), `Modal`, `Tabs`, `Badge`, `EmptyState`.
#### [MODIFY] [dialog.js](file:///c:/xampp/htdocs/rspon/PJLP/src/utils/dialog.js)
- Tetap memakai SweetAlert2, dengan tombol bertumpuk vertikal di mobile.

### Fase 3 — Migrasi view sederhana
Urutan: `loginView` → `registerView` → `guestWelcomeView` → `previewView` → `reportView` → `roleTaskAdminView` → `instrumentAdminView`.
- Setiap view menjadi `src/views/<Name>.svelte`, lalu file `.js` lama dihapus setelah diverifikasi.

### Fase 4 — Migrasi view menengah
`historyView`, `cleanerHistoryView`, `dailyPlanView`, `tokenManagementView`, `shiftHandoverView`.
- Logika filter/agregasi dipindah ke fungsi murni di `src/lib/` (dipakai bersama `utils/kpi.js`).

### Fase 5 — Migrasi form kompleks & alur v2
`formView`, `cleanerFormView`, `shiftOpsView`, `fieldInspectionView`.
- Dipecah per section. Draft laporan disimpan di store, dengan opsi persist ke `localStorage`.
- Upload foto tetap lewat `fileService.js`.

### Fase 6 — Migrasi view terbesar & penyempurnaan Multi-Role/Mobile-First
- `rosterView` → `views/roster/` (Kalender, Grid Shift, Konfirmasi Kehadiran, Export), sekalian menambahkan dukungan **role roster dinamis (`isPjlpService`)**, pemilih role multi-role di My Roster, serta card list mobile untuk tabel `by-date`/`by-sdm`/`work-hours`.
- `adminView` → `views/admin/` dengan satu komponen per sub-tab: Dashboard, Monitoring, Units, Installations, Locations, Instruments, Users, Tokens, Roles, Tasks, Shifts, Audit, Announcement, Backup, Institution, Holidays.
- Setiap sub-tab di-*lazy load* (`import()`) supaya bundle awal di HP tetap kecil.
- Guard tab di shell Svelte memakai `userHasAnyRole` (termasuk untuk role `cleaner`).

### Fase 7 — Bersih-bersih
- Hapus `LegacyView.svelte` dan sisa helper DOM manual.
- Audit ukuran bundle, lalu perbarui `AGENTS.md` dengan konvensi komponen Svelte.

### Tidak berubah
`src/services/*`, `src/firebase.js`, `src/data/*`, `utils/format.js`, `utils/exporters.js`, `firestore.rules`, `storage.rules`, `firebase.json`.

---

## Verification Plan
### Automated
- `npm test` (**Vitest** — sudah terpasang di `tests/`) dan `npm run build` harus lolos di setiap fase.
### Manual (per fase)
- `npm run dev`, lalu uji di DevTools mode mobile **360px**: tidak ada scroll horizontal, target sentuh ≥ 44px.
- Uji alur per peran: Cleaner (buat laporan + riwayat), Supervisor (rekap), Admin (master data, users, roster), dan Guest/registrasi via token URL.
- Deploy ke **Firebase Hosting preview channel** (`firebase hosting:channel:deploy migrasi-svelte`) sebelum masuk produksi.

## Estimasi Kasar
| Fase | Perkiraan |
|---|---|
| 0–1 | 1–2 hari |
| 2–3 | 2–3 hari |
| 4–5 | 4–6 hari |
| 6 | 5–8 hari |
| 7 | 1 hari |
