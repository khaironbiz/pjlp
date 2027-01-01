<script>
  import { recordAuditLog } from '../services/adminService.js';
  import {
    SAMPLE_ROLE_TASKS,
    getRoleTasks,
    saveRoleTasks
  } from '../services/activityService.js';
  import { ROSTER_ROLES } from '../services/roleService.js';
  import { confirmDialog } from '../utils/dialog.js';

  let { state: appState, callbacks } = $props();

  let roleOptions = $derived.by(() => {
    const list = [...ROSTER_ROLES];
    for (const r of appState.roles || []) {
      if (!r?.roleId || r.active === false) continue;
      if (['admin', 'manajemen', 'guest', 'karu'].includes(r.roleId)) continue;
      if (!list.some((x) => x.roleId === r.roleId)) {
        list.push({ roleId: r.roleId, label: r.name || r.roleId, shortLabel: r.name || r.roleId });
      }
    }
    return list;
  });

  let selectedRoleId = $state('asper');
  let initializedRole = false;
  $effect(() => {
    if (initializedRole) return;
    initializedRole = true;
    if (appState.adminTaskRoleId && roleOptions.some((r) => r.roleId === appState.adminTaskRoleId)) {
      selectedRoleId = appState.adminTaskRoleId;
    }
  });

  let tasks = $state([]);
  let loading = $state(true);
  let loadError = $state('');
  let saving = $state(false);
  let editingTaskId = $state(null);

  let formTitle = $state('');
  let formCategory = $state('Rutin');
  let formUnit = $state('kali');
  let formQty = $state(1);
  let titleInputEl = $state(null);

  let roleMeta = $derived(
    roleOptions.find((r) => r.roleId === selectedRoleId) || {
      roleId: selectedRoleId,
      label: selectedRoleId
    }
  );
  let activeCount = $derived(tasks.filter((t) => t.active !== false).length);
  let hasSample = $derived(
    Array.isArray(SAMPLE_ROLE_TASKS[selectedRoleId]) && SAMPLE_ROLE_TASKS[selectedRoleId].length > 0
  );

  async function loadTasks(roleId) {
    loading = true;
    loadError = '';
    editingTaskId = null;
    resetForm();
    try {
      tasks = await getRoleTasks(roleId);
    } catch (err) {
      loadError = err?.message || 'Gagal memuat uraian tugas.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const targetRole = selectedRoleId;
    appState.adminTaskRoleId = targetRole;
    loadTasks(targetRole);
  });

  function resetForm() {
    formTitle = '';
    formCategory = 'Rutin';
    formUnit = 'kali';
    formQty = 1;
    editingTaskId = null;
  }

  async function persistTasks(nextTasks, auditDetail, successMsg) {
    saving = true;
    try {
      tasks = await saveRoleTasks(selectedRoleId, nextTasks, appState.currentUser);
      await recordAuditLog(
        {
          action: 'UPDATE_ROLE_TASKS',
          targetType: 'role_tasks',
          targetId: selectedRoleId,
          detail: auditDetail
        },
        appState.currentUser
      );
      callbacks.onToast(successMsg, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan uraian tugas.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const cleanTitle = String(formTitle || '').trim();
    if (!cleanTitle) {
      callbacks.onToast('Uraian tugas wajib diisi.', 'warning');
      return;
    }
    const cleanUnit = String(formUnit || '').trim() || 'kali';
    const cleanQty = Math.max(1, parseInt(formQty, 10) || 1);

    if (editingTaskId) {
      const nextTasks = tasks.map((t) =>
        t.taskId === editingTaskId
          ? { ...t, title: cleanTitle, category: formCategory, unitLabel: cleanUnit, defaultQty: cleanQty }
          : t
      );
      resetForm();
      await persistTasks(
        nextTasks,
        `Mengubah uraian tugas "${cleanTitle}" (${roleMeta.label})`,
        'Uraian tugas berhasil diperbarui.'
      );
    } else {
      const newTask = {
        taskId: `${selectedRoleId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        category: formCategory,
        unitLabel: cleanUnit,
        defaultQty: cleanQty,
        active: true,
        order: tasks.length + 1
      };
      resetForm();
      await persistTasks(
        [...tasks, newTask],
        `Menambahkan uraian tugas "${cleanTitle}" (${roleMeta.label})`,
        'Uraian tugas berhasil ditambahkan.'
      );
    }
  }

  function startEdit(task) {
    editingTaskId = task.taskId;
    formTitle = task.title || '';
    formCategory = task.category || 'Rutin';
    formUnit = task.unitLabel || 'kali';
    formQty = task.defaultQty || 1;
    titleInputEl?.focus();
  }

  async function toggleTask(task) {
    const nextActive = task.active === false;
    const nextTasks = tasks.map((t) =>
      t.taskId === task.taskId ? { ...t, active: nextActive } : t
    );
    await persistTasks(
      nextTasks,
      `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} uraian tugas "${task.title}" (${roleMeta.label})`,
      `Uraian tugas ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`
    );
  }

  async function moveTask(index, delta) {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= tasks.length) return;
    const nextTasks = [...tasks];
    const [moved] = nextTasks.splice(index, 1);
    nextTasks.splice(targetIdx, 0, moved);
    await persistTasks(
      nextTasks,
      `Mengubah urutan uraian tugas "${moved.title}" (${roleMeta.label})`,
      'Urutan uraian tugas diperbarui.'
    );
  }

  async function deleteTask(task) {
    const ok = await confirmDialog({
      title: 'Hapus Uraian Tugas?',
      text: `Hapus "${task.title}" dari daftar uraian tugas ${roleMeta.label}?`,
      confirmText: 'Ya, Hapus',
      danger: true
    });
    if (!ok) return;
    if (editingTaskId === task.taskId) resetForm();
    const nextTasks = tasks.filter((t) => t.taskId !== task.taskId);
    await persistTasks(
      nextTasks,
      `Menghapus uraian tugas "${task.title}" (${roleMeta.label})`,
      'Uraian tugas berhasil dihapus.'
    );
  }

  async function seedSamples() {
    const sample = SAMPLE_ROLE_TASKS[selectedRoleId] || [];
    if (sample.length === 0) return;
    await persistTasks(
      sample,
      `Memuat ${sample.length} contoh uraian tugas untuk role ${roleMeta.label}`,
      `Contoh uraian tugas ${roleMeta.label} berhasil dimuat.`
    );
  }
</script>

<div class="space-y-4">
  <!-- Header & Pilihan Role -->
  <div class="card p-4 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-base font-bold text-slate-800">Master Uraian Tugas per Role</h2>
        <p class="text-xs text-slate-500">
          Kelola daftar kegiatan rutin dan tambahan untuk tiap role. Daftar ini otomatis muncul sebagai checklist perencanaan kegiatan harian petugas setelah konfirmasi hadir.
        </p>
      </div>
      <span class="badge-green">{activeCount} Tugas Aktif</span>
    </div>

    <div class="flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto border-t border-slate-100 pt-3 pb-1">
      {#each roleOptions as r (r.roleId)}
        <button
          type="button"
          onclick={() => (selectedRoleId = r.roleId)}
          class="whitespace-nowrap shrink-0 text-xs px-3 py-2 sm:py-1.5 rounded-lg font-semibold transition-colors touch-manipulation {r.roleId === selectedRoleId
            ? 'bg-teal-700 text-white shadow-sm'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
        >
          {r.label}
        </button>
      {/each}
    </div>
  </div>

  <!-- Form Tambah / Edit -->
  <div class="card p-4 border-teal-200 bg-teal-50/30 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-sm font-bold text-slate-800">
        {editingTaskId ? `Edit Uraian Tugas — ${roleMeta.label}` : `Tambah Uraian Tugas Baru — ${roleMeta.label}`}
      </h3>
      {#if editingTaskId}
        <button type="button" onclick={resetForm} class="btn-secondary text-xs px-3 py-1.5 touch-manipulation">
          Batal Edit
        </button>
      {/if}
    </div>

    <form class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end" onsubmit={handleSubmit}>
      <div class="md:col-span-5">
        <label class="label-field" for="rt-title">Uraian Tugas / Kegiatan</label>
        <input
          bind:this={titleInputEl}
          bind:value={formTitle}
          id="rt-title"
          type="text"
          required
          class="input-field"
          placeholder="Contoh: Membantu personal hygiene pasien"
        />
      </div>
      <div class="md:col-span-2">
        <label class="label-field" for="rt-category">Kategori</label>
        <select id="rt-category" bind:value={formCategory} class="input-field">
          <option value="Rutin">Rutin</option>
          <option value="Tambahan">Tambahan</option>
        </select>
      </div>
      <div class="md:col-span-2">
        <label class="label-field" for="rt-unit">Satuan</label>
        <input
          id="rt-unit"
          type="text"
          bind:value={formUnit}
          class="input-field"
          placeholder="pasien / kali / bed"
        />
      </div>
      <div class="md:col-span-1">
        <label class="label-field" for="rt-qty">Qty Default</label>
        <input
          id="rt-qty"
          type="number"
          inputmode="numeric"
          min="1"
          max="999"
          required
          bind:value={formQty}
          class="input-field"
        />
      </div>
      <div class="md:col-span-2">
        <button
          type="submit"
          disabled={saving}
          class="btn-primary touch-manipulation w-full text-xs sm:text-sm py-2.5"
        >
          {editingTaskId ? 'Simpan Perubahan' : '+ Tambah Tugas'}
        </button>
      </div>
    </form>
  </div>

  <!-- Daftar Uraian Tugas -->
  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">Memuat uraian tugas...</div>
  {:else if loadError}
    <div class="card p-6 text-sm text-rose-700">{loadError}</div>
  {:else}
    <div class="card p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm font-bold text-slate-800">
          Daftar Uraian Tugas {roleMeta.label} ({tasks.length})
        </h3>
        {#if tasks.length === 0 && hasSample}
          <button
            type="button"
            disabled={saving}
            onclick={seedSamples}
            class="btn-secondary touch-manipulation text-xs py-2 sm:py-1.5"
          >
            Muat Contoh Uraian Tugas {roleMeta.label}
          </button>
        {/if}
      </div>

      {#if tasks.length === 0}
        <div class="py-8 text-center text-sm text-slate-500">
          Belum ada uraian tugas untuk role <strong>{roleMeta.label}</strong>. Tambahkan melalui formulir di atas{hasSample ? ' atau klik tombol Muat Contoh.' : '.'}
        </div>
      {:else}
        <!-- Card List Mobile -->
        <div class="md:hidden divide-y divide-slate-100">
          {#each tasks as t, idx (t.taskId)}
            <div class="py-3 space-y-2 {t.active !== false ? '' : 'opacity-65'}">
              <div class="flex items-start justify-between gap-2">
                <div class="text-sm font-semibold text-slate-800 leading-snug">
                  <span class="text-slate-400 font-mono text-xs mr-1">{idx + 1}.</span>
                  {t.title}
                </div>
                <span class="{t.active !== false ? 'badge-green' : 'badge-slate'} text-[10px] shrink-0">
                  {t.active !== false ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span class="{t.category === 'Rutin' ? 'badge-green' : 'badge-yellow'} text-[10px]">
                  {t.category}
                </span>
                <span class="font-mono">Qty default: <strong>{t.defaultQty} {t.unitLabel}</strong></span>
              </div>
              <div class="grid grid-cols-5 gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={saving || idx === 0}
                  onclick={() => moveTask(idx, -1)}
                  class="btn-secondary text-xs py-2 touch-manipulation"
                  title="Naikkan urutan"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={saving || idx === tasks.length - 1}
                  onclick={() => moveTask(idx, 1)}
                  class="btn-secondary text-xs py-2 touch-manipulation"
                  title="Turunkan urutan"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onclick={() => startEdit(t)}
                  class="btn-secondary text-xs py-2 touch-manipulation"
                >
                  Edit
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onclick={() => toggleTask(t)}
                  class="btn-secondary text-xs py-2 touch-manipulation"
                >
                  {t.active !== false ? 'Off' : 'On'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onclick={() => deleteTask(t)}
                  class="btn-danger text-xs py-2 touch-manipulation"
                >
                  Hapus
                </button>
              </div>
            </div>
          {/each}
        </div>

        <!-- Tabel Desktop -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left w-12">No</th>
                <th class="py-2 px-2 text-left">Uraian Tugas / Kegiatan</th>
                <th class="py-2 px-2 text-left w-24">Kategori</th>
                <th class="py-2 px-2 text-left w-28">Qty Default</th>
                <th class="py-2 px-2 text-left w-24">Status</th>
                <th class="py-2 px-2 text-right w-56">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              {#each tasks as t, idx (t.taskId)}
                <tr class="{t.active !== false ? 'bg-white' : 'bg-slate-50 opacity-65'} hover:bg-slate-50">
                  <td class="py-2.5 px-2 font-mono text-xs text-slate-500">{idx + 1}</td>
                  <td class="py-2.5 px-2 font-medium text-slate-800">{t.title}</td>
                  <td class="py-2.5 px-2">
                    <span class="{t.category === 'Rutin' ? 'badge-green' : 'badge-yellow'} text-[10px]">
                      {t.category}
                    </span>
                  </td>
                  <td class="py-2.5 px-2 text-xs text-slate-700 font-mono">
                    {t.defaultQty} {t.unitLabel}
                  </td>
                  <td class="py-2.5 px-2">
                    <span class="{t.active !== false ? 'badge-green' : 'badge-slate'} text-[10px]">
                      {t.active !== false ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td class="py-2.5 px-2 text-right whitespace-nowrap space-x-1">
                    <button
                      type="button"
                      disabled={saving || idx === 0}
                      onclick={() => moveTask(idx, -1)}
                      class="btn-secondary text-[11px] px-2 py-1"
                      title="Naikkan urutan"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={saving || idx === tasks.length - 1}
                      onclick={() => moveTask(idx, 1)}
                      class="btn-secondary text-[11px] px-2 py-1"
                      title="Turunkan urutan"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onclick={() => startEdit(t)}
                      class="btn-secondary text-[11px] px-2 py-1"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onclick={() => toggleTask(t)}
                      class="btn-secondary text-[11px] px-2 py-1"
                    >
                      {isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onclick={() => deleteTask(t)}
                      class="btn-danger text-[11px] px-2 py-1"
                    >
                      Hapus
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
</div>
