<script>
  import { onMount } from 'svelte';
  import {
    getAnnouncement,
    getAuditLogs,
    getBackupRestoreHistory,
    getClientIpAddress,
    getExtraBackupCollections,
    getHolidays,
    getInstitutionProfile,
    getLocationConfig,
    getRoleShiftSchedules,
    getShiftSchedules,
    recordAuditLog,
    recordBackupRestoreHistory,
    restoreSystemBackup
  } from '../../services/adminService.js';
  import { listUsers } from '../../services/authService.js';
  import { saveInstallation } from '../../services/installationService.js';
  import { queryShiftReports, saveUnitConfig } from '../../services/reportService.js';
  import { saveRoleConfig } from '../../services/roleService.js';
  import { getAllRosters, restoreRostersMap } from '../../services/rosterService.js';
  import { confirmDialog } from '../../utils/dialog.js';
  import { downloadJsonBackup } from '../../utils/exporters.js';
  import { escapeHtml, getTodayISO } from '../../utils/format.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let historyItems = $state([]);
  let historyTypeFilter = $state('ALL');
  let loadingHistory = $state(true);
  let backingUp = $state(false);
  let restoreResult = $state(null); // { kind: 'info'|'success'|'error', text: string }

  let filteredHistory = $derived(
    historyItems.filter((item) => {
      if (historyTypeFilter === 'ALL') return true;
      return item.type === historyTypeFilter;
    })
  );

  let reminderState = $derived.by(() => {
    if (loadingHistory) return { kind: 'loading', daysAgo: null, lastBackup: null };
    const lastBackup = historyItems.find((item) => item.type === 'backup') || null;
    if (!lastBackup?.timestamp) return { kind: 'none', daysAgo: null, lastBackup: null };
    const daysAgo = Math.floor(
      (Date.now() - new Date(lastBackup.timestamp).getTime()) / (1000 * 60 * 60 * 24)
    );
    return {
      kind: daysAgo > 7 ? 'overdue' : 'ok',
      daysAgo,
      lastBackup
    };
  });

  function formatBackupDateTime(ts) {
    if (!ts) return '-';
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) return String(ts);
    return dt.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  async function loadBackupHistory(forceRefresh = false) {
    loadingHistory = true;
    try {
      historyItems = await getBackupRestoreHistory(100, { forceRefresh }).catch(() => []);
    } finally {
      loadingHistory = false;
    }
  }

  async function handleBackupJson() {
    backingUp = true;
    try {
      const [
        allReports,
        allUsers,
        allRosters,
        latestScheds,
        latestRoleScheds,
        latestAnn,
        latestInstProfile,
        latestLocationConfig,
        latestHolidays,
        extraCols,
        latestLogs,
        clientIp
      ] = await Promise.all([
        queryShiftReports({ unitId: 'ALL' }, currentUser),
        listUsers(),
        getAllRosters(),
        getShiftSchedules(),
        getRoleShiftSchedules(),
        getAnnouncement(),
        getInstitutionProfile(),
        getLocationConfig(),
        getHolidays(),
        getExtraBackupCollections(),
        getAuditLogs(500).catch(() => []),
        getClientIpAddress()
      ]);

      const payload = {
        version: 8,
        exportedAt: new Date().toISOString(),
        exportedBy: currentUser.displayName || currentUser.username,
        roles: appState.roles || [],
        installations: appState.installations || [],
        units: appState.units,
        users: allUsers,
        shift_reports: allReports,
        shift_briefings: extraCols.shift_briefings || [],
        field_inspections: extraCols.field_inspections || [],
        shift_incidents: extraCols.shift_incidents || [],
        inspection_instruments: extraCols.inspection_instruments || [],
        shift_rosters: allRosters,
        role_tasks: extraCols.role_tasks || [],
        daily_activity_plans: extraCols.daily_activity_plans || [],
        cleaner_reports: extraCols.cleaner_reports || [],
        cleaner_placements: extraCols.cleaner_placements || [],
        facility_issues: extraCols.facility_issues || [],
        registration_tokens: extraCols.registration_tokens || [],
        app_settings: {
          shift_schedules: latestScheds,
          role_shift_schedules: latestRoleScheds,
          announcement: latestAnn,
          institution_profile: latestInstProfile,
          location_config: latestLocationConfig,
          holidays: latestHolidays
        },
        audit_logs: latestLogs
      };

      const fileName = `backup-pjlp_${getTodayISO()}.json`;
      const detailText = `${fileName} (${(extraCols.shift_briefings || []).length} briefing, ${(extraCols.field_inspections || []).length} inspeksi, ${(extraCols.shift_incidents || []).length} insiden, ${allUsers.length} user, ${Object.keys(allRosters).length} roster)`;
      downloadJsonBackup(payload, fileName);

      await Promise.all([
        recordAuditLog(
          {
            action: 'BACKUP_JSON',
            target: 'all_collections',
            detail: detailText,
            ipAddress: clientIp
          },
          currentUser
        ),
        recordBackupRestoreHistory(
          {
            type: 'backup',
            format: 'JSON',
            target: fileName,
            detail: detailText,
            ipAddress: clientIp
          },
          currentUser
        )
      ]);
      callbacks.onToast('Backup JSON lengkap berhasil diunduh.', 'success');
      await loadBackupHistory();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal membuat backup.', 'error');
    } finally {
      backingUp = false;
    }
  }

  async function handleRestoreFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    let parsed = null;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      restoreResult = { kind: 'error', text: 'File bukan JSON yang valid.' };
      e.target.value = '';
      return;
    }

    const cntRoles = Array.isArray(parsed.roles) ? parsed.roles.length : 0;
    const cntInsts = Array.isArray(parsed.installations) ? parsed.installations.length : 0;
    const cntUnits = Array.isArray(parsed.units) ? parsed.units.length : 0;
    const cntReports = Array.isArray(parsed.shift_reports) ? parsed.shift_reports.length : 0;
    const cntRosters = parsed.shift_rosters
      ? Array.isArray(parsed.shift_rosters)
        ? parsed.shift_rosters.length
        : Object.keys(parsed.shift_rosters).length
      : 0;
    const cntRoleTasks = Array.isArray(parsed.role_tasks) ? parsed.role_tasks.length : 0;
    const cntDailyPlans = Array.isArray(parsed.daily_activity_plans)
      ? parsed.daily_activity_plans.length
      : 0;
    const cntTokens = Array.isArray(parsed.registration_tokens)
      ? parsed.registration_tokens.length
      : 0;

    const okRestore = await confirmDialog({
      title: 'Pulihkan Data Backup?',
      html: `
        <div class="text-left text-sm space-y-1.5">
          <p>Pulihkan data dari <strong>${escapeHtml(file.name)}</strong>?</p>
          <ul class="list-disc pl-5 text-xs text-slate-600 space-y-0.5">
            <li>${cntRoles} role, ${cntInsts} instalasi, ${cntUnits} ruangan</li>
            <li>${cntReports} laporan shift, ${cntRosters} tanggal roster</li>
            <li>${cntRoleTasks} uraian tugas, ${cntDailyPlans} rencana kegiatan, ${cntTokens} token registrasi</li>
            <li>Pengaturan jam jaga, identitas instansi, hari libur &amp; pengumuman (jika ada)</li>
          </ul>
          <p class="text-xs text-slate-500 pt-1">Data dengan ID sama akan digabung/diperbarui (merge).</p>
        </div>
      `,
      confirmText: 'Ya, Pulihkan',
      icon: 'warning'
    });
    if (!okRestore) {
      restoreResult = null;
      e.target.value = '';
      return;
    }

    restoreResult = { kind: 'info', text: 'Memulihkan data backup...' };

    try {
      const [sum, clientIp] = await Promise.all([
        restoreSystemBackup(parsed, currentUser, {
          saveRoleConfig,
          saveInstallation,
          saveUnitConfig,
          restoreRostersMap
        }),
        getClientIpAddress()
      ]);
      const detailText = `${file.name} (${sum.roles} role, ${sum.installations} instalasi, ${sum.units} ruangan, ${sum.reports} laporan, ${sum.rosters} roster, ${sum.roleTasks || 0} tugas, ${sum.dailyPlans || 0} kegiatan, ${sum.tokens || 0} token, ${sum.settings} pengaturan)`;
      await Promise.all([
        recordAuditLog(
          {
            action: 'RESTORE_JSON',
            target: file.name,
            detail: detailText,
            ipAddress: clientIp
          },
          currentUser
        ),
        recordBackupRestoreHistory(
          {
            type: 'restore',
            format: 'JSON',
            target: file.name,
            detail: detailText,
            ipAddress: clientIp
          },
          currentUser
        )
      ]);
      await Promise.all([
        callbacks.onRefreshRoles?.(),
        callbacks.onRefreshInstallations?.(),
        callbacks.onRefreshUnits?.()
      ]);
      const [latestAnn, latestProfile, latestLoc, latestHols] = await Promise.all([
        getAnnouncement().catch(() => null),
        getInstitutionProfile({ forceRefresh: true }).catch(() => null),
        getLocationConfig({ forceRefresh: true }).catch(() => null),
        getHolidays().catch(() => null)
      ]);
      if (latestAnn) callbacks.onAnnouncementUpdated?.(latestAnn);
      if (latestProfile) callbacks.onInstitutionUpdated?.(latestProfile);
      if (latestLoc) callbacks.onLocationConfigUpdated?.(latestLoc);
      if (latestHols) callbacks.onHolidaysUpdated?.(latestHols);

      restoreResult = {
        kind: 'success',
        text: `Restore selesai: ${sum.roles} role, ${sum.installations} instalasi, ${sum.units} ruangan, ${sum.reports} laporan, ${sum.rosters} roster, ${sum.roleTasks || 0} uraian tugas, ${sum.dailyPlans || 0} kegiatan, ${sum.tokens || 0} token, ${sum.settings} pengaturan dipulihkan.`
      };
      callbacks.onToast('Restore backup JSON berhasil.', 'success');
      await loadBackupHistory();
    } catch (err) {
      restoreResult = { kind: 'error', text: err?.message || 'Gagal melakukan restore backup.' };
      callbacks.onToast(err?.message || 'Gagal melakukan restore backup.', 'error');
    } finally {
      e.target.value = '';
    }
  }

  onMount(() => {
    loadBackupHistory(false);
  });
</script>

<div class="space-y-4">
  <div class="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900 space-y-1">
    <div class="font-bold">Catatan Strategi Backup Skala Besar (1.200+ Pegawai)</div>
    <p class="leading-relaxed">
      Backup JSON di browser cocok untuk konfigurasi dan skala data awal. Saat volume laporan
      harian mencapai puluhan hingga ratusan ribu dokumen, disarankan mengaktifkan
      <strong>Firestore Scheduled Export (Cloud Storage)</strong> pada paket Blaze agar backup
      tetap stabil tanpa membebani memori browser.
    </p>
  </div>

  <!-- Reminder Banner -->
  {#if reminderState.kind === 'loading'}
    <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
      Memeriksa status backup terakhir...
    </div>
  {:else if reminderState.kind === 'none'}
    <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
      <strong>Pengingat Backup Berkala:</strong> Belum ada riwayat backup database. Disarankan mengunduh Backup Lengkap (JSON) secara rutin minimal 1x seminggu.
    </div>
  {:else if reminderState.kind === 'overdue'}
    <div class="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
      <strong>Pengingat Backup Berkala:</strong> Backup terakhir dilakukan <strong>{reminderState.daysAgo} hari yang lalu</strong> ({formatBackupDateTime(reminderState.lastBackup?.timestamp)} oleh {reminderState.lastBackup?.actorName || '-'}). Segera lakukan backup terbaru.
    </div>
  {:else}
    <div class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
      <strong>Status Backup Aman:</strong> Backup terakhir dilakukan {reminderState.daysAgo === 0 ? 'hari ini' : `${reminderState.daysAgo} hari yang lalu`} ({formatBackupDateTime(reminderState.lastBackup?.timestamp)} oleh {reminderState.lastBackup?.actorName || '-'}).
    </div>
  {/if}

  <!-- Card Backup & Restore -->
  <div class="card p-4 space-y-3 max-w-xl">
    <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">
      Backup &amp; Restore Database
    </h3>
    <p class="text-xs text-slate-500">
      Unduh salinan lengkap database (operasional shift v2: briefing, inspeksi lapangan, insiden, instrumen; ruangan, instalasi, user, role, uraian tugas, kegiatan harian, laporan cleaner, sarpras, token registrasi, roster jaga, pengaturan &amp; audit log) atau pulihkan data dari file backup JSON.
    </p>
    <div class="space-y-2 pt-1">
      <button
        type="button"
        disabled={backingUp}
        onclick={handleBackupJson}
        class="btn-primary touch-manipulation w-full py-2.5 sm:py-2 text-xs sm:text-sm"
      >
        {backingUp ? 'Menyiapkan Backup...' : 'Unduh Backup Lengkap (JSON)'}
      </button>
    </div>
    <div class="border-t border-slate-100 pt-2.5 space-y-1.5">
      <label class="label-field mb-0" for="restore-json-file">Restore dari File Backup (JSON)</label>
      <input
        id="restore-json-file"
        type="file"
        accept=".json,application/json"
        onchange={handleRestoreFile}
        class="block w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-amber-50 file:text-amber-800 hover:file:bg-amber-100"
      />
      {#if restoreResult}
        <div
          class="text-xs rounded-lg p-2.5 {restoreResult.kind === 'success'
            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            : restoreResult.kind === 'error'
              ? 'bg-rose-50 text-rose-700 border border-rose-200'
              : 'bg-slate-100 text-slate-700'}"
        >
          {restoreResult.text}
        </div>
      {/if}
    </div>
  </div>

  <!-- Riwayat Backup & Restore -->
  <div class="card p-4 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
      <div class="flex items-center gap-2">
        <h3 class="text-sm font-bold text-slate-800">Riwayat Backup &amp; Restore</h3>
        <span class="badge-slate">{filteredHistory.length} / {historyItems.length}</span>
      </div>
      <div class="flex items-center gap-2 w-full sm:w-auto">
        <select
          class="input-field py-2 sm:py-1 text-base sm:text-xs flex-1 sm:w-40"
          bind:value={historyTypeFilter}
        >
          <option value="ALL">Semua Jenis</option>
          <option value="backup">Backup</option>
          <option value="restore">Restore</option>
        </select>
        <button
          type="button"
          onclick={() => loadBackupHistory(true)}
          class="btn-secondary touch-manipulation shrink-0 text-xs px-3 py-2 sm:py-1"
        >
          Muat Ulang
        </button>
      </div>
    </div>

    {#if loadingHistory}
      <div class="py-4 text-center text-xs text-slate-500">Memuat riwayat backup &amp; restore...</div>
    {:else if filteredHistory.length === 0}
      <div class="py-6 text-center text-xs text-slate-500">Belum ada riwayat backup atau restore.</div>
    {:else}
      <!-- Mobile Cards -->
      <div class="md:hidden space-y-2">
        {#each filteredHistory as item, idx (item.id || idx)}
          <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-1.5 text-xs">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                {#if item.type === 'restore'}
                  <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">Restore</span>
                {:else}
                  <span class="inline-flex items-center rounded-full bg-teal-100 text-teal-800 px-2 py-0.5 text-[11px] font-semibold">Backup</span>
                {/if}
                {#if item.format}
                  <span class="text-[10px] font-mono text-slate-500">{item.format}</span>
                {/if}
              </div>
              <span class="text-[11px] text-slate-500">{formatBackupDateTime(item.timestamp)}</span>
            </div>
            <div class="font-semibold text-slate-800">
              {item.actorName || '-'}
              <span class="text-[10px] uppercase text-slate-400 font-normal">({item.actorRole || '-'})</span>
            </div>
            <div class="flex items-center gap-1.5 text-[11px] text-slate-600">
              <span class="text-slate-400">IP:</span>
              <span class="font-mono text-slate-700">{item.ipAddress || '-'}</span>
            </div>
            {#if item.detail || item.target}
              <div class="text-[11px] text-slate-600 break-words">{item.detail || item.target}</div>
            {/if}
          </div>
        {/each}
      </div>

      <!-- Desktop Table -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-xs">
          <thead>
            <tr class="border-b border-slate-200 uppercase text-slate-500">
              <th class="py-2 px-2 text-left">Tanggal &amp; Jam</th>
              <th class="py-2 px-2 text-left">Jenis</th>
              <th class="py-2 px-2 text-left">Nama Pelaku</th>
              <th class="py-2 px-2 text-left">IP</th>
              <th class="py-2 px-2 text-left">Keterangan</th>
            </tr>
          </thead>
          <tbody>
            {#each filteredHistory as item, idx (item.id || idx)}
              <tr class="border-b border-slate-100">
                <td class="py-2.5 px-2 whitespace-nowrap text-slate-700">
                  {formatBackupDateTime(item.timestamp)}
                </td>
                <td class="py-2.5 px-2 whitespace-nowrap">
                  {#if item.type === 'restore'}
                    <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">Restore</span>
                  {:else}
                    <span class="inline-flex items-center rounded-full bg-teal-100 text-teal-800 px-2 py-0.5 text-[11px] font-semibold">Backup</span>
                  {/if}
                  {#if item.format}
                    <span class="ml-1 text-[10px] font-mono text-slate-500">{item.format}</span>
                  {/if}
                </td>
                <td class="py-2.5 px-2 font-medium text-slate-800">
                  {item.actorName || '-'}
                  <span class="text-[10px] uppercase text-slate-400">({item.actorRole || '-'})</span>
                </td>
                <td class="py-2.5 px-2 whitespace-nowrap font-mono text-slate-600">
                  {item.ipAddress || '-'}
                </td>
                <td class="py-2.5 px-2 text-slate-600">{item.detail || item.target || '-'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</div>
