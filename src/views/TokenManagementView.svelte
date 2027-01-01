<script>
  import Modal from '../components/ui/Modal.svelte';
  import { recordAuditLog } from '../services/adminService.js';
  import { ALL_ROLES, isFullAccessRole, isGuestUser, listUsers } from '../services/authService.js';
  import {
    approveGuestRegistration,
    buildRegistrationUrl,
    createRegistrationToken,
    deleteRegistrationToken,
    formatDateTimeID,
    formatElapsedDaysHours,
    getRoleDisplayName,
    getTokenStatus,
    listRegistrationTokens,
    rejectGuestRegistration,
    toggleRegistrationTokenActive
  } from '../services/registrationService.js';
  import {
    formatBytes,
    getDocumentCompleteness,
    getUserDocuments
  } from '../services/userDocumentService.js';
  import { confirmDialog, promptDialog } from '../utils/dialog.js';
  import { copyToClipboard } from '../utils/exporters.js';
  import { formatDateID, getWhatsAppUrl } from '../utils/format.js';

  let { state: appState, callbacks, onPendingCountChange } = $props();

  function getDefaultExpiryLocalValue(daysAhead = 7) {
    const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${d}T${hh}:${mm}`;
  }

  let roleConfigs = $derived(
    appState.roles && appState.roles.length > 0
      ? appState.roles.filter((r) => r.active !== false && r.roleId !== 'guest')
      : ALL_ROLES.filter((r) => r !== 'guest').map((r) => ({
          roleId: r,
          name: r.toUpperCase(),
          active: true
        }))
  );
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));

  let loading = $state(true);
  let loadError = $state('');
  let tokensList = $state([]);
  let allUsers = $state([]);
  let lastCreatedToken = $state(null);

  let valStatus = $state('pending'); // 'pending' | 'rejected'
  let valRole = $state('ALL');
  let valSearch = $state('');
  let selectedUnitsByUid = $state({});
  let busyUid = $state('');

  let tokFilterRole = $state('ALL');
  let tokFilterStatus = $state('ALL');

  let newTokRole = $state('');
  let newTokQuota = $state(10);
  let newTokExpires = $state(getDefaultExpiryLocalValue(7));
  let newTokNote = $state('');
  let generatingToken = $state(false);

  // Modal Berkas Guest
  let docsModalOpen = $state(false);
  let docsModalUser = $state(null);
  let docsModalLoading = $state(false);
  let docsModalError = $state('');
  let docsModalData = $state(null);

  $effect(() => {
    if (!newTokRole && roleConfigs.length > 0) {
      newTokRole = roleConfigs[0].roleId;
    }
  });

  async function loadData() {
    loading = true;
    loadError = '';
    try {
      const [tokens, users] = await Promise.all([listRegistrationTokens(), listUsers()]);
      tokensList = tokens;
      allUsers = users;
      const pendingCnt = users.filter(
        (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
      ).length;
      onPendingCountChange?.(pendingCnt);
    } catch (err) {
      loadError = err?.message || 'Gagal memuat data token & validasi.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    loadData();
  });

  let pendingUsers = $derived(
    allUsers.filter((u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected')
  );
  let rejectedUsers = $derived(
    allUsers.filter((u) => !u.isInvite && isGuestUser(u) && u.approvalStatus === 'rejected')
  );
  let sourceValidationUsers = $derived(valStatus === 'rejected' ? rejectedUsers : pendingUsers);

  let countByRole = $derived.by(() => {
    const out = {};
    for (const u of sourceValidationUsers) {
      const rKey = String(u.requestedRole || 'unknown').toLowerCase();
      out[rKey] = (out[rKey] || 0) + 1;
    }
    return out;
  });

  let validationRoles = $derived(
    Array.from(new Set([...Object.keys(countByRole), ...roleConfigs.map((r) => r.roleId)])).filter(
      (r) => countByRole[r] > 0 || valRole === r
    )
  );

  let filteredValidationUsers = $derived.by(() => {
    const q = valSearch.trim().toLowerCase();
    return sourceValidationUsers
      .filter((u) => {
        const rKey = String(u.requestedRole || 'unknown').toLowerCase();
        if (valRole !== 'ALL' && rKey !== valRole) return false;
        if (q) {
          const hay = `${u.displayName || ''} ${u.firstName || ''} ${u.lastName || ''} ${u.email || ''} ${u.nip || ''} ${u.whatsapp || ''} ${u.birthDate || ''} ${u.registrationTokenId || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Date.parse(b.registeredAt || 0) - Date.parse(a.registeredAt || 0));
  });

  let activeTokensCount = $derived(tokensList.filter((t) => getTokenStatus(t).valid).length);
  let totalQuota = $derived(tokensList.reduce((acc, t) => acc + (Number(t.quota) || 0), 0));
  let totalUsed = $derived(tokensList.reduce((acc, t) => acc + (Number(t.usedCount) || 0), 0));

  let filteredTokens = $derived(
    tokensList.filter((t) => {
      if (tokFilterRole !== 'ALL' && t.roleId !== tokFilterRole) return false;
      const st = getTokenStatus(t);
      if (tokFilterStatus !== 'ALL' && st.code !== tokFilterStatus) return false;
      return true;
    })
  );

  let docsCompleteness = $derived(getDocumentCompleteness(docsModalData));

  function toggleGuestUnit(uid, unitId) {
    const cur = new Set(selectedUnitsByUid[uid] || []);
    if (cur.has(unitId)) cur.delete(unitId);
    else cur.add(unitId);
    selectedUnitsByUid = { ...selectedUnitsByUid, [uid]: [...cur] };
  }

  async function openDocsModal(targetUser) {
    docsModalUser = targetUser;
    docsModalData = null;
    docsModalError = '';
    docsModalLoading = true;
    docsModalOpen = true;
    try {
      docsModalData = await getUserDocuments(targetUser.uid);
    } catch (err) {
      docsModalError = err?.message || 'Gagal memuat berkas pendaftar.';
    } finally {
      docsModalLoading = false;
    }
  }

  async function handleApprove(target) {
    const reqRole = String(target.requestedRole || '').toLowerCase();
    const reqRoleLabel = target.requestedRoleName || getRoleDisplayName(reqRole, appState.roles);
    const okApprove = await confirmDialog({
      title: 'Setujui Pendaftaran?',
      text: `Setujui pendaftaran "${target.displayName || target.email}" dan aktifkan sebagai role ${reqRoleLabel}?`,
      confirmText: `Ya, Setujui (${reqRoleLabel})`,
      icon: 'question'
    });
    if (!okApprove) return;

    busyUid = target.uid;
    try {
      await approveGuestRegistration(
        target,
        { approvedRole: reqRole, units: selectedUnitsByUid[target.uid] || [] },
        appState.currentUser
      );
      await recordAuditLog(
        {
          action: 'APPROVE_GUEST_USER',
          target: target.email || target.uid,
          detail: `${target.displayName} disetujui menjadi role ${reqRole} (token: ${target.registrationTokenId || '-'})`
        },
        appState.currentUser
      );
      await callbacks.onRefreshUsers?.();
      callbacks.onToast(
        `${target.displayName || target.email} berhasil disetujui sebagai ${reqRoleLabel}.`,
        'success'
      );
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyetujui pendaftar.', 'error');
    } finally {
      busyUid = '';
    }
  }

  async function handleReject(target) {
    const reason = await promptDialog({
      title: 'Tolak Pendaftaran?',
      text: `Tolak pendaftaran "${target.displayName || target.email}"? Masukkan alasan penolakan (opsional):`,
      inputPlaceholder: 'Alasan penolakan (opsional)...',
      confirmText: 'Ya, Tolak',
      icon: 'warning',
      danger: true
    });
    if (reason === null) return;

    busyUid = target.uid;
    try {
      await rejectGuestRegistration(target, reason, appState.currentUser);
      await recordAuditLog(
        {
          action: 'REJECT_GUEST_USER',
          target: target.email || target.uid,
          detail: reason || 'Ditolak oleh Admin'
        },
        appState.currentUser
      );
      callbacks.onToast(`Pendaftaran ${target.displayName || target.email} ditolak.`, 'warning');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menolak pendaftar.', 'error');
    } finally {
      busyUid = '';
    }
  }

  async function handleGenerateToken(e) {
    e.preventDefault();
    generatingToken = true;
    try {
      const roleName = getRoleDisplayName(newTokRole, appState.roles);
      const created = await createRegistrationToken(
        {
          roleId: newTokRole,
          roleName,
          quota: newTokQuota,
          expiresAt: newTokExpires,
          note: newTokNote
        },
        appState.currentUser
      );
      lastCreatedToken = created;
      newTokNote = '';
      await recordAuditLog(
        {
          action: 'CREATE_REG_TOKEN',
          target: created.token,
          detail: `Role: ${created.roleId}, Kuota: ${created.quota}, Expired: ${formatDateTimeID(created.expiresAt)}`
        },
        appState.currentUser
      );
      callbacks.onToast(`Token ${created.token} berhasil dibuat!`, 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal membuat token registrasi.', 'error');
    } finally {
      generatingToken = false;
    }
  }

  async function copyText(text, okMsg) {
    const ok = await copyToClipboard(text);
    callbacks.onToast(ok ? okMsg : 'Gagal menyalin.', ok ? 'success' : 'error');
  }

  async function handleToggleToken(token) {
    const nextActive = token.active === false;
    try {
      await toggleRegistrationTokenActive(token.token, nextActive);
      await recordAuditLog(
        {
          action: nextActive ? 'ACTIVATE_REG_TOKEN' : 'DEACTIVATE_REG_TOKEN',
          target: token.token
        },
        appState.currentUser
      );
      callbacks.onToast(
        nextActive ? `Token ${token.token} diaktifkan kembali.` : `Token ${token.token} dinonaktifkan.`,
        'success'
      );
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengubah status token.', 'error');
    }
  }

  async function handleDeleteToken(token) {
    const ok = await confirmDialog({
      title: 'Hapus Token Registrasi?',
      text: `Hapus token registrasi "${token.token}" secara permanen?`,
      confirmText: 'Ya, Hapus',
      icon: 'warning',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteRegistrationToken(token.token);
      if (lastCreatedToken?.token === token.token) lastCreatedToken = null;
      await recordAuditLog(
        { action: 'DELETE_REG_TOKEN', target: token.token },
        appState.currentUser
      );
      callbacks.onToast(`Token ${token.token} berhasil dihapus.`, 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus token.', 'error');
    }
  }
</script>

{#snippet modalStorageDoc(title, rec)}
  <div class="rounded-xl border border-slate-200 p-3 space-y-2">
    <div class="flex items-center justify-between gap-2">
      <span class="font-bold text-slate-800 text-xs">{title}</span>
      <span class={rec?.url ? 'badge-green' : 'badge-yellow'}>
        {rec?.url ? 'Lengkap' : 'Belum diunggah'}
      </span>
    </div>
    {#if rec?.url}
      {#if String(rec.mimeType || '').includes('pdf')}
        <div class="flex items-center justify-between text-xs bg-slate-50 rounded-lg p-2">
          <span class="truncate">{rec.originalName || 'Dokumen.pdf'} ({formatBytes(rec.sizeBytes)})</span>
          <a href={rec.url} target="_blank" rel="noopener" class="btn-secondary text-xs px-2.5 py-1.5 shrink-0">
            Buka PDF
          </a>
        </div>
      {:else}
        <div class="flex items-center gap-3 bg-slate-50 rounded-lg p-2">
          <a href={rec.url} target="_blank" rel="noopener" class="shrink-0">
            <img src={rec.url} alt={title} class="w-24 h-16 object-cover rounded border border-slate-200 bg-white" />
          </a>
          <div class="text-xs min-w-0">
            <div class="font-medium text-slate-700 truncate">{rec.originalName || title}</div>
            <div class="text-[11px] text-slate-500">{formatBytes(rec.sizeBytes)}</div>
            <a href={rec.url} target="_blank" rel="noopener" class="text-[11px] font-semibold text-teal-700 hover:underline">
              Buka ukuran penuh
            </a>
          </div>
        </div>
      {/if}
    {:else}
      <div class="text-xs text-slate-400 italic">Belum ada file.</div>
    {/if}
  </div>
{/snippet}

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">
    Memuat manajemen token &amp; data pendaftar...
  </div>
{:else if loadError}
  <div class="card p-6 text-sm text-rose-700">{loadError}</div>
{:else}
  <div class="space-y-5">
    <!-- Ringkasan Statistik -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Menunggu Validasi</div>
        <div class="text-2xl font-bold {pendingUsers.length > 0 ? 'text-amber-600' : 'text-slate-800'} mt-1">
          {pendingUsers.length}
        </div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Token Aktif</div>
        <div class="text-2xl font-bold text-emerald-700 mt-1">{activeTokensCount}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Kuota Terpakai</div>
        <div class="text-2xl font-bold text-teal-700 mt-1">{totalUsed} / {totalQuota}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Total Token Dibuat</div>
        <div class="text-2xl font-bold text-slate-800 mt-1">{tokensList.length}</div>
      </div>
    </div>

    <!-- BAGIAN 1: VALIDASI PENDAFTAR -->
    <div class="card p-4 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 class="text-sm font-bold text-slate-800">Validasi Pendaftar Baru (Berdasarkan Role)</h3>
          <p class="text-xs text-slate-500">
            Pendaftar via token otomatis berstatus <strong>Guest</strong>. Filter berdasarkan role lalu setujui untuk mengaktifkan akun sesuai role token.
          </p>
        </div>
        <div class="flex flex-nowrap overflow-x-auto gap-1.5">
          <button
            type="button"
            onclick={() => {
              valStatus = 'pending';
              valRole = 'ALL';
            }}
            class="{valStatus === 'pending' ? 'btn-primary' : 'btn-secondary'} whitespace-nowrap shrink-0 touch-manipulation text-xs px-3 py-2 sm:py-1.5"
          >
            Menunggu ({pendingUsers.length})
          </button>
          <button
            type="button"
            onclick={() => {
              valStatus = 'rejected';
              valRole = 'ALL';
            }}
            class="{valStatus === 'rejected' ? 'btn-danger' : 'btn-secondary'} whitespace-nowrap shrink-0 touch-manipulation text-xs px-3 py-2 sm:py-1.5"
          >
            Ditolak ({rejectedUsers.length})
          </button>
          <button
            type="button"
            onclick={loadData}
            class="btn-secondary whitespace-nowrap shrink-0 touch-manipulation text-xs px-3 py-2 sm:py-1.5"
          >
            Refresh
          </button>
        </div>
      </div>

      <!-- Filter Pill Role (Mobile Scroll Horizontal) -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 pb-1">
          <button
            type="button"
            onclick={() => (valRole = 'ALL')}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition-colors {valRole === 'ALL'
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Semua Role ({sourceValidationUsers.length})
          </button>
          {#each validationRoles as rId (rId)}
            <button
              type="button"
              onclick={() => (valRole = rId)}
              class="whitespace-nowrap shrink-0 touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition-colors {valRole === rId
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
            >
              {getRoleDisplayName(rId, appState.roles)} ({countByRole[rId] || 0})
            </button>
          {/each}
        </div>
        <input
          type="search"
          bind:value={valSearch}
          class="input-field w-full sm:w-64"
          placeholder="Cari nama, email, NIP, token..."
        />
      </div>

      <!-- Daftar Pendaftar -->
      {#if filteredValidationUsers.length === 0}
        <div class="py-8 text-center text-sm text-slate-500 bg-slate-50/70 rounded-xl border border-dashed border-slate-200">
          {valStatus === 'rejected'
            ? 'Tidak ada pendaftar berstatus ditolak.'
            : 'Tidak ada pendaftar yang menunggu validasi untuk filter role ini.'}
        </div>
      {:else}
        <div class="space-y-3">
          {#each filteredValidationUsers as u (u.uid)}
            <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
              <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div class="min-w-0 space-y-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-sm font-bold text-slate-800">{u.displayName || u.username}</span>
                    <span class="badge-yellow uppercase">GUEST</span>
                    <span class="text-xs text-slate-400">→</span>
                    <span class="badge-green uppercase">
                      Role: {u.requestedRoleName || getRoleDisplayName(u.requestedRole, appState.roles)}
                    </span>
                    {#if u.gender}
                      <span class="badge-slate">{u.gender}</span>
                    {/if}
                  </div>
                  <div class="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span class="text-teal-700 font-medium break-all">{u.email || '-'}</span>
                    <span>NIP: <strong>{u.nip || '-'}</strong></span>
                    {#if u.birthDate}
                      <span>Tgl Lahir: <strong>{formatDateID(u.birthDate)}</strong></span>
                    {/if}
                    {#if u.whatsapp}
                      <span>
                        WA:
                        <a
                          href={getWhatsAppUrl(u.whatsapp)}
                          target="_blank"
                          rel="noopener"
                          class="font-semibold text-emerald-700 hover:underline"
                        >
                          {u.whatsapp}
                        </a>
                      </span>
                    {/if}
                    <span>
                      Token:
                      <code class="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-slate-200">
                        {u.registrationTokenId || '-'}
                      </code>
                    </span>
                  </div>
                  <div class="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                    <span>Daftar: {formatDateTimeID(u.registeredAt || u.updatedAt)}</span>
                    <span class="font-semibold text-amber-700">
                      Menunggu: {formatElapsedDaysHours(u.registeredAt || u.updatedAt).label}
                    </span>
                  </div>
                  {#if u.approvalStatus === 'rejected' && u.rejectionReason}
                    <div class="text-xs text-rose-700">
                      Alasan penolakan: <strong>{u.rejectionReason}</strong>
                    </div>
                  {/if}
                </div>

                <div class="flex flex-col sm:flex-row sm:items-center gap-1.5 shrink-0 w-full sm:w-auto">
                  <button
                    type="button"
                    onclick={() => openDocsModal(u)}
                    class="btn-secondary touch-manipulation w-full sm:w-auto text-xs px-3 py-2.5 sm:py-1.5"
                  >
                    Lihat Berkas
                  </button>
                  <button
                    type="button"
                    disabled={busyUid === u.uid}
                    onclick={() => handleApprove(u)}
                    class="btn-success touch-manipulation w-full sm:w-auto text-xs px-3 py-2.5 sm:py-1.5"
                  >
                    {busyUid === u.uid
                      ? 'Menyetujui...'
                      : `Setujui (${String(u.requestedRole || 'ROLE').toUpperCase()})`}
                  </button>
                  {#if u.approvalStatus !== 'rejected'}
                    <button
                      type="button"
                      disabled={busyUid === u.uid}
                      onclick={() => handleReject(u)}
                      class="btn-danger touch-manipulation w-full sm:w-auto text-xs px-3 py-2.5 sm:py-1.5"
                    >
                      Tolak
                    </button>
                  {/if}
                </div>
              </div>

              {#if !isFullAccessRole(String(u.requestedRole || '').toLowerCase()) && activeUnits.length > 0}
                <details class="text-xs bg-white rounded-lg border border-slate-200 px-3 py-2">
                  <summary class="cursor-pointer font-semibold text-slate-700 select-none py-0.5">
                    Opsional: Pilih Penugasan Ruangan saat Persetujuan
                  </summary>
                  <div class="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-h-32 overflow-y-auto pt-1 border-t border-slate-100">
                    {#each activeUnits as unit (unit.unitId)}
                      <label class="flex items-center gap-1.5 cursor-pointer text-slate-700 py-0.5">
                        <input
                          type="checkbox"
                          checked={(selectedUnitsByUid[u.uid] || []).includes(unit.unitId)}
                          onchange={() => toggleGuestUnit(u.uid, unit.unitId)}
                          class="rounded text-teal-600 w-4 h-4"
                        />
                        <span class="truncate">{unit.name}</span>
                      </label>
                    {/each}
                  </div>
                </details>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- BAGIAN 2: MANAJEMEN TOKEN REGISTRASI -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
        <div class="border-b border-slate-100 pb-2">
          <h3 class="text-sm font-bold text-slate-800">Generate Token Registrasi Publik</h3>
          <p class="text-xs text-slate-500 mt-0.5">
            Buat token terbatas untuk role tertentu, tentukan kuota dan masa berlaku. URL registrasi otomatis dibuat.
          </p>
        </div>

        <form class="space-y-3" onsubmit={handleGenerateToken}>
          <div>
            <label for="tok-role" class="label-field">Role Tujuan <span class="text-rose-600">*</span></label>
            <select id="tok-role" required bind:value={newTokRole} class="input-field">
              {#each roleConfigs as r (r.roleId)}
                <option value={r.roleId}>{r.name} ({r.roleId.toUpperCase()})</option>
              {/each}
            </select>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="tok-quota" class="label-field">Kuota User <span class="text-rose-600">*</span></label>
              <input
                id="tok-quota"
                type="number"
                inputmode="numeric"
                min="1"
                max="1000"
                required
                bind:value={newTokQuota}
                class="input-field"
              />
            </div>
            <div>
              <label for="tok-expires" class="label-field">Expired (Tanggal &amp; Jam) <span class="text-rose-600">*</span></label>
              <input
                id="tok-expires"
                type="datetime-local"
                required
                bind:value={newTokExpires}
                class="input-field"
              />
            </div>
          </div>

          <div>
            <label for="tok-note" class="label-field">Keterangan / Batch (Opsional)</label>
            <input
              id="tok-note"
              type="text"
              bind:value={newTokNote}
              placeholder="Contoh: Rekrutmen PJLP Gelombang 1"
              class="input-field"
            />
          </div>

          <button
            type="submit"
            disabled={generatingToken}
            class="btn-primary touch-manipulation w-full py-3 sm:py-2.5"
          >
            {generatingToken ? 'Membuat Token...' : 'Generate Token & URL Registrasi'}
          </button>
        </form>

        {#if lastCreatedToken}
          <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-emerald-900">Token &amp; URL Berhasil Dibuat!</span>
              <span class="badge-green uppercase">{lastCreatedToken.roleId}</span>
            </div>
            <div class="text-xs text-emerald-800">
              Token: <strong class="font-mono">{lastCreatedToken.token}</strong> • Kuota: <strong>{lastCreatedToken.quota}</strong>
            </div>
            <div class="space-y-1">
              <div class="text-[11px] font-semibold text-emerald-800">URL Registrasi Publik:</div>
              <input
                type="text"
                readonly
                value={buildRegistrationUrl(lastCreatedToken.token)}
                onclick={(e) => e.currentTarget.select()}
                class="input-field text-xs font-mono bg-white"
              />
            </div>
            <div class="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                onclick={() => copyText(buildRegistrationUrl(lastCreatedToken.token), 'URL registrasi berhasil disalin!')}
                class="btn-primary touch-manipulation text-xs px-3 py-2 sm:py-1.5"
              >
                Salin URL
              </button>
              <button
                type="button"
                onclick={() => copyText(lastCreatedToken.token, 'Kode token berhasil disalin!')}
                class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5"
              >
                Salin Token
              </button>
              <a
                href={buildRegistrationUrl(lastCreatedToken.token)}
                target="_blank"
                rel="noopener"
                class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5"
              >
                Buka Link
              </a>
            </div>
          </div>
        {/if}
      </div>

      <!-- Daftar Token -->
      <div class="card p-4 lg:col-span-7 space-y-3 h-fit">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <h3 class="text-sm font-bold text-slate-800">Daftar Token Registrasi ({filteredTokens.length})</h3>
          <div class="grid grid-cols-2 sm:flex gap-2">
            <select bind:value={tokFilterRole} class="input-field sm:w-36 text-xs py-1.5">
              <option value="ALL">Semua Role</option>
              {#each roleConfigs as r (r.roleId)}
                <option value={r.roleId}>{r.name}</option>
              {/each}
            </select>
            <select bind:value={tokFilterStatus} class="input-field sm:w-32 text-xs py-1.5">
              <option value="ALL">Semua Status</option>
              <option value="active">Aktif</option>
              <option value="full">Kuota Penuh</option>
              <option value="expired">Expired</option>
              <option value="inactive">Nonaktif</option>
            </select>
          </div>
        </div>

        {#if filteredTokens.length === 0}
          <div class="py-8 text-center text-sm text-slate-500">
            Belum ada token registrasi. Buat token baru di form sebelah kiri.
          </div>
        {:else}
          <div class="divide-y divide-slate-100">
            {#each filteredTokens as t (t.token)}
              <div class="py-3.5 space-y-2.5">
                <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div class="min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="font-mono text-sm font-bold text-slate-800">{t.token}</span>
                      <span class="badge-slate uppercase">
                        {t.roleName || getRoleDisplayName(t.roleId, appState.roles)}
                      </span>
                      <span
                        class={getTokenStatus(t).code === 'active'
                          ? 'badge-green'
                          : getTokenStatus(t).code === 'full'
                            ? 'badge-yellow'
                            : 'badge-red'}
                      >
                        {getTokenStatus(t).label}
                      </span>
                    </div>
                    {#if t.note}
                      <div class="text-xs text-slate-600">{t.note}</div>
                    {/if}
                    <div class="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                      <span>Expired: <strong>{formatDateTimeID(t.expiresAt)}</strong></span>
                      <span>Dibuat: {formatDateTimeID(t.createdAt)} ({t.createdByName || 'Admin'})</span>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onclick={() => handleToggleToken(t)}
                      class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1"
                    >
                      {t.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      onclick={() => handleDeleteToken(t)}
                      class="btn-danger touch-manipulation text-xs px-2.5 py-2 sm:py-1"
                    >
                      Hapus
                    </button>
                  </div>
                </div>

                <!-- Kuota Progress -->
                <div class="space-y-1">
                  <div class="flex items-center justify-between text-[11px] text-slate-600">
                    <span>Kuota Terdaftar (Enrolled)</span>
                    <span class="font-bold">
                      {Math.max(0, Number(t.usedCount) || 0)} / {Math.max(1, Number(t.quota) || 1)}
                      ({Math.min(100, Math.round((Math.max(0, Number(t.usedCount) || 0) / Math.max(1, Number(t.quota) || 1)) * 100))}%)
                    </span>
                  </div>
                  <div class="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      class="h-full {Math.max(0, Number(t.usedCount) || 0) >= Math.max(1, Number(t.quota) || 1)
                        ? 'bg-amber-500'
                        : 'bg-teal-600'}"
                      style="width: {Math.min(100, Math.round((Math.max(0, Number(t.usedCount) || 0) / Math.max(1, Number(t.quota) || 1)) * 100))}%"
                    ></div>
                  </div>
                </div>

                <!-- URL Registrasi -->
                <div class="flex flex-wrap items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-2">
                  <input
                    type="text"
                    readonly
                    value={buildRegistrationUrl(t.token)}
                    onclick={(e) => e.currentTarget.select()}
                    class="flex-1 min-w-[180px] bg-transparent text-[11px] font-mono text-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onclick={() => copyText(buildRegistrationUrl(t.token), 'URL registrasi berhasil disalin!')}
                    class="btn-primary touch-manipulation text-[11px] px-2.5 py-1.5 sm:py-1"
                  >
                    Salin URL
                  </button>
                  <a
                    href={buildRegistrationUrl(t.token)}
                    target="_blank"
                    rel="noopener"
                    class="btn-secondary touch-manipulation text-[11px] px-2.5 py-1.5 sm:py-1"
                  >
                    Buka
                  </a>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<Modal
  bind:open={docsModalOpen}
  title={docsModalUser ? `Berkas Pendaftar: ${docsModalUser.displayName || docsModalUser.email}` : 'Berkas Pendaftar'}
  subtitle={docsModalUser ? `${docsModalUser.email || ''} • Role: ${String(docsModalUser.requestedRole || '').toUpperCase()}` : ''}
>
  {#if docsModalLoading}
    <div class="py-8 text-center text-slate-500">Memuat berkas pendaftar...</div>
  {:else if docsModalError}
    <div class="text-sm text-rose-700">{docsModalError}</div>
  {:else}
    <div class="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
      <span class="text-xs font-semibold text-slate-700">Status Kelengkapan Berkas</span>
      <span class={docsCompleteness.isComplete ? 'badge-green' : 'badge-yellow'}>
        {docsCompleteness.completedCount} / {docsCompleteness.totalCount} Lengkap ({docsCompleteness.percent}%)
      </span>
    </div>

    <!-- KTP -->
    <div class="rounded-xl border border-slate-200 p-3 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="font-bold text-slate-800 text-xs">1. File KTP</span>
        <span class={docsModalData?.ktp?.base64 ? 'badge-green' : 'badge-yellow'}>
          {docsModalData?.ktp?.base64 ? 'Lengkap' : 'Belum diunggah'}
        </span>
      </div>
      {#if docsModalData?.ktp?.base64}
        <div class="space-y-1.5">
          <img
            src={docsModalData.ktp.base64}
            alt="KTP"
            class="max-h-52 rounded-lg border border-slate-200 bg-slate-50 object-contain"
          />
          <div class="text-[11px] text-slate-500">
            {docsModalData.ktp.originalName || 'KTP'} • {formatBytes(docsModalData.ktp.sizeBytes)}
          </div>
        </div>
      {:else}
        <div class="text-xs text-slate-400 italic">Belum ada file KTP.</div>
      {/if}
    </div>

    {@render modalStorageDoc('2. File Foto', docsModalData?.foto)}
    {@render modalStorageDoc('3. Ijazah', docsModalData?.ijazah)}

    <!-- NPWP -->
    <div class="rounded-xl border border-slate-200 p-3 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="font-bold text-slate-800 text-xs">4. NPWP</span>
        <span class={docsModalData?.npwp?.number || docsModalData?.npwp?.base64 ? 'badge-green' : 'badge-yellow'}>
          {docsModalData?.npwp?.number || docsModalData?.npwp?.base64 ? 'Lengkap' : 'Belum diisi'}
        </span>
      </div>
      <div class="text-xs text-slate-700">
        Nomor NPWP: <strong class="font-mono">{docsModalData?.npwp?.number || '-'}</strong>
      </div>
      {#if docsModalData?.npwp?.base64}
        <img
          src={docsModalData.npwp.base64}
          alt="NPWP"
          class="max-h-44 rounded-lg border border-slate-200 bg-slate-50 object-contain"
        />
      {/if}
    </div>

    {@render modalStorageDoc('5. Kartu BPJS', docsModalData?.bpjs)}
  {/if}
</Modal>
