# Rencana Migrasi PJLP: Vanilla JS → Svelte 5

## Latar Belakang
Sumber kode saat ini (~1,1 MB JS):
- `src/main.js` (~800 baris) mengatur state global, tab/navigasi, auth, toast, dan memanggil `render*View()`.
- **14 view** yang dirender manual (template string + DOM). Yang terbesar: `adminView.js` (200 KB), `rosterView.js` (96 KB), `formView.js` (77 KB), `cleanerFormView.js` (60 KB).
- **12 service** Firebase + **4 utils**. Bagian ini **tidak bergantung pada UI** dan bisa dipakai ulang tanpa diubah.

Strateginya **bertahap (strangler pattern)**: aplikasi tetap bisa jalan dan di-deploy di setiap fase, lalu view diganti satu per satu.

## User Review Required

> [!IMPORTANT]
> Migrasi memakai **Svelte 5 + Vite (SPA murni, tanpa SvelteKit)**. Hasilnya tetap file statis di `dist/`, jadi konfigurasi Firebase Hosting (`firebase.json`) tidak perlu diubah. SvelteKit tidak diperlukan karena aplikasi tidak butuh SSR.

> [!WARNING]
> `adminView.js` (200 KB) dan `rosterView.js` adalah risiko terbesar. Keduanya akan dipecah menjadi beberapa komponen per sub-tab dan dikerjakan paling akhir.

## Open Questions
1. **Routing**: pakai URL hash (`#/roster`, `#/admin/users`) supaya tombol back di HP dan link langsung bisa dipakai? Atau tetap berbasis tab internal seperti sekarang? *(Rekomendasi: hash routing.)*
2. **TypeScript**: mau sekalian diadopsi? *(Rekomendasi: belum. Tetap JS + JSDoc supaya migrasi lebih ringan.)*
3. **Urutan prioritas view**: apakah ada view yang paling sering dikeluhkan dan ingin dikerjakan lebih dulu?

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
Urutan: `loginView` → `registerView` → `guestWelcomeView` → `previewView` → `reportView` → `roleTaskAdminView`.
- Setiap view menjadi `src/views/<Name>.svelte`, lalu file `.js` lama dihapus setelah diverifikasi.

### Fase 4 — Migrasi view menengah
`historyView`, `cleanerHistoryView`, `dailyPlanView`, `tokenManagementView`.
- Logika filter/agregasi dipindah ke fungsi murni di `src/lib/` (dipakai bersama `utils/kpi.js`).

### Fase 5 — Migrasi form kompleks
`formView`, `cleanerFormView`.
- Dipecah per section. Draft laporan disimpan di store, dengan opsi persist ke `localStorage`.
- Upload foto tetap lewat `fileService.js`.

### Fase 6 — Migrasi view terbesar
- `rosterView` → `views/roster/` (Kalender, Grid Shift, Konfirmasi Kehadiran, Export).
- `adminView` → `views/admin/` dengan satu komponen per sub-tab: Dashboard, Monitoring, Units, Installations, Users, Tokens, Roles, Tasks, Shifts, Audit, Announcement, Backup, Institution, Holidays.
- Setiap sub-tab di-*lazy load* (`import()`) supaya bundle awal di HP tetap kecil.

### Fase 7 — Bersih-bersih
- Hapus `LegacyView.svelte` dan sisa helper DOM manual.
- Audit ukuran bundle, lalu perbarui `AGENTS.md` dengan konvensi komponen Svelte.

### Tidak berubah
`src/services/*`, `src/firebase.js`, `src/data/*`, `utils/format.js`, `utils/exporters.js`, `firestore.rules`, `storage.rules`, `firebase.json`.

---

## Verification Plan
### Automated
- `npm run build` harus lolos di setiap fase.
- (Opsional) tambah **Vitest** untuk fungsi murni (`kpi.js`, `format.js`, router guard).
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
