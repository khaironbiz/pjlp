<script>
  import { untrack } from 'svelte';
  import { recordAuditLog } from '../../services/adminService.js';
  import { userHasAnyRole } from '../../services/authService.js';
  import {
    canApproveSwapRequest,
    cancelSwapRequest,
    decideSwapRequest,
    getSwapStatusMeta,
    listSwapRequests,
    respondSwapAsPeer
  } from '../../services/shiftSwapService.js';
  import { confirmDialog, promptDialog } from '../../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../../utils/format.js';

  let {
    currentUser,
    roleId = 'cleaner',
    roleLabel = 'Petugas',
    personalOnly = false,
    canCreate = true,
    refreshTrigger = 0,
    onOpenRequestModal = () => {},
    onSwapApproved = () => {},
    onPendingCountChange = () => {},
    onToast = () => {}
  } = $props();

  const todayISO = getTodayISO();

  let loading = $state(true);
  let loadError = $state('');
  let swaps = $state([]);
  let filterTab = $state('all'); // 'all' | 'action' | 'pending_peer' | 'pending_approval' | 'done'
  let busyId = $state('');

  function needsMyAction(sw) {
    if (!currentUser?.uid || !sw) return false;
    if (sw.effectiveStatus === 'pending_peer' && sw.peer?.uid === currentUser.uid) return true;
    if (sw.effectiveStatus === 'pending_approval' && canApproveSwapRequest(currentUser, sw)) return true;
    return false;
  }

  let actionCount = $derived(swaps.filter((sw) => needsMyAction(sw)).length);

  $effect(() => {
    onPendingCountChange(actionCount);
  });

  let filteredSwaps = $derived.by(() => {
    if (filterTab === 'action') return swaps.filter((sw) => needsMyAction(sw));
    if (filterTab === 'pending_peer') return swaps.filter((sw) => sw.effectiveStatus === 'pending_peer');
    if (filterTab === 'pending_approval') return swaps.filter((sw) => sw.effectiveStatus === 'pending_approval');
    if (filterTab === 'done') {
      return swaps.filter((sw) => !['pending_peer', 'pending_approval'].includes(sw.effectiveStatus));
    }
    return swaps;
  });

  async function loadSwaps() {
    if (!currentUser?.uid) return;
    loading = true;
    loadError = '';
    try {
      const list = await listSwapRequests({
        roleId,
        uid: personalOnly ? currentUser.uid : '',
        todayISO
      });
      swaps = list || [];
    } catch (err) {
      loadError = err?.message || 'Gagal memuat daftar tukar jadwal.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void roleId;
    void personalOnly;
    void refreshTrigger;
    untrack(() => loadSwaps());
  });

  async function handlePeerRespond(sw, accept) {
    let note = '';
    if (accept) {
      const ok = await confirmDialog({
        title: 'Setujui Tukar Jadwal?',
        text: `Anda akan menggantikan ${sw.requester.name} pada ${formatDateID(sw.requesterSlot.date)} (${sw.requesterSlot.shiftCode}), dan ${sw.requester.name} akan mengambil jadwal Anda pada ${formatDateID(sw.peerSlot.date)} (${sw.peerSlot.shiftCode}). Setelah ini menunggu persetujuan ${sw.roleId === 'supervisor' ? 'Admin' : 'Admin/Supervisor'}.`,
        confirmText: 'Ya, Saya Setuju'
      });
      if (!ok) return;
    } else {
      const res = await promptDialog({
        title: 'Tolak Pengajuan Tukar Jadwal',
        text: `Masukkan alasan penolakan untuk ${sw.requester.name} (opsional):`,
        inputPlaceholder: 'Contoh: Sudah ada acara di tanggal tersebut...',
        confirmText: 'Tolak Pengajuan',
        danger: true
      });
      if (res === null) return;
      note = res;
    }

    busyId = sw.swapId;
    try {
      await respondSwapAsPeer(
        { swapId: sw.swapId, accept, note, todayISO },
        $state.snapshot(currentUser)
      );
      await recordAuditLog(
        {
          action: accept ? 'PEER_ACCEPT_SHIFT_SWAP' : 'PEER_REJECT_SHIFT_SWAP',
          targetType: 'shift_swap_request',
          targetId: sw.swapId,
          detail: `${accept ? 'Menyetujui' : 'Menolak'} ajakan tukar jadwal dari ${sw.requester.name}${note ? ` — ${note}` : ''}`
        },
        $state.snapshot(currentUser)
      ).catch(() => {});
      onToast(
        accept
          ? 'Persetujuan rekan tercatat. Menunggu persetujuan akhir.'
          : 'Pengajuan tukar jadwal telah ditolak.',
        accept ? 'success' : 'warning'
      );
      await loadSwaps();
    } catch (err) {
      onToast(err?.message || 'Gagal memproses tanggapan rekan.', 'error');
      await loadSwaps();
    } finally {
      busyId = '';
    }
  }

  async function handleCancel(sw) {
    const ok = await confirmDialog({
      title: 'Batalkan Pengajuan Tukar?',
      text: `Pengajuan tukar jadwal dengan ${sw.peer.name} akan dibatalkan.`,
      confirmText: 'Ya, Batalkan',
      danger: true
    });
    if (!ok) return;
    busyId = sw.swapId;
    try {
      await cancelSwapRequest({ swapId: sw.swapId }, $state.snapshot(currentUser));
      await recordAuditLog(
        {
          action: 'CANCEL_SHIFT_SWAP',
          targetType: 'shift_swap_request',
          targetId: sw.swapId,
          detail: `Membatalkan pengajuan tukar jadwal dengan ${sw.peer.name}`
        },
        $state.snapshot(currentUser)
      ).catch(() => {});
      onToast('Pengajuan tukar jadwal dibatalkan.', 'success');
      await loadSwaps();
    } catch (err) {
      onToast(err?.message || 'Gagal membatalkan pengajuan.', 'error');
    } finally {
      busyId = '';
    }
  }

  async function handleDecide(sw, approve) {
    let note = '';
    if (approve) {
      const ok = await confirmDialog({
        title: 'Setujui & Tukar Jadwal di Roster?',
        text: `Roster akan otomatis diperbarui: ${sw.peer.name} menempati ${formatDateID(sw.requesterSlot.date)} (${sw.requesterSlot.shiftCode}) dan ${sw.requester.name} menempati ${formatDateID(sw.peerSlot.date)} (${sw.peerSlot.shiftCode}).`,
        confirmText: 'Ya, Setujui & Tukar'
      });
      if (!ok) return;
    } else {
      const res = await promptDialog({
        title: 'Tolak Pengajuan Tukar Jadwal',
        text: 'Masukkan alasan penolakan (wajib diisi):',
        inputPlaceholder: 'Contoh: Kebutuhan personel shift tersebut belum mencukupi...',
        confirmText: 'Tolak',
        danger: true
      });
      if (res === null) return;
      if (!res.trim()) {
        onToast('Catatan alasan penolakan wajib diisi.', 'warning');
        return;
      }
      note = res;
    }

    busyId = sw.swapId;
    try {
      const { updatedRosters } = await decideSwapRequest(
        { swapId: sw.swapId, approve, note, todayISO },
        $state.snapshot(currentUser)
      );
      await recordAuditLog(
        {
          action: approve ? 'APPROVE_SHIFT_SWAP' : 'REJECT_SHIFT_SWAP',
          targetType: 'shift_swap_request',
          targetId: sw.swapId,
          detail: `${approve ? 'Menyetujui & menerapkan' : 'Menolak'} tukar jadwal ${sw.requester.name} (${sw.requesterSlot.date}/${sw.requesterSlot.shiftCode}) <-> ${sw.peer.name} (${sw.peerSlot.date}/${sw.peerSlot.shiftCode})${note ? ` — ${note}` : ''}`
        },
        $state.snapshot(currentUser)
      ).catch(() => {});
      onToast(
        approve
          ? 'Tukar jadwal disetujui dan roster otomatis diperbarui!'
          : 'Pengajuan tukar jadwal telah ditolak.',
        approve ? 'success' : 'warning'
      );
      if (approve) {
        onSwapApproved(updatedRosters);
      }
      await loadSwaps();
    } catch (err) {
      onToast(err?.message || 'Gagal memproses keputusan tukar jadwal.', 'error');
      await loadSwaps();
    } finally {
      busyId = '';
    }
  }

  let isSupervisorOnly = $derived(
    userHasAnyRole(currentUser, ['supervisor']) && !userHasAnyRole(currentUser, ['admin'])
  );

  let showFlowGuide = $state(true);
  let approverLabel = $derived(roleId === 'supervisor' ? 'Admin' : 'Admin / Supervisor');
  let flowSteps = $derived([
    {
      step: 1,
      title: 'Ajukan Tukar',
      desc: `Pilih jadwal Anda & rekan ${roleLabel} (maks. H-1)`,
      badge: 'Menunggu Rekan',
      branch: 'Pemohon bisa membatalkan',
      color: 'bg-teal-600 text-white',
      border: 'border-teal-200 bg-white'
    },
    {
      step: 2,
      title: 'Persetujuan Rekan',
      desc: 'Rekan pengganti menyetujui atau menolak ajakan',
      badge: 'Menunggu Persetujuan',
      branch: 'Jika ditolak → Ditolak Rekan',
      color: 'bg-amber-500 text-white',
      border: 'border-amber-200 bg-white'
    },
    {
      step: 3,
      title: `Persetujuan ${approverLabel}`,
      desc:
        roleId === 'supervisor'
          ? 'Tukar sesama Supervisor diverifikasi oleh Admin'
          : 'Admin atau Supervisor memverifikasi & menyetujui',
      badge: 'Validasi Ulang',
      branch: 'Jika ditolak / bentrok → Ditolak',
      color: 'bg-sky-600 text-white',
      border: 'border-sky-200 bg-white'
    },
    {
      step: 4,
      title: 'Roster Otomatis Ditukar',
      desc: 'Jadwal saling bertukar & ditandai lencana ⇄ Tukar',
      badge: 'Disetujui',
      branch: 'Tercatat di Audit Log',
      color: 'bg-emerald-600 text-white',
      border: 'border-emerald-200 bg-emerald-50/40'
    }
  ]);
</script>

<div class="card p-4 space-y-3">
  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
    <div>
      <div class="flex items-center gap-2">
        <h2 class="text-base font-bold text-slate-800">
          Tukar Jadwal ({roleLabel})
        </h2>
        {#if actionCount > 0}
          <span class="inline-flex items-center rounded-full bg-rose-600 text-white px-2 py-0.5 text-[11px] font-bold">
            {actionCount} perlu tindakan
          </span>
        {/if}
      </div>
      <p class="text-xs text-slate-500 mt-0.5">
        Alur: Pengajuan (maks. H-1) → Persetujuan rekan → Persetujuan {roleId === 'supervisor' ? 'Admin' : 'Admin / Supervisor'}.
      </p>
    </div>

    <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto shrink-0">
      <button
        type="button"
        onclick={() => (showFlowGuide = !showFlowGuide)}
        aria-expanded={showFlowGuide}
        class="btn-secondary w-full sm:w-auto py-2.5 sm:py-2 px-3 text-xs font-semibold touch-manipulation"
      >
        {showFlowGuide ? 'Sembunyikan Alur' : 'Lihat Alur Tukar'}
      </button>
      {#if canCreate}
        <button
          type="button"
          onclick={() => onOpenRequestModal(null)}
          class="btn-primary w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold touch-manipulation"
        >
          + Ajukan Tukar Jadwal
        </button>
      {/if}
    </div>
  </div>

  <!-- Diagram Alur Tukar Jadwal (Mobile-First: vertikal di HP, horizontal di Desktop) -->
  {#if showFlowGuide}
    <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 sm:p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="text-xs font-bold uppercase tracking-wide text-slate-700">
          Alur Proses Tukar Jadwal ({roleLabel})
        </div>
        <span class="text-[11px] text-slate-500">Saling Tukar (A ⇄ B)</span>
      </div>

      <!-- Diagram 4 Tahap Responsif (1 kontainer: vertikal di HP, horizontal di Desktop) -->
      <div class="flex flex-col sm:flex-row items-stretch gap-2">
        {#each flowSteps as item, idx (item.step)}
          <div class="flex-1 min-w-0 rounded-xl border p-3 flex flex-col justify-between gap-1.5 shadow-sm {item.border}">
            <div class="flex items-center gap-2">
              <div class="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-xs font-bold {item.color}">
                {item.step}
              </div>
              <div class="text-xs font-bold text-slate-800 leading-tight">{item.title}</div>
            </div>
            <p class="text-[11px] text-slate-600 leading-snug">{item.desc}</p>
            <div class="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1">
              <span class="text-[10px] font-semibold text-teal-700">{item.badge}</span>
              <span class="text-[10px] text-slate-400">{item.branch}</span>
            </div>
          </div>
          {#if idx < flowSteps.length - 1}
            <div class="flex items-center justify-center text-slate-400 shrink-0" aria-hidden="true">
              <svg class="w-4 h-4 sm:hidden" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M10 3a.75.75 0 01.75.75v9.69l3.22-3.22a.75.75 0 111.06 1.06l-4.5 4.5a.75.75 0 01-1.06 0l-4.5-4.5a.75.75 0 111.06-1.06l3.22 3.22V3.75A.75.75 0 0110 3z" clip-rule="evenodd" />
              </svg>
              <svg class="w-4 h-4 hidden sm:block" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M3 10a.75.75 0 01.75-.75h9.69l-3.22-3.22a.75.75 0 111.06-1.06l4.5 4.5a.75.75 0 010 1.06l-4.5 4.5a.75.75 0 11-1.06-1.06l3.22-3.22H3.75A.75.75 0 013 10z" clip-rule="evenodd" />
              </svg>
            </div>
          {/if}
        {/each}
      </div>

      <!-- Ringkasan Aturan Penting -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-200/80 text-[11px] text-slate-600">
        <div class="flex items-start gap-1.5">
          <span class="font-bold text-teal-700 shrink-0">•</span>
          <span><strong>Batas H-1:</strong> Pengajuan &amp; persetujuan maksimal 1 hari sebelum tanggal jaga paling awal.</span>
        </div>
        <div class="flex items-start gap-1.5">
          <span class="font-bold text-rose-600 shrink-0">•</span>
          <span><strong>Tidak Boleh Bareng:</strong> Ditolak jika setelah tukar keduanya berada di tanggal &amp; shift yang sama.</span>
        </div>
        <div class="flex items-start gap-1.5">
          <span class="font-bold text-amber-600 shrink-0">•</span>
          <span><strong>Pembatalan / Kedaluwarsa:</strong> Pemohon dapat membatalkan sebelum disetujui; otomatis kedaluwarsa saat hari-H tiba.</span>
        </div>
      </div>
    </div>
  {/if}

  <!-- Filter Tabs (Horizontal Scroll Mobile-First) -->
  <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap -mx-1 px-1 pb-0.5">
    <button
      type="button"
      onclick={() => (filterTab = 'all')}
      class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold {filterTab === 'all'
        ? 'bg-teal-700 text-white'
        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
    >
      Semua ({swaps.length})
    </button>
    <button
      type="button"
      onclick={() => (filterTab = 'action')}
      class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold {filterTab === 'action'
        ? 'bg-teal-700 text-white'
        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
    >
      Perlu Tindakan ({actionCount})
    </button>
    <button
      type="button"
      onclick={() => (filterTab = 'pending_peer')}
      class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold {filterTab === 'pending_peer'
        ? 'bg-teal-700 text-white'
        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
    >
      Menunggu Rekan
    </button>
    <button
      type="button"
      onclick={() => (filterTab = 'pending_approval')}
      class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold {filterTab === 'pending_approval'
        ? 'bg-teal-700 text-white'
        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
    >
      Menunggu Persetujuan
    </button>
    <button
      type="button"
      onclick={() => (filterTab = 'done')}
      class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold {filterTab === 'done'
        ? 'bg-teal-700 text-white'
        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
    >
      Riwayat Selesai
    </button>
  </div>

  {#if loading}
    <div class="py-8 text-center text-sm text-slate-500">Memuat daftar tukar jadwal...</div>
  {:else if loadError}
    <div class="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-700">{loadError}</div>
  {:else if filteredSwaps.length === 0}
    <div class="py-8 text-center text-sm text-slate-500">
      Tidak ada pengajuan tukar jadwal pada filter ini.
    </div>
  {:else}
    <!-- Card List Mobile -->
    <div class="md:hidden divide-y divide-slate-100 -mx-1">
      {#each filteredSwaps as sw (sw.swapId)}
        <div class="px-2 py-3.5 space-y-2.5 bg-white">
          <div class="flex items-center justify-between gap-2">
            <span
              class="inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {getSwapStatusMeta(sw.effectiveStatus).badgeClass}"
            >
              {getSwapStatusMeta(sw.effectiveStatus).label}
            </span>
            <span class="text-[11px] text-slate-400">
              {sw.createdAt ? formatDateID(sw.createdAt.slice(0, 10)) : ''}
            </span>
          </div>

          <div class="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-xs space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-500">Pemohon:</span>
              <span class="font-semibold text-slate-800 text-right">
                {sw.requester?.name} • {formatDateID(sw.requesterSlot?.date)} ({sw.requesterSlot?.shiftCode})
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-500">Rekan:</span>
              <span class="font-semibold text-slate-800 text-right">
                {sw.peer?.name} • {formatDateID(sw.peerSlot?.date)} ({sw.peerSlot?.shiftCode})
              </span>
            </div>
          </div>

          {#if sw.reason}
            <div class="text-xs text-slate-600">
              <span class="font-semibold">Alasan:</span> {sw.reason}
            </div>
          {/if}
          {#if sw.peerResponse?.note}
            <div class="text-xs text-slate-600">
              <span class="font-semibold">Catatan rekan:</span> {sw.peerResponse.note}
            </div>
          {/if}
          {#if sw.decision?.note}
            <div class="text-xs text-slate-600">
              <span class="font-semibold">Keputusan ({sw.decision.by?.name || 'Sistem'}):</span> {sw.decision.note}
            </div>
          {/if}

          <div class="flex flex-col gap-2 pt-1">
            {#if sw.effectiveStatus === 'pending_peer' && sw.peer?.uid === currentUser?.uid}
              <button
                type="button"
                disabled={busyId === sw.swapId}
                onclick={() => handlePeerRespond(sw, true)}
                class="btn-primary w-full py-2.5 text-xs font-semibold touch-manipulation"
              >
                ✓ Setuju Tukar
              </button>
              <button
                type="button"
                disabled={busyId === sw.swapId}
                onclick={() => handlePeerRespond(sw, false)}
                class="btn-secondary w-full py-2.5 text-xs font-semibold text-rose-700 border-rose-300 touch-manipulation"
              >
                ✗ Tolak
              </button>
            {/if}

            {#if sw.effectiveStatus === 'pending_approval' && canApproveSwapRequest(currentUser, sw)}
              <button
                type="button"
                disabled={busyId === sw.swapId}
                onclick={() => handleDecide(sw, true)}
                class="btn-primary w-full py-2.5 text-xs font-semibold touch-manipulation"
              >
                ✓ Setujui &amp; Tukar Roster
              </button>
              <button
                type="button"
                disabled={busyId === sw.swapId}
                onclick={() => handleDecide(sw, false)}
                class="btn-secondary w-full py-2.5 text-xs font-semibold text-rose-700 border-rose-300 touch-manipulation"
              >
                ✗ Tolak Pengajuan
              </button>
            {:else if sw.effectiveStatus === 'pending_approval' && sw.roleId === 'supervisor' && isSupervisorOnly}
              <div class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                Tukar jadwal sesama Supervisor hanya dapat disetujui oleh Admin.
              </div>
            {/if}

            {#if ['pending_peer', 'pending_approval'].includes(sw.effectiveStatus) && sw.requester?.uid === currentUser?.uid}
              <button
                type="button"
                disabled={busyId === sw.swapId}
                onclick={() => handleCancel(sw)}
                class="btn-secondary w-full py-2.5 text-xs font-semibold text-slate-600 touch-manipulation"
              >
                Batalkan Pengajuan
              </button>
            {/if}
          </div>
        </div>
      {/each}
    </div>

    <!-- Tabel Desktop -->
    <div class="hidden md:block overflow-x-auto">
      <table class="w-full text-xs sm:text-sm">
        <thead>
          <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
            <th class="py-2.5 px-3 text-left">Pemohon &amp; Jadwal</th>
            <th class="py-2.5 px-3 text-left">Rekan &amp; Jadwal</th>
            <th class="py-2.5 px-3 text-left">Status &amp; Catatan</th>
            <th class="py-2.5 px-3 text-right">Aksi</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          {#each filteredSwaps as sw (sw.swapId)}
            <tr class="hover:bg-slate-50">
              <td class="py-2.5 px-3 align-top">
                <div class="font-semibold text-slate-800">{sw.requester?.name}</div>
                <div class="text-xs text-slate-600">
                  {formatDateID(sw.requesterSlot?.date)} • Shift <strong>{sw.requesterSlot?.shiftCode}</strong>
                </div>
                {#if sw.reason}
                  <div class="text-[11px] text-slate-500 mt-0.5 italic">"{sw.reason}"</div>
                {/if}
              </td>
              <td class="py-2.5 px-3 align-top">
                <div class="font-semibold text-slate-800">{sw.peer?.name}</div>
                <div class="text-xs text-slate-600">
                  {formatDateID(sw.peerSlot?.date)} • Shift <strong>{sw.peerSlot?.shiftCode}</strong>
                </div>
                {#if sw.peerResponse?.note}
                  <div class="text-[11px] text-slate-500 mt-0.5 italic">Rekan: "{sw.peerResponse.note}"</div>
                {/if}
              </td>
              <td class="py-2.5 px-3 align-top space-y-1">
                <span
                  class="inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {getSwapStatusMeta(sw.effectiveStatus).badgeClass}"
                >
                  {getSwapStatusMeta(sw.effectiveStatus).label}
                </span>
                {#if sw.decision?.by?.name}
                  <div class="text-[11px] text-slate-500">
                    Oleh {sw.decision.by.name}{sw.decision.note ? `: "${sw.decision.note}"` : ''}
                  </div>
                {/if}
                {#if sw.effectiveStatus === 'pending_approval' && sw.roleId === 'supervisor' && isSupervisorOnly}
                  <div class="text-[11px] text-amber-700">Menunggu persetujuan Admin</div>
                {/if}
              </td>
              <td class="py-2.5 px-3 align-top text-right whitespace-nowrap">
                <div class="inline-flex flex-wrap justify-end gap-1.5">
                  {#if sw.effectiveStatus === 'pending_peer' && sw.peer?.uid === currentUser?.uid}
                    <button
                      type="button"
                      disabled={busyId === sw.swapId}
                      onclick={() => handlePeerRespond(sw, true)}
                      class="btn-primary text-xs px-2.5 py-1.5 touch-manipulation"
                    >
                      Setuju
                    </button>
                    <button
                      type="button"
                      disabled={busyId === sw.swapId}
                      onclick={() => handlePeerRespond(sw, false)}
                      class="btn-secondary text-xs px-2.5 py-1.5 text-rose-700 border-rose-300 touch-manipulation"
                    >
                      Tolak
                    </button>
                  {/if}

                  {#if sw.effectiveStatus === 'pending_approval' && canApproveSwapRequest(currentUser, sw)}
                    <button
                      type="button"
                      disabled={busyId === sw.swapId}
                      onclick={() => handleDecide(sw, true)}
                      class="btn-primary text-xs px-2.5 py-1.5 touch-manipulation"
                    >
                      Setujui &amp; Tukar
                    </button>
                    <button
                      type="button"
                      disabled={busyId === sw.swapId}
                      onclick={() => handleDecide(sw, false)}
                      class="btn-secondary text-xs px-2.5 py-1.5 text-rose-700 border-rose-300 touch-manipulation"
                    >
                      Tolak
                    </button>
                  {/if}

                  {#if ['pending_peer', 'pending_approval'].includes(sw.effectiveStatus) && sw.requester?.uid === currentUser?.uid}
                    <button
                      type="button"
                      disabled={busyId === sw.swapId}
                      onclick={() => handleCancel(sw)}
                      class="btn-secondary text-xs px-2.5 py-1.5 text-slate-600 touch-manipulation"
                    >
                      Batalkan
                    </button>
                  {/if}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>
