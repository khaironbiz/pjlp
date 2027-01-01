# Spesifikasi & Rencana Fitur 04: Registrasi Publik via Token, Halaman Guest & Pemberkasan Pendaftar

Dokumen ini mendokumentasikan spesifikasi teknis, alur kerja, skema data, dan aturan keamanan untuk modul **Registrasi Terbatas Berbasis Token (`registration_tokens`)**, **Halaman Guest & Kelengkapan Berkas (`user_documents`)**, serta **Manajemen Token & Validasi Pendaftar** di panel Admin.

---

## 1. Tujuan & Ruang Lingkup

Menggantikan pembuatan akun manual satu per satu oleh Admin dengan mekanisme **pendaftaran mandiri terkontrol** (*invite-link / token-gated registration*):
1. **Generate Token Registrasi (`tokenManagementView.js`)**: Admin membuat kode token acak (`REG-XXXX-XXXX`) yang terikat pada **1 role tujuan**, **kuota maksimal pendaftar**, dan **tanggal/jam kedaluwarsa (`expiresAt`)**, sekaligus menghasilkan URL pendaftaran publik (`?register=REG-XXXX-XXXX`).
2. **Pendaftaran Mandiri (`registerView.js`)**: Calon staf membuka URL atau memasukkan kode token, mengisi data diri & akun, lalu otomatis terdaftar sebagai **Guest** (`role: 'guest'`, `approvalStatus: 'pending'`) tanpa akses ke data operasional rumah sakit.
3. **Portal Guest & Pemberkasan (`guestWelcomeView.js` + `userDocumentService.js`)**: Sambil menunggu validasi Admin, pendaftar dapat memantau status persetujuan (dengan penghitung waktu tunggu *live*) dan melengkapi **5 berkas persyaratan** (KTP, Pas Foto, Ijazah, NPWP, Kartu BPJS).
4. **Validasi Pendaftar oleh Admin (`tokenManagementView.js`)**: Admin memfilter pendaftar berdasarkan role tujuan, meninjau 5 berkas persyaratan melalui modal preview, menetapkan penugasan ruangan (opsional untuk role non-full-access), lalu **Menyetujui** (mengaktifkan role sesuai token) atau **Menolak** (dengan alasan opsional).

---

## 2. Aktor & Hak Akses (RBAC)

| Aktor | Baca 1 Token (`get`) | List / Buat / Nonaktifkan / Hapus Token | Daftar Akun via Token | Akses Portal Guest & Unggah Berkas Pribadi | Lihat Berkas & Validasi (Approve/Reject) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Publik (Belum Login)** | Ya (hanya `get` 1 token spesifik via kode/URL) | Tidak | Ya (selama token aktif, belum expired, kuota tersedia) | Tidak | Tidak |
| **Guest (`role === 'guest'`)** | Tidak perlu | Tidak | — | Ya (hanya tab Selamat Datang & Lengkapi Berkas miliknya sendiri; seluruh menu operasional diblokir di `main.js` & `firestore.rules`) | Tidak |
| **Admin** | Ya | Ya (via tab Admin → Token & Validasi) | Tidak perlu | Dapat melihat berkas semua pendaftar | Ya (Setujui / Tolak) |
| **Role Operasional Lain** | Tidak | Tidak | Tidak | Tidak | Tidak |

---

## 3. Alur Kerja & Fitur Utama

```mermaid
flowchart TD
    A["Admin Buat Token di tokenManagementView.js"] --> B["Pilih Role Tujuan, Kuota & Waktu Expired"]
    B --> C["Simpan ke registration_tokens/{REG-XXXX-XXXX} + Generate URL ?register=..."]
    C --> D["Admin Bagikan Link / Kode Token ke Calon Staf"]
    D --> E["Calon Staf Buka URL (?register=...) → registerView.js"]
    E --> F{"Validasi Token (Aktif, Belum Expired, Kuota < Max)"}
    F -->|"Tidak Valid"| F1["Tampilkan Pesan Error + Form Input Kode Token Manual"]
    F -->|"Valid"| G["Isi Form Biodata (Nama, NIP, Gender, Tgl Lahir, WA, Email, Password)"]
    G --> H["Buat Akun Firebase Auth + Profil users/{uid} (role: guest, approvalStatus: pending)"]
    H --> I["Increment usedCount pada registration_tokens"]
    I --> J["Masuk ke Portal Guest (guestWelcomeView.js)"]
    J --> J1["Tab 1: Status Menunggu, Live Counter Waktu & Tombol Cek Persetujuan"]
    J --> J2["Tab 2: Lengkapi 5 Berkas (KTP, Foto, Ijazah, NPWP, BPJS)"]
    J2 --> K["Admin Review Pendaftar & Berkas (tokenManagementView.js)"]
    K -->|"Setujui (+ Opsional Pilih Ruangan)"| L["Update users/{uid}: role = requestedRole, approvalStatus = approved"]
    K -->|"Tolak (+ Alasan Opsional)"| M["Update users/{uid}: approvalStatus = rejected, rejectionReason"]
    L --> N["Staf Klik 'Periksa Status Persetujuan' / Login Ulang → Masuk Aplikasi Utama"]
```

### 3.1. Halaman Registrasi Publik (`registerView.js`)
- Mendeteksi parameter URL `?register=<TOKEN>` atau `?token=<TOKEN>` melalui `readRegisterTokenFromUrl()` di `src/main.js`, atau dapat diakses dari tombol daftar di halaman Login.
- Menampilkan banner khusus berisi **Role Tujuan**, **Kode Token**, **Sisa Kuota**, **Masa Berlaku**, dan **Catatan Admin**.
- **Field Wajib**: Nama Depan, Gender (`Laki-laki` / `Perempuan`), Tanggal Lahir (validasi ≤ hari ini), Nomor WhatsApp (dinormalisasi via `normalizeWhatsAppNumber`, 9–15 digit), Email, Password (min. 6 karakter) & Konfirmasi Password.
- **Field Opsional**: Nama Belakang, NIP.
- **Role Terkunci**: Role tujuan ditampilkan *read-only* mengikuti token; akun otomatis dibuat sebagai `guest` (`approvalStatus: 'pending'`).
- Setelah sukses, query `?register=...` dibersihkan dari URL via `window.history.replaceState`.

### 3.2. Portal Guest & Pemberkasan (`guestWelcomeView.js` + `userDocumentService.js`)
Terdiri dari 2 tab khusus (header berbadge `GUEST`, branding profil institusi, dan tombol Keluar):
1. **Tab Selamat Datang (`welcome`)**:
   - Menampilkan status (`Menunggu Persetujuan Admin` atau `Ditolak` beserta `rejectionReason`).
   - Kartu ringkasan progres kelengkapan berkas (`X / 5 berkas`, persentase) dengan tombol pintas ke tab berkas.
   - **Live Counter**: Menghitung waktu tunggu sejak `registeredAt` setiap 1 detik (`X hari Y jam`, detail `menit detik`), dengan pembersihan interval (`clearGuestWelcomeTimer`) saat berpindah view/logout.
   - Ringkasan biodata pendaftar dan tombol **"Periksa Status Persetujuan"** (`refreshCurrentUserProfile`) untuk langsung masuk ke aplikasi utama bila Admin sudah menyetujui.
2. **Tab Lengkapi Berkas (`documents`)**:
   Mengelola 5 dokumen persyaratan dengan strategi penyimpanan *hybrid* sesuai sensitivitas data:
   - **1. File KTP** (`ktp`): Gambar (JPG/PNG/WEBP) dikompresi progresif (`compressImageToBase64`: 840px → 680px → 540px → 420px hingga ≤ 260 KB) dan disimpan sebagai Base64 di Firestore (`user_documents/{uid}`).
   - **2. File Foto** (`foto`): Gambar (maks. 5 MB, dikompresi `maxWidth: 720, quality: 0.78`) diunggah ke Firebase Storage (`user_docs/{uid}/foto_{ts}.jpg`).
   - **3. Ijazah** (`ijazah`): Gambar (kompresi `maxWidth: 1280, quality: 0.75`) atau PDF (maks. 5 MB) ke Firebase Storage (`user_docs/{uid}/ijazah_{ts}.{ext}`).
   - **4. NPWP** (`npwp`): Nomor NPWP (15/16 digit) + opsional foto/scan Base64 terkompresi di Firestore (`user_documents/{uid}`).
   - **5. Kartu BPJS** (`bpjs`): Gambar atau PDF (maks. 5 MB) ke Firebase Storage (`user_docs/{uid}/bpjs_{ts}.{ext}`).
   - File lama di Storage otomatis dihapus (`deleteObject`) ketika pendaftar mengganti berkas `foto`, `ijazah`, atau `bpjs`.

### 3.3. Manajemen Token & Validasi Pendaftar (`tokenManagementView.js`)
Diakses oleh Admin pada panel Admin (termasuk badge notifikasi `state.pendingGuestCount`):
- **4 Kartu Statistik**: Menunggu Validasi, Token Aktif, Kuota Terpakai, Total Token Dibuat.
- **Bagian 1 — Validasi Pendaftar Baru**:
  - Switcher status `Menunggu` vs `Ditolak`, filter pill berdasarkan `requestedRole`, dan kolom pencarian (nama, email, NIP, WA, tanggal lahir, kode token).
  - Tiap kartu menampilkan lama waktu tunggu, link langsung WhatsApp (`getWhatsAppUrl`), kode token, modal **"Lihat Berkas"** (preview KTP, Foto, Ijazah/PDF, NPWP, BPJS + persentase kelengkapan), panel opsional **Pilih Penugasan Ruangan** (untuk role non-full-access), serta tombol **Setujui** & **Tolak**.
- **Bagian 2 — Manajemen Token Registrasi**:
  - Form generate token (Role Tujuan, Kuota 1–1000, Expired `datetime-local` default +7 hari, Keterangan/Batch).
  - Kartu hasil token terbaru dengan tombol **Salin URL**, **Salin Token**, dan **Buka Link**.
  - Daftar token dengan filter Role & Status (`active`, `full`, `expired`, `inactive`), progress bar kuota, tombol **Aktifkan/Nonaktifkan**, dan **Hapus**.
  - Semua aksi Admin dicatat ke `audit_logs` (`CREATE_REG_TOKEN`, `ACTIVATE_REG_TOKEN`, `DEACTIVATE_REG_TOKEN`, `DELETE_REG_TOKEN`, `APPROVE_GUEST_USER`, `REJECT_GUEST_USER`).

---

## 4. Skema Data Firestore & Aturan Keamanan

### 4.1. Koleksi `registration_tokens/{tokenCode}`
ID dokumen adalah kode token acak 8 karakter tanpa huruf/angka ambigu (`REG-XXXX-XXXX`, memakai `crypto.getRandomValues`).

```json
{
  "token": "REG-ABCD-2345",
  "roleId": "cleaner",
  "roleName": "Cleaner",
  "quota": 10,
  "usedCount": 3,
  "expiresAt": "2027-01-08T09:00:00.000Z",
  "expiresAtTimestamp": "Timestamp",
  "note": "Rekrutmen PJLP Gelombang 1",
  "active": true,
  "registrationUrl": "https://app.example.com/?register=REG-ABCD-2345",
  "createdByUid": "adminUid",
  "createdByName": "Administrator",
  "createdAt": "ISOString",
  "updatedAt": "ISOString",
  "serverCreatedAt": "Timestamp",
  "serverUpdatedAt": "Timestamp"
}
```

### 4.2. Field Tambahan pada `users/{uid}` untuk Pendaftar Token
```json
{
  "username": "nama",
  "email": "nama@gmail.com",
  "firstName": "Nama",
  "lastName": "Belakang",
  "displayName": "Nama Belakang",
  "nip": "1990...",
  "gender": "Laki-laki",
  "birthDate": "1990-05-12",
  "whatsapp": "6281234567890",
  "role": "guest",
  "roles": ["guest"],
  "requestedRole": "cleaner",
  "requestedRoleName": "Cleaner",
  "registrationTokenId": "REG-ABCD-2345",
  "approvalStatus": "pending | approved | rejected",
  "registeredAt": "ISOString",
  "approvedAt": "ISOString",
  "approvedByUid": "adminUid",
  "approvedByName": "Administrator",
  "rejectionReason": "",
  "units": [],
  "active": true
}
```

### 4.3. Koleksi `user_documents/{uid}` & Storage `user_docs/{uid}/{fileName}`
```json
{
  "uid": "uid123",
  "ktp": { "storageType": "firestore_base64", "base64": "data:image/jpeg;base64,...", "mimeType": "image/jpeg", "width": 840, "height": 530, "sizeBytes": 120400, "originalName": "ktp.jpg", "updatedAt": "ISOString" },
  "npwp": { "storageType": "firestore_database", "number": "12.345.678.9-012.000", "base64": "", "mimeType": "", "sizeBytes": 0, "originalName": "", "updatedAt": "ISOString" },
  "foto": { "storageType": "firebase_storage", "url": "https://...", "storagePath": "user_docs/uid123/foto_1700000.jpg", "mimeType": "image/jpeg", "sizeBytes": 95000, "originalName": "foto.jpg", "updatedAt": "ISOString" },
  "ijazah": { "storageType": "firebase_storage", "url": "https://...", "storagePath": "user_docs/uid123/ijazah_1700000.pdf", "mimeType": "application/pdf", "sizeBytes": 420000, "originalName": "ijazah.pdf", "updatedAt": "ISOString" },
  "bpjs": { "storageType": "firebase_storage", "url": "https://...", "storagePath": "user_docs/uid123/bpjs_1700000.jpg", "mimeType": "image/jpeg", "sizeBytes": 180000, "originalName": "bpjs.jpg", "updatedAt": "ISOString" },
  "updatedAt": "ISOString",
  "serverUpdatedAt": "Timestamp"
}
```
- **Fallback Mode Lokal**: Disimpan di `localStorage` dengan key `pjlp_local_reg_tokens_v1`, `pjlp_local_users_v1`, `pjlp_local_session_v1`, dan `pjlp_local_user_docs_v1`.

### 4.4. Ringkasan Aturan Keamanan (`firestore.rules` & `storage.rules`)
- **`registration_tokens/{tokenId}`**:
  - `get`: `true` (publik bisa memverifikasi 1 kode token spesifik, namun tidak bisa `list`).
  - `list`, `create`, `delete`: hanya `admin`.
  - `update`: `admin`, atau user login yang hanya menambah `usedCount` sebesar `+1` (`affectedKeys().hasOnly(['usedCount', 'updatedAt'])`) selama `active == true` dan `usedCount < quota`.
- **`users/{uid}`**:
  - `create` oleh pendaftar: wajib `auth.uid == uid`, `role == 'guest'`, `roles == ['guest']`, `approvalStatus == 'pending'`, `units == []`, token valid & aktif & `usedCount < quota`, serta `requestedRole == token.roleId`.
  - `update`, `delete`: hanya `admin` (sehingga Guest tidak dapat mempromosikan rolenya sendiri).
- **`user_documents/{uid}`** & **Storage `user_docs/{uid}/{fileName}`**:
  - Hanya dapat dibaca/ditulis oleh pemilik akun (`request.auth.uid == uid`, termasuk Guest) atau `admin` (Storage membatasi ukuran `< 5 MB` dan MIME `image/(jpeg|png|webp)|application/pdf`).

---

## 5. Pemetaan Kode

| Kategori | File | Peran |
| :--- | :--- | :--- |
| **View** | [RegisterView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/RegisterView.svelte) | Halaman publik validasi kode token & form registrasi biodata (Svelte 5) |
| **View** | [GuestWelcomeView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/GuestWelcomeView.svelte) | Portal khusus Guest (Tab Selamat Datang + live counter & Tab Lengkapi 5 Berkas, Svelte 5) |
| **View** | [TokenManagementView.svelte](file:///c:/xampp/htdocs/rspon/pjlp/src/views/TokenManagementView.svelte) | Sub-modul Admin untuk validasi pendaftar, modal preview berkas (`Modal.svelte`), dan manajemen token (Svelte 5) |
| **Service** | [registrationService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/registrationService.js) | Generator token, validasi status token, `registerUserWithToken`, `approveGuestRegistration`, `rejectGuestRegistration` |
| **Service** | [userDocumentService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/userDocumentService.js) | Kompresi KTP/NPWP ke Base64 Firestore, upload Foto/Ijazah/BPJS ke Storage, perhitungan kelengkapan berkas |
| **Integrasi** | [main.js](file:///c:/xampp/htdocs/rspon/pjlp/src/main.js), [authService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/authService.js), [adminView.js](file:///c:/xampp/htdocs/rspon/pjlp/src/views/adminView.js) | Deteksi `?register=`, routing `guestWelcomeView`, flag `setRegistrationInProgress`, dan embed tab Token di Admin |

---

## 6. Standar UX Mobile-First (`AGENTS.md`)

- **Form Registrasi, Portal Guest & Token Management**: Seluruh tampilan kini sudah bermigrasi ke Svelte 5 (`RegisterView.svelte`, `GuestWelcomeView.svelte`, `TokenManagementView.svelte`) dengan standar mobile-first penuh: grid responsif `grid-cols-1 sm:grid-cols-2`, filter pill role `overflow-x-auto flex-nowrap sm:flex-wrap`, input WA `type="tel" inputmode="numeric"`, modal berkas responsif, serta tombol aksi `w-full sm:w-auto py-2.5/py-3 touch-manipulation`.

---

## 7. Catatan Teknis & Potensi Pengembangan

Hasil audit kode menunjukkan beberapa hal teknis yang dapat diperkuat:
1. **~~Validasi `expiresAt` di Server-Side `firestore.rules`~~ *(Sudah Diperbaiki)***:
   - `createRegistrationToken()` kini menyimpan `expiresAtTimestamp` (`Timestamp`), dan `firestore.rules` memvalidasi `isRegTokenNotExpired()` (`request.time < expiresAtTimestamp`) baik pada `registration_tokens` update maupun `users` create (dengan fallback aman bagi token lama yang belum memiliki field Timestamp).
2. **~~Rollback Akun Firebase Auth Saat Gagal Simpan Profil~~ *(Sudah Diperbaiki)***:
   - `registerUserWithToken()` di [registrationService.js](file:///c:/xampp/htdocs/rspon/pjlp/src/services/registrationService.js) kini memanggil `deleteUser(cred.user)` sebelum `signOut(auth)` apabila penulisan profil Firestore gagal, sehingga email pendaftar tidak tersangkut sebagai *already-in-use*.
3. **Transaksi Atomik untuk Kuota Token**:
   - Penambahan `usedCount` dilakukan setelah `setDoc(users/{uid})` secara terpisah. Jika dua pendaftar terakhir mendaftar bersamaan di detik yang sama, dokumen `users/{uid}` bisa telanjur terbuat sebelum `updateDoc(registration_tokens)` ditolak oleh rules `usedCount < quota`.
4. **Hapus Berkas KTP/NPWP & Ukuran Maksimal Total**:
   - `userDocumentService.js` sudah mengompresi KTP dan NPWP hingga ≤ 260 KB masing-masing (aman di bawah limit 1 MB dokumen Firestore), namun belum menyediakan tombol hapus berkas di `guestWelcomeView.js` (saat ini hanya bisa mengganti file).
