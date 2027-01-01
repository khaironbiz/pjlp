<script>
  import { onMount } from 'svelte';
  import { isFirebaseConfigured } from '../../firebase.js';
  import { recordAuditLog } from '../../services/adminService.js';
  import { listUsers, normalizeUserRoles } from '../../services/authService.js';
  import {
    PERMISSION_DEFINITIONS,
    deleteRoleConfig,
    saveRoleConfig,
    seedDefaultRolesToFirestore,
    toggleRoleActive
  } from '../../services/roleService.js';
  import { confirmDialog } from '../../utils/dialog.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let rolesList = $derived(appState.roles || []);

  let usersList = $state([]);
  let loading = $state(true);

  const DEFAULT_PERMS = {
    allUnits: false,
    createReport: true,
    editOwnReport: true,
    editAnyReport: false,
    lockReport: false,
    deleteReport: false,
    viewAllSupervisors: false,
    manageRoster: false,
    accessAdminPanel: false
  };

  let editingRole = $state(null);
  let roleName = $state('');
  let roleId = $state('');
  let roleIdTouched = $state(false);
  let roleDesc = $state('');
  let permissions = $state({ ...DEFAULT_PERMS });
  let isPjlpService = $state(false);
  let roleActive = $state(true);
  let saving = $state(false);

  let isEditingAdmin = $derived(editingRole?.roleId === 'admin');

  let userCountByRole = $derived.by(() => {
    const counts = {};
    for (const u of usersList || []) {
      for (const r of normalizeUserRoles(u)) {
        counts[r] = (counts[r] || 0) + 1;
      }
    }
    return counts;
  });

  function resetForm() {
    editingRole = null;
    roleName = '';
    roleId = '';
    roleIdTouched = false;
    roleDesc = '';
    permissions = { ...DEFAULT_PERMS };
    isPjlpService = false;
    roleActive = true;
  }

  function startEditRole(r) {
    editingRole = r;
    roleName = r.name || '';
    roleId = r.roleId || '';
    roleIdTouched = true;
    roleDesc = r.description || '';
    permissions = { ...DEFAULT_PERMS, ...(r.permissions || {}) };
    isPjlpService = Boolean(r.isPjlpService);
    roleActive = r.active !== false;
  }

  function handleNameInput() {
    if (!editingRole && !roleIdTouched) {
      roleId = roleName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '');
    }
  }

  async function handleSeedRoles() {
    try {
      const seeded = await seedDefaultRolesToFirestore();
      await recordAuditLog(
        { action: 'SEED_ROLES', target: 'roles', detail: `Seed ${seeded.length} role default` },
        currentUser
      );
      callbacks.onRolesUpdated?.(seeded);
      callbacks.onToast('Role default berhasil di-seed ke Firestore.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal seed role.', 'error');
    }
  }

  async function handleSaveRole(e) {
    e.preventDefault();
    saving = true;
    try {
      const saved = await saveRoleConfig({
        roleId,
        name: roleName,
        description: roleDesc,
        system: editingRole?.system || false,
        active: roleActive,
        isPjlpService,
        permissions: { ...permissions }
      });
      await recordAuditLog(
        {
          action: editingRole ? 'EDIT_ROLE' : 'ADD_ROLE',
          target: saved.roleId,
          detail: `${saved.name} (${Object.values(saved.permissions || {}).filter(Boolean).length} izin aktif)`
        },
        currentUser
      );
      resetForm();
      await callbacks.onRefreshRoles?.();
      callbacks.onToast('Konfigurasi role berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan role.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleToggleRole(r) {
    const nextActive = r.active === false;
    try {
      await toggleRoleActive(r.roleId, nextActive);
      await recordAuditLog(
        { action: nextActive ? 'ACTIVATE_ROLE' : 'DEACTIVATE_ROLE', target: r.roleId },
        currentUser
      );
      await callbacks.onRefreshRoles?.();
      callbacks.onToast(
        nextActive ? 'Role diaktifkan kembali.' : 'Role dinonaktifkan.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengubah status role.', 'error');
    }
  }

  async function handleDeleteRole(r) {
    const usedCount = userCountByRole[r.roleId] || 0;
    if (usedCount > 0) {
      callbacks.onToast(
        `Role "${r.roleId}" masih digunakan oleh ${usedCount} user. Ubah role user terlebih dahulu atau nonaktifkan role ini.`,
        'warning'
      );
      return;
    }
    const okDel = await confirmDialog({
      title: 'Hapus Role Kustom?',
      text: `Hapus role kustom "${r.roleId}" secara permanen?`,
      confirmText: 'Ya, Hapus',
      icon: 'warning',
      danger: true
    });
    if (!okDel) return;
    try {
      await deleteRoleConfig(r.roleId);
      await recordAuditLog({ action: 'DELETE_ROLE', target: r.roleId }, currentUser);
      if (editingRole?.roleId === r.roleId) resetForm();
      await callbacks.onRefreshRoles?.();
      callbacks.onToast(`Role "${r.roleId}" berhasil dihapus.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus role.', 'error');
    }
  }

  function getEnabledPerms(r) {
    return PERMISSION_DEFINITIONS.filter((p) => r.permissions?.[p.key]);
  }

  onMount(async () => {
    try {
      usersList = await listUsers().catch(() => []);
    } finally {
      loading = false;
    }
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat manajemen role...</div>
{:else}
  <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
    <!-- Form Tambah / Edit Role -->
    <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
      <div class="flex items-center justify-between border-b border-slate-100 pb-2">
        <h3 class="text-sm font-bold text-slate-800">
          {editingRole ? `Edit Role: ${editingRole.name}` : 'Tambah Role Baru'}
        </h3>
        {#if editingRole}
          <button
            type="button"
            onclick={resetForm}
            class="text-xs text-slate-500 hover:text-slate-800 touch-manipulation py-1"
          >
            Batal
          </button>
        {/if}
      </div>

      <form onsubmit={handleSaveRole} class="space-y-3">
        <div>
          <label class="label-field" for="role-name">Nama Role</label>
          <input
            id="role-name"
            type="text"
            required
            class="input-field"
            placeholder="Contoh: Koordinator Shift"
            bind:value={roleName}
            oninput={handleNameInput}
          />
        </div>
        <div>
          <label class="label-field" for="role-id">ID Role (slug unik, huruf kecil)</label>
          <input
            id="role-id"
            type="text"
            required
            readonly={Boolean(editingRole)}
            class="input-field font-mono text-xs"
            placeholder="contoh: koordinator"
            bind:value={roleId}
            oninput={() => (roleIdTouched = true)}
          />
        </div>
        <div>
          <label class="label-field" for="role-desc">Deskripsi Role</label>
          <textarea
            id="role-desc"
            rows="2"
            class="input-field"
            placeholder="Tugas & tanggung jawab role ini..."
            bind:value={roleDesc}
          ></textarea>
        </div>

        <div>
          <span class="label-field">Matriks Hak Akses (Permissions)</span>
          {#if isEditingAdmin}
            <p class="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-2 mb-2">
              Role <strong>admin</strong> selalu memiliki seluruh hak akses sistem agar tidak terkunci.
            </p>
          {/if}
          <div class="space-y-1.5 border border-slate-200 rounded-lg p-2.5 bg-slate-50/50 max-h-64 overflow-y-auto">
            {#each PERMISSION_DEFINITIONS as perm (perm.key)}
              <label
                class="flex items-start gap-2 text-xs py-0.5 touch-manipulation {isEditingAdmin
                  ? 'opacity-70 cursor-not-allowed'
                  : 'cursor-pointer'}"
              >
                <input
                  type="checkbox"
                  class="mt-0.5 rounded text-teal-600 w-4 h-4 shrink-0"
                  checked={isEditingAdmin || Boolean(permissions[perm.key])}
                  disabled={isEditingAdmin}
                  onchange={(e) => {
                    permissions = { ...permissions, [perm.key]: e.currentTarget.checked };
                  }}
                />
                <div class="leading-tight">
                  <div class="font-semibold text-slate-700">{perm.label}</div>
                  <div class="text-[11px] text-slate-500">{perm.desc}</div>
                </div>
              </label>
            {/each}
          </div>
        </div>

        <label
          class="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-teal-50/50 p-2.5 text-xs cursor-pointer touch-manipulation {isEditingAdmin
            ? 'opacity-60 cursor-not-allowed'
            : ''}"
        >
          <input
            type="checkbox"
            class="w-5 h-5 mt-0.5 rounded text-teal-600 shrink-0"
            bind:checked={isPjlpService}
            disabled={isEditingAdmin}
          />
          <div class="leading-tight">
            <div class="font-semibold text-teal-900">Termasuk Jenis SDM PJLP (Dinilai di Lapangan)</div>
            <div class="text-[11px] text-slate-600 mt-0.5">
              Jika dicentang, role ini otomatis muncul di Ploting Ruangan, Master Instrumen, Tahap 1 Briefing, Tahap 2 Inspeksi, &amp; Rekap Kinerja (mis. Petugas Parkir).
            </div>
          </div>
        </label>

        <label class="flex items-center gap-2 text-xs font-medium text-slate-700 py-1 touch-manipulation">
          <input
            type="checkbox"
            class="rounded text-teal-600 w-4 h-4"
            bind:checked={roleActive}
            disabled={isEditingAdmin}
          />
          <span>Role Aktif</span>
        </label>

        <button
          type="submit"
          disabled={saving}
          class="btn-primary touch-manipulation w-full py-2.5 sm:py-2"
        >
          {saving ? 'Menyimpan...' : 'Simpan Konfigurasi Role'}
        </button>
      </form>
    </div>

    <!-- Daftar Role -->
    <div class="card p-4 lg:col-span-7 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <h3 class="text-sm font-bold text-slate-800">Daftar Role ({rolesList.length})</h3>
        {#if isFirebaseConfigured}
          <button
            type="button"
            onclick={handleSeedRoles}
            class="btn-secondary touch-manipulation text-xs py-1.5"
          >
            Seed Role Default
          </button>
        {/if}
      </div>
      <p class="text-xs text-slate-500">
        Atur hak akses untuk setiap role bawaan maupun role kustom baru. Role yang aktif akan otomatis muncul pada pilihan role di menu <strong>Kelola User</strong>.
      </p>

      <div class="divide-y divide-slate-100">
        {#each rolesList as r (r.roleId)}
          <div class="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                <span>{r.name}</span>
                <span class="text-xs font-mono text-slate-400 uppercase">{r.roleId}</span>
                <span class={r.system ? 'badge-slate' : 'badge-yellow'}>
                  {r.system ? 'Bawaan' : 'Kustom'}
                </span>
                {#if r.isPjlpService}
                  <span class="inline-flex items-center rounded-full bg-teal-100 text-teal-800 px-2 py-0.5 text-[10px] font-semibold">
                    SDM PJLP
                  </span>
                {/if}
                <span class={r.active !== false ? 'badge-green' : 'badge-red'}>
                  {r.active !== false ? 'Aktif' : 'Nonaktif'}
                </span>
                <span class="text-[11px] font-medium text-teal-700">
                  {userCountByRole[r.roleId] || 0} user
                </span>
              </div>
              {#if r.description}
                <div class="text-xs text-slate-500">{r.description}</div>
              {/if}
              <div class="flex flex-wrap gap-1 pt-0.5">
                {#if getEnabledPerms(r).length === 0}
                  <span class="text-[11px] text-slate-400 italic">Read-only terbatas</span>
                {:else}
                  {#each getEnabledPerms(r) as p (p.key)}
                    <span class="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                      {p.label}
                    </span>
                  {/each}
                {/if}
              </div>
            </div>

            <div class="flex flex-wrap gap-1.5 shrink-0">
              <button
                type="button"
                onclick={() => startEditRole(r)}
                class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
              >
                Edit
              </button>
              {#if r.roleId !== 'admin'}
                <button
                  type="button"
                  onclick={() => handleToggleRole(r)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
                >
                  {r.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
              {/if}
              {#if !r.system}
                <button
                  type="button"
                  onclick={() => handleDeleteRole(r)}
                  class="btn-danger touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
                >
                  Hapus
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}
