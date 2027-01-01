# Indeks Dokumen Perencanaan & Spesifikasi Fitur PJLP

Daftar seluruh dokumen perencanaan, spesifikasi fitur, dan rencana arsitektur pada proyek **Sistem Manajemen Kinerja PJLP**.

## 1. Spesifikasi Fitur Bisnis

| No | Modul / Fitur | Dokumen | Cakupan Utama |
| :-: | :--- | :--- | :--- |
| 0 | **Laporan Supervisor Shift (v1 — Awal)** | [plan_laporan_supervisor_multiruangan_firebase.md](../../plan_laporan_supervisor_multiruangan_firebase.md) | Form laporan shift tunggal, KPI SDM, cetak PDF A4 & salin WA, rekap bulanan/tahunan, riwayat, login, admin dasar |
| 0b | **Laporan Supervisor 3 Tahap (v2 — Revisi)** | [plan_laporan_supervisor_v2.md](../plan_laporan_supervisor_v2.md) | Multi-supervisor per shift: Tahap 1 Briefing (`shift_briefings`), Tahap 2 Inspeksi Lapangan (`field_inspections`), Tahap 3 Handover, Komplain 5W1H (`shift_incidents`), Master Instrumen (`inspection_instruments`), dan Verifikasi Parsial Ka.Ru |
| 1 | **Laporan Kebersihan Cleaner & Kerusakan Fasilitas** | [01_cleaner_report.md](./01_cleaner_report.md) | Checklist kebersihan per sub-ruangan (`cleaner_reports`), pelaporan & eskalasi kerusakan fasilitas (`facility_issues`), verifikasi, kartu kinerja pribadi & rekap KPI Cleaner |
| 2 | **Roster / Jadwal Shift & Konfirmasi Kehadiran** | [02_roster_jadwal_shift.md](./02_roster_jadwal_shift.md) | Mode My Roster (staf lapangan) & Multi-Role (`shift_rosters`), konfirmasi kehadiran, klaim ruangan supervisi berbasis transaksi, dan laporan jam kerja / jam kerja efektif |
| 3 | **Rencana & Realisasi Kegiatan Harian (Daily Plan)** | [03_daily_plan.md](./03_daily_plan.md) | Perencanaan awal shift & realisasi akhir shift berbasis `role_tasks` (`daily_activity_plans`), detail khusus per role, foto bukti, dan verifikasi atasan |
| 4 | **Registrasi Publik via Token, Guest & Pemberkasan** | [04_registrasi_token_guest.md](./04_registrasi_token_guest.md) | Generate token registrasi (`registration_tokens`), pendaftaran mandiri berstatus Guest, portal Guest + unggah 5 berkas (`user_documents`), dan validasi pendaftar oleh Admin |
| 5 | **Manajemen Role (RBAC) & Master Uraian Tugas** | [05_role_dan_tugas.md](./05_role_dan_tugas.md) | Role bawaan & kustom (`roles`), 9 izin granular, flag SDM PJLP dinamis (`isPjlpService`), serta master uraian tugas per role (`role_tasks`) |
| 6 | **Admin Panel Lanjutan & Master Data** | [06_admin_panel_dan_master_data.md](./06_admin_panel_dan_master_data.md) | 4 section & 16 sub-tab Admin: Dashboard, Monitoring, Master Instalasi (`installations`), Gedung & Lantai, Profil Institusi & Koordinator PJLP, Jam Jaga per Role, Hari Libur, Pengumuman, Audit Log, serta Backup & Restore |
| 7 | **Penempatan Tugas Harian Cleaner** | [07_penempatan_harian_cleaner.md](./07_penempatan_harian_cleaner.md) | Penugasan harian multi-ruangan oleh Manajemen (`cleaner_placements`), pengajuan mandiri Cleaner ("Penempatan Saya Hari Ini" & backup tambahan tanpa memblokir checklist), persetujuan oleh Manajemen & Supervisor setelah melihat laporan, salin penempatan kemarin, monitoring ruangan kosong, serta rekap Gedung & Lantai per shift (P/S/M) Harian, Bulanan & Tahunan |
| 8 | **Penempatan Harian & Laporan Harian Asper** | [08_penempatan_dan_laporan_asper.md](./08_penempatan_dan_laporan_asper.md) | Pengajuan penempatan multi-ruangan oleh Asper / penugasan Manajemen (`asper_placements`), laporan harian penempatan berbasis `role_tasks/asper` dengan Target/Realisasi, catatan koordinasi & handover, foto bukti (`asper_reports`), persetujuan penempatan & verifikasi laporan oleh Ka.Ru, Supervisor, Manajemen & Admin |

| 8 | **Penempatan Harian & Laporan Harian Asper** | [08_penempatan_dan_laporan_asper.md](./08_penempatan_dan_laporan_asper.md) | Pengajuan penempatan multi-ruangan oleh Asper / penugasan Manajemen (`asper_placements`), laporan harian penempatan berbasis `role_tasks/asper` dengan Target/Realisasi, catatan koordinasi & handover, foto bukti (`asper_reports`), persetujuan penempatan & verifikasi laporan oleh Ka.Ru, Supervisor, Manajemen & Admin |

## 2. Standar Pengembangan & Rencana Arsitektur

- [AGENTS.md](../../AGENTS.md) — Standar Pengembangan UI **Mobile-First** (360px+, target sentuh 40–44px, input angka/stepper, navigasi tab horizontal).
- [svelte-migration-plan.md](../migration/svelte-migration-plan.md) — Rencana migrasi bertahap (*strangler pattern*) dari Vanilla JS ke **Svelte 5 + Vite**.
