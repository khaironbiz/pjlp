<script>
  import { untrack } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import { recordAuditLog } from '../../services/adminService.js';
  import { userHasAnyRole } from '../../services/authService.js';
  import {
    getMonthlyRosters,
    getUserShiftConfirmation,
    normalizeShiftSlots
  } from '../../services/rosterService.js';
  import {
    createSwapRequest,
    listSwapRequests,
    validateSwap
  } from '../../services/shiftSwapService.js';
  import { formatDateID, getTodayISO } from '../../utils/format.js';

  let {
    open = $bindable(false),
    currentUser,
    roleId = 'cleaner',
    roleLabel = 'Petugas',
    users = [],
    activeShifts = [],
    initialSlot = null,
    year = Number(getTodayISO().split('-')[0]),
    month = Number(getTodayISO().split('-')[1]),
    onSubmitted = () => {},
    onToast = () => {}
  } = $props();

  const todayISO = getTodayISO();

  let loading = $state(false);
  let saving = $state(false);
  let loadError = $state('');
  let combinedRosters = $state({});
  let existingSwaps = $state([]);

  let selectedMySlotKey = $state('');
  let selectedPeerUid = $state('');
  let selectedPeerSlotKey = $state('');
  let reason = $state('');

  let shiftLabelByCode = $derived(
    Object.fromEntries((activeShifts || []).map((s) => [s.code, `${s.label} (${s.start}–${s.end})`]))
  );

  let peerUsers = $derived(
    (users || [])
      .filter((u) => u && u.active !== false && u.uid !== currentUser?.uid && userHasAnyRole(u, [roleId]))
      .sort((a, b) =>
        String(a.displayName || a.username || '').localeCompare(
          String(b.displayName || b.username || ''),
          'id'
        )
      )
  );

  function getNextYearMonth(y, m) {
    return m === 12 ? { year: y + 1, month: 1 } : { year: y, month: m + 1 };
  }

  function extractUpcomingSlotsForUid(rostersMap, targetUid) {
    if (!targetUid) return [];
    const out = [];
    const dates = Object.keys(rostersMap || {})
      .filter((d) => d > todayISO)
      .sort();
    for (const dateIso of dates) {
      const docData = rostersMap[dateIso];
      if (!docData?.shifts) continue;
      for (const [code, rawSlots] of Object.entries(docData.shifts)) {
        const slots = normalizeShiftSlots(rawSlots);
        if (slots.some((s) => s.uid === targetUid)) {
          const conf = getUserShiftConfirmation(docData, code, targetUid);
          out.push({
            key: `${dateIso}__${code}`,
            date: dateIso,
            shiftCode: code,
            confirmed: conf?.status === 'confirmed'
          });
        }
      }
    }
    return out;
  }

  let myUpcomingSlots = $derived(extractUpcomingSlotsForUid(combinedRosters, currentUser?.uid));

  let peerUpcomingSlotsMap = $derived.by(() => {
    const map = {};
    for (const u of peerUsers) {
      map[u.uid] = extractUpcomingSlotsForUid(combinedRosters, u.uid);
    }
    return map;
  });

  let selectedMySlot = $derived(
    myUpcomingSlots.find((s) => s.key === selectedMySlotKey) || null
  );

  let selectedPeer = $derived(
    peerUsers.find((u) => u.uid === selectedPeerUid) || null
  );

  let selectedPeerSlots = $derived(
    selectedPeerUid ? peerUpcomingSlotsMap[selectedPeerUid] || [] : []
  );

  let selectedPeerSlot = $derived(
    selectedPeerSlots.find((s) => s.key === selectedPeerSlotKey) || null
  );

  let validation = $derived.by(() => {
    if (!selectedMySlot || !selectedPeer || !selectedPeerSlot) {
      return { valid: false, code: 'INCOMPLETE', reason: '' };
    }
    return validateSwap({
      roleId,
      requester: currentUser,
      peer: selectedPeer,
      requesterSlot: { date: selectedMySlot.date, shiftCode: selectedMySlot.shiftCode },
      peerSlot: { date: selectedPeerSlot.date, shiftCode: selectedPeerSlot.shiftCode },
      rosterDocA: combinedRosters[selectedMySlot.date] || null,
      rosterDocB: combinedRosters[selectedPeerSlot.date] || null,
      existingSwaps,
      todayISO
    });
  });

  async function loadDialogData() {
    loading = true;
    loadError = '';
    try {
      const baseYear = initialSlot?.date ? Number(initialSlot.date.split('-')[0]) : year;
      const baseMonth = initialSlot?.date ? Number(initialSlot.date.split('-')[1]) : month;
      const next = getNextYearMonth(baseYear, baseMonth);
      const [m1, m2, swaps] = await Promise.all([
        getMonthlyRosters(baseYear, baseMonth, roleId),
        getMonthlyRosters(next.year, next.month, roleId),
        listSwapRequests({ roleId, todayISO }).catch(() => [])
      ]);
      combinedRosters = { ...(m1 || {}), ...(m2 || {}) };
      existingSwaps = swaps || [];

      const mySlots = extractUpcomingSlotsForUid(combinedRosters, currentUser?.uid);
      if (initialSlot?.date && initialSlot?.shiftCode) {
        const initKey = `${initialSlot.date}__${String(initialSlot.shiftCode).toUpperCase()}`;
        selectedMySlotKey = mySlots.some((s) => s.key === initKey)
          ? initKey
          : mySlots[0]?.key || '';
      } else {
        selectedMySlotKey = mySlots[0]?.key || '';
      }
      selectedPeerUid = '';
      selectedPeerSlotKey = '';
      reason = '';
    } catch (err) {
      loadError = err?.message || 'Gagal memuat jadwal untuk pengajuan tukar.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (open) {
      untrack(() => loadDialogData());
    }
  });

  $effect(() => {
    void selectedPeerUid;
    untrack(() => {
      const slots = selectedPeerUid ? peerUpcomingSlotsMap[selectedPeerUid] || [] : [];
      selectedPeerSlotKey = slots[0]?.key || '';
    });
  });

  async function handleSubmit(e) {
    e.preventDefault();
    if (!validation.valid || !selectedMySlot || !selectedPeer || !selectedPeerSlot) return;
    saving = true;
    try {
      const created = await createSwapRequest(
        {
          roleId,
          requesterSlot: { date: selectedMySlot.date, shiftCode: selectedMySlot.shiftCode },
          peer: $state.snapshot(selectedPeer),
          peerSlot: { date: selectedPeerSlot.date, shiftCode: selectedPeerSlot.shiftCode },
          reason,
          todayISO
        },
        $state.snapshot(currentUser)
      );
      await recordAuditLog(
        {
          action: 'CREATE_SHIFT_SWAP',
          targetType: 'shift_swap_request',
          targetId: created.swapId,
          detail: `Ajukan tukar jadwal ${roleLabel}: ${selectedMySlot.date} (${selectedMySlot.shiftCode}) <-> ${selectedPeer.displayName || selectedPeer.username} ${selectedPeerSlot.date} (${selectedPeerSlot.shiftCode})`
        },
        $state.snapshot(currentUser)
      ).catch(() => {});
      onToast('Pengajuan tukar jadwal terkirim ke rekan pengganti.', 'success');
      open = false;
      onSubmitted(created);
    } catch (err) {
      onToast(err?.message || 'Gagal mengajukan tukar jadwal.', 'error');
    } finally {
      saving = false;
    }
  }
</script>

<Modal
  bind:open
  title={`Ajukan Tukar Jadwal (${roleLabel})`}
  subtitle="Saling tukar jadwal antar rekan satu role (maks. H-1 sebelum tanggal jaga)"
  maxWidth="max-w-xl"
>
  {#if loading}
    <div class="py-8 text-center text-sm text-slate-500">Memuat jadwal yang tersedia...</div>
  {:else if loadError}
    <div class="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
      {loadError}
    </div>
  {:else if myUpcomingSlots.length === 0}
    <div class="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-800 space-y-1">
      <div class="font-bold">Belum ada jadwal mendatang yang bisa ditukar</div>
      <p>
        Tukar jadwal hanya berlaku untuk jadwal mulai besok (H+1) ke depan pada bulan ini atau bulan berikutnya.
      </p>
    </div>
  {:else}
    <form id="shift-swap-form" onsubmit={handleSubmit} class="space-y-4">
      <!-- 1. Jadwal Saya -->
      <div>
        <label class="label-field" for="swap-my-slot">1. Jadwal Saya yang Ingin Ditukar</label>
        <select
          id="swap-my-slot"
          class="input-field w-full"
          bind:value={selectedMySlotKey}
          required
        >
          {#each myUpcomingSlots as slot (slot.key)}
            <option value={slot.key} disabled={slot.confirmed}>
              {formatDateID(slot.date)} — {shiftLabelByCode[slot.shiftCode] || `Shift ${slot.shiftCode}`}{slot.confirmed ? ' (Sudah Konfirmasi Hadir)' : ''}
            </option>
          {/each}
        </select>
      </div>

      <!-- 2. Pilih Rekan -->
      <div>
        <label class="label-field" for="swap-peer">2. Tukar Dengan Siapa (Rekan {roleLabel})</label>
        <select
          id="swap-peer"
          class="input-field w-full"
          bind:value={selectedPeerUid}
          required
        >
          <option value="">-- Pilih rekan pengganti --</option>
          {#each peerUsers as peer (peer.uid)}
            <option value={peer.uid}>
              {peer.displayName || peer.username} ({(peerUpcomingSlotsMap[peer.uid] || []).length} jadwal mendatang)
            </option>
          {/each}
        </select>
      </div>

      <!-- 3. Jadwal Rekan -->
      {#if selectedPeerUid}
        <div>
          <label class="label-field" for="swap-peer-slot">
            3. Jadwal {selectedPeer?.displayName || selectedPeer?.username} yang Akan Anda Ambil
          </label>
          {#if selectedPeerSlots.length === 0}
            <div class="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
              Rekan ini belum memiliki jadwal mendatang (mulai besok) di bulan ini atau bulan berikutnya.
            </div>
          {:else}
            <select
              id="swap-peer-slot"
              class="input-field w-full"
              bind:value={selectedPeerSlotKey}
              required
            >
              {#each selectedPeerSlots as slot (slot.key)}
                <option value={slot.key} disabled={slot.confirmed}>
                  {formatDateID(slot.date)} — {shiftLabelByCode[slot.shiftCode] || `Shift ${slot.shiftCode}`}{slot.confirmed ? ' (Sudah Konfirmasi Hadir)' : ''}
                </option>
              {/each}
            </select>
          {/if}
        </div>
      {/if}

      <!-- Preview Pertukaran -->
      {#if selectedMySlot && selectedPeer && selectedPeerSlot}
        <div
          class="rounded-xl border p-3 text-xs space-y-1.5 {validation.valid
            ? 'bg-teal-50/70 border-teal-200 text-teal-900'
            : 'bg-rose-50 border-rose-200 text-rose-800'}"
        >
          <div class="font-bold">
            {validation.valid ? 'Ringkasan Saling Tukar Jadwal' : 'Tidak Dapat Ditukar'}
          </div>
          {#if validation.valid}
            <ul class="space-y-1 list-disc list-inside">
              <li>
                <strong>{currentUser?.displayName || currentUser?.username}</strong> akan jaga pada
                <strong>{formatDateID(selectedPeerSlot.date)} ({selectedPeerSlot.shiftCode})</strong>
              </li>
              <li>
                <strong>{selectedPeer.displayName || selectedPeer.username}</strong> akan jaga pada
                <strong>{formatDateID(selectedMySlot.date)} ({selectedMySlot.shiftCode})</strong>
              </li>
            </ul>
            <div class="text-[11px] text-teal-700 pt-1">
              Alur: Persetujuan rekan → Persetujuan {roleId === 'supervisor' ? 'Admin' : 'Admin / Supervisor'}.
            </div>
          {:else}
            <div>{validation.reason}</div>
          {/if}
        </div>
      {/if}

      <!-- Alasan -->
      <div>
        <label class="label-field" for="swap-reason">Alasan Tukar Jadwal (Opsional)</label>
        <textarea
          id="swap-reason"
          rows="2"
          maxlength="300"
          class="input-field w-full"
          placeholder="Contoh: Ada keperluan keluarga / kontrol kesehatan..."
          bind:value={reason}
        ></textarea>
      </div>
    </form>
  {/if}

  {#snippet footer()}
    <button
      type="button"
      onclick={() => (open = false)}
      class="btn-secondary w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold touch-manipulation"
    >
      Batal
    </button>
    <button
      type="submit"
      form="shift-swap-form"
      disabled={saving || loading || !validation.valid}
      class="btn-primary w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold touch-manipulation disabled:opacity-50"
    >
      {saving ? 'Mengirim...' : 'Ajukan Tukar Jadwal'}
    </button>
  {/snippet}
</Modal>
