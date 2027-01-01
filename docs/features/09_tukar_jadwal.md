# Spesifikasi & Rencana Fitur 09: Tukar Jadwal Shift (Shift Swap)

> Status: **TERIMPLEMENTASI** — Service, unit test Vitest, aturan Firestore (`firestore.rules` & `firestore.indexes.json`), dan UI Svelte 5 Mobile-First telah aktif. Melengkapi [02_roster_jadwal_shift.md](./02_roster_jadwal_shift.md).

## 1. Tujuan

Petugas berjadwal (`ROSTER_ROLES`: supervisor, cleaner, asper, pramu_saji, porter, keamanan) dapat mengajukan **tukar jadwal** dengan rekan satu role. Setelah rekan setuju dan **Admin / Supervisor** menyetujui, jadwal di `shift_rosters` ditukar otomatis.

## 2. Alur Kerja

```mermaid
flowchart TD
    A["Pemohon buka My Roster, pilih jadwalnya (tanggal + shift)"] --> B["Pilih rekan pengganti (satu role) + jadwal rekan yang diambil"]
    B --> C{"Validasi bentrok"}
    C -->|"Gagal"| X["Ditolak sistem + alasan"]
    C -->|"Lolos"| D["Status: pending_peer"]
    D --> E{"Rekan menanggapi"}
    E -->|"Tolak"| R1["rejected_peer"]
    E -->|"Setuju"| F["Status: pending_approval"]
    F --> G{"Approver: Admin / Supervisor; pemohon supervisor = hanya Admin"}
    G -->|"Tolak + catatan"| R2["rejected"]
    G -->|"Setuju"| H["Validasi ulang + transaksi tukar shift_rosters"]
    H --> I["Status: approved, tercatat di audit log"]
    D --> Z["Pemohon batalkan: cancelled"]
    F --> Z
```

Status: `pending_peer` → `pending_approval` → `approved` | `rejected_peer` | `rejected` | `cancelled` | `expired`.

## 3. Aturan Bisnis (inti permintaan)

Pemohon **A** (jadwal `dateA/shiftA`), pengganti **B** (jadwal `dateB/shiftB`). Setelah disetujui: B menempati `dateA/shiftA`, A menempati `dateB/shiftB` (saling switch).

1. A dan B harus **role sama** dan aktif.
2. Jadwal A dan B harus ada di roster. **Batas pengajuan**: boleh diajukan kapan pun **sampai H-1** dari tanggal jadwal yang ditukar (contoh: tukar jaga tgl 20 → diajukan tgl 1–19). Jika dua tanggal berbeda, berlaku tanggal **paling awal**. Persetujuan final juga harus sebelum tanggal tersebut.
3. **Larangan "bareng"**: setelah pertukaran, swap ditolak jika A dan B berada pada **tanggal dan shift yang sama**. Tidak ada pengecekan tambahan (tanpa cek H+1 / jendela hari lain).
4. Validasi dijalankan **3 kali**: saat pengajuan, saat rekan setuju, dan saat persetujuan final (roster bisa berubah). Gagal → otomatis `rejected` dengan alasan.
5. Jadwal yang sudah dikonfirmasi `Hadir`/berlaku (tanggal lewat) tidak bisa ditukar; konfirmasi kehadiran (`confirmations`) pada slot yang ditukar dihapus.
6. Tidak boleh ada pengajuan aktif lain untuk slot yang sama.
7. Pengajuan otomatis `expired` jika belum final saat tanggal jadwal paling awal tiba.
8. Jika `assignments` ruangan supervisi terisi pada slot supervisor yang ditukar, klaim pemilik lama dilepas.

## 4. Aktor & Hak Akses

| Peran | Ajukan | Tanggapi sebagai rekan | Setujui/Tolak final | Lihat |
| :--- | :---: | :---: | :---: | :--- |
| Petugas (6 role roster) | Ya | Ya (jika dipilih) | Tidak | Milik sendiri |
| Admin | Ya (jika terjadwal) | Ya | Ya (semua role) | Semua |
| Manajemen | Tidak | Tidak | Tidak | Semua (read-only) |
| Ka.Ru | Ya (jika terjadwal) | Ya | Tidak | Semua |
| Supervisor | Ya | Ya | Ya, hanya untuk pemohon non-supervisor; pengajuan tukar sesama supervisor hanya disetujui Admin | Semua |

## 5. Skema Data Firestore — `shift_swap_requests/{id}`

```json
{
  "roleId": "cleaner",
  "status": "pending_approval",
  "requester": { "uid": "uidA", "name": "A" },
  "requesterSlot": { "date": "2027-01-10", "shiftCode": "P" },
  "peer": { "uid": "uidB", "name": "B" },
  "peerSlot": { "date": "2027-01-12", "shiftCode": "S" },
  "reason": "Keperluan keluarga",
  "peerResponse": { "status": "accepted", "respondedAt": "..." },
  "decision": { "by": { "uid": "", "name": "", "role": "admin" }, "note": "", "decidedAt": "..." },
  "createdAt": "...", "updatedAt": "..."
}
```

Index komposit: `(roleId, status, createdAt)`, `(requester.uid, createdAt)`, `(peer.uid, status)`.

## 6. Service, Rules & UI

**Service baru** `src/services/shiftSwapService.js` (JS murni, bisa diuji Vitest): `validateSwap()` (fungsi murni: bentrok/bareng), `createSwapRequest`, `respondSwapAsPeer`, `decideSwap` (Admin/Supervisor; pemohon supervisor = Admin saja), `cancelSwap`, `listSwapRequests`. `decideSwap` memakai **`runTransaction`** membaca kedua dokumen `shift_rosters` (`{roleId}__{date}`), memvalidasi ulang, menukar uid di `shifts[shiftCode]`, membersihkan `confirmations`/`assignments` slot terkait, dan mengubah status.

**firestore.rules**
- `shift_swap_requests`: create oleh requester sendiri (`requester.uid == auth.uid`, status awal `pending_peer`); peer hanya boleh mengubah `peerResponse`/`status` → `pending_approval|rejected_peer`; requester boleh `cancelled`; `admin` (semua role) dan `supervisor` (hanya `roleId != supervisor`) boleh keputusan final; read oleh pihak terkait, admin, supervisor & manajemen.
- `shift_rosters`: saat ini `shifts` hanya dapat diubah `admin`/`karu`. Admin memakai izin yang ada. Untuk **Supervisor** sebagai approver, tambahkan izin update `shifts`/`confirmations`/`assignments` pada dokumen roster **non-supervisor** hanya jika ada `shift_swap_requests` `pending_approval` yang cocok; dokumen roster supervisor tetap hanya Admin.

**UI (Svelte 5, Mobile-First sesuai AGENTS.md)** di `src/views/roster/`:
- `SwapRequestDialog.svelte` (lazy import): pilih jadwal saya → pilih rekan → pilih jadwal rekan; tombol `w-full sm:w-auto`, `.input-field`, target sentuh ≥44px.
- `SwapInboxSection.svelte`: tab "Tukar Jadwal" — dilengkapi diagram alur visual 4 tahap yang dapat dibuka/tutup (vertikal di mobile, horizontal di desktop) beserta ringkasan aturan H-1 & larangan bareng, card list vertikal di mobile, tabel di desktop, serta tab filter `overflow-x-auto flex-nowrap`.
- Tombol "Tukar" pada kartu jadwal di `MyRosterSection.svelte`; badge jumlah permintaan menunggu.
- Dialog konfirmasi SweetAlert2 (`src/utils/dialog.js`) dengan tombol bertumpuk `flex-col sm:flex-row`.
- Tampilan roster menampilkan penanda "hasil tukar" pada slot yang berubah (`swappedFrom`).

**Notifikasi**: memakai pengumuman/badge in-app (tanpa push pada fase 1).

## 7. Dampak & Risiko

- Perubahan `shift_rosters` menyentuh laporan jam kerja, KPI Kepatuhan Roster Cleaner, penerima handover, & `isAssignedInRoster` — semua membaca roster sehingga otomatis ikut; tambahkan uji regresi.
- Roster manual Admin yang terjadi bersamaan → diatasi validasi ulang dalam transaksi.
- Audit log: catat pengajuan, keputusan, dan perubahan roster.

## 8. Fase Implementasi

1. Fungsi murni `validateSwap` + Vitest (bentrok, bareng, ganda, role beda, tanggal lewat).
2. Service + rules + index.
3. UI pengajuan & tanggapan rekan (My Roster).
4. UI persetujuan Admin/Supervisor + penerapan transaksi.
5. Audit log, penanda roster, update dokumen 02 & README.

## 9. Keputusan

Semua keputusan bisnis sudah final:
1. Tukar saling silang (A↔B).
2. Approver: Admin & Supervisor (pemohon supervisor → Admin). Supervisor tidak dibatasi per instalasi/unit.
3. Pengajuan boleh sampai H-1 jadwal yang ditukar.
4. Rekan wajib setuju dulu (pending_peer → pending_approval).
5. Aturan *bareng*: hanya ditolak bila A dan B berakhir di tanggal & shift yang sama (lihat aturan 3).
