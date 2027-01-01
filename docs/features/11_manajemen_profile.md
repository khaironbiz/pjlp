# 11. Manajemen Profil Pengguna

Spesifikasi dan dokumentasi teknis untuk fitur **Manajemen Profil Pengguna** yang memungkinkan setiap pengguna aktif (semua role) mengelola data pribadi, pass foto, dan keamanan akun secara mandiri melalui perangkat mobile maupun desktop.

## Status Implementasi
- ✅ Skema data profil, validasi, dan transaksi indeks username (`src/services/profileService.js`)
- ✅ Sinkronisasi pass foto dengan `user_documents/{uid}.foto` (`src/services/userDocumentService.js`)
- ✅ Keamanan whitelist self-update `users/{uid}` & koleksi `usernames/{username}` (`firestore.rules`)
- ✅ Halaman Profil Mobile-First (`src/views/ProfileView.svelte`, lazy-loaded via `#/profile`)
- ✅ Akses cepat avatar + indikator kelengkapan profil di header (`src/components/TabNav.svelte`)
- ✅ Unit test layanan profil (`tests/profileService.test.js`)

---

## 1. Field & Skema Data (`users/{uid}`)

| Kebutuhan | Field Firestore | Tipe / Pilihan | Wajib | Catatan |
| :--- | :--- | :--- | :-: | :--- |
| Nama Depan | `firstName` | String | Ya | Trimmed; otomatis membentuk `displayName` |
| Nama Belakang | `lastName` | String | Opsional | Digabung dengan `firstName` menjadi `displayName` |
| No. HP / WhatsApp | `whatsapp` | String (9–15 digit) | Ya | Dinormalisasi via `normalizeWhatsAppNumber()` |
| Username | `username` | String `[a-z0-9._-]` (3–32) | Ya | Unik global melalui indeks `usernames/{username}` (tidak mengubah email login Firebase Auth) |
| Gender | `gender` | `Laki-laki` \| `Perempuan` | Ya | Selaras dengan `RegisterView.svelte` |
| Tanggal Lahir | `birthDate` | `YYYY-MM-DD` | Ya | Tidak boleh di masa depan |
| Level Pendidikan | `educationLevel` | `SD`, `SMP`, `SMA/SMK`, `D1`, `D2`, `D3`, `D4`, `S1`, `S2`, `S3`, `Profesi` | Opsional | Dapat diperbarui mandiri |
| Status Menikah | `maritalStatus` | `Belum Menikah`, `Menikah`, `Cerai Hidup`, `Cerai Mati` | Opsional | Dapat diperbarui mandiri |
| Pass Foto | `photoUrl` | URL String | Opsional | Disimpan di Firebase Storage `user_docs/{uid}/foto_<timestamp>.jpg` & disinkronkan ke `user_documents/{uid}.foto` |

Field kepegawaian berikut bersifat **read-only** bagi pengguna (hanya dapat diubah Admin): `email`, `nip`, `role`, `roles`, `managedRoles`, `units`, `active`.

---

## 2. Keamanan (`firestore.rules` & `storage.rules`)

1. **`match /users/{uid}`**
   - Pemilik akun aktif (`request.auth.uid == uid && resource.data.active == true`) hanya dapat mengubah field yang diizinkan pada whitelist `affectedKeys().hasOnly(...)`:
     `firstName`, `lastName`, `displayName`, `whatsapp`, `username`, `gender`, `birthDate`, `educationLevel`, `maritalStatus`, `photoUrl`, `updatedAt`, `serverUpdatedAt`.
2. **`match /usernames/{username}`**
   - Indeks ringan keunikan username global tanpa mengekspos dokumen `/users` ke role lapangan.
   - `get`: `isActiveUser()`, `list`: `false`, `create`/`update`/`delete`: pemilik `uid` sendiri (atau `admin` untuk `delete`).
3. **`storage.rules`**
   - Path `user_docs/{uid}/{fileName}` sudah mengizinkan pemilik akun membaca, mengunggah (maks 5 MB, `jpeg/png/webp`), dan menghapus berkas foto miliknya.

> **Catatan Deploy:** Karena `firestore.rules` berubah, deploy ke DEV/Prod wajib menggunakan perintah penuh (`firebase deploy -P dev`), bukan hanya `--only hosting`.

---

## 3. Fitur UI & Masukan Tambahan (`ProfileView.svelte`)

1. **Avatar Header & Titik Pengingat**: `TabNav.svelte` menampilkan thumbnail pass foto (atau inisial nama) + tombol **Profil** dengan titik amber jika kelengkapan profil `< 100%`.
2. **Progress Kelengkapan Profil**: Bar kelengkapan **9 field** (`firstName`, `lastName`, `username`, `whatsapp`, `gender`, `birthDate`, `educationLevel`, `maritalStatus`, `photoUrl`) beserta daftar field yang belum diisi.
3. **Preview Zoom & Hapus Pass Foto**: Ketuk pass foto untuk membuka modal zoom; tombol **Ganti** / **Hapus Foto** (dengan dialog konfirmasi `confirmDialog`).
4. **Sinkronisasi Otomatis `user_documents/{uid}.foto`**: Pass foto dari pemberkasan Guest otomatis terbaca di halaman Profil dan sebaliknya.
5. **Ubah Password Mandiri**: Bagian **Keamanan Akun** memanfaatkan `changeCurrentPassword()` (minimal 8 karakter + tombol lihat/tutup password).
6. **Informasi Kepegawaian Read-Only**: Menampilkan Email, NIP, Role, dan Unit/Ruangan tugas agar pegawai dapat memverifikasi data.
7. **Audit Log**: Setiap perubahan profil, pass foto, dan password dicatat ke `audit_logs` (`profile_updated`, `profile_photo_updated`, `profile_photo_removed`, `profile_password_changed`).

---

## 4. Direktori File Terkait
- `src/services/profileService.js` — konstanta, validasi, kelengkapan, transaksi update profil, upload/hapus foto
- `src/services/userDocumentService.js` — `removeUserStorageDocument`
- `src/views/ProfileView.svelte` — UI Mobile-First manajemen profil
- `src/components/TabNav.svelte` — tombol avatar & indikator kelengkapan
- `src/lib/router.svelte.js` — route `#/profile`
- `src/App.svelte` — lazy-load `ProfileView`
- `src/stores/app.svelte.js` — callback `onProfileUpdated`
- `firestore.rules` — whitelist self-update `users/{uid}` & aturan `usernames/{username}`
- `tests/profileService.test.js` — unit test Vitest
