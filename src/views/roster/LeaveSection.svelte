<script>
  import { userHasAnyRole } from '../../services/authService.js';
  import {
    DEFAULT_LEAVE_CONFIG,
    LEAVE_TYPE_ORDER,
    addMonthsISO,
    adminBatchCreateLeaves,
    calculateLeaveDuration,
    canApproveLeaveRequest,
    cancelLeaveRequest,
    createLeaveRequest,
    decideLeaveRequest,
    deleteLeaveRequest,
    getAnnualLeaveUsedDays,
    getLeaveBadgeClass,
    getLeaveConfig,
    getLeaveStatusMeta,
    listLeaveRequests,
    resolveLeaveRule
  } from '../../services/leaveService.js';
  import { confirmDialog, promptDialog } from '../../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../../utils/format.js';

  let {
    currentUser,
    roleId = '',
    users = [],
    units = [],
    holidays = [],
    personalOnly = false,
    onLeaveUpdated = () => {},
    callbacks
  } = $props();

  const todayISO = getTodayISO();
  const currentYear = Number(todayISO.slice(0, 4));

  let isAdmin = $derived(userHasAnyRole(currentUser, ['admin']));
  let canViewInbox = $derived(
    !personalOnly ||
      userHasAnyRole(currentUser, ['admin', 'manajemen', 'karu', 'supervisor'])
  );
  let unitNameMap = $derived(Object.fromEntries((units || []).map((u) => [u.unitId, u.name])));
  let userByUid = $derived(Object.fromEntries((users || []).map((u) => [u.uid, u])));

  let leaveConfig = $state(structuredClone(DEFAULT_LEAVE_CONFIG));
  let requests = $state([]);
  let loading = $state(true);
  let filterStatus = $state('ALL');
  let activePanel = $state('list'); // 'apply' | 'list' | 'admin_input'

  // Form Pengajuan Mandiri
  let formType = $state('annual');
  let formStartDate = $state(todayISO);
  let formEndDate = $state(todayISO);
  let formHospitalized = $state(false);
  let formProofFile = $state(null);
  let formReason = $state('');
  let submitting = $state(false);

  // Form Input Langsung Admin
  let adminSearch = $state('');
  let adminSelectedUids = $state([]);
  let adminType = $state('annual');
  let adminStartDate = $state(todayISO);
  let adminEndDate = $state(todayISO);
  let adminHospitalized = $state(false);
  let adminReason = $state('');
  let adminSubmitting = $state(false);

  let myUnits = $derived(Array.isArray(currentUser?.units) ? currentUser.units.filter(Boolean) : []);
  let myIsShiftWorker = $derived(currentUser?.isShiftWorker !== false);
  let myAnnualUsed = $derived(
    getAnnualLeaveUsedDays(requests, currentUser?.uid, currentYear)
  );
  let myAnnualMax = $derived(leaveConfig?.annual?.maxValue || 12);
  let myAnnualRemaining = $derived(Math.max(0, myAnnualMax - myAnnualUsed));

  let activeRule = $derived(resolveLeaveRule(leaveConfig, formType, formHospitalized));
  let previewDuration = $derived(
    calculateLeaveDuration({
      startDate: formStartDate,
      endDate: formEndDate,
      isShiftWorker: myIsShiftWorker,
      holidays
    })
  );
  let previewMaxEndDate = $derived(
    activeRule?.effectiveUnit === 'month' && formStartDate
      ? addMonthsISO(formStartDate, activeRule.effectiveMaxValue)
      : ''
  );

  let adminActiveRule = $derived(resolveLeaveRule(leaveConfig, adminType, adminHospitalized));
  let adminMaxEndDate = $derived(
    adminActiveRule?.effectiveUnit === 'month' && adminStartDate
      ? addMonthsISO(adminStartDate, adminActiveRule.effectiveMaxValue)
      : ''
  );

  let filteredRequests = $derived(
    requests
      .filter((r) => {
        if (personalOnly && r.uid !== currentUser?.uid) return false;
        if (filterStatus !== 'ALL' && r.status !== filterStatus) return false;
        return true;
      })
      .map((r) => ({
        ...r,
        canDecide: canApproveLeaveRequest(
          currentUser,
          r,
          userByUid[r.uid]?.units || r.units || []
        ),
        statusMeta: getLeaveStatusMeta(r.status)
      }))
  );

  let pendingForMeCount = $derived(
    requests.filter((r) =>
      canApproveLeaveRequest(currentUser, r, userByUid[r.uid]?.units || r.units || [])
    ).length
  );

  let adminCandidateUsers = $derived(
    (users || [])
      .filter((u) => u && u.active !== false && u.uid && !String(u.uid).startsWith('invite:'))
      .filter((u) => {
        if (roleId && !personalOnly) {
          const rList = Array.isArray(u.roles) ? u.roles : [u.role];
          if (!rList.includes(roleId)) return false;
        }
        const q = adminSearch.trim().toLowerCase();
        if (!q) return true;
        return (
          String(u.displayName || '').toLowerCase().includes(q) ||
          String(u.username || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        String(a.displayName || a.username).localeCompare(String(b.displayName || b.username), 'id')
      )
  );

  async function loadData() {
    loading = true;
    try {
      const [cfg, list] = await Promise.all([
        getLeaveConfig(),
        personalOnly
          ? listLeaveRequests({ uid: currentUser?.uid || '' })
          : listLeaveRequests({ roleId: roleId || '' })
      ]);
      leaveConfig = structuredClone(cfg);
      requests = list || [];
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal memuat data cuti.', 'error');
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void roleId;
    void currentUser?.uid;
    void personalOnly;
    loadData();
  });

  $effect(() => {
    if (formType !== 'sick') {
      formHospitalized = false;
      formProofFile = null;
    }
  });

  function formatUnitNames(unitIds) {
    if (!Array.isArray(unitIds) || unitIds.length === 0) return 'Belum ada penempatan';
    return unitIds.map((id) => unitNameMap[id] || id).join(', ');
  }

  function handleProofChange(e) {
    const file = e.currentTarget.files?.[0] || null;
    formProofFile = file;
  }

  async function handleSubmitRequest(e) {
    e.preventDefault();
    submitting = true;
    try {
      const targetRole =
        roleId ||
        currentUser?.role ||
        (Array.isArray(currentUser?.roles) ? currentUser.roles[0] : 'cleaner');
      await createLeaveRequest({
        employee: currentUser,
        roleId: targetRole,
        leaveType: formType,
        startDate: formStartDate,
        endDate: formEndDate,
        isHospitalized: formHospitalized,
        proofFile: formProofFile,
        reason: formReason,
        currentUser
      });
      callbacks.onToast?.('Pengajuan cuti berhasil dikirim dan menunggu persetujuan.', 'success');
      formReason = '';
      formProofFile = null;
      formHospitalized = false;
      activePanel = 'list';
      await loadData();
      onLeaveUpdated?.();
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal mengajukan cuti.', 'error');
    } finally {
      submitting = false;
    }
  }

  async function handleApprove(req) {
    const ok = await confirmDialog({
      title: 'Setujui Pengajuan Cuti?',
      text: `${req.employeeName} — ${req.leaveLabel} (${formatDateID(req.startDate)} s.d. ${formatDateID(req.endDate)}, ${req.durationDays} hari). Keterangan cuti (${req.shortLabel}) akan otomatis tampil di Jadwal Dinas.`,
      confirmText: 'Ya, Setujui',
      icon: 'question'
    });
    if (!ok) return;
    try {
      await decideLeaveRequest({
        request: req,
        decision: 'approved',
        note: '',
        approver: currentUser,
        employeeUnitsOverride: userByUid[req.uid]?.units || req.units || []
      });
      callbacks.onToast?.('Pengajuan cuti disetujui dan ditambahkan ke Jadwal Dinas.', 'success');
      await loadData();
      onLeaveUpdated?.();
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal menyetujui cuti.', 'error');
    }
  }

  async function handleReject(req) {
    const note = await promptDialog({
      title: 'Tolak Pengajuan Cuti',
      text: `Alasan penolakan untuk ${req.employeeName} (${req.leaveLabel})`,
      inputPlaceholder: 'Contoh: Personil shift sedang kurang, silakan ajukan tanggal lain.',
      confirmText: 'Tolak Pengajuan',
      danger: true
    });
    if (note === null || !note.trim()) return;
    try {
      await decideLeaveRequest({
        request: req,
        decision: 'rejected',
        note,
        approver: currentUser,
        employeeUnitsOverride: userByUid[req.uid]?.units || req.units || []
      });
      callbacks.onToast?.('Pengajuan cuti ditolak.', 'info');
      await loadData();
      onLeaveUpdated?.();
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal menolak cuti.', 'error');
    }
  }

  async function handleCancel(req) {
    const ok = await confirmDialog({
      title: 'Batalkan Pengajuan Cuti?',
      text: `${req.leaveLabel} (${formatDateID(req.startDate)} s.d. ${formatDateID(req.endDate)}) akan dibatalkan.`,
      confirmText: 'Ya, Batalkan',
      icon: 'warning',
      danger: true
    });
    if (!ok) return;
    try {
      await cancelLeaveRequest(req, currentUser);
      callbacks.onToast?.('Pengajuan cuti dibatalkan.', 'info');
      await loadData();
      onLeaveUpdated?.();
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal membatalkan cuti.', 'error');
    }
  }

  async function handleDelete(req) {
    const ok = await confirmDialog({
      title: 'Hapus Data Cuti Permanen?',
      text: `Data cuti ${req.employeeName} (${req.shortLabel}) akan dihapus permanen dan badge di Jadwal Dinas akan dilepas.`,
      confirmText: 'Hapus',
      icon: 'warning',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteLeaveRequest(req, currentUser);
      callbacks.onToast?.('Data cuti berhasil dihapus.', 'success');
      await loadData();
      onLeaveUpdated?.();
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal menghapus cuti.', 'error');
    }
  }

  function toggleAdminUid(uid) {
    if (adminSelectedUids.includes(uid)) {
      adminSelectedUids = adminSelectedUids.filter((id) => id !== uid);
    } else {
      adminSelectedUids = [...adminSelectedUids, uid];
    }
  }

  async function handleAdminBatchSubmit(e) {
    e.preventDefault();
    if (adminSelectedUids.length === 0) {
      callbacks.onToast?.('Pilih minimal satu pegawai.', 'error');
      return;
    }
    adminSubmitting = true;
    try {
      const selectedEmployees = adminSelectedUids
        .map((uid) => userByUid[uid])
        .filter(Boolean);
      const res = await adminBatchCreateLeaves({
        employees: selectedEmployees,
        roleId: roleId || '',
        leaveType: adminType,
        startDate: adminStartDate,
        endDate: adminEndDate,
        isHospitalized: adminType === 'sick' && adminHospitalized,
        reason: adminReason || 'Input langsung oleh Admin',
        adminUser: currentUser
      });
      if (res.created.length > 0) {
        callbacks.onToast?.(
          `${res.created.length} data cuti langsung disetujui & ditambahkan ke Jadwal Dinas.`,
          'success'
        );
      }
      if (res.errors.length > 0) {
        callbacks.onToast?.(res.errors[0], 'error');
      }
      if (res.created.length > 0) {
        adminSelectedUids = [];
        adminReason = '';
        activePanel = 'list';
      }
      await loadData();
      onLeaveUpdated?.();
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal menyimpan input cuti Admin.', 'error');
    } finally {
      adminSubmitting = false;
    }
  }
</script>

<div class="space-y-4">
  <!-- Ringkasan & Navigasi Panel -->
  <div class="card p-3 sm:p-4 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
      <div>
        <h3 class="text-sm sm:text-base font-bold text-slate-900">Pengajuan & Manajemen Cuti</h3>
        <p class="text-xs text-slate-500">
          Sisa Cuti Tahunan {currentYear}:
          <strong class="text-teal-700">{myAnnualRemaining}</strong> dari {myAnnualMax} hari
          • Kategori Anda: <strong>{myIsShiftWorker ? 'Shift' : 'Non-Shift'}</strong>
        </p>
      </div>
      {#if myUnits.length === 0 && !isAdmin}
        <div class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800">
          Penempatan ruangan belum diatur. Hubungi Admin sebelum mengajukan cuti.
        </div>
      {/if}
    </div>

    <div class="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 pb-1">
      <button
        type="button"
        onclick={() => (activePanel = 'list')}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 text-xs {activePanel === 'list'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        Daftar & Riwayat Cuti
        {#if pendingForMeCount > 0}
          <span class="ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 min-w-[18px]">
            {pendingForMeCount}
          </span>
        {/if}
      </button>
      <button
        type="button"
        onclick={() => (activePanel = 'apply')}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 text-xs {activePanel === 'apply'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        + Ajukan Cuti
      </button>
      {#if isAdmin}
        <button
          type="button"
          onclick={() => (activePanel = 'admin_input')}
          class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 text-xs {activePanel === 'admin_input'
            ? 'btn-primary'
            : 'btn-secondary'}"
        >
          + Input Langsung (Admin)
        </button>
      {/if}
    </div>
  </div>

  <!-- PANEL 1: FORM AJUKAN CUTI -->
  {#if activePanel === 'apply'}
    <form onsubmit={handleSubmitRequest} class="card p-4 sm:p-5 space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="leave-type-select">
            Jenis Cuti
          </label>
          <select id="leave-type-select" class="input-field" bind:value={formType}>
            {#each LEAVE_TYPE_ORDER as code (code)}
              {#if leaveConfig[code]?.active}
                <option value={code}>
                  {leaveConfig[code].label} ({leaveConfig[code].shortLabel}) — Maks. {leaveConfig[code].maxValue} {leaveConfig[code].unit === 'month' ? 'bulan' : 'hari'}
                </option>
              {/if}
            {/each}
          </select>
        </div>
        <div class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <div class="font-semibold text-slate-800">Penempatan Anda</div>
          <div>{formatUnitNames(myUnits)}</div>
          <div class="mt-0.5 text-[11px] text-slate-500">
            {activeRule?.description || ''}
          </div>
        </div>
      </div>

      {#if formType === 'sick' && leaveConfig.sick?.hospitalizedEnabled}
        <label class="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50/60 p-3 text-xs text-rose-900 cursor-pointer touch-manipulation">
          <input
            type="checkbox"
            class="mt-0.5 rounded text-rose-600 w-5 h-5"
            bind:checked={formHospitalized}
          />
          <div>
            <div class="font-semibold">Sedang Dirawat Inap</div>
            <div class="text-[11px] text-rose-800">
              Wajib mencantumkan bukti dirawat (foto/PDF). Batas maksimal menjadi {leaveConfig.sick.hospitalizedMaxValue} {leaveConfig.sick.hospitalizedUnit === 'month' ? 'bulan kalender' : 'hari'}.
            </div>
          </div>
        </label>
      {/if}

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="leave-start-date">
            Tanggal Mulai
          </label>
          <input
            id="leave-start-date"
            type="date"
            required
            class="input-field"
            bind:value={formStartDate}
          />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="leave-end-date">
            Tanggal Selesai
          </label>
          <input
            id="leave-end-date"
            type="date"
            required
            min={formStartDate}
            class="input-field"
            bind:value={formEndDate}
          />
          {#if previewMaxEndDate}
            <p class="text-[11px] text-slate-500 mt-1">
              Batas akhir maksimal ({activeRule.effectiveMaxValue} bulan): <strong>{formatDateID(previewMaxEndDate)}</strong>
            </p>
          {/if}
        </div>
      </div>

      <!-- Ringkasan Hitung Durasi Live -->
      <div class="rounded-lg border border-teal-200 bg-teal-50/60 p-3 text-xs text-teal-900 space-y-1">
        <div class="font-semibold">
          Durasi Terhitung: {previewDuration.countedDays} hari
          {#if activeRule?.effectiveUnit === 'day'}
            / maks. {activeRule.effectiveMaxValue} hari
          {/if}
        </div>
        <div class="text-[11px] text-teal-800">
          Total rentang kalender: {previewDuration.calendarDays} hari
          {#if !myIsShiftWorker}
            • Dikecualikan: {previewDuration.excludedWeekendDays} hari akhir pekan, {previewDuration.excludedHolidayDays} tanggal merah
          {:else}
            • Pegawai Shift dihitung penuh hari kalender
          {/if}
        </div>
      </div>

      {#if activeRule?.effectiveRequiresProof}
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="leave-proof-file">
            Lampiran Bukti Dirawat / Surat Pendukung (Wajib — JPG/PNG/WebP/PDF, maks. 5 MB)
          </label>
          <input
            id="leave-proof-file"
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            required
            class="input-field text-xs"
            onchange={handleProofChange}
          />
          {#if formProofFile}
            <p class="text-[11px] text-emerald-700 mt-1">File dipilih: {formProofFile.name}</p>
          {/if}
        </div>
      {/if}

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1" for="leave-reason">
          Keterangan / Alasan Cuti
        </label>
        <textarea
          id="leave-reason"
          rows="3"
          required
          class="input-field"
          placeholder="Tuliskan keterangan keperluan cuti secara jelas..."
          bind:value={formReason}
        ></textarea>
      </div>

      <div class="flex flex-col sm:flex-row gap-2 sm:justify-end">
        <button
          type="button"
          onclick={() => (activePanel = 'list')}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2"
        >
          Batal
        </button>
        <button
          type="submit"
          disabled={submitting}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2"
        >
          {submitting ? 'Mengirim...' : 'Kirim Pengajuan Cuti'}
        </button>
      </div>
    </form>
  {/if}

  <!-- PANEL 2: INPUT LANGSUNG OLEH ADMIN -->
  {#if activePanel === 'admin_input' && isAdmin}
    <form onsubmit={handleAdminBatchSubmit} class="card p-4 sm:p-5 space-y-4">
      <div>
        <h4 class="text-sm font-bold text-slate-900">Input Langsung Daftar Pegawai Cuti (Admin)</h4>
        <p class="text-xs text-slate-500">
          Data yang diinput di sini langsung berstatus <strong>Disetujui</strong> dan keterangan cuti otomatis tampil di Jadwal Dinas.
        </p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="admin-leave-type">
            Jenis Cuti
          </label>
          <select id="admin-leave-type" class="input-field" bind:value={adminType}>
            {#each LEAVE_TYPE_ORDER as code (code)}
              <option value={code}>
                {leaveConfig[code].label} ({leaveConfig[code].shortLabel})
              </option>
            {/each}
          </select>
        </div>
        {#if adminType === 'sick'}
          <label class="flex items-center gap-2 text-xs font-medium text-rose-800 pt-2 sm:pt-6 touch-manipulation">
            <input
              type="checkbox"
              class="rounded text-rose-600 w-5 h-5"
              bind:checked={adminHospitalized}
            />
            <span>Dirawat Inap (maks. {leaveConfig.sick.hospitalizedMaxValue} {leaveConfig.sick.hospitalizedUnit === 'month' ? 'bulan' : 'hari'})</span>
          </label>
        {/if}
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="admin-leave-start">
            Tanggal Mulai
          </label>
          <input id="admin-leave-start" type="date" required class="input-field" bind:value={adminStartDate} />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" for="admin-leave-end">
            Tanggal Selesai
          </label>
          <input
            id="admin-leave-end"
            type="date"
            required
            min={adminStartDate}
            class="input-field"
            bind:value={adminEndDate}
          />
          {#if adminMaxEndDate}
            <p class="text-[11px] text-slate-500 mt-1">
              Batas akhir maksimal: <strong>{formatDateID(adminMaxEndDate)}</strong>
            </p>
          {/if}
        </div>
      </div>

      <div>
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-xs font-semibold text-slate-700">
            Pilih Pegawai ({adminSelectedUids.length} dipilih)
          </span>
          {#if adminSelectedUids.length > 0}
            <button
              type="button"
              onclick={() => (adminSelectedUids = [])}
              class="text-[11px] font-medium text-rose-600 hover:underline"
            >
              Kosongkan pilihan
            </button>
          {/if}
        </div>
        <input
          type="search"
          class="input-field mb-2"
          placeholder="Cari nama pegawai..."
          bind:value={adminSearch}
        />
        <div class="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 bg-white">
          {#each adminCandidateUsers as u (u.uid)}
            <label class="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer touch-manipulation">
              <input
                type="checkbox"
                class="rounded text-teal-600 w-5 h-5 shrink-0"
                checked={adminSelectedUids.includes(u.uid)}
                onchange={() => toggleAdminUid(u.uid)}
              />
              <div class="min-w-0 flex-1">
                <div class="font-medium text-slate-900 truncate">{u.displayName || u.username}</div>
                <div class="text-[11px] text-slate-500 truncate">
                  {u.isShiftWorker === false ? 'Non-Shift' : 'Shift'} • {formatUnitNames(u.units)}
                </div>
              </div>
            </label>
          {:else}
            <div class="p-4 text-center text-xs text-slate-500">Tidak ada pegawai yang cocok.</div>
          {/each}
        </div>
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1" for="admin-leave-reason">
          Keterangan
        </label>
        <input
          id="admin-leave-reason"
          type="text"
          class="input-field"
          placeholder="Contoh: Input rekap cuti dari bagian SDM"
          bind:value={adminReason}
        />
      </div>

      <div class="flex flex-col sm:flex-row gap-2 sm:justify-end">
        <button
          type="button"
          onclick={() => (activePanel = 'list')}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2"
        >
          Batal
        </button>
        <button
          type="submit"
          disabled={adminSubmitting}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2"
        >
          {adminSubmitting ? 'Menyimpan...' : `Simpan Cuti (${adminSelectedUids.length} Pegawai)`}
        </button>
      </div>
    </form>
  {/if}

  <!-- PANEL 3: DAFTAR & PERSETUJUAN -->
  {#if activePanel === 'list'}
    <div class="space-y-3">
      <div class="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 pb-1">
        {#each [
          { id: 'ALL', label: 'Semua' },
          { id: 'pending', label: 'Menunggu' },
          { id: 'approved', label: 'Disetujui' },
          { id: 'rejected', label: 'Ditolak' },
          { id: 'cancelled', label: 'Dibatalkan' }
        ] as st (st.id)}
          <button
            type="button"
            onclick={() => (filterStatus = st.id)}
            class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-2 sm:py-1.5 rounded-lg text-xs font-medium border {filterStatus === st.id
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
          >
            {st.label}
          </button>
        {/each}
      </div>

      {#if loading}
        <div class="card p-6 text-center text-sm text-slate-500">Memuat daftar cuti...</div>
      {:else if filteredRequests.length === 0}
        <div class="card p-6 text-center text-sm text-slate-500">
          Belum ada data pengajuan cuti pada filter ini.
        </div>
      {:else}
        <!-- Mobile Card List -->
        <div class="md:hidden space-y-2.5">
          {#each filteredRequests as req (req.id)}
            <div class="card p-3.5 space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="font-bold text-sm text-slate-900 truncate">{req.employeeName}</div>
                  <div class="text-[11px] text-slate-500">
                    {formatUnitNames(req.units)} • {req.isShiftWorker === false ? 'Non-Shift' : 'Shift'}
                  </div>
                </div>
                <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold shrink-0 {getLeaveBadgeClass(req.leaveType)}">
                  {req.shortLabel}
                </span>
              </div>

              <div class="text-xs text-slate-700 space-y-0.5">
                <div class="font-medium">
                  {formatDateID(req.startDate)} s.d. {formatDateID(req.endDate)} ({req.durationDays} hr)
                </div>
                {#if req.isHospitalized}
                  <div class="text-[11px] font-semibold text-rose-700">Rawat Inap</div>
                {/if}
                <div class="text-[11px] text-slate-600">{req.reason}</div>
                {#if req.proofFile?.url}
                  <a
                    href={req.proofFile.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-block text-[11px] font-semibold text-teal-700 underline"
                  >
                    Lihat Bukti ({req.proofFile.name || 'Lampiran'})
                  </a>
                {/if}
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium {req.statusMeta.badgeClass}">
                  {req.statusMeta.label}
                </span>
                {#if req.decision?.note}
                  <span class="text-[11px] text-slate-500">Catatan: {req.decision.note}</span>
                {/if}
              </div>

              {#if req.canDecide || (req.uid === currentUser?.uid && req.status === 'pending') || isAdmin}
                <div class="flex flex-col sm:flex-row gap-1.5 pt-1">
                  {#if req.canDecide}
                    <button
                      type="button"
                      onclick={() => handleApprove(req)}
                      class="btn-primary touch-manipulation w-full py-2 text-xs"
                    >
                      Setujui
                    </button>
                    <button
                      type="button"
                      onclick={() => handleReject(req)}
                      class="btn-secondary touch-manipulation w-full py-2 text-xs text-rose-700 border-rose-200"
                    >
                      Tolak
                    </button>
                  {/if}
                  {#if req.uid === currentUser?.uid && req.status === 'pending'}
                    <button
                      type="button"
                      onclick={() => handleCancel(req)}
                      class="btn-secondary touch-manipulation w-full py-2 text-xs"
                    >
                      Batalkan
                    </button>
                  {/if}
                  {#if isAdmin}
                    <button
                      type="button"
                      onclick={() => handleDelete(req)}
                      class="btn-secondary touch-manipulation w-full py-2 text-xs text-rose-700"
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
        <div class="hidden md:block card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-slate-200 text-xs">
              <thead class="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th class="px-3 py-2.5 text-left font-semibold">Pegawai</th>
                  <th class="px-3 py-2.5 text-left font-semibold">Jenis</th>
                  <th class="px-3 py-2.5 text-left font-semibold">Tanggal</th>
                  <th class="px-3 py-2.5 text-left font-semibold">Durasi</th>
                  <th class="px-3 py-2.5 text-left font-semibold">Keterangan & Bukti</th>
                  <th class="px-3 py-2.5 text-left font-semibold">Status</th>
                  <th class="px-3 py-2.5 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 bg-white">
                {#each filteredRequests as req (req.id)}
                  <tr class="hover:bg-slate-50/70">
                    <td class="px-3 py-2.5">
                      <div class="font-semibold text-slate-900">{req.employeeName}</div>
                      <div class="text-[11px] text-slate-500">
                        {formatUnitNames(req.units)} • {req.isShiftWorker === false ? 'Non-Shift' : 'Shift'}
                      </div>
                    </td>
                    <td class="px-3 py-2.5 whitespace-nowrap">
                      <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold {getLeaveBadgeClass(req.leaveType)}">
                        {req.shortLabel}
                      </span>
                      <div class="text-[11px] text-slate-600 mt-0.5">
                        {req.leaveLabel}{req.isHospitalized ? ' (Dirawat)' : ''}
                      </div>
                    </td>
                    <td class="px-3 py-2.5 whitespace-nowrap text-slate-700">
                      {formatDateID(req.startDate)}<br />s.d. {formatDateID(req.endDate)}
                    </td>
                    <td class="px-3 py-2.5 whitespace-nowrap font-semibold text-slate-900">
                      {req.durationDays} hr
                    </td>
                    <td class="px-3 py-2.5 max-w-[240px]">
                      <div class="text-slate-700">{req.reason}</div>
                      {#if req.proofFile?.url}
                        <a
                          href={req.proofFile.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-[11px] font-semibold text-teal-700 underline"
                        >
                          Lihat Bukti
                        </a>
                      {/if}
                      {#if req.decision?.note}
                        <div class="text-[11px] text-slate-500 mt-0.5">Catatan: {req.decision.note}</div>
                      {/if}
                    </td>
                    <td class="px-3 py-2.5 whitespace-nowrap">
                      <span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium {req.statusMeta.badgeClass}">
                        {req.statusMeta.label}
                      </span>
                    </td>
                    <td class="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                      {#if req.canDecide}
                        <button
                          type="button"
                          onclick={() => handleApprove(req)}
                          class="btn-primary py-1 px-2.5 text-[11px]"
                        >
                          Setujui
                        </button>
                        <button
                          type="button"
                          onclick={() => handleReject(req)}
                          class="btn-secondary py-1 px-2.5 text-[11px] text-rose-700"
                        >
                          Tolak
                        </button>
                      {/if}
                      {#if req.uid === currentUser?.uid && req.status === 'pending'}
                        <button
                          type="button"
                          onclick={() => handleCancel(req)}
                          class="btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          Batalkan
                        </button>
                      {/if}
                      {#if isAdmin}
                        <button
                          type="button"
                          onclick={() => handleDelete(req)}
                          class="btn-secondary py-1 px-2.5 text-[11px] text-rose-700"
                        >
                          Hapus
                        </button>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>
