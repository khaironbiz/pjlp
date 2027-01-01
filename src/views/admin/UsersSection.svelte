<script>
  import { onMount } from 'svelte';
  import Swal from 'sweetalert2';
  import { isFirebaseConfigured } from '../../firebase.js';
  import { recordAuditLog } from '../../services/adminService.js';
  import {
    ALL_ROLES,
    changeCurrentPassword,
    deleteUserProfile,
    getAvailableRoleIds,
    isGuestUser,
    listUsers,
    normalizeUserRoles,
    saveUserProfile,
    sendUserPasswordReset
  } from '../../services/authService.js';
  import { getUserDocuments } from '../../services/userDocumentService.js';
  import { confirmDialog } from '../../utils/dialog.js';
  import { downloadUsersCsv } from '../../utils/exporters.js';
  import { escapeHtml, formatDateID, getTodayISO, getWhatsAppUrl } from '../../utils/format.js';

  let { state: appState, callbacks, onPendingCountChange = () => {} } = $props();

  let currentUser = $derived(appState.currentUser);
  let units = $derived(appState.units || []);
  let roleConfigs = $derived(
    appState.roles && appState.roles.length > 0
      ? appState.roles
      : ALL_ROLES.map((r) => ({ roleId: r, name: r.toUpperCase(), active: true }))
  );

  let loading = $state(true);
  let loadError = $state('');
  let usersList = $state([]);

  // Filter state
  let search = $state('');
  let filterRole = $state('ALL');
  let filterStatus = $state('ALL');

  // Form state
  let editingUser = $state(null);
  let email = $state('');
  let username = $state('');
  let usernameTouched = $state(false);
  let displayName = $state('');
  let nip = $state('');
  let birthDate = $state('');
  let whatsapp = $state('');
  let selectedRoles = $state(['supervisor']);
  let selectedUnits = $state(['igd']);
  let active = $state(true);
  let password = $state('');
  let savingUser = $state(false);

  // CSV import state
  let csvResult = $state(null); // { kind: 'info'|'success'|'warning'|'error', title: string, errors?: string[] }

  // Change own password state
  let newOwnPassword = $state('');
  let changingPwd = $state(false);

  // Busy doc view uid
  let viewingDocsUid = $state('');

  let selectableRoles = $derived(
    roleConfigs.filter((r) => r.active !== false || selectedRoles.includes(r.roleId))
  );

  let filteredUsers = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return usersList.filter((u) => {
      const roles = normalizeUserRoles(u);
      if (filterRole !== 'ALL' && !roles.includes(filterRole)) return false;
      if (filterStatus === 'ACTIVE' && (u.isInvite || u.active === false || isGuestUser(u))) return false;
      if (filterStatus === 'GUEST' && (u.isInvite || !isGuestUser(u))) return false;
      if (filterStatus === 'INVITE' && !u.isInvite) return false;
      if (filterStatus === 'INACTIVE' && (u.isInvite || u.active !== false)) return false;
      if (q) {
        const hay =
          `${u.displayName || ''} ${u.username || ''} ${u.email || ''} ${u.nip || ''} ${u.whatsapp || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  function parseCsvLine(line) {
    const result = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        result.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    result.push(cur.trim());
    return result;
  }

  function resetForm() {
    editingUser = null;
    email = '';
    username = '';
    usernameTouched = false;
    displayName = '';
    nip = '';
    birthDate = '';
    whatsapp = '';
    selectedRoles = ['supervisor'];
    selectedUnits = ['igd'];
    active = true;
    password = '';
  }

  function startEditUser(u) {
    editingUser = u;
    email = u.email || '';
    username = u.username || '';
    usernameTouched = true;
    displayName = u.displayName || '';
    nip = u.nip || '';
    birthDate = u.birthDate || '';
    whatsapp = u.whatsapp || '';
    selectedRoles = normalizeUserRoles(u);
    selectedUnits = Array.isArray(u.units) ? [...u.units] : [];
    active = u.active !== false;
    password = '';
  }

  function handleEmailInput() {
    if (!editingUser && !usernameTouched) {
      const prefix = email.split('@')[0] || '';
      username = prefix.toLowerCase().replace(/[^a-z0-9._-]/g, '');
    }
  }

  function toggleRole(roleId) {
    if (selectedRoles.includes(roleId)) {
      selectedRoles = selectedRoles.filter((r) => r !== roleId);
    } else {
      selectedRoles = [...selectedRoles, roleId];
    }
  }

  function toggleUnit(unitId) {
    if (selectedUnits.includes(unitId)) {
      selectedUnits = selectedUnits.filter((id) => id !== unitId);
    } else {
      selectedUnits = [...selectedUnits, unitId];
    }
  }

  async function loadUsersList() {
    loading = true;
    loadError = '';
    try {
      const list = await listUsers();
      usersList = list || [];
      const pendingCnt = usersList.filter(
        (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
      ).length;
      onPendingCountChange(pendingCnt);
    } catch (err) {
      loadError = err?.message || 'Gagal memuat pengguna.';
    } finally {
      loading = false;
    }
  }

  async function handleSaveUser(e) {
    e.preventDefault();
    if (selectedRoles.length === 0) {
      callbacks.onToast('Pilih minimal satu role untuk pengguna.', 'error');
      return;
    }
    savingUser = true;
    try {
      await saveUserProfile({
        uid: editingUser?.uid || '',
        originalEmail: editingUser?.email || '',
        email,
        username,
        displayName,
        nip,
        birthDate,
        whatsapp,
        role: selectedRoles[0],
        roles: [...selectedRoles],
        units: [...selectedUnits],
        active,
        password: !isFirebaseConfigured ? password : ''
      });
      await recordAuditLog(
        {
          action: editingUser ? 'EDIT_USER' : 'ADD_USER',
          target: email || displayName,
          detail: `Roles: ${selectedRoles.join(', ')}`
        },
        currentUser
      );
      const editedSelf = editingUser?.uid === currentUser?.uid;
      const savedRoles = [...selectedRoles];
      resetForm();
      await loadUsersList();
      await callbacks.onRefreshUsers?.();
      if (editedSelf) {
        callbacks.onCurrentUserRolesUpdated?.(savedRoles);
      }
      callbacks.onToast('Data pengguna berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan pengguna.', 'error');
    } finally {
      savingUser = false;
    }
  }

  async function handleViewDocs(target) {
    const label = target.displayName || target.username || target.email;
    viewingDocsUid = target.uid;
    try {
      const docData = await getUserDocuments(target.uid);
      const ktp = docData?.ktp;
      const npwp = docData?.npwp;
      await Swal.fire({
        title: `Berkas: ${label}`,
        width: '620px',
        confirmButtonText: 'Tutup',
        confirmButtonColor: '#0d9488',
        customClass: {
          popup: 'w-[94vw] max-w-xl rounded-2xl',
          confirmButton: 'w-full sm:w-auto py-2.5 touch-manipulation'
        },
        html: `
          <div class="text-left space-y-3 text-xs">
            <div class="rounded-xl border border-slate-200 p-3 space-y-2">
              <div class="flex items-center justify-between">
                <span class="font-bold text-slate-800">1. File KTP</span>
                <span class="${ktp?.base64 ? 'badge-green' : 'badge-slate'}">${ktp?.base64 ? 'Tersedia' : 'Belum diunggah'}</span>
              </div>
              ${
                ktp?.base64
                  ? `
                    <img src="${escapeHtml(ktp.base64)}" alt="KTP ${escapeHtml(label)}" class="w-full max-h-60 object-contain rounded-lg border border-slate-200 bg-slate-50" />
                    <div class="text-[11px] text-slate-500">
                      ${escapeHtml(ktp.originalName || 'ktp.jpg')}${ktp.updatedAt ? ` • Diperbarui: ${escapeHtml(new Date(ktp.updatedAt).toLocaleString('id-ID'))}` : ''}
                    </div>
                  `
                  : `<div class="text-slate-500">Pengguna belum mengunggah foto KTP.</div>`
              }
            </div>
            <div class="rounded-xl border border-slate-200 p-3 space-y-2">
              <div class="flex items-center justify-between">
                <span class="font-bold text-slate-800">2. NPWP</span>
                <span class="${npwp?.number || npwp?.base64 ? 'badge-green' : 'badge-slate'}">${npwp?.number || npwp?.base64 ? 'Tersedia' : 'Belum diisi'}</span>
              </div>
              <div class="text-slate-700">Nomor NPWP: <strong class="font-mono">${escapeHtml(npwp?.number || '-')}</strong></div>
              ${
                npwp?.base64
                  ? `<img src="${escapeHtml(npwp.base64)}" alt="NPWP ${escapeHtml(label)}" class="w-full max-h-60 object-contain rounded-lg border border-slate-200 bg-slate-50" />`
                  : `<div class="text-slate-500">Foto/scan kartu NPWP belum diunggah.</div>`
              }
            </div>
          </div>
        `
      });
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat berkas pengguna.', 'error');
    } finally {
      viewingDocsUid = '';
    }
  }

  async function handleResetPw(target) {
    if (!target?.email) return;
    const label = target.displayName || target.username || target.email;
    const okReset = await confirmDialog({
      title: 'Kirim Email Reset Password?',
      text: `Kirim tautan reset password ke ${target.email} (${label})?`,
      confirmText: 'Ya, Kirim Email',
      icon: 'question'
    });
    if (!okReset) return;
    try {
      const res = await sendUserPasswordReset(target.email);
      await recordAuditLog(
        { action: 'SEND_PASSWORD_RESET', target: target.email, detail: label },
        currentUser
      );
      if (res.mode === 'firebase') {
        callbacks.onToast(`Email reset password terkirim ke ${target.email}.`, 'success');
      } else {
        callbacks.onToast(
          `Mode lokal: gunakan Edit User untuk mengubah akses ${target.email}.`,
          'warning'
        );
      }
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengirim email reset password.', 'error');
    }
  }

  async function handleDeleteUser(target) {
    const label = target.displayName || target.email || target.username;
    const okDel = await confirmDialog({
      title: 'Hapus Pengguna?',
      text: `Hapus akses pengguna "${label}"?`,
      confirmText: 'Ya, Hapus',
      icon: 'warning',
      danger: true
    });
    if (!okDel) return;
    try {
      await deleteUserProfile(target, currentUser);
      await recordAuditLog(
        { action: 'DELETE_USER', target: target.email || target.username || target.uid, detail: label },
        currentUser
      );
      if (editingUser?.uid === target.uid) resetForm();
      await loadUsersList();
      await callbacks.onRefreshUsers?.();
      callbacks.onToast(`Pengguna "${label}" berhasil dihapus.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus pengguna.', 'error');
    }
  }

  function handleExportUsersCsv() {
    downloadUsersCsv(filteredUsers, `daftar-users-pjlp_${getTodayISO()}.csv`);
    callbacks.onToast(`${filteredUsers.length} data pengguna berhasil diunduh (CSV).`, 'success');
  }

  function handleDownloadCsvTemplate() {
    const tpl =
      '\uFEFFemail,username,displayName,nip,roles,units\r\n' +
      'budi.spv@gmail.com,budi.spv,Ns. Budi Santoso,199001012015011001,supervisor,igd;icu\r\n' +
      'siti.karu@gmail.com,siti.karu,Ns. Siti Rahmawati,198705122012012002,karu;supervisor,igd\r\n';
    const blob = new Blob([tpl], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-import-user.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleCsvImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    csvResult = { kind: 'info', title: 'Memproses file CSV...' };

    const text = await file.text();
    const lines = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      csvResult = { kind: 'error', title: 'File CSV kosong atau hanya berisi header.' };
      e.target.value = '';
      return;
    }

    let successCount = 0;
    const errors = [];
    const validRoleIds = new Set(getAvailableRoleIds(true));
    for (let i = 1; i < lines.length; i += 1) {
      const cols = parseCsvLine(lines[i]);
      const [em, un, dn, np, rolesRaw, unitsRaw] = cols;
      const roles = (rolesRaw || 'supervisor')
        .split(/[;|]/)
        .map((s) => s.trim().toLowerCase())
        .filter((r) => validRoleIds.has(r));
      const assignedUnits = (unitsRaw || '')
        .split(/[;|]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      try {
        await saveUserProfile({
          email: em,
          username: un,
          displayName: dn,
          nip: np,
          role: roles[0] || 'supervisor',
          roles: roles.length ? roles : ['supervisor'],
          units: assignedUnits,
          active: true,
          password: !isFirebaseConfigured ? 'petugas123' : ''
        });
        successCount += 1;
      } catch (err) {
        errors.push(`Baris ${i + 1} (${em || un || '-'}): ${err?.message}`);
      }
    }

    if (successCount > 0) {
      await recordAuditLog(
        {
          action: 'IMPORT_USERS_CSV',
          target: file.name,
          detail: `${successCount} berhasil, ${errors.length} gagal`
        },
        currentUser
      );
      await loadUsersList();
      await callbacks.onRefreshUsers?.();
    }

    csvResult = {
      kind: errors.length === 0 ? 'success' : 'warning',
      title: `Import selesai: ${successCount} berhasil, ${errors.length} dilewati.`,
      errors: errors.slice(0, 5)
    };
    e.target.value = '';
  }

  async function handleChangeOwnPassword(e) {
    e.preventDefault();
    changingPwd = true;
    try {
      await changeCurrentPassword(newOwnPassword, currentUser);
      newOwnPassword = '';
      callbacks.onToast('Password berhasil diperbarui.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengganti password.', 'error');
    } finally {
      changingPwd = false;
    }
  }

  onMount(() => {
    loadUsersList();
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat daftar pengguna...</div>
{:else if loadError}
  <div class="card p-6 text-sm text-rose-700">{loadError}</div>
{:else}
  <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
    <div class="space-y-4 lg:col-span-5">
      <!-- Form Tambah / Edit User -->
      <div class="card p-4 space-y-3">
        <div class="flex items-center justify-between border-b border-slate-100 pb-2">
          <h3 class="text-sm font-bold text-slate-800">
            {editingUser
              ? `Edit User: ${editingUser.displayName || editingUser.username}`
              : 'Tambah User Baru (Login Google)'}
          </h3>
          {#if editingUser}
            <button
              type="button"
              onclick={resetForm}
              class="text-xs text-slate-500 hover:text-slate-800 touch-manipulation py-1"
            >
              Batal
            </button>
          {/if}
        </div>

        <form onsubmit={handleSaveUser} class="space-y-3">
          <div>
            <label class="label-field" for="usr-email">
              Email Google {isFirebaseConfigured ? '(Wajib & Unik)' : '(Opsional & Unik)'}
            </label>
            <input
              id="usr-email"
              type="email"
              required={isFirebaseConfigured && !editingUser}
              class="input-field"
              placeholder="contoh: nama.petugas@gmail.com"
              bind:value={email}
              oninput={handleEmailInput}
            />
          </div>
          <div>
            <label class="label-field" for="usr-username">Username</label>
            <input
              id="usr-username"
              type="text"
              required
              class="input-field"
              placeholder="contoh: spv.igd"
              bind:value={username}
              oninput={() => (usernameTouched = true)}
            />
          </div>
          <div>
            <label class="label-field" for="usr-name">Nama Lengkap</label>
            <input
              id="usr-name"
              type="text"
              required
              class="input-field"
              placeholder="Ns. Budi Santoso"
              bind:value={displayName}
            />
          </div>
          <div>
            <label class="label-field" for="usr-nip">NIP (Unik / Tidak Boleh Duplikat)</label>
            <input id="usr-nip" type="text" class="input-field" placeholder="Nomor Induk Pegawai" bind:value={nip} />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="label-field" for="usr-birth-date">Tanggal Lahir</label>
              <input
                id="usr-birth-date"
                type="date"
                max={getTodayISO()}
                class="input-field"
                bind:value={birthDate}
              />
            </div>
            <div>
              <label class="label-field" for="usr-whatsapp">Nomor WhatsApp</label>
              <input
                id="usr-whatsapp"
                type="tel"
                inputmode="numeric"
                class="input-field"
                placeholder="081234567890"
                bind:value={whatsapp}
              />
            </div>
          </div>

          <div>
            <span class="label-field">Role (Bisa Pilih Lebih dari Satu)</span>
            <div class="grid grid-cols-2 gap-2 border border-slate-200 rounded-lg p-2.5 text-xs bg-slate-50/50">
              {#each selectableRoles as r (r.roleId)}
                <label class="flex items-center gap-2 cursor-pointer font-medium text-slate-700 py-0.5 touch-manipulation" title={r.name || r.roleId}>
                  <input
                    type="checkbox"
                    class="rounded text-teal-600 w-4 h-4 shrink-0"
                    checked={selectedRoles.includes(r.roleId)}
                    onchange={() => toggleRole(r.roleId)}
                  />
                  <span class="truncate">
                    <span class="uppercase font-semibold">{r.roleId}</span>
                    {#if r.active === false}
                      <span class="text-rose-500"> (Nonaktif)</span>
                    {/if}
                  </span>
                </label>
              {/each}
            </div>
          </div>

          {#if !isFirebaseConfigured}
            <div>
              <label class="label-field" for="usr-password">
                Password {editingUser ? '(kosongkan jika tidak diubah)' : '(wajib, min. 6 karakter)'}
              </label>
              <input
                id="usr-password"
                type="password"
                class="input-field"
                placeholder="Minimal 6 karakter"
                bind:value={password}
              />
            </div>
          {:else}
            <p class="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-2.5">
              Cukup masukkan <strong>Email Google</strong> petugas di atas lalu simpan. Petugas dapat langsung klik tombol <strong>Masuk dengan Google</strong> di halaman login.
            </p>
          {/if}

          <div>
            <div class="flex items-center justify-between mb-1">
              <span class="label-field mb-0">Penugasan Ruangan</span>
              <div class="flex gap-2 text-[11px]">
                <button
                  type="button"
                  onclick={() => (selectedUnits = units.map((u) => u.unitId))}
                  class="text-teal-700 font-semibold hover:underline"
                >
                  Pilih Semua
                </button>
                <button
                  type="button"
                  onclick={() => (selectedUnits = [])}
                  class="text-slate-500 hover:underline"
                >
                  Kosongkan
                </button>
              </div>
            </div>
            <div class="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
              {#each units as u (u.unitId)}
                <label class="flex items-center gap-2 cursor-pointer py-0.5 touch-manipulation">
                  <input
                    type="checkbox"
                    class="rounded text-teal-600 w-4 h-4 shrink-0"
                    checked={selectedUnits.includes(u.unitId)}
                    onchange={() => toggleUnit(u.unitId)}
                  />
                  <span>{u.name}</span>
                </label>
              {/each}
            </div>
          </div>

          <label class="flex items-center gap-2 text-xs font-medium text-slate-700 py-1 touch-manipulation">
            <input type="checkbox" class="rounded text-teal-600 w-4 h-4" bind:checked={active} />
            <span>Akun Aktif</span>
          </label>

          <button
            type="submit"
            disabled={savingUser}
            class="btn-primary touch-manipulation w-full py-2.5 sm:py-2"
          >
            {savingUser ? 'Menyimpan...' : 'Simpan Profil User'}
          </button>
        </form>
      </div>

      <!-- Import Massal User CSV -->
      <div class="card p-4 space-y-2.5">
        <div class="flex items-center justify-between border-b border-slate-100 pb-2">
          <h3 class="text-sm font-bold text-slate-800">Import Massal User (CSV)</h3>
          <button
            type="button"
            onclick={handleDownloadCsvTemplate}
            class="text-xs font-semibold text-teal-700 hover:underline"
          >
            Unduh Template
          </button>
        </div>
        <p class="text-[11px] text-slate-500">
          Format kolom: <code>email,username,displayName,nip,roles,units</code> (pisahkan multi-role/unit dengan <code>;</code>, mis. <code>supervisor;karu</code>).
        </p>
        <input
          type="file"
          accept=".csv,text/csv"
          onchange={handleCsvImport}
          class="block w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
        />
        {#if csvResult}
          <div
            class="text-xs rounded-lg p-2.5 {csvResult.kind === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : csvResult.kind === 'warning'
                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                : csvResult.kind === 'error'
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-slate-100 text-slate-700'}"
          >
            <div class="font-semibold">{csvResult.title}</div>
            {#if csvResult.errors?.length}
              <ul class="list-disc pl-4 mt-1 space-y-0.5">
                {#each csvResult.errors as er, idx (idx)}
                  <li>{er}</li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Ganti Password Sendiri -->
      <div class="card p-4 space-y-3">
        <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">
          Ganti Password Akun Saya ({currentUser?.username})
        </h3>
        <form onsubmit={handleChangeOwnPassword} class="flex gap-2">
          <input
            type="password"
            minlength="6"
            required
            class="input-field"
            placeholder="Password baru (min. 6 karakter)"
            bind:value={newOwnPassword}
          />
          <button
            type="submit"
            disabled={changingPwd}
            class="btn-secondary touch-manipulation shrink-0"
          >
            {changingPwd ? '...' : 'Ubah'}
          </button>
        </form>
      </div>
    </div>

    <!-- Daftar User dengan Search & Filter -->
    <div class="card p-4 lg:col-span-7 space-y-3 h-fit">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div class="flex items-center gap-2">
          <h3 class="text-sm font-bold text-slate-800">Daftar Pengguna</h3>
          <span class="badge-slate">{filteredUsers.length} / {usersList.length}</span>
        </div>
        <button
          type="button"
          onclick={handleExportUsersCsv}
          class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1"
        >
          Unduh CSV
        </button>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <input
          type="search"
          class="input-field sm:col-span-6"
          placeholder="Cari nama, email, atau NIP..."
          bind:value={search}
        />
        <select class="input-field sm:col-span-3" bind:value={filterRole}>
          <option value="ALL">Semua Role</option>
          {#each roleConfigs as r (r.roleId)}
            <option value={r.roleId}>{r.roleId.toUpperCase()}</option>
          {/each}
        </select>
        <select class="input-field sm:col-span-3" bind:value={filterStatus}>
          <option value="ALL">Semua Status</option>
          <option value="ACTIVE">Aktif</option>
          <option value="GUEST">Menunggu Validasi (Guest)</option>
          <option value="INVITE">Menunggu Google</option>
          <option value="INACTIVE">Nonaktif</option>
        </select>
      </div>

      <div class="divide-y divide-slate-100">
        {#if filteredUsers.length === 0}
          <div class="py-6 text-center text-sm text-slate-500">
            Tidak ada pengguna yang cocok dengan pencarian/filter.
          </div>
        {:else}
          {#each filteredUsers as u (u.uid || u.email)}
            <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                  <span>{u.displayName || u.username}</span>
                  <span class="text-xs font-mono text-slate-400">@{u.username || u.uid}</span>
                  {#each normalizeUserRoles(u) as r (r)}
                    <span class="badge-slate uppercase">{r}</span>
                  {/each}
                  {#if u.isInvite}
                    <span class="badge-yellow">Menunggu Login Google</span>
                  {:else if isGuestUser(u)}
                    <span class="badge-yellow">
                      {u.approvalStatus === 'rejected'
                        ? 'Ditolak (Guest)'
                        : `Menunggu Validasi (${(u.requestedRole || '').toUpperCase()})`}
                    </span>
                  {:else}
                    <span class={u.active !== false ? 'badge-green' : 'badge-red'}>
                      {u.active !== false ? 'Aktif' : 'Nonaktif'}
                    </span>
                  {/if}
                </div>
                <div class="text-xs text-slate-600 flex flex-wrap gap-x-3">
                  {#if u.email}
                    <span class="text-teal-700 font-medium">{u.email}</span>
                  {/if}
                  {#if u.nip}
                    <span>NIP: {u.nip}</span>
                  {/if}
                  {#if u.gender}
                    <span>{u.gender}</span>
                  {/if}
                  {#if u.birthDate}
                    <span>Tgl Lahir: {formatDateID(u.birthDate)}</span>
                  {/if}
                  {#if u.whatsapp}
                    <span>
                      WA:
                      <a
                        href={getWhatsAppUrl(u.whatsapp)}
                        target="_blank"
                        rel="noopener"
                        class="font-medium text-emerald-700 hover:underline"
                      >
                        {u.whatsapp}
                      </a>
                    </span>
                  {/if}
                </div>
                <div class="text-xs text-slate-500">
                  Ruangan: {normalizeUserRoles(u).includes('admin') || normalizeUserRoles(u).includes('manajemen')
                    ? 'Semua Ruangan'
                    : (u.units || []).join(', ') || '-'}
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                {#if !u.isInvite && u.uid}
                  <button
                    type="button"
                    disabled={viewingDocsUid === u.uid}
                    onclick={() => handleViewDocs(u)}
                    class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
                    title="Lihat berkas KTP & NPWP"
                  >
                    Berkas
                  </button>
                {/if}
                {#if u.email && !u.isInvite}
                  <button
                    type="button"
                    onclick={() => handleResetPw(u)}
                    class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
                    title="Kirim email reset password"
                  >
                    Reset PW
                  </button>
                {/if}
                <button
                  type="button"
                  onclick={() => startEditUser(u)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
                >
                  Edit
                </button>
                {#if u.uid !== currentUser?.uid}
                  <button
                    type="button"
                    onclick={() => handleDeleteUser(u)}
                    class="btn-danger touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
                  >
                    Hapus
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}
