import { DEFAULT_SDM_CATEGORIES } from '../data/defaultUnits.js';
import { isFirebaseConfigured } from '../firebase.js';
import { changeCurrentPassword, listUsers, saveUserProfile } from '../services/authService.js';
import { saveUnitConfig, seedDefaultUnitsToFirestore, toggleUnitActive } from '../services/reportService.js';
import { escapeHtml } from '../utils/format.js';

export function renderAdminView(container, state, callbacks) {
  const { currentUser, units } = state;
  let activeSubTab = 'units'; // 'units' | 'users'
  let editingUnit = null;
  let editingUser = null;
  let usersList = [];

  async function renderSubContent() {
    const host = container.querySelector('#admin-subcontent');
    if (!host) return;

    if (activeSubTab === 'units') {
      renderUnitsSection(host);
    } else {
      host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat daftar pengguna...</div>`;
      try {
        usersList = await listUsers();
        renderUsersSection(host);
      } catch (err) {
        host.innerHTML = `<div class="card p-6 text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat pengguna.')}</div>`;
      }
    }
  }

  function renderUnitsSection(host) {
    const formUnit = editingUnit || {
      unitId: '',
      name: '',
      group: 'Pelayanan Umum',
      active: true,
      checklistItems: [
        { id: 'c1', label: 'Kebersihan area pelayanan & toilet' },
        { id: 'c2', label: 'Kesiapan alat & fasilitas utama' }
      ],
      sdmCategories: DEFAULT_SDM_CATEGORIES
    };

    host.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <!-- Form Tambah / Edit Ruangan -->
        <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
          <div class="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">${editingUnit ? `Edit Ruangan: ${escapeHtml(editingUnit.name)}` : 'Tambah Ruangan Baru'}</h3>
            ${editingUnit ? `<button type="button" id="cancel-edit-unit" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>` : ''}
          </div>
          <form id="unit-form" class="space-y-3">
            <div>
              <label class="label-field">ID Ruangan (slug unik)</label>
              <input id="u-id" type="text" required class="input-field" placeholder="contoh: igd, icu, poli-saraf" value="${escapeHtml(formUnit.unitId)}" ${editingUnit ? 'readonly' : ''} />
            </div>
            <div>
              <label class="label-field">Nama Ruangan</label>
              <input id="u-name" type="text" required class="input-field" placeholder="Contoh: IGD / Poliklinik Saraf" value="${escapeHtml(formUnit.name)}" />
            </div>
            <div>
              <label class="label-field">Kelompok Layanan</label>
              <input id="u-group" type="text" class="input-field" placeholder="Pelayanan Kritis / Rawat Inap / Penunjang" value="${escapeHtml(formUnit.group || '')}" />
            </div>
            <div>
              <label class="label-field">Item Ceklis Kritis (1 item per baris)</label>
              <textarea id="u-checklist" rows="5" class="input-field" placeholder="Tulis satu item ceklis per baris...">${escapeHtml((formUnit.checklistItems || []).map((c) => c.label).join('\n'))}</textarea>
            </div>
            <button type="submit" class="btn-primary w-full">Simpan Konfigurasi Ruangan</button>
          </form>
        </div>

        <!-- Daftar Ruangan -->
        <div class="card p-4 lg:col-span-7 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">Master Ruangan (${state.units.length} Unit)</h3>
            ${
              isFirebaseConfigured
                ? `<button type="button" id="btn-seed-units" class="btn-secondary text-xs">Seed 15 Ruangan Default</button>`
                : ''
            }
          </div>
          <p class="text-xs text-slate-500">
            Nonaktifkan ruangan yang sudah tidak digunakan (<em>soft-delete</em>) agar histori laporan bulanan & tahunan tetap utuh.
          </p>
          <div class="divide-y divide-slate-100">
            ${state.units
              .map(
                (u) => `
              <div class="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="text-sm font-semibold text-slate-800 flex items-center gap-2">
                    <span>${escapeHtml(u.name)}</span>
                    <span class="text-xs font-mono text-slate-400">${escapeHtml(u.unitId)}</span>
                    <span class="${u.active !== false ? 'badge-green' : 'badge-slate'}">${u.active !== false ? 'Aktif' : 'Arsip'}</span>
                  </div>
                  <div class="text-xs text-slate-500">${escapeHtml(u.group || '-')} • ${(u.checklistItems || []).length} item ceklis kritis</div>
                </div>
                <div class="flex gap-1.5">
                  <button type="button" class="btn-secondary text-xs px-2.5 py-1 edit-unit-btn" data-id="${escapeHtml(u.unitId)}">Edit</button>
                  <button type="button" class="btn-secondary text-xs px-2.5 py-1 toggle-unit-btn" data-id="${escapeHtml(u.unitId)}" data-active="${u.active !== false}">
                    ${u.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    host.querySelector('#cancel-edit-unit')?.addEventListener('click', () => {
      editingUnit = null;
      renderUnitsSection(host);
    });

    host.querySelector('#btn-seed-units')?.addEventListener('click', async () => {
      try {
        const seeded = await seedDefaultUnitsToFirestore();
        callbacks.onUnitsUpdated(seeded);
        callbacks.onToast('15 ruangan default berhasil di-seed ke Firestore.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal seed ruangan.', 'error');
      }
    });

    host.querySelector('#unit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const unitId = host.querySelector('#u-id').value;
      const name = host.querySelector('#u-name').value;
      const group = host.querySelector('#u-group').value;
      const lines = host
        .querySelector('#u-checklist')
        .value.split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const checklistItems = lines.map((label, idx) => ({ id: `c${idx + 1}`, label }));

      try {
        await saveUnitConfig({
          unitId,
          name,
          group,
          active: editingUnit ? editingUnit.active !== false : true,
          checklistItems,
          sdmCategories: editingUnit?.sdmCategories || DEFAULT_SDM_CATEGORIES
        });
        editingUnit = null;
        await callbacks.onRefreshUnits();
        callbacks.onToast('Konfigurasi ruangan berhasil disimpan.', 'success');
        renderUnitsSection(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan ruangan.', 'error');
      }
    });

    host.querySelectorAll('.edit-unit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingUnit = state.units.find((u) => u.unitId === btn.dataset.id) || null;
        renderUnitsSection(host);
      });
    });

    host.querySelectorAll('.toggle-unit-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextActive = btn.dataset.active !== 'true';
        try {
          await toggleUnitActive(btn.dataset.id, nextActive);
          await callbacks.onRefreshUnits();
          callbacks.onToast(nextActive ? 'Ruangan diaktifkan kembali.' : 'Ruangan diarsipkan.', 'success');
          renderUnitsSection(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status ruangan.', 'error');
        }
      });
    });
  }

  function renderUsersSection(host) {
    const formUser = editingUser || {
      uid: '',
      username: '',
      displayName: '',
      nip: '',
      role: 'supervisor',
      units: ['igd'],
      active: true
    };
    const assignedSet = new Set(formUser.units || []);

    host.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="space-y-4 lg:col-span-5">
          <!-- Form Tambah / Edit User -->
          <div class="card p-4 space-y-3">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 class="text-sm font-bold text-slate-800">${editingUser ? `Edit User: ${escapeHtml(editingUser.username)}` : 'Tambah / Atur Profil User'}</h3>
              ${editingUser ? `<button type="button" id="cancel-edit-user" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>` : ''}
            </div>
            <form id="user-form" class="space-y-3">
              <div>
                <label class="label-field">Username</label>
                <input id="usr-username" type="text" required class="input-field" placeholder="contoh: spv.igd" value="${escapeHtml(formUser.username || '')}" />
              </div>
              <div>
                <label class="label-field">Nama Lengkap</label>
                <input id="usr-name" type="text" required class="input-field" placeholder="Ns. Budi Santoso" value="${escapeHtml(formUser.displayName || '')}" />
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="label-field">NIP</label>
                  <input id="usr-nip" type="text" class="input-field" value="${escapeHtml(formUser.nip || '')}" />
                </div>
                <div>
                  <label class="label-field">Role</label>
                  <select id="usr-role" class="input-field">
                    ${['supervisor', 'karu', 'manajemen', 'admin']
                      .map((r) => `<option value="${r}" ${formUser.role === r ? 'selected' : ''}>${r}</option>`)
                      .join('')}
                  </select>
                </div>
              </div>
              ${
                !isFirebaseConfigured
                  ? `<div>
                      <label class="label-field">Password ${editingUser ? '(kosongkan jika tidak diubah)' : '(wajib, min. 6 karakter)'}</label>
                      <input id="usr-password" type="password" class="input-field" placeholder="Minimal 6 karakter" />
                    </div>`
                  : `<p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                      Pada mode Firebase, buat akun autentikasi di Firebase Console (email: &lt;username&gt;@rspon.local), lalu gunakan UID-nya untuk profil Firestore.
                    </p>`
              }
              <div>
                <label class="label-field">Penugasan Ruangan (untuk Supervisor / Ka.Ru)</label>
                <div class="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  ${units
                    .map(
                      (u) => `
                    <label class="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" class="usr-unit-cb rounded text-teal-600" value="${escapeHtml(u.unitId)}" ${assignedSet.has(u.unitId) ? 'checked' : ''} />
                      <span>${escapeHtml(u.name)}</span>
                    </label>
                  `
                    )
                    .join('')}
                </div>
              </div>
              <label class="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input id="usr-active" type="checkbox" class="rounded text-teal-600" ${formUser.active !== false ? 'checked' : ''} />
                <span>Akun Aktif</span>
              </label>
              <button type="submit" class="btn-primary w-full">Simpan Profil User</button>
            </form>
          </div>

          <!-- Ganti Password Sendiri -->
          <div class="card p-4 space-y-3">
            <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Ganti Password Akun Saya (${escapeHtml(currentUser.username)})</h3>
            <form id="change-pwd-form" class="flex gap-2">
              <input id="new-pwd-input" type="password" minlength="6" required class="input-field" placeholder="Password baru (min. 6 karakter)" />
              <button type="submit" class="btn-secondary shrink-0">Ubah</button>
            </form>
          </div>
        </div>

        <!-- Daftar User -->
        <div class="card p-4 lg:col-span-7 space-y-3 h-fit">
          <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Daftar Pengguna (${usersList.length})</h3>
          <div class="divide-y divide-slate-100">
            ${usersList
              .map(
                (u) => `
              <div class="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="text-sm font-semibold text-slate-800 flex items-center gap-2">
                    <span>${escapeHtml(u.displayName || u.username)}</span>
                    <span class="text-xs font-mono text-slate-400">@${escapeHtml(u.username || u.uid)}</span>
                    <span class="badge-slate uppercase">${escapeHtml(u.role)}</span>
                    <span class="${u.active !== false ? 'badge-green' : 'badge-red'}">${u.active !== false ? 'Aktif' : 'Nonaktif'}</span>
                  </div>
                  <div class="text-xs text-slate-500">
                    Ruangan: ${['admin', 'manajemen'].includes(u.role) ? 'Semua Ruangan' : (u.units || []).join(', ') || '-'}
                  </div>
                </div>
                <button type="button" class="btn-secondary text-xs px-2.5 py-1 edit-user-btn" data-uid="${escapeHtml(u.uid)}">Edit</button>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    host.querySelector('#cancel-edit-user')?.addEventListener('click', () => {
      editingUser = null;
      renderUsersSection(host);
    });

    host.querySelector('#user-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const selectedUnits = Array.from(host.querySelectorAll('.usr-unit-cb:checked')).map((el) => el.value);
      const pwdEl = host.querySelector('#usr-password');
      try {
        await saveUserProfile({
          uid: editingUser?.uid || '',
          username: host.querySelector('#usr-username').value,
          displayName: host.querySelector('#usr-name').value,
          nip: host.querySelector('#usr-nip').value,
          role: host.querySelector('#usr-role').value,
          units: selectedUnits,
          active: host.querySelector('#usr-active').checked,
          password: pwdEl ? pwdEl.value : ''
        });
        editingUser = null;
        usersList = await listUsers();
        callbacks.onToast('Data pengguna berhasil disimpan.', 'success');
        renderUsersSection(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan pengguna.', 'error');
      }
    });

    host.querySelector('#change-pwd-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = host.querySelector('#new-pwd-input');
      try {
        await changeCurrentPassword(input.value, currentUser);
        input.value = '';
        callbacks.onToast('Password berhasil diperbarui.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal mengganti password.', 'error');
      }
    });

    host.querySelectorAll('.edit-user-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingUser = usersList.find((u) => u.uid === btn.dataset.uid) || null;
        renderUsersSection(host);
      });
    });
  }

  container.innerHTML = `
    <div class="space-y-4">
      <div class="card p-2 flex gap-2 w-fit">
        <button type="button" id="adm-tab-units" class="btn-primary text-xs">Master Ruangan & Ceklis</button>
        <button type="button" id="adm-tab-users" class="btn-secondary text-xs">Kelola User & Penugasan</button>
      </div>
      <div id="admin-subcontent"></div>
    </div>
  `;

  const btnUnits = container.querySelector('#adm-tab-units');
  const btnUsers = container.querySelector('#adm-tab-users');

  const switchSub = (tab) => {
    activeSubTab = tab;
    btnUnits.className = tab === 'units' ? 'btn-primary text-xs' : 'btn-secondary text-xs';
    btnUsers.className = tab === 'users' ? 'btn-primary text-xs' : 'btn-secondary text-xs';
    renderSubContent();
  };

  btnUnits.addEventListener('click', () => switchSub('units'));
  btnUsers.addEventListener('click', () => switchSub('users'));

  renderSubContent();
}
