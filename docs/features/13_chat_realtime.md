# Chat Realtime (Firebase Realtime Database)

Dokumen spesifikasi fitur **Chat Realtime** bergaya Telegram menggunakan **Firebase Realtime Database (RTDB)** dan **Firebase Storage** untuk lampiran.

## 1. Cakupan Fitur (Tahap 1)

- **Menu Navbar Utama:** Tab **Chat** tersedia di `TabNav.svelte` dengan badge jumlah pesan belum dibaca (`chatUnreadCount`).
- **Sub-menu di dalam Chat:**
  1. **Semua** — seluruh percakapan (pribadi, grup, dan ruangan).
  2. **Chat Ruangan** — otomatis terdaftar sesuai penempatan tetap `users.units` (ID deterministik `room_{unitId}`).
  3. **Kontak** — pencarian tepat berdasarkan **email** via `chat_email_lookup/{emailKey}` (tanpa membuka koleksi `/users/{uid}` untuk role lapangan), mencatat `uid`, `nama`, `hp`, `email`, serta alur persetujuan (**Pending → Setujui / Tolak**).
- **Grup Chat:** Pengguna dapat membuat grup baru dari kontak yang disetujui, melihat daftar anggota, dan keluar dari grup.
- **Fitur Percakapan:** Kirim teks, **reply** pesan, **edit** pesan sendiri, **hapus** pesan sendiri (*soft delete*), **unread count**, indikator **sedang mengetik**, dan status **online / terakhir dilihat** (`onDisconnect`).
- **Lampiran File (maks. 30 MB):**
  - Diizinkan: **Foto** (`.jpg`, `.png`, `.webp` — ditampilkan langsung di gelembung chat + preview layar penuh), **PDF**, **Word** (`.doc`, `.docx`), **Excel** (`.xls`, `.xlsx`), dan **PowerPoint** (`.ppt`, `.pptx`).
  - Format lain atau ukuran > 30 MB ditolak di UI klien **dan** dikunci server-side di `storage.rules`.

## 2. Struktur Data RTDB

- `chat_email_lookup/{emailKey}` — `{ uid, displayName, email, whatsapp, role, updatedAt }`
- `chat_contacts/{ownerUid}/{targetUid}` — `{ uid, name, phone, email, status, chatId, createdAt, updatedAt }`
- `chats/{chatId}` — metadata percakapan (`type: private | group | room`, `title`, `roomId`, `lastMessageText`, `lastMessageAt`)
- `chat_members/{chatId}/{uid}` — `{ role, displayName, autoSynced, joinedAt }`
- `user_chats/{uid}/{chatId}` — inbox ringan per user (`title`, `peerUid`, `lastMessageText`, `lastMessageAt`, `unreadCount`, `pinned`, `muted`)
- `chat_messages/{chatId}/{messageId}` — `{ senderUid, senderName, type, text, attachment, replyTo, createdAt, editedAt, deleted }`
- `chat_presence/{uid}` — `{ online, lastSeen }`
- `chat_typing/{chatId}/{uid}` — `true`

## 3. File Terkait

- **Konfigurasi & Rules:** `src/firebase.js`, `database.rules.json`, `storage.rules`, `firebase.json`, `.env.example`
- **Services & Tests:** `src/services/chatHelpers.js`, `src/services/chatAttachmentService.js`, `src/services/chatService.js`, `tests/chatHelpers.test.js`
- **UI Svelte 5:** `src/views/ChatView.svelte`, `src/views/chat/ChatContactsPanel.svelte`, `src/views/chat/ChatCreateGroupModal.svelte`, `src/views/chat/ChatThreadPanel.svelte`, `src/lib/router.svelte.js`, `src/components/TabNav.svelte`, `src/App.svelte`, `src/stores/app.svelte.js`

## 4. Konfigurasi Environment & Deploy

- Isi `VITE_FIREBASE_DATABASE_URL` pada `.env.development` (DEV) dan `.env.production` (PROD) sesuai URL Realtime Database di Firebase Console.
- Karena `database.rules.json`, `storage.rules`, dan `firebase.json` berubah, gunakan deploy penuh:
  - DEV: `npm run build:dev` lalu `firebase deploy -P dev`
  - PROD (setelah verifikasi DEV): `npm run build:prod` lalu `firebase deploy -P prod`
