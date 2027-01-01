# Standar Pengembangan Proyek PJLP (Mobile-First)

Mayoritas pengguna aplikasi PJLP (Asper, Cleaner, Porter, Pramu Saji, Keamanan, Supervisor, Ka.Ru) mengakses sistem melalui **perangkat mobile (HP)**, sedangkan hanya sebagian kecil pengguna (Admin/Manajemen) yang mengakses melalui PC/desktop.

Oleh karena itu, **setiap fitur dan tampilan UI baru maupun perubahan UI wajib mengikuti standar Mobile-First berikut**:

1. **Mobile-First Layout (360px+ Tanpa Horizontal Scroll)**
   - Desain tampilan untuk layar mobile terlebih dahulu (`default`), lalu perluas ke tablet/desktop menggunakan breakpoint Tailwind (`sm:`, `md:`, `lg:`).
   - Hindari lebar tetap (`w-48`, `w-64`, dsb.) di mobile yang menyebabkan overflow; gunakan `w-full sm:w-auto` atau `flex-1`.
   - Untuk daftar data/tabel yang memiliki beberapa kolom atau tombol aksi, tampilkan **card list vertikal di mobile (`sm:hidden` / `md:hidden`)** dan **tabel di desktop (`hidden sm:block` / `hidden md:block`)**.

2. **Touch-Friendly Controls (Target Sentuh Nyaman)**
   - Gunakan ukuran target sentuh minimal ~40–44px pada mobile (`py-2.5` atau `py-3`, checkbox `w-5 h-5`, kelas `touch-manipulation`).
   - Tombol aksi utama (Simpan, Konfirmasi, Submit) harus `w-full sm:w-auto` pada layar mobile.
   - Modal/Dialog (SweetAlert2) dengan lebih dari 1 tombol harus menumpuk tombol secara vertikal (`flex-col sm:flex-row`) dan `w-full sm:w-auto` di mobile agar mudah ditekan satu tangan.

3. **Input Form & Angka Ramah Mobile**
   - Gunakan kelas `.input-field` (`text-base sm:text-sm` untuk mencegah auto-zoom di iOS Safari).
   - Untuk input kuantitas (`Qty`), gunakan `inputmode="numeric"` dan sediakan tombol stepper `-` / `+` (`.stepper-btn`) agar mudah diubah dengan ibu jari tanpa bergantung pada spinner kecil bawaan browser.

4. **Navigasi & Tab**
   - Daftar tab/filter horizontal harus mendukung scroll horizontal halus (`overflow-x-auto flex-nowrap sm:flex-wrap`) dengan `whitespace-nowrap shrink-0` agar tidak memecah layout menjadi terlalu tinggi di layar kecil.

---

## Alur Kerja Sebelum Eksekusi (Spec-First)

Untuk setiap perintah perubahan kode, perbaikan bug, atau penambahan fitur baru, **wajib mengikuti alur kerja berikut**:

1. **Jangan Langsung Eksekusi**
   - Dilarang langsung mengubah file kode, konfigurasi, atau menjalankan perintah mutatif sebelum mendapat persetujuan eksplisit dari pengguna.
   - Membaca file kode dan dokumen perencanaan (aksi *read-only*) diperbolehkan agar analisis akurat.

2. **Periksa Dokumen Perencanaan Terlebih Dahulu**
   - Cek indeks dokumen di `docs/features/README.md` serta dokumen terkait (`docs/features/*.md`, `docs/plan_laporan_supervisor_v2.md`, `plan_laporan_supervisor_multiruangan_firebase.md`, atau `docs/migration/svelte-migration-plan.md`).
   - Pastikan rencana perubahan selaras dengan spesifikasi, skema data Firestore, aturan keamanan (`firestore.rules` / `storage.rules`), dan standar Mobile-First di atas.

3. **Konfirmasi Ulang & Jelaskan Secara Teknis**
   - Sampaikan ulang pemahaman maksud perintah kepada pengguna.
   - Jelaskan rencana implementasi secara teknis: dokumen perencanaan yang relevan, file kode yang akan diubah, dampak pada skema data/rules/UI, risiko (jika ada), serta bagian dokumen perencanaan yang akan diperbarui.
   - Tunggu persetujuan eksplisit pengguna (mis. "lanjut" / "eksekusi").

4. **Implementasi & Sinkronisasi Dokumen Perencanaan**
   - Setelah disetujui, implementasikan perubahan kode sesuai rencana yang disepakati.
   - **Wajib perbarui dokumen perencanaan terkait** (atau buat dokumen baru + perbarui `docs/features/README.md` bila fitur baru) agar dokumentasi selalu sinkron dengan kondisi kode terbaru.

---

## Konvensi Pengembangan Svelte 5

Seluruh lapisan UI aplikasi PJLP menggunakan **Svelte 5 (runes mode) + Vite SPA + JavaScript/JSDoc**:

1. **Reaktivitas Runes (`$state`, `$derived`, `$effect`, `$props`)**:
   - Gunakan `$state` untuk state lokal, `$derived` / `$derived.by` untuk nilai turunan, dan `$effect` untuk pemuatan data reaktif atau sinkronisasi samping.
   - Saat menginisialisasi `$state(...)` dari nilai awal `$props()` (one-shot), bungkus dengan `untrack(() => ...)` agar tidak memicu peringatan `state_referenced_locally`.
   - Saat mengirim objek reaktif `$state` ke service Firebase atau `structuredClone`, gunakan `$state.snapshot(...)` bila perlu agar data bersih dari Proxy.
   - Hindari `{@const ...}` di dalam blok `{#each}` (sudah *deprecated* di Svelte 5 runes mode); gunakan `$derived` atau ekspresi langsung.
2. **Modularisasi & Lazy-Loading**:
   - Pisahkan view besar per sub-fitur (contoh: `src/views/roster/` dan `src/views/admin/`).
   - Gunakan dynamic `import()` pada sub-tab Admin dan fitur berat agar bundle awal di HP tetap ringan.
   - Gunakan komponen bersama di `src/components/ui/` (`Button`, `InputField`, `QtyStepper`, `Badge`, `Tabs`, `ResponsiveList`, `EmptyState`, `Modal`) dan dialog SweetAlert2 di `src/utils/dialog.js`.
3. **Pemisahan Lapisan**:
   - Lapisan `src/services/*`, `src/data/*`, `src/utils/*`, dan `src/lib/*` harus tetap murni JavaScript tanpa dependensi UI Svelte agar mudah diuji dengan Vitest (`npm test`).

