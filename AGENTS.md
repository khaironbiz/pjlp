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
