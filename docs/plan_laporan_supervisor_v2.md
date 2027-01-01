# Revisi Dokumen Perencanaan (v2): Sistem Laporan Supervisor Shift Multi-Supervisor & Multi-Lokasi

Dokumen ini merupakan **revisi dari** [plan_laporan_supervisor_multiruangan_firebase.md](../plan_laporan_supervisor_multiruangan_firebase.md) untuk menyelaraskan alur pelaporan supervisor dengan kondisi operasional nyata di lapangan: **setiap shift dijaga oleh lebih dari satu supervisor**, dengan alur kerja terstruktur dalam **3 tahap** (Briefing Awal Shift → Inspeksi Lapangan Terdistribusi → Handover & Penutupan Shift), serta terintegrasi penuh dengan modul eksisting (`shift_rosters`, `cleaner_reports`, `facility_issues`, `unit_configs`, `files`).

---

## 1. Evaluasi Alur Lama vs Alur Baru

| Aspek | Desain Lama (v1) | Desain Revisi (v2) |
| :--- | :--- | :--- |
| **Struktur Laporan** | 1 dokumen tunggal per `unit + tanggal + shift` (`shift_reports`), menggabungkan briefing & inspeksi. | Dipisah menjadi **Briefing Shift Bersama** (Tahap 1), **Inspeksi Lapangan per Lokasi** (Tahap 2), dan **Handover/Penutupan Shift** (Tahap 3). |
| **Multi-Supervisor per Shift** | Berisiko duplikasi data briefing jika >1 supervisor menginput pada shift yang sama. | 1 dokumen briefing kolaboratif per `tanggal + shift` (tanpa *double counting*), sementara inspeksi lapangan dibagi per lokasi penugasan masing-masing supervisor. |
| **Penilaian Kualitas Pelayanan** | Hanya ceklis umum 4 item per unit. | Instrumen penilaian terstruktur & dinamis per jenis PJLP (**Cleaner, Keamanan, Asper, Porter, Pramu Saji**) yang **otomatis mengikuti ploting jenis tenaga tiap ruangan** (`unit_configs.staffingPlot`) dengan skor otomatis. |
| **Kondisi Sarana & Prasarana** | Tercatat sebagai teks lepas di temuan 5W1H. | Terintegrasi langsung ke koleksi **`facility_issues`** per lokasi (dengan status eskalasi IPSRS & *carry-over* antar shift). |
| **Komplain / Insiden 5W1H** | Harus menunggu form laporan shift dibuka/diisi. | Koleksi independen **`shift_incidents`** (wajib pilih lokasi `unitId`), dapat diinput **kapan saja** (sebelum, saat, maupun sesudah inspeksi) dan otomatis tampil ke Ka.Ru lokasi terkait serta rekap shift. |
| **Verifikasi Ka.Ru** | Ka.Ru memverifikasi laporan shift per unit. | **Verifikasi parsial per ruangan** pada `field_inspections` (Ka.Ru hanya melihat & mengunci laporan + komplain + sarpras ruangannya sendiri), terpisah dari **Laporan Akhir Shift Gabungan** untuk Koordinator/Manajemen. |
| **Integrasi Roster & Cleaner** | Input angka SDM & ceklis manual dari nol. | *Auto-prefill* target personil dari **`shift_rosters`** (jika tersedia) **dengan dukungan *manual override* (tulis paksa)**, plus *spot-check* langsung ke **`cleaner_reports`**. |

---

## 2. Alur Kerja Baru (End-to-End Workflow)

```mermaid
flowchart TD
    A["Mulai Shift (Multi-Supervisor)"] --> B["TAHAP 1: Briefing Awal Shift (Kolektif)"]
    B --> B1["Auto-load Target Personil dari Roster (Bisa Override / Tulis Paksa)"]
    B1 --> B2["Input Jumlah Hadir/Terlambat/Absen per Jenis PJLP"]
    B2 --> B3["Pemeriksaan Kualitas Grooming per Jenis PJLP"]
    B3 --> B4["Pemeriksaan Kelengkapan Atribut per Jenis PJLP"]
    B4 --> B5["Simpan / Lock Briefing Shift"]

    B5 --> C["TAHAP 2: Inspeksi Lapangan (Supervisor Berpencar per Lokasi)"]
    C --> C1["Pilih Lokasi Penugasan (Roster / Pilih Manual Override + Progress Tracker)"]
    C1 --> C2["Penilaian Kualitas Pelayanan PJLP (Cleaner, Keamanan, Asper, Porter, Pramu Saji)"]
    C1 --> C3["Verifikasi / Spot-Check Laporan Cleaner (cleaner_reports)"]
    C1 --> C4["Lapor Kondisi Sarana & Prasarana (Terhubung facility_issues)"]
    C2 & C3 & C4 --> C5["Simpan Bertahap per Lokasi (Draft / Selesai)"]
    C5 -->|"Masih ada lokasi lain"| C1

    C5 -->|"Semua lokasi selesai"| D["TAHAP 3: Laporan Akhir Shift & Handover Gabungan"]
    D --> D1["Rekap Otomatis Briefing + Seluruh Inspeksi Ruangan"]
    D1 --> D2["Review Komplain (shift_incidents) & Sarpras Open (Carry-Over)"]
    D2 --> D3["Serah Terima Shift Berikutnya (Koordinator / Manajemen)"]

    X["Kapan Saja Sepanjang Shift"] --> X1["Catat Komplain / Insiden 5W1H (shift_incidents + Lokasi unitId)"]
    X1 -.->|"Otomatis muncul di lokasi terkait"| C1
    X1 -.->|"Terlihat real-time oleh Ka.Ru ruangan"| K["Verifikasi Parsial per Ruangan oleh Ka.Ru (field_inspections)"]
    C5 -.->|"Per ruangan selesai"| K
```

### Rincian Tahapan

#### Tahap 1: Briefing Awal Shift (Kolaboratif Multi-Supervisor)
* **Entitas:** 1 dokumen per `Tanggal + Shift` (`shift_briefings/{YYYY-MM-DD}_{shiftCode}`).
* **Mekanisme Multi-Supervisor:**
  * Seluruh supervisor yang bertugas pada shift tersebut dapat membuka dokumen briefing yang sama.
  * Untuk mencegah *double counting* dan konflik edit, setiap kategori pegawai (**Cleaner, Keamanan, Asper, Porter, Pramu Saji**) dapat ditandai oleh supervisor pemeriksanya (`checkedBy`), atau diisi oleh 1 Koordinator/Lead Shift sementara supervisor lain meninjau/menambahkan catatan.
* **Item yang Diperiksa per Jenis Pegawai:**
  1. **Jumlah Personil:** Target terjadwal dengan urutan prioritas sumber: `shift_rosters` (jika sudah diisi) → **Total Ploting Ruangan** dari `unit_configs.staffingPlot` (jika kuota diisi) → **Override / Tulis Paksa** manual oleh supervisor (selalu dapat diedit karena input roster seluruh staf belum sepenuhnya berjalan). Dilengkapi input Hadir Tepat Waktu, Terlambat, Absen/Izin, Pengganti/Backup, serta badge sumber (`Roster` / `Ploting` / `Manual`) untuk transparansi audit.
  2. **Kualitas Grooming:** Jumlah Sesuai Standar vs Tidak Sesuai (dengan *quick-tags* alasan: seragam kusut/kotor, rambut/jenggot tidak rapi, sepatu tidak standar, bau badan/kebersihan diri, dll.) + catatan nama staf untuk pembinaan.
  3. **Kelengkapan Atribut:** Jumlah Lengkap vs Tidak Lengkap (dengan *quick-tags*: ID Card/Nametag, APD dasar, HT/peralatan kerja, sepatu safety/kerja, dll.) + catatan nama staf.
* **Output Otomatis:** `% Kehadiran`, `% Tepat Waktu Briefing`, `% Grooming Rapi`, `% Atribut Lengkap` (agregat & per jenis PJLP).

#### Tahap 2: Inspeksi Lapangan (Supervisor Berpencar Sesuai Lokasi Penugasan)
* **Entitas:** 1 dokumen per `Tanggal + Shift + Lokasi (unitId)` (`field_inspections/{unitId}_{YYYY-MM-DD}_{shiftCode}`), terhubung ke `briefingId`.
* **Pembagian Zona & Progress Tracker:**
  * Saat membuka Tahap 2, supervisor melihat daftar lokasi yang menjadi tanggung jawabnya (diambil dari `shift_rosters` / `users.units`), lengkap dengan status: `Belum Diinspeksi`, `Draft`, atau `Selesai`.
  * **Mode Override Lokasi (Tulis Paksa):** Jika roster supervisor belum diisi atau supervisor mendapat penugasan lapangan tambahan/mendadak, tersedia tombol **"+ Pilih Lokasi Lain (Manual)"** untuk memilih ruangan aktif mana pun dari `unit_configs` (ditandai `assignmentSource: "manual_override"`).
  * Jika suatu lokasi sudah dibuka/diinspeksi oleh supervisor lain di shift yang sama, sistem menampilkan badge `"Sedang/Sudah diinspeksi oleh [Nama Supervisor]"` untuk mencegah inspeksi ganda.
* **Komponen Penilaian di Setiap Lokasi:**
  1. **Kualitas Pelayanan per Jenis PJLP (Dinamis & Berbobot):**
     * **Cleaner** *(instrumen banyak — dikelompokkan per kategori agar ringan di HP: Kebersihan Lantai/Dinding, Toilet & Sanitasi, Pengelolaan Sampah Medis/Non-Medis, Ketersediaan Consumables, Peralatan & Chemical, Responsivitas)*. Terintegrasi dengan tombol **"Lihat Laporan Cleaner Shift Ini"** (`cleaner_reports`) agar supervisor cukup melakukan *spot-check* & verifikasi.
     * **Keamanan** *(instrumen sedang: Kesiapsiagaan Pos/Patroli, Pengaturan Akses & Pengunjung, Sikap/Komunikasi 5S, Kesiapan Alat/HT/CCTV/APAR, Penanganan Insiden)*.
     * **Asper** *(instrumen pelayanan keperawatan dasar: Kerapian Bed & Lingkungan Pasien, Kepatuhan Cuci Tangan/APD, Komunikasi & Responsivitas, Kesiapan Alat Penunjang Dasar)*.
     * **Porter & Pramu Saji (Non-Asper)** *(instrumen penunjang: Ketepatan Waktu Pengantaran/Distribusi, Kebersihan Troli/Alat Angkut, Kepatuhan Alur & Kebersihan Makanan/Linen, Sikap Pelayanan)*.
     * **Filter Otomatis Berbasis Ploting Jenis Tenaga Ruangan (`staffingPlot`):** Form inspeksi **otomatis hanya menampilkan jenis PJLP yang diplot pada ruangan tersebut**. Contoh: pada **Ruang Lobby** yang hanya diplot `Cleaner` dan `Keamanan`, instrumen `Asper`, `Porter`, dan `Pramu Saji` otomatis disembunyikan (`applicable: false`) agar form di HP ringkas dan tidak mendistorsi skor kinerja masing-masing jenis pegawai. Tetap tersedia tombol opsional `"+ Tambah Penilaian Jenis Tenaga Lain"` bila ada penugasan insidental.
  2. **Kondisi Sarana & Prasarana (Terintegrasi `facility_issues`):**
     * Menampilkan daftar **isu sarpras yang masih `open`/`in_progress` di lokasi tersebut** dari shift sebelumnya agar supervisor dapat memantau progres perbaikannya.
     * Tombol cepat **"+ Lapor Kerusakan Sarpras"** langsung membuat dokumen di `facility_issues` (kategori: Listrik/Lampu, AC/HVAC, Plumbing/Air, Pintu/Jendela, Alat Medis/Gas Medis, Furnitur, Lainnya; tingkat urgensi: Ringan/Sedang/Darurat; maksimal 3 foto bukti terkompresi).
  3. **Simpan Bertahap (Incremental Save):**
     * Setiap lokasi dapat disimpan sebagai `draft` atau `completed` secara independen, sehingga jika supervisor berpindah lantai/gedung dengan sinyal lemah, data lokasi sebelumnya sudah aman.

#### Akses Cepat Sepanjang Shift: Komplain & Insiden 5W1H (`shift_incidents`)
* **Dapat diinput kapan saja** — sebelum inspeksi lapangan, saat inspeksi berlangsung, maupun menjelang akhir shift melalui tombol cepat **"+ Catat Komplain / Insiden"**.
* **Wajib memilih lokasi kejadian (`unitId` + opsional detail titik/sub-lokasi)**, kategori komplain, jenis PJLP terkait (opsional), waktu kejadian, kronologi singkat (*Zero Patient PII* — dilarang mencantumkan nama pasien, No. RM, atau NIK), tindak lanjut cepat, status (`Open / Eskalasi`, `In Progress`, `Closed`), PIC, dan opsional foto bukti.
* **Sinkronisasi Otomatis:**
  * Muncul otomatis di halaman **Tahap 2 (Inspeksi Lapangan)** saat supervisor membuka ruangan tersebut agar statusnya dapat diperbarui.
  * Terlihat langsung secara *real-time* oleh **Ka.Ru ruangan terkait** (Ka.Ru tidak melihat komplain ruangan lain).
  * Terangkum otomatis di **Tahap 3 (Laporan Akhir Shift)** dan yang belum `Closed` masuk daftar *carry-over* ke shift berikutnya.

#### Tahap 3: Laporan Akhir Shift & Handover Gabungan
* **Entitas:** Ringkasan pada `shift_briefings/{YYYY-MM-DD}_{shiftCode}`.
* **Isi:**
  * Rekap otomatis Tahap 1 (Briefing) + seluruh hasil Tahap 2 (Inspeksi Lapangan) dari semua supervisor pada shift tersebut (skor rata-rata per jenis PJLP, daftar lokasi selesai vs belum, serta **status verifikasi Ka.Ru tiap ruangan**).
  * Rangkuman seluruh **Komplain / Insiden (`shift_incidents`)** & kerusakan sarpras (`facility_issues`) pada shift tersebut.
  * **Catatan Handover** untuk tim supervisor shift berikutnya (otomatis menarik temuan `Open / Eskalasi` & isu sarpras `Darurat`).
  * **Serah Terima:** Validasi serah terima ke tim supervisor shift berikutnya & pemantauan oleh **Koordinator PJLP / Manajemen**.

#### Verifikasi Parsial per Ruangan oleh Ka.Ru (Laporan Khusus Ka.Ru)
* Karena **Ka.Ru** hanya membawahi ruangan tertentu (`users.units`), Ka.Ru **tidak** memverifikasi `shift_briefings` lintas RS, melainkan memverifikasi **`field_inspections/{unitId}_{YYYY-MM-DD}_{shiftCode}`** khusus untuk ruangannya sendiri.
* **Bentuk Laporan ke Ka.Ru (Mobile Card & Cetak PDF 1 Halaman per Ruangan):**
  1. **Identitas & Status:** Tanggal, Shift, Nama Ruangan, Supervisor pemeriksa, Jam Inspeksi, Status (`Menunggu Verifikasi Ka.Ru` / `Terverifikasi & Terkunci`).
  2. **Skor & Temuan Kualitas Pelayanan PJLP:** Hanya jenis PJLP sesuai ploting ruangan, menyorot item `Kurang`/kritis beserta foto bukti & tindak lanjut lapangan, plus status verifikasi `cleaner_reports` ruangannya.
  3. **Komplain / Insiden (`shift_incidents`):** Hanya komplain dengan `unitId` ruangan tersebut.
  4. **Kondisi Sarana & Prasarana (`facility_issues`):** Kerusakan baru & kerusakan lama yang masih `open`/`in_progress` di ruangannya.
  5. **Catatan Handover Ruangan & Panel Verifikasi Ka.Ru:** Kolom *feedback*/catatan Ka.Ru + tombol **"Setujui & Kunci Laporan Ruangan Ini"** (`field_inspections.validation.locked = true`). Mengunci laporan 1 ruangan **tidak** mengunci ruangan lain maupun menghambat supervisor lain.

---

## 3. Strategi UX Mobile-First untuk Meningkatkan Kinerja Supervisor

Mengacu pada standar pengembangan proyek ([AGENTS.md](../AGENTS.md)), mayoritas supervisor mengakses dari HP sambil berjalan keliling ruangan. Agar supervisor **cepat mengisi, objektif, dan tidak mengalami *form fatigue***:

1. **Prinsip *Exception-Based Input* (Default Cepat):**
   * Setiap kelompok instrumen (terutama Cleaner yang memiliki banyak item) menyediakan tombol **"Tandai Semua Sesuai ✓"** di header grup. Supervisor cukup mengetuk item yang **bermasalah (`Kurang`)** atau **`N/A`**.
   * Kolom catatan & unggah foto **hanya muncul dan wajib diisi** saat status dipilih `Kurang / Tidak Sesuai`.
2. **Accordion / Stepper per Grup Instrumen:**
   * Jangan tampilkan 30+ instrumen dalam 1 halaman panjang. Gunakan *collapsible accordion* per jenis PJLP (Cleaner, Keamanan, Asper, Porter, Pramu Saji) dengan badge progres & skor live di header masing-masing (misal: `Cleaner • 14/15 Sesuai • 93%`).
3. **Kontrol Ramah Ibu Jari (40–44px):**
   * Angka personil di Tahap 1 menggunakan `inputmode="numeric"` + tombol stepper `-` / `+` (`.stepper-btn`) minimal `40px × 40px`.
   * Pill pilihan status (`Sesuai`, `Kurang`, `N/A`) minimal tinggi `44px` (`py-2.5 touch-manipulation`).
   * Tab antar Tahap (`1. Briefing`, `2. Inspeksi`, `3. Handover`) dan antar Jenis PJLP menggunakan `overflow-x-auto flex-nowrap sm:flex-wrap` dengan `whitespace-nowrap shrink-0`.
   * Daftar lokasi di Tahap 2 berbentuk **card list vertikal di mobile (`sm:hidden`)** dan tabel ringkas di desktop (`hidden sm:block`).
   * Tombol aksi utama (`Simpan Lokasi`, `Selesaikan Briefing`, `Submit Handover`) penuh `w-full sm:w-auto` di mobile; dialog konfirmasi SweetAlert2 menumpuk tombol secara vertikal (`flex-col sm:flex-row`).
4. **Kompresi Foto Otomatis di Client:**
   * Foto temuan/sarpras dikompres otomatis di browser (maks. lebar 1280px, JPEG quality 0.75) sebelum disimpan melalui `fileService.js` agar cepat di jaringan seluler RS.
5. **Diagram Alur Interaktif (Default Tersembunyi):**
   * Tersedia tombol **"Lihat Alur Laporan / Sembunyikan Alur"** (`no-print`, default tersembunyi) di header [ShiftOpsView.svelte](../src/views/ShiftOpsView.svelte) yang menampilkan diagram alur 3 tahap + finalisasi secara responsif (vertikal di mobile, horizontal di desktop) dengan kartu tahap yang dapat diklik untuk langsung berpindah tab.

---

## 4. Arsitektur Data Cloud Firestore (Revisi)

### A. Perluasan Koleksi Eksisting: `unit_configs/{unitId}` (Ploting Jenis Tenaga per Ruangan)
Dikelola oleh **Admin** di menu *Kelola Ruangan*. Menentukan jenis PJLP apa saja yang bertugas di ruangan tersebut sebagai **acuan penilaian kualitas kinerja** sekaligus (opsional) kuota standar per shift.

```json
{
  "unitId": "lobby_utama",
  "name": "Lobby Utama",
  "building": "A",
  "floor": "1",
  "active": true,
  "staffingPlot": {
    "cleaner":    { "active": true,  "quota": { "P": 2, "S": 2, "M": 1 } },
    "keamanan":   { "active": true,  "quota": { "P": 2, "S": 2, "M": 2 } },
    "asper":      { "active": false, "quota": { "P": 0, "S": 0, "M": 0 } },
    "porter":     { "active": false, "quota": { "P": 0, "S": 0, "M": 0 } },
    "pramu_saji": { "active": false, "quota": { "P": 0, "S": 0, "M": 0 } }
  }
}
```
> *Catatan:* `quota` per shift (`P`/`S`/`M`) bersifat opsional — Admin cukup mencentang jenis tenaga (`active: true/false`) agar acuan penilaian kualitas kinerja per ruangan langsung berjalan. Jika `quota` diisi, sistem juga dapat memakainya sebagai *auto-prefill* fallback di Tahap 1 saat roster belum diisi.

### B. Koleksi Baru: `inspection_instruments/{roleId}` (Master Instrumen Dinamis)
Dikelola oleh **Admin** agar penambahan/perubahan instrumen Cleaner, Keamanan, Asper, Porter, atau Pramu Saji tidak memerlukan perubahan kode.

```json
{
  "roleId": "cleaner",
  "roleLabel": "Cleaner",
  "version": 1,
  "active": true,
  "groups": [
    {
      "groupId": "kebersihan_ruang",
      "title": "Kebersihan Area & Permukaan",
      "order": 1,
      "items": [
        { "id": "cl_01", "label": "Lantai bersih, kering, tidak licin & bebas debu", "weight": 2, "critical": true, "active": true },
        { "id": "cl_02", "label": "Dinding, kaca & kusen bebas noda/sarang laba-laba", "weight": 1, "critical": false, "active": true }
      ]
    },
    {
      "groupId": "toilet_sanitasi",
      "title": "Toilet & Sanitasi",
      "order": 2,
      "items": [
        { "id": "cl_03", "label": "Toilet bersih, tidak berbau, kloset & wastafel kering", "weight": 2, "critical": true, "active": true },
        { "id": "cl_04", "label": "Sabun cuci tangan, tisu & handrub terisi", "weight": 1, "critical": true, "active": true }
      ]
    }
  ],
  "updatedAt": "Timestamp"
}
```
> *Catatan:* `critical: true` menandakan item wajib/kritis; jika bernilai `Kurang`, sistem otomatis menyorotnya di ringkasan handover dan memicu rekomendasi tindak lanjut segera.

### C. Koleksi Baru: `shift_briefings/{YYYY-MM-DD}_{shiftCode}` (Tahap 1 & Tahap 3)
1 dokumen bersama untuk seluruh supervisor dalam 1 shift.

```json
{
  "briefingId": "2027-01-01_P",
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shiftCode": "P",
  "shiftLabel": "Pagi (P)",
  "briefingTime": "07:05",
  "supervisorsOnDuty": [
    { "uid": "uid_spv_1", "name": "Ns. Budi Santoso", "joinedAt": "2027-01-01T07:00:00Z" },
    { "uid": "uid_spv_2", "name": "Ns. Andi Pratama", "joinedAt": "2027-01-01T07:02:00Z" }
  ],
  "personnelChecks": [
    {
      "roleId": "cleaner",
      "roleLabel": "Cleaner",
      "rosterScheduled": 0,
      "scheduled": 12,
      "scheduledSource": "manual_override",
      "hadir": 11,
      "terlambat": 1,
      "absen": 0,
      "groomingRapi": 11,
      "groomingIssues": ["sepatu_tidak_standar"],
      "groomingNote": "1 staf (Area IGD) sepatu belum sesuai standar",
      "atributLengkap": 10,
      "atributIssues": ["id_card"],
      "atributNote": "2 staf belum memakai ID card",
      "checkedBy": { "uid": "uid_spv_1", "name": "Ns. Budi Santoso" },
      "checkedAt": "2027-01-01T07:12:00Z"
    }
  ],
  "metrics": {
    "totalScheduled": 40,
    "totalHadir": 38,
    "totalTerlambat": 1,
    "totalAbsen": 1,
    "totalPresent": 39,
    "totalRapi": 37,
    "totalLengkap": 36,
    "pctKehadiran": 97.5,
    "pctTepatWaktu": 95.0,
    "pctGrooming": 94.9,
    "pctAtribut": 92.3
  },
  "handoverNote": "Pantau tindak lanjut kebersihan toilet Lt.2 dan perbaikan lampu triase.",
  "status": "in_progress",
  "handoverValidation": {
    "receiverUid": null,
    "receiverName": "",
    "submittedAt": null,
    "closedByCoordinatorUid": null,
    "locked": false
  },
  "createdAt": "Timestamp",
  "updatedAt": "Timestamp"
}
```

### D. Koleksi Baru: `shift_incidents/{incidentId}` (Komplain & Insiden 5W1H Independen)
Dapat dibuat kapan saja sepanjang shift (sebelum/saat/sesudah inspeksi). Wajib menyertakan `unitId` agar otomatis muncul di inspeksi lokasi terkait dan terlihat oleh **Ka.Ru** ruangan tersebut.

```json
{
  "incidentId": "inc_20270101_001",
  "briefingId": "2027-01-01_P",
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shiftCode": "P",
  "unitId": "igd",
  "unitName": "IGD",
  "spotDetail": "Ruang Tunggu Triase",
  "time": "08:05",
  "category": "Komplain Layanan",
  "relatedRoleId": "cleaner",
  "detail": "Kronologi singkat tanpa nama pasien, No. RM, atau NIK",
  "action": "Klarifikasi langsung & koordinasi penanggung jawab shift",
  "status": "In Progress",
  "pic": "Ka.Ru IGD",
  "photoFileIds": [],
  "reportedBy": { "uid": "uid_spv_1", "name": "Ns. Budi Santoso" },
  "karuNote": "",
  "createdAt": "Timestamp",
  "updatedAt": "Timestamp"
}
```

### E. Koleksi Baru: `field_inspections/{unitId}_{YYYY-MM-DD}_{shiftCode}` (Tahap 2 & Verifikasi Parsial Ka.Ru)
1 dokumen per lokasi penugasan per shift, dibuat & diperbarui oleh supervisor yang menginspeksi lokasi tersebut.

```json
{
  "inspectionId": "igd_2027-01-01_P",
  "briefingId": "2027-01-01_P",
  "date": "2027-01-01",
  "year": 2027,
  "month": 1,
  "shiftCode": "P",
  "unitId": "igd",
  "unitName": "IGD",
  "buildingId": "A",
  "floor": "1",
  "inspector": {
    "uid": "uid_spv_1",
    "name": "Ns. Budi Santoso"
  },
  "assignmentSource": "manual_override",
  "startedAt": "2027-01-01T08:15:00Z",
  "completedAt": "2027-01-01T08:35:00Z",
  "status": "completed",
  "serviceEvaluations": {
    "cleaner": {
      "applicable": true,
      "instrumentVersion": 1,
      "linkedCleanerReportIds": ["igd__2027-01-01__P__uid_cleaner_1"],
      "scorePct": 91.7,
      "criticalIssuesCount": 1,
      "items": [
        { "id": "cl_01", "status": "ok", "note": "", "photoFileIds": [] },
        { "id": "cl_03", "status": "issue", "note": "Lantai toilet pasien basah di sudut", "photoFileIds": ["file_123"] }
      ]
    },
    "keamanan": {
      "applicable": true,
      "instrumentVersion": 1,
      "scorePct": 100,
      "criticalIssuesCount": 0,
      "items": []
    },
    "asper": {
      "applicable": true,
      "instrumentVersion": 1,
      "scorePct": 100,
      "criticalIssuesCount": 0,
      "items": []
    },
    "porter": {
      "applicable": true,
      "instrumentVersion": 1,
      "scorePct": 100,
      "criticalIssuesCount": 0,
      "items": []
    },
    "pramu_saji": {
      "applicable": false,
      "instrumentVersion": 1,
      "scorePct": null,
      "criticalIssuesCount": 0,
      "items": []
    }
  },
  "facilitySummary": {
    "condition": "Ada Kerusakan",
    "linkedIssueIds": ["issue_abc123"],
    "note": "Lampu ruang triase berkedip, sudah dibuat tiket IPSRS."
  },
  "unitHandoverNote": "Pantau ulang kebersihan toilet pasien pada shift siang.",
  "overallScorePct": 96.5,
  "validation": {
    "status": "pending_karu",
    "karuNote": "",
    "approvedByUid": null,
    "approvedByName": null,
    "approvedAt": null,
    "locked": false
  },
  "updatedAt": "Timestamp"
}
```

### F. Konfigurasi Penetapan Koordinator PJLP (`app_settings/institution_profile`)
Karena **Koordinator PJLP** berasal dari role `manajemen`, sedangkan akun `manajemen` berjumlah banyak dan Koordinator PJLP hanya **1 orang**, penetapannya disimpan pada 1 slot konfigurasi di `app_settings/institution_profile` (diatur oleh **Admin** melalui dropdown daftar user ber-role `manajemen`):

```json
{
  "pjlpCoordinator": {
    "uid": "uid_koordinator_pjlp",
    "name": "Ns. Nama Koordinator PJLP",
    "nip": "198501012010011001",
    "title": "Koordinator PJLP",
    "delegateUid": null
  }
}
```
> *Catatan:* `delegateUid` bersifat opsional (untuk Plh./Pengganti sementara apabila Koordinator PJLP cuti/berhalangan). Nama & NIP `pjlpCoordinator` otomatis mengisi kolom penandatangan cetak PDF Laporan Akhir Shift.

### G. Kompatibilitas Data Lama (`shift_reports`)
* Koleksi `shift_reports` lama **tetap dipertahankan (read-only / arsip)** agar histori laporan dan rekap bulanan/tahunan sebelumnya tidak hilang.
* Dashboard Rekap & Riwayat dapat menampilkan toggle atau transisi mulus antara arsip v1 dan data v2.

---

## 5. Matriks Tampilan & Hak Akses per Role

| Role | Cakupan Data | Tampilan Utama | Kewenangan Aksi |
| :--- | :--- | :--- | :--- |
| **Supervisor** | Lintas ruangan sesuai penugasan / *override* | Tahap 1 (Briefing), Tahap 2 (Inspeksi per Lokasi), Komplain Cepat, Tahap 3 (Laporan Akhir Shift & Handover) | Input & edit briefing/inspeksi sebelum dikunci, catat & update komplain/sarpras, verifikasi `cleaner_reports` |
| **Ka.Ru** | Parsial — hanya ruangan di `users.units` | **Laporan Parsial per Ruangan** (`field_inspections` + `shift_incidents` + `facility_issues` unitnya) | Memberi *feedback* Ka.Ru, **menyetujui & mengunci laporan ruangannya sendiri** (independen per ruangan) |
| **Manajemen (Umum)** | Seluruh ruangan & gedung (*read-only*) | **3-Level Executive View:** (1) Monitoring Harian/Shift, (2) Rekap Bulanan/Tahunan + Peringkat Ruangan/PJLP/Supervisor, (3) *Drill-Down* detail & foto bukti | **100% *Read-Only*** (pantau, filter, cetak PDF A4, unduh CSV) |
| **Manajemen (`pjlpCoordinator` — 1 orang)** | Seluruh ruangan & gedung | Seluruh tampilan **Manajemen (Umum)** + panel verifikasi Laporan Akhir Shift Gabungan | **Memverifikasi & mengunci `shift_briefings` (Laporan Akhir Shift Gabungan)**, memberi catatan/arahan tindak lanjut lintas ruangan, otomatis menjadi penandatangan PDF Laporan Akhir Shift |
| **Admin** | Penuh seluruh sistem | Seluruh tampilan + Panel Admin (Master Ruangan & `staffingPlot`, Master Instrumen, User/Role, Penetapan `pjlpCoordinator`) | CRUD penuh seluruh master data, buka kunci laporan, hapus data, kelola konfigurasi |

---

## 6. Rumus KPI & Indikator Kinerja Supervisor (Baru)

### A. KPI Kualitas Pelayanan PJLP
1. **Skor Instrumen per Jenis PJLP di 1 Lokasi:**
   $$\text{Skor (\%)} = \frac{\sum (\text{weight item berstatus } \texttt{ok})}{\sum (\text{weight item berstatus } \texttt{ok} \text{ atau } \texttt{issue})} \times 100$$
   *(Item berstatus `na` tidak masuk pembagi).*
2. **Skor Gabungan Lokasi & Rekap Kinerja per Jenis PJLP:**
   * **Skor Gabungan Lokasi:** Rata-rata tertimbang dari seluruh jenis PJLP yang diplot aktif (`applicable == true`) di lokasi tersebut.
   * **Rekap Kinerja per Jenis PJLP (Lintas Ruangan):** Hanya menghitung ruangan yang memang memiliki ploting aktif untuk jenis PJLP tersebut (misalnya: skor kinerja `Asper` tidak memasukkan *Lobby* sebagai pembagi).
3. **KPI Briefing Shift (Tahap 1):**
   * `% Kehadiran = ((hadir + terlambat) / scheduled) * 100`
   * `% Tepat Waktu = (hadir / scheduled) * 100`
   * `% Grooming Rapi = (groomingRapi / (hadir + terlambat)) * 100`
   * `% Atribut Lengkap = (atributLengkap / (hadir + terlambat)) * 100`

### B. KPI Kinerja Supervisor (Untuk Monitoring Ka.Ru & Manajemen)
Agar kinerja supervisor terukur dan terus meningkat, dashboard rekap menambahkan metrik khusus supervisor:
1. **Cakupan Inspeksi (*Inspection Coverage*):** `% lokasi penugasan yang diselesaikan` per shift (target 100%).
2. **Ketepatan Waktu Briefing & Inspeksi:** Selisih waktu mulai briefing & rentang waktu inspeksi lapangan (mencegah input borongan di akhir shift).
3. **Rasio Verifikasi Laporan Cleaner:** `% cleaner_reports` pada zona tugasnya yang telah diverifikasi oleh supervisor.
4. **Rasio Penyelesaian Temuan (*Closure Rate*):** `% temuan kritis & isu sarpras` yang ditindaklanjuti/diteruskan tepat waktu.

---

## 7. Keamanan (`firestore.rules`) & Indeks (`firestore.indexes.json`)

### Helper Baru (`firestore.rules`)
```javascript
function isPjlpCoordinator() {
  let prof = get(/databases/$(database)/documents/app_settings/institution_profile).data;
  return hasRole(['manajemen'])
    && 'pjlpCoordinator' in prof
    && (prof.pjlpCoordinator.uid == request.auth.uid
        || prof.pjlpCoordinator.delegateUid == request.auth.uid);
}
```

### Aturan Akses Tambahan (`firestore.rules`)
* `inspection_instruments/{roleId}`: `read` oleh `isActiveUser()`; `write` hanya `admin`.
* `shift_briefings/{briefingId}`:
  * `read`: `supervisor`, `karu`, `manajemen`, `admin`.
  * `create`: `supervisor`, `admin`.
  * `update`: `admin`, `isPjlpCoordinator()` (termasuk memverifikasi & mengunci `handoverValidation.locked`), atau `supervisor` selama `handoverValidation.locked == false`.
  * `delete`: hanya `admin`.
* `shift_incidents/{incidentId}`:
  * `read`: `canAccessUnit(resource.data.unitId)` (termasuk `karu` ruangan terkait), `supervisor`, `manajemen`, `admin`.
  * `create`: `supervisor`, `karu` (pada unit aksesnya), `isPjlpCoordinator()`, `admin`.
  * `update`: `admin`, `isPjlpCoordinator()`, `supervisor` (update tindak lanjut/status), `karu` (pada unit aksesnya untuk memberi catatan/verifikasi status).
  * `delete`: hanya `admin`.
* `field_inspections/{inspectionId}`:
  * `read`: `canAccessUnit(resource.data.unitId)` (Ka.Ru hanya dapat membaca ruangan di `users.units` miliknya), `supervisor`, `manajemen`, `admin`.
  * `create`: `supervisor` aktif (baik yang terjadwal di roster/unit akses maupun lewat *manual override* lokasi pada ruangan aktif), `karu`, `admin`.
  * `update`: `admin`, `karu` (hanya untuk unit di `users.units` miliknya, termasuk menyetujui & mengunci `validation.locked`), atau `supervisor` pemilik inspeksi (`inspector.uid == request.auth.uid`) selama `validation.locked == false` (atau supervisor lain di shift sama jika mengambil alih draft yang belum selesai).
  * `delete`: hanya `admin`.

### Indeks Komposit Tambahan (`firestore.indexes.json`)
* `shift_briefings`: `(year ASC, month ASC, date DESC)` dan `(year ASC, date ASC)`.
* `shift_incidents`:
  * `(briefingId ASC, createdAt DESC)` — memuat seluruh komplain dalam 1 shift.
  * `(unitId ASC, date DESC)` — memuat komplain khusus 1 ruangan untuk Ka.Ru & halaman inspeksi lokasi.
  * `(status ASC, date DESC)` — melacak komplain yang masih `Open / In Progress` (*carry-over*).
* `field_inspections`:
  * `(briefingId ASC, unitId ASC)` — memuat seluruh hasil inspeksi dalam 1 shift.
  * `(unitId ASC, year ASC, month ASC, date DESC)` — rekap bulanan per lokasi.
  * `(year ASC, month ASC, date DESC)` — rekap bulanan gabungan seluruh lokasi.
  * `(inspector.uid ASC, year ASC, month ASC)` — rekap kinerja per supervisor.

---

## 8. Rencana Implementasi Bertahap

### Fase 1 — Ploting Ruangan, Penetapan Koordinator PJLP, Master Instrumen & Skema Data
* [x] Tambahkan konfigurasi **Ploting Jenis Tenaga (`staffingPlot`)** per ruangan pada `unit_configs/{unitId}` beserta UI centang jenis tenaga (+ kuota shift opsional) di tab Admin (`adminView.js`).
* [x] Tambahkan konfigurasi **Koordinator PJLP Aktif (`pjlpCoordinator` + opsional `delegateUid`)** pada `app_settings/institution_profile` di tab Admin (dropdown pilihan 1 user dari daftar user ber-role `manajemen`).
* [x] Buat `src/data/defaultInstruments.js` berisi instrumen awal untuk **Cleaner, Keamanan, Asper, Porter, Pramu Saji**.
* [x] Buat `src/services/instrumentService.js` (CRUD master instrumen) dan panel konfigurasi instrumen di tab Admin (`adminView.js`).
* [x] Tambahkan aturan `firestore.rules` (termasuk helper `isPjlpCoordinator()`) dan indeks `firestore.indexes.json` untuk `inspection_instruments`, `shift_briefings`, `shift_incidents`, dan `field_inspections`.

### Fase 2 — Tahap 1: Modul Briefing Kolaboratif Multi-Supervisor
* [x] Buat `src/services/briefingService.js` dengan fungsi *auto-prefill* jumlah terjadwal dari `shift_rosters` (opsional) **+ dukungan *manual override* (tulis paksa)** serta simpan parsial per jenis pegawai (`updatePersonnelCheck`) agar aman diisi bersamaan oleh >1 supervisor.
* [x] Bangun UI Tahap 1 Mobile-First (stepper `-`/`+`, quick-tags masalah grooming/atribut, badge siapa yang memeriksa tiap kategori).

### Fase 3 — Tahap 2: Modul Inspeksi Lapangan Terdistribusi
* [x] Buat `src/services/inspectionService.js` untuk simpan bertahap (`draft` / `completed`) per lokasi dan kalkulasi skor berbobot.
* [x] Bangun UI Daftar Lokasi Penugasan (*Progress Tracker* + deteksi lokasi sedang/sudah diinspeksi supervisor lain).
* [x] Bangun UI Form Inspeksi Mobile-First: accordion per jenis PJLP, tombol cepat **"Semua Sesuai ✓"**, *exception-based* catatan + foto bukti, panel *spot-check* `cleaner_reports`, dan integrasi tombol lapor sarpras langsung ke `facility_issues`.

### Fase 4 — Komplain Independen, Laporan Parsial Ka.Ru, Handover & Dashboard Kinerja
* [x] Buat `src/services/incidentService.js` (`shift_incidents`) + tombol cepat **"+ Catat Komplain / Insiden"** yang dapat diakses kapan saja sepanjang shift (sebelum/saat/sesudah inspeksi) dan otomatis muncul di lokasi terkait & tampilan Ka.Ru.
* [x] Bangun **Tampilan Laporan Parsial & Verifikasi Ka.Ru** per ruangan (`field_inspections` + `shift_incidents` unit + `facility_issues` unit) dengan catatan Ka.Ru dan kunci independen per ruangan.
* [x] Bangun UI Tahap 3 (Laporan Akhir Shift Gabungan: rangkuman seluruh inspeksi shift, status verifikasi Ka.Ru per ruangan, komplain/sarpras *carry-over*, catatan handover, serta panel verifikasi & kunci khusus **Koordinator PJLP**).
* [x] Bangun **Dashboard 3-Level Role Manajemen** (*read-only* untuk manajemen umum; + hak verifikasi Laporan Akhir Shift untuk `pjlpCoordinator`): Monitoring Harian/Shift, Rekap Bulanan/Tahunan (peringkat PJLP, antar ruangan, & kinerja supervisor), dan *drill-down* detail.
* [x] Perbarui ringkasan ekspor WhatsApp & Cetak PDF Laporan Akhir Shift (dengan penandatangan otomatis `pjlpCoordinator`).
* [x] Verifikasi `npm run build` sukses tanpa error (siap uji coba & `firebase deploy`).

---

## 9. Acceptance Criteria (Checklist Verifikasi v2)

* [ ] 2 atau lebih supervisor dalam 1 shift dapat mengisi Tahap 1 (Briefing) pada dokumen shift yang sama tanpa menyebabkan duplikasi data (*double counting*).
* [ ] Target jumlah personil pada Tahap 1 otomatis terisi dari `shift_rosters` bila tersedia, **dan selalu dapat di-*override* (tulis paksa) secara manual** oleh supervisor tanpa memblokir penyimpanan (dengan penanda `scheduledSource: "roster" | "manual_override"`).
* [ ] Pada Tahap 2, supervisor melihat daftar lokasi tugasnya dengan progres real-time, dapat memilih lokasi tambahan secara manual (*override*) bila roster belum diisi, dan dapat menyimpan hasil inspeksi per lokasi secara bertahap.
* [ ] Setiap ruangan di Admin (`unit_configs`) dapat disetup ploting jenis tenaganya (`staffingPlot`); di Tahap 2, form inspeksi otomatis hanya menampilkan jenis tenaga yang diplot pada ruangan tersebut (mis. Lobby hanya menampilkan Cleaner & Keamanan) dan rekap kinerja per jenis pegawai hanya menghitung ruangan yang relevan.
* [ ] Seluruh 5 jenis PJLP (**Cleaner, Keamanan, Asper, Porter, Pramu Saji**) memiliki instrumen dinamis yang dapat diatur Admin tanpa ubah kode, mendukung mode cepat `"Semua Sesuai ✓"`, dan menghitung skor berbobot secara otomatis.
* [ ] Temuan sarana & prasarana pada Tahap 2 otomatis tercatat di `facility_issues` dan temuan terbuka dari shift sebelumnya tampil sebagai pengingat di lokasi terkait.
* [ ] Supervisor dapat mencatat komplain/insiden 5W1H (`shift_incidents`) **kapan saja** (sebelum, saat, maupun sesudah inspeksi) dengan lokasi `unitId` yang jelas; komplain otomatis tampil di halaman inspeksi ruangan terkait, terlihat oleh Ka.Ru ruangan tersebut, dan masuk rekap akhir shift.
* [ ] Ka.Ru hanya melihat dan memverifikasi/mengunci **laporan parsial ruangannya sendiri** (`field_inspections` + komplain & sarpras unitnya) tanpa memengaruhi ruangan lain.
* [ ] Hanya 1 user `manajemen` yang ditunjuk sebagai `pjlpCoordinator` (atau `delegateUid` sementara) di `app_settings/institution_profile` yang dapat memverifikasi/mengunci Laporan Akhir Shift Gabungan (`shift_briefings`), sedangkan user `manajemen` lain tetap *read-only* pada Dashboard 3-Level Manajemen.
* [ ] Seluruh tampilan Tahap 1–3 nyaman digunakan satu tangan di layar 360px tanpa horizontal scroll (sesuai `AGENTS.md`).
