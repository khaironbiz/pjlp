<script>
  import { untrack } from 'svelte';
  import CleanerBuildingRecapSection from '../components/CleanerBuildingRecapSection.svelte';
  import CleanerPlacementPickerModal from '../components/CleanerPlacementPickerModal.svelte';
  import { getDynamicLocationConfig } from '../data/defaultUnits.js';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    getRoleShiftSchedules,
    getShiftsForRole,
    recordAuditLog
  } from '../services/adminService.js';
  import {
    canManageRole,
    getManagedRolesMessage,
    userHasAnyRole
  } from '../services/authService.js';
  import {
    assignCleanerPlacement,
    computeBuildingFloorRecap,
    computePlacementCoverage,
    copyPlacementsFromDate,
    deleteCleanerPlacement,
    formatPlacementsWhatsApp,
    getCleanerPlacementsByDate,
    getPlacementStatusMeta,
    getPreviousDateISO,
    getTomorrowDateISO,
    reviewCleanerPlacement
  } from '../services/cleanerPlacementService.js';
  import { queryCleanerReports } from '../services/cleanerReportService.js';
  import { getRosterByDate, normalizeShiftSlots } from '../services/rosterService.js';
  import { confirmDialog, promptDialog } from '../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../utils/format.js';

  let { state: appState, callbacks, initialDate = '', initialShift = '' } = $props();

  const todayISO = getTodayISO();
  const tomorrowISO = getTomorrowDateISO(todayISO);

  let currentUser = $derived(appState.currentUser);
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));
  let allCleanerUsers = $derived(
    (appState.users || [])
      .filter((u) => u.active !== false && userHasAnyRole(u, ['cleaner']))
      .map((u) => ({
        uid: u.uid,
        name: u.displayName || u.username || u.uid,
        nip: u.nip || ''
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
  );

  let isManajemenOnly = $derived(
    userHasAnyRole(currentUser, ['manajemen']) &&
      !userHasAnyRole(currentUser, ['admin'])
  );
  let canManageCleaner = $derived(canManageRole(currentUser, 'cleaner'));
  let canManage = $derived(canManageCleaner);
  let canReview = $derived(
    canManageCleaner || userHasAnyRole(currentUser, ['supervisor'])
  );

  let selectedDate = $state(untrack(() => initialDate || todayISO));
  let selectedShift = $state(untrack(() => initialShift || 'P'));
  let viewMode = $state('by-cleaner'); // 'by-cleaner' | 'by-room' | 'by-building'
  let searchQuery = $state('');

  let shiftsCfg = $state(DEFAULT_ROLE_SHIFT_LIST);
  let placements = $state([]);
  let dayAllShiftPlacements = $state([]);
  let cleanerReports = $state([]);
  let scheduledCleaners = $state([]);
  let loading = $state(true);
  let busy = $state(false);

  // Modal state
  let modalOpen = $state(false);
  let modalMode = $state('assign'); // 'assign' | 'edit' | 'approve-edit'
  let editingPlacement = $state(null);
  let modalInitialUnitIds = $state([]);
  let modalInitialCleanerUid = $state('');
  let modalInitialNote = $state('');
  let modalSaving = $state(false);

  let activeShiftMeta = $derived(
    shiftsCfg.find((s) => s.code === selectedShift) || {
      code: selectedShift,
      label: `Shift ${selectedShift}`
    }
  );

  let scheduledUidSet = $derived(new Set(scheduledCleaners.map((c) => c.uid)));

  let cleanerSelectOptions = $derived.by(() => {
    return allCleanerUsers
      .map((c) => ({ ...c, scheduled: scheduledUidSet.has(c.uid) }))
      .sort((a, b) => {
        if (a.scheduled !== b.scheduled) return a.scheduled ? -1 : 1;
        return a.name.localeCompare(b.name, 'id');
      });
  });

  let coverage = $derived(
    computePlacementCoverage({
      placements,
      activeUnits,
      cleanerReports,
      scheduledCleaners
    })
  );

  let dailyBuildingRecap = $derived(
    computeBuildingFloorRecap({
      placements: dayAllShiftPlacements,
      activeUnits,
      locationConfig: getDynamicLocationConfig(),
      shiftsCfg
    })
  );

  let proposedPlacements = $derived(
    placements
      .filter((p) => p.status === 'proposed')
      .map((p) => ({
        placement: p,
        prog: coverage.perPlacementProgress.get(p.placementId) || {
          totalRooms: (p.units || []).length,
          reportedRooms: 0,
          unitStatuses: []
        }
      }))
  );

  let filteredPlacements = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? placements
      : placements.filter((p) => {
          const unitNames = (p.units || []).map((u) => u.unitName).join(' ');
          const hay = `${p.cleaner?.name || ''} ${unitNames} ${p.note || ''}`.toLowerCase();
          return hay.includes(q);
        });
    return list.map((p) => ({
      placement: p,
      meta: getPlacementStatusMeta(p.status),
      prog: coverage.perPlacementProgress.get(p.placementId) || {
        totalRooms: (p.units || []).length,
        reportedRooms: 0,
        unitStatuses: []
      }
    }));
  });

  let filteredRoomRows = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return coverage.roomRows;
    return coverage.roomRows.filter((row) => {
      const cleanerNames = row.cleaners.map((c) => c.name).join(' ');
      const hay = `${row.unit.name || ''} ${row.unit.building || ''} ${row.unit.floor || ''} ${cleanerNames}`.toLowerCase();
      return hay.includes(q);
    });
  });

  async function loadData() {
    if (!selectedDate) return;
    loading = true;
    try {
      const [yearStr, monthStr] = selectedDate.split('-');
      const [allRoleScheds, allDayPlacements, rosterDoc, monthReports] = await Promise.all([
        getRoleShiftSchedules().catch(() => ({})),
        getCleanerPlacementsByDate(selectedDate, null),
        getRosterByDate(selectedDate, 'cleaner').catch(() => null),
        queryCleanerReports({
          year: Number(yearStr),
          month: Number(monthStr)
        }).catch(() => [])
      ]);

      shiftsCfg = getShiftsForRole('cleaner', allRoleScheds);
      if (shiftsCfg.length > 0 && !shiftsCfg.some((s) => s.code === selectedShift)) {
        selectedShift = shiftsCfg[0].code;
      }

      dayAllShiftPlacements = allDayPlacements || [];
      placements = dayAllShiftPlacements.filter(
        (p) => String(p.shiftCode || '').toUpperCase() === selectedShift
      );
      scheduledCleaners = normalizeShiftSlots(rosterDoc?.shifts?.[selectedShift]);
      cleanerReports = (monthReports || []).filter(
        (r) => r.date === selectedDate && String(r.shiftCode || '').toUpperCase() === selectedShift
      );
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal memuat penempatan Cleaner.', 'error');
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void selectedDate;
    void selectedShift;
    untrack(() => loadData());
  });

  function openAssignModal(prefillUnitId = '') {
    modalMode = 'assign';
    editingPlacement = null;
    modalInitialCleanerUid = '';
    modalInitialUnitIds = prefillUnitId ? [prefillUnitId] : [];
    modalInitialNote = '';
    modalOpen = true;
  }

  function openEditModal(placement, mode = 'edit') {
    modalMode = mode;
    editingPlacement = placement;
    modalInitialCleanerUid = placement.cleaner?.uid || '';
    modalInitialUnitIds = Array.isArray(placement.unitIds) ? [...placement.unitIds] : [];
    modalInitialNote = placement.note || '';
    modalOpen = true;
  }

  async function handleModalSave({ cleanerUid, unitIds, note }) {
    modalSaving = true;
    try {
      if (modalMode === 'approve-edit' && editingPlacement) {
        await reviewCleanerPlacement(
          {
            placementId: editingPlacement.placementId,
            decision: 'approved',
            reviewNote: note || 'Disetujui dengan penyesuaian ruangan',
            unitIds,
            allUnits: activeUnits
          },
          currentUser
        );
        await recordAuditLog(
          {
            action: 'APPROVE_CLEANER_PLACEMENT',
            target: editingPlacement.placementId,
            detail: `Menyetujui & menyesuaikan penempatan ${editingPlacement.cleaner?.name} (${unitIds.length} ruangan)`
          },
          currentUser
        );
        callbacks?.onToast?.('Penempatan disesuaikan & disetujui.', 'success');
      } else {
        const targetCleaner =
          allCleanerUsers.find((c) => c.uid === cleanerUid) || editingPlacement?.cleaner;
        if (!targetCleaner?.uid) throw new Error('Petugas Cleaner tidak ditemukan.');
        const saved = await assignCleanerPlacement(
          {
            date: selectedDate,
            shiftCode: selectedShift,
            shiftLabel: `${activeShiftMeta.label} (${selectedShift})`,
            cleaner: targetCleaner,
            unitIds,
            allUnits: activeUnits,
            note
          },
          currentUser
        );
        await recordAuditLog(
          {
            action: 'ASSIGN_CLEANER_PLACEMENT',
            target: saved.placementId,
            detail: `Menugaskan ${targetCleaner.name} ke ${unitIds.length} ruangan (${selectedDate} shift ${selectedShift})`
          },
          currentUser
        );
        callbacks?.onToast?.('Penempatan harian berhasil disimpan.', 'success');
      }
      modalOpen = false;
      await loadData();
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menyimpan penempatan.', 'error');
    } finally {
      modalSaving = false;
    }
  }

  async function handleQuickApprove(placement) {
    const ok = await confirmDialog({
      title: 'Setujui Penempatan Cleaner?',
      text: `Setujui penempatan ${placement.cleaner?.name} di ${(placement.units || []).length} ruangan (${(placement.units || []).map((u) => u.unitName).join(', ')})?`,
      confirmText: 'Ya, Setujui',
      icon: 'question'
    });
    if (!ok) return;
    busy = true;
    try {
      await reviewCleanerPlacement(
        {
          placementId: placement.placementId,
          decision: 'approved',
          reviewNote: ''
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'APPROVE_CLEANER_PLACEMENT',
          target: placement.placementId,
          detail: `Menyetujui penempatan ${placement.cleaner?.name} (${selectedDate} shift ${selectedShift})`
        },
        currentUser
      );
      callbacks?.onToast?.(`Penempatan ${placement.cleaner?.name} disetujui.`, 'success');
      await loadData();
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menyetujui penempatan.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleQuickReject(placement) {
    const reason = await promptDialog({
      title: 'Tolak Pengajuan Penempatan',
      text: `Tuliskan alasan penolakan untuk ${placement.cleaner?.name} agar Cleaner dapat mengajukan ulang:`,
      inputPlaceholder: 'Contoh: Ruangan sudah penuh, silakan pindah ke Lt. 2...',
      confirmText: 'Tolak Pengajuan',
      danger: true
    });
    if (reason === null) return;
    if (!reason.trim()) {
      callbacks?.onToast?.('Alasan penolakan wajib diisi.', 'error');
      return;
    }
    busy = true;
    try {
      await reviewCleanerPlacement(
        {
          placementId: placement.placementId,
          decision: 'rejected',
          reviewNote: reason.trim()
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'REJECT_CLEANER_PLACEMENT',
          target: placement.placementId,
          detail: `Menolak penempatan ${placement.cleaner?.name}: ${reason.trim()}`
        },
        currentUser
      );
      callbacks?.onToast?.(`Pengajuan ${placement.cleaner?.name} ditolak.`, 'success');
      await loadData();
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menolak pengajuan.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleDeletePlacement(placement) {
    const ok = await confirmDialog({
      title: 'Hapus Penempatan?',
      text: `Hapus penempatan ${placement.cleaner?.name} pada ${formatDateID(selectedDate)} shift ${selectedShift}?`,
      confirmText: 'Ya, Hapus',
      danger: true,
      icon: 'warning'
    });
    if (!ok) return;
    busy = true;
    try {
      await deleteCleanerPlacement(placement.placementId);
      await recordAuditLog(
        {
          action: 'DELETE_CLEANER_PLACEMENT',
          target: placement.placementId,
          detail: `Menghapus penempatan ${placement.cleaner?.name} (${selectedDate} shift ${selectedShift})`
        },
        currentUser
      );
      callbacks?.onToast?.('Penempatan dihapus.', 'success');
      await loadData();
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menghapus penempatan.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleCopyYesterday() {
    const prevDate = getPreviousDateISO(selectedDate);
    if (!prevDate) return;
    const ok = await confirmDialog({
      title: 'Salin Penempatan Kemarin?',
      text: `Salin seluruh penempatan aktif (Ditugaskan/Disetujui) dari ${formatDateID(prevDate)} shift ${selectedShift} ke ${formatDateID(selectedDate)}? Cleaner yang sudah memiliki penempatan pada tanggal tujuan tidak akan ditimpa.`,
      confirmText: 'Ya, Salin',
      icon: 'question'
    });
    if (!ok) return;
    busy = true;
    try {
      const res = await copyPlacementsFromDate(
        {
          sourceDate: prevDate,
          targetDate: selectedDate,
          shiftCode: selectedShift,
          shiftLabel: `${activeShiftMeta.label} (${selectedShift})`,
          allUnits: activeUnits
        },
        currentUser
      );
      if (res.copiedCount === 0) {
        callbacks?.onToast?.(
          'Tidak ada penempatan baru yang disalin (data kemarin kosong atau semua sudah terisi).',
          'info'
        );
      } else {
        await recordAuditLog(
          {
            action: 'COPY_CLEANER_PLACEMENTS',
            target: `${selectedDate}__${selectedShift}`,
            detail: `Menyalin ${res.copiedCount} penempatan dari ${prevDate} ke ${selectedDate} shift ${selectedShift}`
          },
          currentUser
        );
        callbacks?.onToast?.(
          `Berhasil menyalin ${res.copiedCount} penempatan Cleaner dari kemarin.`,
          'success'
        );
        await loadData();
      }
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal menyalin penempatan.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleCopyWa() {
    const text = formatPlacementsWhatsApp({
      date: selectedDate,
      shiftLabel: `${activeShiftMeta.label} (${selectedShift})`,
      placements,
      uncoveredUnits: coverage.uncoveredUnits
    });
    try {
      await navigator.clipboard.writeText(text);
      callbacks?.onToast?.('Rekap penempatan Cleaner disalin ke clipboard (siap tempel WA).', 'success');
    } catch {
      callbacks?.onToast?.('Gagal menyalin ke clipboard.', 'error');
    }
  }

  function reportStatusBadge(rep) {
    if (!rep) return { text: 'Belum Lapor', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    if (rep.status === 'approved') return { text: 'Disetujui ✓', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    if (rep.status === 'submitted') return { text: 'Terkirim', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
    if (rep.status === 'revision') return { text: 'Revisi', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    return { text: 'Draft', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
</script>

<div class="space-y-4">
  {#if isManajemenOnly && !canManageCleaner}
    <div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
      {getManagedRolesMessage('Cleaner')}
    </div>
  {/if}
  <!-- Header & Filter Periode -->
  <div class="card p-4 bg-white border-slate-200 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div>
        <h2 class="text-base sm:text-lg font-bold text-slate-800">Penempatan Tugas Harian Cleaner</h2>
        <p class="text-xs text-slate-500">
          Atur pembagian ruangan harian Cleaner, tinjau pengajuan mandiri, dan pantau area belum ter-cover.
        </p>
      </div>
      <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
        {#if canManage}
          <button
            type="button"
            onclick={() => openAssignModal('')}
            disabled={busy}
            class="w-full sm:w-auto rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold touch-manipulation"
          >
            + Beri Tugas Penempatan
          </button>
          <button
            type="button"
            onclick={handleCopyYesterday}
            disabled={busy}
            class="w-full sm:w-auto rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 px-3.5 py-2.5 text-xs sm:text-sm font-semibold touch-manipulation"
          >
            Salin Kemarin
          </button>
        {/if}
        <button
          type="button"
          onclick={handleCopyWa}
          class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3.5 py-2.5 text-xs sm:text-sm font-semibold touch-manipulation"
        >
          Salin Rekap WA
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
      <div>
        <label for="cp-date" class="block text-[11px] font-semibold text-slate-600 mb-1">
          Tanggal Penempatan
        </label>
        <div class="flex items-center gap-1.5">
          <input id="cp-date" type="date" bind:value={selectedDate} class="input-field flex-1" />
        </div>
        <div class="flex gap-1.5 mt-1.5">
          <button
            type="button"
            onclick={() => (selectedDate = todayISO)}
            class="rounded-md px-2 py-1 text-[11px] font-semibold touch-manipulation {selectedDate === todayISO
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}"
          >
            Hari Ini
          </button>
          {#if canManage}
            <button
              type="button"
              onclick={() => (selectedDate = tomorrowISO)}
              class="rounded-md px-2 py-1 text-[11px] font-semibold touch-manipulation {selectedDate === tomorrowISO
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}"
            >
              Besok (H+1)
            </button>
          {/if}
        </div>
      </div>

      <div>
        <label for="cp-shift" class="block text-[11px] font-semibold text-slate-600 mb-1">
          Shift Cleaner
        </label>
        <select id="cp-shift" bind:value={selectedShift} class="input-field">
          {#each shiftsCfg as s (s.code)}
            <option value={s.code}>{s.label} ({s.code})</option>
          {/each}
        </select>
      </div>

      <div>
        <label for="cp-search" class="block text-[11px] font-semibold text-slate-600 mb-1">
          Cari Petugas / Ruangan
        </label>
        <input
          id="cp-search"
          type="search"
          bind:value={searchQuery}
          placeholder="Ketik nama cleaner atau ruangan..."
          class="input-field"
        />
      </div>
    </div>
  </div>

  <!-- 4 Kartu Ringkasan KPI -->
  <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
    <div class="card p-3 bg-white border-slate-200">
      <div class="text-[11px] text-slate-500 font-medium">Cleaner Ditempatkan</div>
      <div class="text-xl font-bold text-slate-800 mt-0.5">{coverage.placedCleanersCount}</div>
      <div class="text-[11px] text-slate-500 mt-0.5">
        Roster terjadwal: <strong>{coverage.scheduledCleanersCount}</strong>
      </div>
    </div>

    <div
      class="card p-3 border {coverage.proposedCount > 0
        ? 'bg-amber-50 border-amber-300'
        : 'bg-white border-slate-200'}"
    >
      <div class="text-[11px] font-medium {coverage.proposedCount > 0 ? 'text-amber-800' : 'text-slate-500'}">
        Menunggu Persetujuan
      </div>
      <div class="text-xl font-bold mt-0.5 {coverage.proposedCount > 0 ? 'text-amber-900' : 'text-slate-800'}">
        {coverage.proposedCount}
      </div>
      <div class="text-[11px] text-slate-500 mt-0.5">Pengajuan / backup cleaner</div>
    </div>

    <div
      class="card p-3 border {coverage.uncoveredUnits.length > 0
        ? 'bg-rose-50 border-rose-200'
        : 'bg-emerald-50 border-emerald-200'}"
    >
      <div
        class="text-[11px] font-medium {coverage.uncoveredUnits.length > 0
          ? 'text-rose-800'
          : 'text-emerald-800'}"
      >
        Ruangan Belum Ter-cover
      </div>
      <div
        class="text-xl font-bold mt-0.5 {coverage.uncoveredUnits.length > 0
          ? 'text-rose-900'
          : 'text-emerald-900'}"
      >
        {coverage.uncoveredUnits.length}
      </div>
      <div class="text-[11px] text-slate-600 mt-0.5">
        Ter-cover: <strong>{coverage.coveredUnitsCount}/{coverage.totalUnitsCount}</strong>
      </div>
    </div>

    <div class="card p-3 bg-white border-slate-200">
      <div class="text-[11px] text-slate-500 font-medium">Realisasi Laporan</div>
      <div class="text-xl font-bold text-teal-800 mt-0.5">
        {coverage.reportedRoomSlots}/{coverage.totalAssignedRoomSlots}
      </div>
      <div class="text-[11px] text-slate-500 mt-0.5">Ruangan sudah lapor shift ini</div>
    </div>
  </div>

  <!-- Strip Ringkas Jumlah Cleaner per Gedung (P / S / M) -->
  {#if !loading && dailyBuildingRecap.buildings.length > 0}
    <div class="card p-3 bg-slate-50/70 border-slate-200 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-bold text-slate-700">
          Sebaran Cleaner per Gedung ({formatDateID(selectedDate)})
        </span>
        <button
          type="button"
          onclick={() => (viewMode = 'by-building')}
          class="text-xs font-semibold text-teal-700 hover:underline touch-manipulation"
        >
          Lihat Rekap Lantai (Harian / Bulanan / Tahunan) →
        </button>
      </div>
      <div class="flex gap-2 overflow-x-auto flex-nowrap sm:flex-wrap pb-0.5">
        {#each dailyBuildingRecap.buildings as b (b.id)}
          <button
            type="button"
            onclick={() => (viewMode = 'by-building')}
            class="shrink-0 rounded-xl bg-white border border-slate-200 hover:border-teal-300 px-3 py-2 text-left transition-colors touch-manipulation"
          >
            <div class="text-xs font-bold text-slate-800">
              {b.label}: <span class="text-teal-700">{b.uniqueCleanersCount}</span>
            </div>
            <div class="text-[10px] text-slate-500 mt-0.5">
              {dailyBuildingRecap.shifts.map((s) => `${s.code}: ${b.shiftCounts[s.code] || 0}`).join(' | ')}
            </div>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500 bg-white">
      Memuat data penempatan Cleaner...
    </div>
  {:else}
    <!-- Panel Ruangan Kosong / Belum Ada Cleaner -->
    {#if coverage.uncoveredUnits.length > 0}
      <div class="card p-4 bg-rose-50/60 border-rose-200 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-xs sm:text-sm font-bold text-rose-900">
            Ruangan Belum Ada Cleaner ({coverage.uncoveredUnits.length})
          </h3>
          {#if canManage}
            <span class="text-[11px] text-rose-700">Ketuk ruangan untuk langsung menugaskan</span>
          {/if}
        </div>
        <div class="flex flex-wrap gap-1.5">
          {#each coverage.uncoveredUnits as u (u.unitId)}
            {#if canManage}
              <button
                type="button"
                onclick={() => openAssignModal(u.unitId)}
                class="rounded-full bg-white hover:bg-rose-100 border border-rose-300 text-rose-900 px-3 py-1.5 text-xs font-semibold touch-manipulation transition-colors"
              >
                + {u.name}
              </button>
            {:else}
              <span class="rounded-full bg-white border border-rose-200 text-rose-800 px-3 py-1 text-xs font-medium">
                {u.name}
              </span>
            {/if}
          {/each}
        </div>
      </div>
    {/if}

    <!-- Antrean Pengajuan Cleaner -->
    {#if proposedPlacements.length > 0}
      <div class="card p-4 bg-amber-50/70 border-amber-300 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-amber-900">
            Antrean Pengajuan Penempatan ({proposedPlacements.length})
          </h3>
          <span class="text-[11px] text-amber-800">
            Cleaner tetap dapat mengisi checklist selama menunggu persetujuan
          </span>
        </div>

        <div class="space-y-2.5">
          {#each proposedPlacements as item (item.placement.placementId)}
            <div class="rounded-xl bg-white border border-amber-200 p-3.5 space-y-2.5 shadow-sm">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div class="text-sm font-bold text-slate-800">
                    {item.placement.cleaner?.name || '-'}
                    {#if scheduledUidSet.has(item.placement.cleaner?.uid)}
                      <span class="ml-1 inline-flex rounded-full bg-teal-50 border border-teal-200 text-teal-700 px-2 py-0.5 text-[10px] font-semibold">
                        ★ Terjadwal
                      </span>
                    {/if}
                  </div>
                  <div class="text-xs text-slate-500">
                    {(item.placement.units || []).length} ruangan • Laporan masuk: <strong>{item.prog.reportedRooms}/{item.prog.totalRooms}</strong>
                  </div>
                </div>
                <span class="inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border-amber-200">
                  Menunggu Persetujuan
                </span>
              </div>

              <div class="flex flex-wrap gap-1.5">
                {#each item.prog.unitStatuses as u (u.unitId)}
                  <span class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs bg-slate-50 border-slate-200 text-slate-800">
                    <span class="font-semibold">{u.unitName}</span>
                    {#if u.addedBy === 'cleaner' && (item.placement.baseAssignedUnitIds || []).length > 0}
                      <span class="text-[10px] font-bold text-amber-700">(Tambahan)</span>
                    {/if}
                    <span class="rounded px-1.5 py-0.5 text-[10px] font-semibold border {reportStatusBadge(u.report).cls}">
                      {reportStatusBadge(u.report).text}
                    </span>
                  </span>
                {/each}
              </div>

              {#if item.placement.note}
                <div class="text-xs text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5">
                  <span class="font-semibold">Catatan:</span> {item.placement.note}
                </div>
              {/if}

              {#if canReview}
                <div class="flex flex-col sm:flex-row gap-2 pt-1">
                  <button
                    type="button"
                    onclick={() => handleQuickApprove(item.placement)}
                    disabled={busy}
                    class="w-full sm:w-auto rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs font-semibold touch-manipulation"
                  >
                    ✓ Setujui Penempatan
                  </button>
                  {#if canManage}
                    <button
                      type="button"
                      onclick={() => openEditModal(item.placement, 'approve-edit')}
                      disabled={busy}
                      class="w-full sm:w-auto rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 px-3.5 py-2 text-xs font-semibold touch-manipulation"
                    >
                      Ubah & Setujui
                    </button>
                  {/if}
                  <button
                    type="button"
                    onclick={() => handleQuickReject(item.placement)}
                    disabled={busy}
                    class="w-full sm:w-auto rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 px-3.5 py-2 text-xs font-semibold touch-manipulation"
                  >
                    ✗ Tolak
                  </button>
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Toggle Tampilan Daftar -->
    <div class="card p-4 bg-white border-slate-200 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex gap-1.5 overflow-x-auto flex-nowrap">
          <button
            type="button"
            onclick={() => (viewMode = 'by-cleaner')}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold transition-colors {viewMode === 'by-cleaner'
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Per Petugas ({filteredPlacements.length})
          </button>
          <button
            type="button"
            onclick={() => (viewMode = 'by-room')}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold transition-colors {viewMode === 'by-room'
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Per Ruangan ({filteredRoomRows.length})
          </button>
          <button
            type="button"
            onclick={() => (viewMode = 'by-building')}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold transition-colors {viewMode === 'by-building'
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Rekap Gedung &amp; Lantai
          </button>
        </div>
        <div class="text-xs text-slate-500">
          {formatDateID(selectedDate)} • {activeShiftMeta.label} ({selectedShift})
        </div>
      </div>

      {#if viewMode === 'by-cleaner'}
        {#if filteredPlacements.length === 0}
          <div class="py-8 text-center text-sm text-slate-400">
            Belum ada data penempatan Cleaner untuk tanggal & shift ini.
          </div>
        {:else}
          <!-- Mobile Card List -->
          <div class="space-y-2.5 md:hidden">
            {#each filteredPlacements as item (item.placement.placementId)}
              <div class="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-sm font-bold text-slate-800">{item.placement.cleaner?.name || '-'}</div>
                    <div class="text-xs text-slate-500">
                      Beban: <strong>{(item.placement.units || []).length} ruangan</strong> • Lapor:
                      <strong>{item.prog.reportedRooms}/{item.prog.totalRooms}</strong>
                    </div>
                  </div>
                  <span class="inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {item.meta.badgeClass}">
                    {item.meta.shortLabel}
                  </span>
                </div>

                <div class="flex flex-wrap gap-1.5">
                  {#each item.prog.unitStatuses as u (u.unitId)}
                    <span class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs bg-slate-50 border-slate-200">
                      <span class="font-medium text-slate-800">{u.unitName}</span>
                      <span class="rounded px-1.5 py-0.5 text-[10px] font-semibold border {reportStatusBadge(u.report).cls}">
                        {reportStatusBadge(u.report).text}
                      </span>
                    </span>
                  {/each}
                </div>

                {#if item.placement.note}
                  <div class="text-xs text-slate-600">Catatan: {item.placement.note}</div>
                {/if}
                {#if item.placement.reviewNote}
                  <div class="text-xs text-slate-500">
                    Review ({item.placement.reviewedBy?.name || '-'}): {item.placement.reviewNote}
                  </div>
                {/if}

                {#if canManage || (canReview && item.placement.status === 'proposed')}
                  <div class="flex flex-wrap gap-2 pt-1 border-t border-slate-100">
                    {#if item.placement.status === 'proposed' && canReview}
                      <button
                        type="button"
                        onclick={() => handleQuickApprove(item.placement)}
                        class="flex-1 rounded-lg bg-emerald-600 text-white px-3 py-2 text-xs font-semibold touch-manipulation"
                      >
                        Setujui
                      </button>
                    {/if}
                    {#if canManage}
                      <button
                        type="button"
                        onclick={() => openEditModal(item.placement, 'edit')}
                        class="flex-1 rounded-lg border border-slate-300 bg-white text-slate-700 px-3 py-2 text-xs font-semibold touch-manipulation"
                      >
                        Ubah
                      </button>
                      <button
                        type="button"
                        onclick={() => handleDeletePlacement(item.placement)}
                        class="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 px-3 py-2 text-xs font-semibold touch-manipulation"
                      >
                        Hapus
                      </button>
                    {/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>

          <!-- Desktop Table -->
          <div class="hidden md:block overflow-x-auto">
            <table class="w-full text-sm text-left border-collapse">
              <thead>
                <tr class="border-b border-slate-200 text-xs text-slate-500 uppercase bg-slate-50">
                  <th class="py-2.5 px-3">Petugas Cleaner</th>
                  <th class="py-2.5 px-3">Ruangan & Progres Laporan</th>
                  <th class="py-2.5 px-3 text-center">Beban</th>
                  <th class="py-2.5 px-3">Status</th>
                  {#if canManage || canReview}
                    <th class="py-2.5 px-3 text-right">Aksi</th>
                  {/if}
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                {#each filteredPlacements as item (item.placement.placementId)}
                  <tr class="hover:bg-slate-50/70">
                    <td class="py-3 px-3 align-top">
                      <div class="font-semibold text-slate-800">{item.placement.cleaner?.name || '-'}</div>
                      {#if scheduledUidSet.has(item.placement.cleaner?.uid)}
                        <span class="inline-flex mt-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-700 px-2 py-0.5 text-[10px] font-semibold">
                          ★ Terjadwal Roster
                        </span>
                      {/if}
                      {#if item.placement.note}
                        <div class="text-xs text-slate-500 mt-1 max-w-xs">{item.placement.note}</div>
                      {/if}
                    </td>
                    <td class="py-3 px-3 align-top">
                      <div class="flex flex-wrap gap-1.5">
                        {#each item.prog.unitStatuses as u (u.unitId)}
                          <span class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs bg-white border-slate-200">
                            <span class="font-medium text-slate-800">{u.unitName}</span>
                            <span class="rounded px-1.5 py-0.5 text-[10px] font-semibold border {reportStatusBadge(u.report).cls}">
                              {reportStatusBadge(u.report).text}
                            </span>
                          </span>
                        {/each}
                      </div>
                    </td>
                    <td class="py-3 px-3 align-top text-center whitespace-nowrap">
                      <div class="font-bold text-slate-800">{(item.placement.units || []).length}</div>
                      <div class="text-[11px] text-slate-500">
                        Lapor {item.prog.reportedRooms}/{item.prog.totalRooms}
                      </div>
                    </td>
                    <td class="py-3 px-3 align-top">
                      <span class="inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {item.meta.badgeClass}">
                        {item.meta.label}
                      </span>
                      {#if item.placement.reviewedBy?.name}
                        <div class="text-[11px] text-slate-500 mt-1">oleh {item.placement.reviewedBy.name}</div>
                      {/if}
                    </td>
                    {#if canManage || canReview}
                      <td class="py-3 px-3 align-top text-right whitespace-nowrap">
                        <div class="inline-flex gap-1.5">
                          {#if item.placement.status === 'proposed' && canReview}
                            <button
                              type="button"
                              onclick={() => handleQuickApprove(item.placement)}
                              class="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 text-xs font-semibold"
                            >
                              Setujui
                            </button>
                          {/if}
                          {#if canManage}
                            <button
                              type="button"
                              onclick={() => openEditModal(item.placement, 'edit')}
                              class="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-2.5 py-1.5 text-xs font-semibold"
                            >
                              Ubah
                            </button>
                            <button
                              type="button"
                              onclick={() => handleDeletePlacement(item.placement)}
                              class="rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 px-2.5 py-1.5 text-xs font-semibold"
                            >
                              Hapus
                            </button>
                          {/if}
                        </div>
                      </td>
                    {/if}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      {:else if viewMode === 'by-building'}
        <CleanerBuildingRecapSection
          {activeUnits}
          {shiftsCfg}
          initialDate={selectedDate}
          {callbacks}
        />
      {:else}
        <!-- Mode Per Ruangan -->
        <div class="space-y-2 md:hidden">
          {#each filteredRoomRows as row (row.unit.unitId)}
            <div
              class="rounded-xl border p-3 space-y-2 {row.cleaners.length === 0
                ? 'bg-rose-50/40 border-rose-200'
                : 'bg-white border-slate-200'}"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="font-bold text-sm text-slate-800">{row.unit.name}</div>
                <span
                  class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold border {row.cleaners.length === 0
                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                    : 'bg-teal-50 text-teal-800 border-teal-200'}"
                >
                  {row.cleaners.length} Cleaner
                </span>
              </div>
              {#if row.cleaners.length === 0}
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs text-rose-700">Belum ada Cleaner bertugas</span>
                  {#if canManage}
                    <button
                      type="button"
                      onclick={() => openAssignModal(row.unit.unitId)}
                      class="rounded-lg bg-teal-700 text-white px-3 py-1.5 text-xs font-semibold touch-manipulation"
                    >
                      + Tugaskan
                    </button>
                  {/if}
                </div>
              {:else}
                <div class="flex flex-wrap gap-1.5">
                  {#each row.cleaners as c (c.placementId)}
                    <span class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs">
                      <span class="font-semibold text-slate-800">{c.name}</span>
                      <span class="rounded px-1.5 py-0.5 text-[10px] font-semibold border {reportStatusBadge(c.report).cls}">
                        {reportStatusBadge(c.report).text}
                      </span>
                    </span>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </div>

        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-sm text-left border-collapse">
            <thead>
              <tr class="border-b border-slate-200 text-xs text-slate-500 uppercase bg-slate-50">
                <th class="py-2.5 px-3">Ruangan / Unit</th>
                <th class="py-2.5 px-3 text-center">Jumlah Cleaner</th>
                <th class="py-2.5 px-3">Cleaner Bertugas & Status Laporan</th>
                {#if canManage}
                  <th class="py-2.5 px-3 text-right">Aksi</th>
                {/if}
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              {#each filteredRoomRows as row (row.unit.unitId)}
                <tr class={row.cleaners.length === 0 ? 'bg-rose-50/40' : 'hover:bg-slate-50/70'}>
                  <td class="py-2.5 px-3 font-semibold text-slate-800">
                    {row.unit.name}
                    {#if row.unit.building || row.unit.floor}
                      <div class="text-[11px] font-normal text-slate-500">
                        {[row.unit.building, row.unit.floor].filter(Boolean).join(' • ')}
                      </div>
                    {/if}
                  </td>
                  <td class="py-2.5 px-3 text-center">
                    <span
                      class="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold border {row.cleaners.length === 0
                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                        : row.cleaners.length > 1
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : 'bg-teal-50 text-teal-800 border-teal-200'}"
                    >
                      {row.cleaners.length}
                    </span>
                  </td>
                  <td class="py-2.5 px-3">
                    {#if row.cleaners.length === 0}
                      <span class="text-xs text-rose-700 font-medium">Belum ada Cleaner bertugas</span>
                    {:else}
                      <div class="flex flex-wrap gap-1.5">
                        {#each row.cleaners as c (c.placementId)}
                          <span class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
                            <span class="font-medium text-slate-800">{c.name}</span>
                            <span class="rounded px-1.5 py-0.5 text-[10px] font-semibold border {reportStatusBadge(c.report).cls}">
                              {reportStatusBadge(c.report).text}
                            </span>
                          </span>
                        {/each}
                      </div>
                    {/if}
                  </td>
                  {#if canManage}
                    <td class="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onclick={() => openAssignModal(row.unit.unitId)}
                        class="rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        + Tugaskan
                      </button>
                    </td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
</div>

<CleanerPlacementPickerModal
  bind:open={modalOpen}
  title={modalMode === 'approve-edit'
    ? 'Sesuaikan Ruangan & Setujui'
    : modalMode === 'edit'
      ? 'Ubah Penempatan Harian Cleaner'
      : 'Beri Tugas Penempatan Harian'}
  subtitle={`${formatDateID(selectedDate)} • ${activeShiftMeta.label} (${selectedShift})`}
  units={activeUnits}
  initialSelectedIds={modalInitialUnitIds}
  initialNote={modalInitialNote}
  showCleanerSelect={true}
  cleanerOptions={cleanerSelectOptions}
  initialCleanerUid={modalInitialCleanerUid}
  cleanerSelectDisabled={modalMode !== 'assign'}
  confirmLabel={modalMode === 'approve-edit' ? 'Simpan & Setujui' : 'Simpan Penempatan'}
  saving={modalSaving}
  onSave={handleModalSave}
/>
