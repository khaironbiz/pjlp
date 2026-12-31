import { recordAuditLog } from '../services/adminService.js';
import {
  SAMPLE_ROLE_TASKS,
  getRoleTasks,
  saveRoleTasks
} from '../services/activityService.js';
import { ROSTER_ROLES } from '../services/roleService.js';
import { confirmDialog } from '../utils/dialog.js';
import { escapeHtml } from '../utils/format.js';

export async function renderRoleTaskAdminSection(host, state, callbacks) {
  const { currentUser, roles = [] } = state;

  // Gabungkan ROSTER_ROLES dengan role kustom aktif lainnya (selain admin/manajemen/guest)
  const roleOptions = [...ROSTER_ROLES];
  for (const r of roles) {
    if (!r?.roleId || r.active === false) continue;
    if (['admin', 'manajemen', 'guest', 'karu'].includes(r.roleId)) continue;
    if (!roleOptions.some((x) => x.roleId === r.roleId)) {
      roleOptions.push({ roleId: r.roleId, label: r.name || r.roleId, shortLabel: r.name || r.roleId });
    }
  }

  let selectedRoleId =
    state.adminTaskRoleId && roleOptions.some((r) => r.roleId === state.adminTaskRoleId)
      ? state.adminTaskRoleId
      : 'asper';
  let tasks = [];
  let editingTaskId = null;

  function getSelectedRoleMeta() {
    return (
      roleOptions.find((r) => r.roleId === selectedRoleId) || {
        roleId: selectedRoleId,
        label: selectedRoleId
      }
    );
  }

  async function loadTasks() {
    host.innerHTML = `<div class="card p-8 text-center text-sm text-slate-500">Memuat uraian tugas...</div>`;
    try {
      tasks = await getRoleTasks(selectedRoleId);
      editingTaskId = null;
      render();
    } catch (err) {
      host.innerHTML = `<div class="card p-6 text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat uraian tugas.')}</div>`;
    }
  }

  async function persistTasks(nextTasks, auditDetail, successMsg) {
    tasks = await saveRoleTasks(selectedRoleId, nextTasks, currentUser);
    await recordAuditLog(
      {
        action: 'UPDATE_ROLE_TASKS',
        targetType: 'role_tasks',
        targetId: selectedRoleId,
        detail: auditDetail
      },
      currentUser
    );
    callbacks.onToast(successMsg, 'success');
    render();
  }

  function render() {
    const roleMeta = getSelectedRoleMeta();
    const editingItem = editingTaskId ? tasks.find((t) => t.taskId === editingTaskId) : null;
    const hasSample = Array.isArray(SAMPLE_ROLE_TASKS[selectedRoleId]) && SAMPLE_ROLE_TASKS[selectedRoleId].length > 0;

    host.innerHTML = `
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
            <span class="badge-green">${tasks.filter((t) => t.active !== false).length} Tugas Aktif</span>
          </div>

          <div class="flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto border-t border-slate-100 pt-3 pb-1">
            ${roleOptions
              .map(
                (r) => `
                  <button
                    type="button"
                    data-role-id="${escapeHtml(r.roleId)}"
                    class="task-role-tab whitespace-nowrap shrink-0 text-xs px-3 py-2 sm:py-1.5 rounded-lg font-semibold transition-colors touch-manipulation ${
                      r.roleId === selectedRoleId
                        ? 'bg-teal-700 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }"
                  >
                    ${escapeHtml(r.label)}
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <!-- Form Tambah / Edit Uraian Tugas -->
        <div class="card p-4 border-teal-200 bg-teal-50/30 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-800">
              ${editingItem ? `Edit Uraian Tugas — ${escapeHtml(roleMeta.label)}` : `Tambah Uraian Tugas Baru — ${escapeHtml(roleMeta.label)}`}
            </h3>
            ${
              editingItem
                ? `<button type="button" id="btn-cancel-edit-task" class="btn-secondary text-xs px-3 py-1">Batal Edit</button>`
                : ''
            }
          </div>

          <form id="role-task-form" class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div class="md:col-span-5">
              <label class="label-field">Uraian Tugas / Kegiatan</label>
              <input
                id="rt-title"
                type="text"
                required
                class="input-field"
                placeholder="Contoh: Membantu personal hygiene pasien"
                value="${escapeHtml(editingItem?.title || '')}"
              />
            </div>
            <div class="md:col-span-2">
              <label class="label-field">Kategori</label>
              <select id="rt-category" class="input-field">
                <option value="Rutin" ${(editingItem?.category || 'Rutin') === 'Rutin' ? 'selected' : ''}>Rutin</option>
                <option value="Tambahan" ${editingItem?.category === 'Tambahan' ? 'selected' : ''}>Tambahan</option>
              </select>
            </div>
            <div class="md:col-span-2">
              <label class="label-field">Satuan</label>
              <input
                id="rt-unit"
                type="text"
                class="input-field"
                placeholder="pasien / kali / bed"
                value="${escapeHtml(editingItem?.unitLabel || 'kali')}"
              />
            </div>
            <div class="md:col-span-1">
              <label class="label-field">Qty Default</label>
              <input
                id="rt-qty"
                type="number"
                inputmode="numeric"
                min="1"
                max="999"
                required
                class="input-field"
                value="${escapeHtml(String(editingItem?.defaultQty || 1))}"
              />
            </div>
            <div class="md:col-span-2">
              <button type="submit" id="btn-save-role-task" class="btn-primary w-full text-xs sm:text-sm py-2.5">
                ${editingItem ? 'Simpan Perubahan' : '+ Tambah Tugas'}
              </button>
            </div>
          </form>
        </div>

        <!-- Daftar Uraian Tugas Role -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-800">
              Daftar Uraian Tugas ${escapeHtml(roleMeta.label)} (${tasks.length})
            </h3>
            ${
              tasks.length === 0 && hasSample
                ? `<button type="button" id="btn-seed-sample-tasks" class="btn-secondary text-xs">Muat Contoh Uraian Tugas ${escapeHtml(roleMeta.label)}</button>`
                : ''
            }
          </div>

          ${
            tasks.length === 0
              ? `<div class="py-8 text-center text-sm text-slate-500">
                  Belum ada uraian tugas untuk role <strong>${escapeHtml(roleMeta.label)}</strong>. Tambahkan melalui formulir di atas${hasSample ? ' atau klik tombol Muat Contoh.' : '.'}
                </div>`
              : `
                <!-- Card List Mobile -->
                <div class="md:hidden divide-y divide-slate-100">
                  ${tasks
                    .map((t, idx) => {
                      const isActive = t.active !== false;
                      return `
                        <div class="py-3 space-y-2 ${isActive ? '' : 'opacity-65'}">
                          <div class="flex items-start justify-between gap-2">
                            <div class="text-sm font-semibold text-slate-800 leading-snug">
                              <span class="text-slate-400 font-mono text-xs mr-1">${idx + 1}.</span>
                              ${escapeHtml(t.title)}
                            </div>
                            <span class="${isActive ? 'badge-green' : 'badge-slate'} text-[10px] shrink-0">
                              ${isActive ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </div>
                          <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <span class="${t.category === 'Rutin' ? 'badge-green' : 'badge-yellow'} text-[10px]">
                              ${escapeHtml(t.category)}
                            </span>
                            <span class="font-mono">Qty default: <strong>${t.defaultQty} ${escapeHtml(t.unitLabel)}</strong></span>
                          </div>
                          <div class="grid grid-cols-3 gap-1.5 pt-1">
                            <button type="button" class="btn-secondary text-xs py-2 btn-edit-task" data-id="${escapeHtml(t.taskId)}">Edit</button>
                            <button type="button" class="btn-secondary text-xs py-2 btn-toggle-task" data-id="${escapeHtml(t.taskId)}">
                              ${isActive ? 'Nonaktif' : 'Aktifkan'}
                            </button>
                            <button type="button" class="btn-danger text-xs py-2 btn-delete-task" data-id="${escapeHtml(t.taskId)}">Hapus</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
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
                        <th class="py-2 px-2 text-right w-44">Aksi</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                      ${tasks
                        .map((t, idx) => {
                          const isActive = t.active !== false;
                          return `
                            <tr class="${isActive ? 'bg-white' : 'bg-slate-50 opacity-65'} hover:bg-slate-50">
                              <td class="py-2.5 px-2 font-mono text-xs text-slate-500">${idx + 1}</td>
                              <td class="py-2.5 px-2 font-medium text-slate-800">${escapeHtml(t.title)}</td>
                              <td class="py-2.5 px-2">
                                <span class="${t.category === 'Rutin' ? 'badge-green' : 'badge-yellow'} text-[10px]">
                                  ${escapeHtml(t.category)}
                                </span>
                              </td>
                              <td class="py-2.5 px-2 text-xs text-slate-700 font-mono">
                                ${t.defaultQty} ${escapeHtml(t.unitLabel)}
                              </td>
                              <td class="py-2.5 px-2">
                                <span class="${isActive ? 'badge-green' : 'badge-slate'} text-[10px]">
                                  ${isActive ? 'Aktif' : 'Nonaktif'}
                                </span>
                              </td>
                              <td class="py-2.5 px-2 text-right whitespace-nowrap space-x-1">
                                <button type="button" class="btn-secondary text-[11px] px-2 py-1 btn-edit-task" data-id="${escapeHtml(t.taskId)}">Edit</button>
                                <button type="button" class="btn-secondary text-[11px] px-2 py-1 btn-toggle-task" data-id="${escapeHtml(t.taskId)}">
                                  ${isActive ? 'Nonaktifkan' : 'Aktifkan'}
                                </button>
                                <button type="button" class="btn-danger text-[11px] px-2 py-1 btn-delete-task" data-id="${escapeHtml(t.taskId)}">Hapus</button>
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </div>
    `;

    host.querySelectorAll('.task-role-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedRoleId = btn.dataset.roleId;
        state.adminTaskRoleId = selectedRoleId;
        loadTasks();
      });
    });

    host.querySelector('#btn-cancel-edit-task')?.addEventListener('click', () => {
      editingTaskId = null;
      render();
    });

    host.querySelector('#btn-seed-sample-tasks')?.addEventListener('click', async () => {
      const sample = SAMPLE_ROLE_TASKS[selectedRoleId] || [];
      if (sample.length === 0) return;
      try {
        await persistTasks(
          sample,
          `Memuat ${sample.length} contoh uraian tugas untuk role ${roleMeta.label}`,
          `Contoh uraian tugas ${roleMeta.label} berhasil dimuat.`
        );
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal memuat contoh uraian tugas.', 'error');
      }
    });

    host.querySelector('#role-task-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = host.querySelector('#rt-title')?.value.trim() || '';
      const category = host.querySelector('#rt-category')?.value || 'Rutin';
      const unitLabel = host.querySelector('#rt-unit')?.value.trim() || 'kali';
      const defaultQty = Math.max(1, parseInt(host.querySelector('#rt-qty')?.value, 10) || 1);

      if (!title) {
        callbacks.onToast('Uraian tugas wajib diisi.', 'warning');
        return;
      }

      const btn = host.querySelector('#btn-save-role-task');
      if (btn) btn.disabled = true;

      try {
        let nextTasks;
        if (editingTaskId) {
          nextTasks = tasks.map((t) =>
            t.taskId === editingTaskId
              ? { ...t, title, category, unitLabel, defaultQty }
              : t
          );
          editingTaskId = null;
          await persistTasks(
            nextTasks,
            `Mengubah uraian tugas "${title}" (${roleMeta.label})`,
            'Uraian tugas berhasil diperbarui.'
          );
        } else {
          const newTask = {
            taskId: `${selectedRoleId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            title,
            category,
            unitLabel,
            defaultQty,
            active: true,
            order: tasks.length + 1
          };
          nextTasks = [...tasks, newTask];
          await persistTasks(
            nextTasks,
            `Menambahkan uraian tugas "${title}" (${roleMeta.label})`,
            'Uraian tugas berhasil ditambahkan.'
          );
        }
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan uraian tugas.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    host.querySelectorAll('.btn-edit-task').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingTaskId = btn.dataset.id;
        render();
        host.querySelector('#rt-title')?.focus();
      });
    });

    host.querySelectorAll('.btn-toggle-task').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const target = tasks.find((t) => t.taskId === id);
        if (!target) return;
        const nextActive = target.active === false;
        const nextTasks = tasks.map((t) => (t.taskId === id ? { ...t, active: nextActive } : t));
        try {
          await persistTasks(
            nextTasks,
            `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} uraian tugas "${target.title}" (${roleMeta.label})`,
            `Uraian tugas ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`
          );
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status tugas.', 'error');
        }
      });
    });

    host.querySelectorAll('.btn-delete-task').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const target = tasks.find((t) => t.taskId === id);
        if (!target) return;
        const ok = await confirmDialog({
          title: 'Hapus Uraian Tugas?',
          text: `Hapus "${target.title}" dari daftar uraian tugas ${roleMeta.label}?`,
          confirmText: 'Ya, Hapus',
          danger: true
        });
        if (!ok) return;
        const nextTasks = tasks.filter((t) => t.taskId !== id);
        if (editingTaskId === id) editingTaskId = null;
        try {
          await persistTasks(
            nextTasks,
            `Menghapus uraian tugas "${target.title}" (${roleMeta.label})`,
            'Uraian tugas berhasil dihapus.'
          );
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus uraian tugas.', 'error');
        }
      });
    });
  }

  await loadTasks();
}
