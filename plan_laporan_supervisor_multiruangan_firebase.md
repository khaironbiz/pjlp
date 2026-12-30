# Spesifikasi & Rencana Pengembangan: Sistem Laporan Supervisor Shift Multi-Ruangan (Firebase)

Dokumen ini dirancang sebagai **instruksi spesifikasi siap pakai** untuk AI coding agent agar dapat membangun, menguji, dan men-deploy aplikasi web pelaporan supervisor shift rumah sakit untuk **15 ruangan/unit berbeda** (**IGD** hanya sebagai contoh awal) ke **Firebase**.

## 1. Tujuan & Ruang Lingkup

Menggantikan laporan shift manual berbasis spreadsheet statis menjadi aplikasi web *mobile-first* yang:

* Memudahkan supervisor mengisi laporan harian secara cepat di HP saat pergantian shift.

* Menyimpan data secara terpusat dan *real-time* agar supervisor shift berikutnya dan Kepala Ruangan/Manajemen dapat memantau kondisi serta *handover*.

* Menghitung otomatis indikator kepatuhan (KPI), memverifikasi kehadiran *briefing*, dan mencatat temuan/komplain dalam format **5W1H** beserta status penyelesaiannya.

* Menyediakan **Laporan Bulanan & Tahunan** lengkap dengan grafik tren, distribusi temuan, ekspor CSV/Excel, cetak PDF A4 *landscape*, dan tombol salin ringkasan WhatsApp.

### Prinsip Desain & Privasi Data

* **Zero Patient PII:** Dilarang meminta atau mendorong input nama lengkap pasien, nomor Rekam Medis (RM), atau NIK di kolom kronologi komplain. Beri *helper text* peringatan di form.

* **Definisi SDM Eksplisit:**

  * `asper`: Asisten Perawat (melayani pasien langsung).

  * `cleaner`: Petugas kebersihan.

  * `keamanan`: Petugas keamanan/satpam.

  * `non_asper`: Porter, Pramusaji, dan staf penunjang lain yang tidak melayani pasien secara langsung.

* **Ejaan Baku:** Gunakan istilah baku `Rapi`, `Briefing`, `Terjadi`, serta label shift jelas `Pagi (P)`, `Siang (S)`, `Malam (M)`.

## 2. Arsitektur & Tech Stack

* **Frontend:** HTML/JS/CSS modular dengan **Vite** (atau *single-build* statis) + **Tailwind CSS** (di-build statis untuk produksi, hindari CDN Tailwind di prod) + **Chart.js 4.x** untuk grafik.

* **Hosting:** Firebase Hosting (Spark/Blaze plan).

* **Database:** Cloud Firestore.

* **Authentication:** Firebase Authentication (wajib login untuk mengakses seluruh halaman; registrasi publik dimatikan; akun dibuat oleh Admin). Input login menggunakan **Username & Password** (di balik layar `username` dipetakan ke format email internal Firebase Auth, mis. `<username>@rspon.local`, dengan akun default awal `admin`).

* **File Upload (Opsional Fase Lanjutan):** Firebase Storage untuk foto bukti temuan/kerusakan (maks. 5 MB, format JPG/PNG/PDF).

## 3. Struktur Direktori Proyek

```
laporan-supervisor-igd/
├── firebase.json
├── firestore.rules
├── firestore.indexes.json
├── package.json
├── index.html
├── src/
│   ├── main.js
│   ├── firebase.js            # Inisialisasi app, auth, db (gunakan .env)
│   ├── styles/main.css        # Tailwind directives + print CSS (@page A4 landscape)
│   ├── utils/
│   │   ├── kpi.js             # Rumus agregasi SDM, % KPI, validasi briefing
│   │   ├── format.js          # Format tanggal ID, persentase koma, sanitasi teks
│   │   └── exporters.js       # Generator teks WhatsApp & unduh CSV UTF-8 BOM
│   ├── services/
│   │   ├── authService.js     # Login, logout, ambil role user dari /users/{uid}
│   │   └── reportService.js   # CRUD Firestore & query bulanan/tahunan
│   └── views/
│       ├── loginView.js
│       ├── formView.js        # Input laporan shift (A–F)
│       ├── previewView.js     # Pratinjau cetak A4 + salin WA + PDF
│       ├── reportView.js      # Rekap Bulanan & Tahunan + Chart.js
│       ├── historyView.js     # Daftar riwayat + filter unit/tanggal/shift/status
│       └── adminView.js       # Kelola master 15 ruangan, ceklis per unit & penugasan user
└── dist/                      # Output build Vite untuk Firebase Hosting


```

## 4. Skema Data Cloud Firestore

### Koleksi `users/{uid}`

Menyimpan profil dan hak akses (*role-based access control*):

```
{
  "username": "budi.santoso",
  "displayName": "Ns. Budi Santoso",
  "nip": "199001012015011001",
  "role": "supervisor",
  "units": ["igd"],
  "active": true,
  "updatedAt": "Timestamp"
}


```

#### Akun Default (Seed Awal)

* **Username:** `admin`
* **Password:** `melayanidenganmulia`
* **Role:** `admin` (`active: true`, akses penuh seluruh ruangan & kelola user)
* **Catatan Implementasi:** Karena Firebase Authentication menggunakan Email/Password, `username` dipetakan otomatis ke email internal (contoh: `admin@rspon.local`) pada `authService.js`, sehingga pengguna cukup memasukkan `username` dan `password`. Disarankan menyediakan fitur ganti password agar password default dapat diubah setelah deployment produksi.

Nilai `role`:

* `supervisor`: buat laporan shift dan edit laporan miliknya sendiri selama belum dikunci (`locked == false`), hanya untuk ruangan yang tercantum di `units`.

* `karu`: baca semua laporan pada ruangan di `units`, verifikasi/tandai `approvedBy`, kunci laporan (`locked: true`), serta akses rekap bulanan/tahunan unitnya.

* `manajemen`: baca seluruh **15 ruangan** (*read-only*), akses dashboard perbandingan kinerja antar ruangan & rekap bulanan/tahunan rumah sakit.

* `admin`: kelola user, penugasan ruangan (`units`), master 15 ruangan (`unit_configs`), dan semua laporan.

### Koleksi `shift_reports/{reportId}`

Gunakan ID deterministik opsional `{unit}_{YYYY-MM-DD}_{shiftCode}` atau auto-ID dengan field `year` dan `month` terindeks agar query bulanan/tahunan cepat dan murah:

```
{
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shift": "Malam (M)",
  "shiftCode": "M",
  "unitId": "igd",
  "unit": "IGD",
  "reportTime": "06:30",
  "supervisor": {
    "uid": "uid_pengirim",
    "name": "Ns. Budi Santoso",
    "nip": "199001012015011001"
  },
  "conditions": {
    "cleanliness": "Bersih",
    "facility": "Tidak Ada Kerusakan",
    "security": "Aman"
  },
  "sdm": [
    { "id": "asper", "label": "SDM Asper", "total": 2, "rapi": 2, "lengkap": 1, "note": "Nama staf - ID card belum terpasang" },
    { "id": "cleaner", "label": "SDM Cleaner", "total": 3, "rapi": 2, "lengkap": 2, "note": "Nama staf - sepatu & seragam" },
    { "id": "keamanan", "label": "SDM Keamanan", "total": 1, "rapi": 1, "lengkap": 1, "note": "" },
    { "id": "nonasper", "label": "SDM Non-Asper (Porter / Pramusaji)", "total": 1, "rapi": 1, "lengkap": 1, "note": "" }
  ],
  "briefing": {
    "hadir": 5,
    "terlambat": 1,
    "absen": 1,
    "note": "Nama staf terlambat/absen dan alasan"
  },
  "checklist": [
    { "id": "c1", "label": "Kebersihan area triase, bed & toilet", "status": "Baik", "note": "" },
    { "id": "c2", "label": "Troli emergensi & alat medis utama", "status": "Baik", "note": "" },
    { "id": "c3", "label": "Gas medis (O2 sentral/tabung) & listrik", "status": "Baik", "note": "" },
    { "id": "c4", "label": "Keamanan akses pintu, CCTV & APAR", "status": "Baik", "note": "" }
  ],
  "findings": [
    {
      "id": "f_1",
      "time": "02:15",
      "category": "Komplain Pasien",
      "detail": "Kronologi singkat tanpa identitas sensitif pasien",
      "action": "Klarifikasi langsung dengan keluarga & koordinasi DPJP",
      "status": "Open / Eskalasi",
      "pic": "Ka.Ru IGD / Humas"
    }
  ],
  "handover": "Pantau tindak lanjut komplain pasien & cek ulang atribut staf.",
  "validation": {
    "receiverName": "",
    "managerName": "",
    "approvedByUid": null,
    "approvedAt": null,
    "locked": false
  },
  "metrics": {
    "totalSDM": 7,
    "totalRapi": 6,
    "totalLengkap": 5,
    "pctRapi": 85.7,
    "pctLengkap": 71.4,
    "pctBriefing": 71.4,
    "totalFindings": 1,
    "openFindings": 1
  },
  "createdAt": "Timestamp",
  "updatedAt": "Timestamp"
}


```

> **Catatan:** Simpan objek `metrics` yang sudah dihitung saat *save* agar tampilan tabel riwayat & dashboard rekap tidak harus menghitung ulang dari nol di setiap render (namun tetap hitung ulang dari raw array `sdm`/`findings` saat agregasi bulanan/tahunan agar persentase tertimbang akurat).

### Koleksi `unit_configs/{unitId}` (Wajib — Master 15 Ruangan)

Menyimpan konfigurasi dinamis untuk masing-masing dari **15 ruangan** (`igd` hanya salah satu contoh). Form input otomatis memuat daftar ceklis kritis & kategori SDM berdasarkan `unitId` yang dipilih:

```
{
  "unitId": "igd",
  "name": "IGD",
  "group": "Pelayanan Kritis",
  "active": true,
  "sdmCategories": [
    { "id": "asper", "label": "SDM Asper" },
    { "id": "cleaner", "label": "SDM Cleaner" },
    { "id": "keamanan", "label": "SDM Keamanan" },
    { "id": "nonasper", "label": "SDM Non-Asper (Porter / Pramusaji)" }
  ],
  "checklistItems": [
    { "id": "c1", "label": "Kebersihan area triase, bed & toilet" },
    { "id": "c2", "label": "Troli emergensi & alat medis utama" },
    { "id": "c3", "label": "Gas medis (O2 sentral/tabung) & listrik" },
    { "id": "c4", "label": "Keamanan akses pintu, CCTV & APAR" }
  ],
  "updatedAt": "Timestamp"
}

```

> **Skalabilitas Tanpa Batas & Soft-Delete:** Jumlah ruangan tidak dibatasi 15 (contoh: **IGD, ICU, Laboratorium, Radiologi, Farmasi, OK, Rawat Inap, dll.**). Admin dapat menambah/mengubah ruangan dan item ceklis khas tiap unit kapan saja dari tab Admin tanpa mengubah kode atau *deploy* ulang. Untuk ruangan yang sudah tidak digunakan, gunakan `active: false` (nonaktifkan/arsip), **jangan dihapus**, agar histori laporan bulanan & tahunan tetap utuh.

## 5. Aturan Bisnis, Validasi & Rumus KPI

1. **Validasi Input SDM:**

   * Semua angka `>= 0`.

   * `rapi <= total` dan `lengkap <= total` (otomatis *clamp* atau tampilkan error validasi jelas).

   * Hitung otomatis: `tidak_rapi = total - rapi`, `tidak_lengkap = total - lengkap`.

2. **Validasi Briefing:**

   * `briefingTotal = hadir + terlambat + absen`.

   * Tampilkan lencana status:

     * Hijau: `briefingTotal === totalSDM` (`Cocok`).

     * Merah: `briefingTotal !== totalSDM` (`Cek ulang`).

3. **Rumus Persentase (Gunakan `totalSDM` tertimbang untuk rekap):**

   * `% Grooming Rapi = totalSDM > 0 ? (sum(rapi) / sum(total)) * 100 : 0`

   * `% Atribut Lengkap = totalSDM > 0 ? (sum(lengkap) / sum(total)) * 100 : 0`

   * `% Briefing Tepat Waktu = totalSDM > 0 ? (sum(hadir) / sum(total)) * 100 : 0`

4. **Status Temuan 5W1H:**

   * `Closed` (hijau), `In Progress` (kuning), `Open / Eskalasi` (merah).

   * Bila ada temuan dengan status selain `Closed`, tampilkan jumlahnya di kartu KPI dan *banner* handover shift berikutnya.

5. **Konsistensi Keterangan Anomali:**

   * Jika `tidak_rapi > 0` atau `tidak_lengkap > 0`, beri peringatan halus (*soft warning*) agar supervisor mengisi kolom keterangan nama/jenis kekurangan sebelum menyimpan.

## 6. Spesifikasi Keamanan (`firestore.rules`) & Indeks

### Draft `firestore.rules`

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() {
      return request.auth != null;
    }
    function userDoc() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data;
    }
    function hasRole(roles) {
      return isSignedIn() && userDoc().active == true && userDoc().role in roles;
    }
    function canAccessUnit(unitId) {
      return hasRole(['admin', 'manajemen'])
        || (isSignedIn() && userDoc().active == true && unitId in userDoc().units);
    }

    match /users/{uid} {
      allow read: if isSignedIn() && (request.auth.uid == uid || hasRole(['admin', 'karu', 'manajemen']));
      allow write: if hasRole(['admin']);
    }

    match /shift_reports/{reportId} {
      allow read: if canAccessUnit(resource.data.unitId);
      allow create: if hasRole(['supervisor', 'karu', 'admin'])
        && canAccessUnit(request.resource.data.unitId)
        && request.resource.data.supervisor.uid == request.auth.uid;
      allow update: if hasRole(['admin'])
        || (hasRole(['karu']) && canAccessUnit(resource.data.unitId))
        || (hasRole(['supervisor'])
            && canAccessUnit(resource.data.unitId)
            && resource.data.supervisor.uid == request.auth.uid
            && resource.data.validation.locked == false);
      allow delete: if hasRole(['admin']);
    }

    match /unit_configs/{unitId} {
      allow read: if isSignedIn();
      allow write: if hasRole(['admin']);
    }
  }
}


```

### Indeks Firestore (`firestore.indexes.json`)

Buat *composite index* pada `shift_reports`:

* `(unitId ASC, year ASC, month ASC, date DESC)` — query rekap bulanan per ruangan.

* `(unitId ASC, year ASC, date ASC)` — query rekap tahunan per ruangan.

* `(year ASC, month ASC, date DESC)` — query rekap bulanan gabungan **15 ruangan** (`manajemen`/`admin`).

* `(year ASC, date ASC)` — query rekap tahunan gabungan **15 ruangan** (`manajemen`/`admin`).

## 7. Kebutuhan Antarmuka (Views)

1. **Halaman Login (Wajib):** Seluruh halaman aplikasi terkunci di balik autentikasi — pengguna yang belum login wajib diarahkan ke halaman login. Form menggunakan **Username & Password** dengan pesan error ramah berbahasa Indonesia.
   * **Kredensial Default:** `username`: `admin`, `password`: `melayanidenganmulia`.

2. **Tab Input Laporan (A–F):**

   * Header KPI langsung (*live*) di atas form (`Total SDM`, `% Grooming Rapi`, `% Atribut Lengkap`, `% Briefing Tepat Waktu` + status temuan terbuka).

   * Bagian A (Identitas & Kondisi Umum), B (Tabel Kepatuhan SDM dengan legenda Non-Asper), C (Briefing + badge validasi), D (Ceklis Kritis IGD), E (Temuan 5W1H dinamis tambah/hapus), F (Handover & nama penerima/Ka.Ru).

   * Aksi: `Reset Form`, `Salin Format WhatsApp`, `Simpan Laporan`.

3. **Tab Pratinjau & Cetak:**

   * Tampilan laporan resmi A4 *landscape* lengkap dengan kotak tanda tangan 3 pihak (`Supervisor Shift`, `Supervisor Shift Berikutnya`, `Koordinator / Ka.Ru`).

   * Tombol: `Salin Format WA`, `Unduh CSV`, `Cetak / Simpan PDF`.

4. **Tab Rekap (Bulanan & Tahunan):**

   * *Toggle* mode: `Bulanan` vs `Tahunan`, pemilih `Tahun`, `Bulan` (khusus mode Bulanan), dan `Ruangan` (`Semua 15 Ruangan` atau 1 ruangan spesifik sesuai hak akses).

* **Tabel & Grafik Perbandingan Antar Ruangan** (aktif saat memilih `Semua 15 Ruangan` oleh `manajemen`/`admin`): menampilkan peringkat `% Grooming Rapi`, `% Atribut Lengkap`, `% Briefing`, dan jumlah temuan terbuka per ruangan.

  * 4 Kartu KPI agregat (`Total Shift`, `Rata-rata Grooming Rapi`, `Rata-rata Atribut Lengkap`, `Briefing Tepat Waktu` + rasio temuan *closed*).

  * **Chart.js** (`maintainAspectRatio: false`, container tinggi tetap `h-72`):

    * Mode **Bulanan**: *Grouped Bar Chart* per kategori SDM (`Asper`, `Cleaner`, `Keamanan`, `Non-Asper`).

    * Mode **Tahunan**: *Line Chart* tren 12 bulan (`Jan`–`Des`).

  * Panel distribusi kategori temuan/komplain (bar horizontal sederhana).

  * Tabel rincian shift (Bulanan) atau tabel ringkasan `Jan`–`Des` (Tahunan).

  * Tombol `Unduh CSV Rekap` dan `Cetak Rekap PDF`.

5. **Tab Kelola Ruangan & User (`admin`):** Tambah/edit daftar 15 ruangan, sesuaikan item ceklis kritis & kategori SDM per ruangan, serta atur penugasan ruangan (`units`) tiap akun.

6. **Tab Riwayat:**

   * Filter tanggal, shift, dan status temuan.

   * Aksi per item: `Muat / Edit`, `Setujui / Kunci` (khusus `karu`/`admin`), `Hapus` (khusus `admin`).

   * Tombol `Ekspor Semua ke CSV`.

## 8. Rencana Implementasi Bertahap untuk Agent

* **Fase 1 — Setup Proyek & Firebase Auth**

  * \[ \] Inisialisasi Vite + Tailwind CSS + Chart.js + Firebase SDK v10+.

  * \[ \] Konfigurasi `.env.example` untuk `VITE_FIREBASE_*` keys.

  * \[ \] Implementasi proteksi halaman wajib login (*auth guard*), login/logout dengan `username` & `password` (mapping ke email internal Firebase Auth), pembacaan profil/role dari `/users/{uid}`, serta *seed* akun default (`username`: `admin`, `password`: `melayanidenganmulia`).

* **Fase 2 — Input Laporan Shift & CRUD Firestore**

  * \[ \] Bangun `formView.js` lengkap bagian A–F sesuai skema data dan aturan validasi di atas.

  * \[ \] Hubungkan simpan/muat/edit ke koleksi `shift_reports` dengan perhitungan otomatis `metrics`.

  * \[ \] Terapkan proteksi *soft warning* jika anomali SDM belum diberi keterangan.

* **Fase 3 — Laporan Bulanan & Tahunan**

  * \[ \] Bangun query terfilter berdasarkan `unit`, `year`, dan `month`.

  * \[ \] Implementasi agregasi tertimbang di `kpi.js`.

  * \[ \] Render grafik Chart.js (Bar bulanan & Line tahunan), distribusi temuan, dan tabel rincian.

* **Fase 4 — Ekspor, WhatsApp & Cetak PDF**

  * \[ \] Bangun `previewView.js` dengan `@media print` A4 *landscape* (baik untuk laporan harian maupun rekap periodik).

  * \[ \] Implementasi salin format WhatsApp (dengan *fallback* `execCommand('copy')`) dan unduh CSV UTF-8 BOM.

* **Fase 5 — Keamanan, Uji Coba & Deploy**

  * \[ \] Tulis dan deploy `firestore.rules` serta `firestore.indexes.json`.

  * \[ \] Jalankan verifikasi `npm run build`, uji coba alur mobile (lebar 360px) & desktop, lalu `firebase deploy`.

## 9. Acceptance Criteria (Checklist Verifikasi)

* \[ \] Pengguna belum login otomatis diarahkan ke halaman login dan tidak dapat membuka form atau membaca data `shift_reports`.

* \[ \] Login berhasil menggunakan akun default (`username`: `admin`, `password`: `melayanidenganmulia`) dan langsung membuka akses penuh `admin`.

* \[ \] `supervisor` hanya dapat membuat/melihat/mengedit laporan untuk ruangan yang ada di `units` miliknya, dan item ceklis form berubah otomatis sesuai konfigurasi `unit_configs/{unitId}`. `karu` dapat menyetujui & mengunci laporan di unitnya; `manajemen`/`admin` dapat melihat rekap gabungan dan perbandingan kinerja lintas **15 ruangan**.

* \[ \] Perubahan angka SDM atau *briefing* langsung memperbarui seluruh persentase KPI dan status kecocokan (`Cocok` / `Cek ulang`).

* \[ \] Query **Rekap Bulanan** dan **Rekap Tahunan** menghitung persentase secara tertimbang (bukan rata-rata dari persentase) dan menampilkan grafik Chart.js tanpa distorsi rasio.

* \[ \] Output **Cetak / Simpan PDF** pas di **1 halaman A4 landscape** tanpa elemen tombol/navigasi ikut tercetak.

* \[ \] File **CSV** terbuka rapi di Microsoft Excel dengan pemisah dan karakter bahasa Indonesia yang utuh (UTF-8 BOM).

* \[ \] Aplikasi tidak menampilkan error konsol pada lebar layar 360px (HP) maupun desktop.