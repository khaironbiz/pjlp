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
import { escapeHtml } from '../utils/format.js';

function getDefaultExpiryLocalValue(daysAhead = 7) {
  const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

export async function renderTokenManagementSection(host, state, callbacks, onPendingCountChange) {
  const { currentUser } = state;
  let tokensList = [];
  let allUsers = [];
  let lastCreatedToken = null;

  const tokenFilter = {
    role: 'ALL',
    status: 'ALL'
  };

  const validationFilter = {
    role: 'ALL',
    status: 'pending', // 'pending' | 'rejected'
    search: ''
  };

  const roleConfigs =
    state.roles && state.roles.length > 0
      ? state.roles.filter((r) => r.active !== false && r.roleId !== 'guest')
      : ALL_ROLES.filter((r) => r !== 'guest').map((r) => ({
          roleId: r,
          name: r.toUpperCase(),
          active: true
        }));

  async function loadData() {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat manajemen token & data pendaftar...</div>`;
    try {
      const [tokens, users] = await Promise.all([listRegistrationTokens(), listUsers()]);
      tokensList = tokens;
      allUsers = users;
      const pendingCount = getGuestRegistrants('pending').length;
      onPendingCountChange?.(pendingCount);
      render();
    } catch (err) {
      host.innerHTML = `<div class="card p-6 text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat data token & validasi.')}</div>`;
    }
  }

  function getGuestRegistrants(statusMode = validationFilter.status) {
    return allUsers.filter((u) => {
      if (u.isInvite) return false;
      if (!isGuestUser(u)) return false;
      if (statusMode === 'rejected') return u.approvalStatus === 'rejected';
      return u.approvalStatus !== 'rejected';
    });
  }

  function render() {
    const pendingUsers = getGuestRegistrants('pending');
    const rejectedUsers = getGuestRegistrants('rejected');
    const activeTokens = tokensList.filter((t) => getTokenStatus(t).valid);
    const totalQuota = tokensList.reduce((acc, t) => acc + (Number(t.quota) || 0), 0);
    const totalUsed = tokensList.reduce((acc, t) => acc + (Number(t.usedCount) || 0), 0);

    // Hitung jumlah pending per requestedRole untuk tombol filter berbasis role
    const sourceValidationUsers =
      validationFilter.status === 'rejected' ? rejectedUsers : pendingUsers;
    const countByRole = {};
    for (const u of sourceValidationUsers) {
      const rKey = String(u.requestedRole || 'unknown').toLowerCase();
      countByRole[rKey] = (countByRole[rKey] || 0) + 1;
    }

    const validationRoles = Array.from(
      new Set([
        ...Object.keys(countByRole),
        ...roleConfigs.map((r) => r.roleId)
      ])
    ).filter((r) => countByRole[r] > 0 || validationFilter.role === r);

    const searchQ = validationFilter.search.trim().toLowerCase();
    const filteredValidationUsers = sourceValidationUsers
      .filter((u) => {
        const rKey = String(u.requestedRole || 'unknown').toLowerCase();
        if (validationFilter.role !== 'ALL' && rKey !== validationFilter.role) return false;
        if (searchQ) {
          const hay = `${u.displayName || ''} ${u.firstName || ''} ${u.lastName || ''} ${u.email || ''} ${u.nip || ''} ${u.registrationTokenId || ''}`.toLowerCase();
          if (!hay.includes(searchQ)) return false;
        }
        return true;
      })
      .sort((a, b) => Date.parse(b.registeredAt || 0) - Date.parse(a.registeredAt || 0));

    const filteredTokens = tokensList.filter((t) => {
      if (tokenFilter.role !== 'ALL' && t.roleId !== tokenFilter.role) return false;
      const st = getTokenStatus(t);
      if (tokenFilter.status !== 'ALL' && st.code !== tokenFilter.status) return false;
      return true;
    });

    const activeUnits = (state.units || []).filter((u) => u.active !== false);

    host.innerHTML = `
      <div class="space-y-5">
        <!-- Ringkasan Statistik -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Menunggu Validasi</div>
            <div class="text-2xl font-bold ${pendingUsers.length > 0 ? 'text-amber-600' : 'text-slate-800'} mt-1">
              ${pendingUsers.length}
            </div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Token Aktif</div>
            <div class="text-2xl font-bold text-emerald-700 mt-1">${activeTokens.length}</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Kuota Terpakai</div>
            <div class="text-2xl font-bold text-teal-700 mt-1">${totalUsed} / ${totalQuota}</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Token Dibuat</div>
            <div class="text-2xl font-bold text-slate-800 mt-1">${tokensList.length}</div>
          </div>
        </div>

        <!-- ==================== BAGIAN 1: VALIDASI PENDAFTAR BERDASARKAN ROLE ==================== -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div>
              <h3 class="text-sm font-bold text-slate-800">Validasi Pendaftar Baru (Berdasarkan Role)</h3>
              <p class="text-xs text-slate-500">
                Pendaftar via token otomatis berstatus <strong>Guest</strong>. Filter berdasarkan role lalu setujui untuk mengaktifkan akun sesuai role token.
              </p>
            </div>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                id="btn-val-tab-pending"
                class="${validationFilter.status === 'pending' ? 'btn-primary' : 'btn-secondary'} text-xs px-2.5 py-1.5"
              >
                Menunggu (${pendingUsers.length})
              </button>
              <button
                type="button"
                id="btn-val-tab-rejected"
                class="${validationFilter.status === 'rejected' ? 'btn-danger' : 'btn-secondary'} text-xs px-2.5 py-1.5"
              >
                Ditolak (${rejectedUsers.length})
              </button>
              <button type="button" id="btn-refresh-token-tab" class="btn-secondary text-xs px-2.5 py-1.5">
                Refresh
              </button>
            </div>
          </div>

          <!-- Filter Pill Berdasarkan Role -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-val-role="ALL"
                class="val-role-pill rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                  validationFilter.role === 'ALL'
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }"
              >
                Semua Role (${sourceValidationUsers.length})
              </button>
              ${validationRoles
                .map((rId) => {
                  const rName = getRoleDisplayName(rId, state.roles);
                  const cnt = countByRole[rId] || 0;
                  const isActive = validationFilter.role === rId;
                  return `
                    <button
                      type="button"
                      data-val-role="${escapeHtml(rId)}"
                      class="val-role-pill rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        isActive
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }"
                    >
                      ${escapeHtml(rName)} (${cnt})
                    </button>
                  `;
                })
                .join('')}
            </div>
            <input
              id="val-search-input"
              type="search"
              class="input-field w-full sm:w-64"
              placeholder="Cari nama, email, NIP, token..."
              value="${escapeHtml(validationFilter.search)}"
            />
          </div>

          <!-- Daftar Pendaftar -->
          ${
            filteredValidationUsers.length === 0
              ? `<div class="py-8 text-center text-sm text-slate-500 bg-slate-50/70 rounded-xl border border-dashed border-slate-200">
                  ${
                    validationFilter.status === 'rejected'
                      ? 'Tidak ada pendaftar berstatus ditolak.'
                      : 'Tidak ada pendaftar yang menunggu validasi untuk filter role ini.'
                  }
                </div>`
              : `<div class="space-y-3">
                  ${filteredValidationUsers
                    .map((u) => {
                      const reqRole = String(u.requestedRole || '').toLowerCase();
                      const reqRoleLabel = u.requestedRoleName || getRoleDisplayName(reqRole, state.roles);
                      const elapsed = formatElapsedDaysHours(u.registeredAt || u.updatedAt);
                      const needsUnits = !isFullAccessRole(reqRole);
                      return `
                        <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3" data-guest-card="${escapeHtml(u.uid)}">
                          <div class="flex flex-wrap items-start justify-between gap-2">
                            <div class="min-w-0 space-y-1">
                              <div class="flex flex-wrap items-center gap-1.5">
                                <span class="text-sm font-bold text-slate-800">${escapeHtml(u.displayName || u.username)}</span>
                                <span class="badge-yellow uppercase">GUEST</span>
                                <span class="text-xs text-slate-400">→</span>
                                <span class="badge-green uppercase">Role: ${escapeHtml(reqRoleLabel)}</span>
                                ${u.gender ? `<span class="badge-slate">${escapeHtml(u.gender)}</span>` : ''}
                              </div>
                              <div class="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                                <span class="text-teal-700 font-medium">${escapeHtml(u.email || '-')}</span>
                                ${u.nip ? `<span>NIP: <strong>${escapeHtml(u.nip)}</strong></span>` : '<span>NIP: -</span>'}
                                <span>Token: <code class="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-slate-200">${escapeHtml(u.registrationTokenId || '-')}</code></span>
                              </div>
                              <div class="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                                <span>Daftar: ${escapeHtml(formatDateTimeID(u.registeredAt || u.updatedAt))}</span>
                                <span class="font-semibold text-amber-700">Menunggu: ${escapeHtml(elapsed.label)}</span>
                              </div>
                              ${
                                u.approvalStatus === 'rejected' && u.rejectionReason
                                  ? `<div class="text-xs text-rose-700">Alasan penolakan: <strong>${escapeHtml(u.rejectionReason)}</strong></div>`
                                  : ''
                              }
                            </div>

                            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                class="btn-secondary text-xs px-3 py-1.5 btn-view-guest-docs"
                                data-uid="${escapeHtml(u.uid)}"
                              >
                                Lihat Berkas
                              </button>
                              <button
                                type="button"
                                class="btn-success text-xs px-3 py-1.5 btn-approve-guest"
                                data-uid="${escapeHtml(u.uid)}"
                              >
                                Setujui (${escapeHtml(reqRole.toUpperCase() || 'ROLE')})
                              </button>
                              ${
                                u.approvalStatus !== 'rejected'
                                  ? `<button
                                      type="button"
                                      class="btn-danger text-xs px-3 py-1.5 btn-reject-guest"
                                      data-uid="${escapeHtml(u.uid)}"
                                    >
                                      Tolak
                                    </button>`
                                  : ''
                              }
                            </div>
                          </div>

                          ${
                            needsUnits && activeUnits.length > 0
                              ? `
                                <details class="text-xs bg-white rounded-lg border border-slate-200 px-3 py-2">
                                  <summary class="cursor-pointer font-semibold text-slate-700 select-none">
                                    Opsional: Pilih Penugasan Ruangan saat Persetujuan
                                  </summary>
                                  <div class="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-h-32 overflow-y-auto pt-1 border-t border-slate-100">
                                    ${activeUnits
                                      .map(
                                        (unit) => `
                                          <label class="flex items-center gap-1.5 cursor-pointer text-slate-700">
                                            <input type="checkbox" class="guest-unit-cb rounded text-teal-600" data-uid="${escapeHtml(u.uid)}" value="${escapeHtml(unit.unitId)}" />
                                            <span class="truncate">${escapeHtml(unit.name)}</span>
                                          </label>
                                        `
                                      )
                                      .join('')}
                                  </div>
                                </details>
                              `
                              : ''
                          }
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>

        <!-- ==================== BAGIAN 2: MANAJEMEN TOKEN REGISTRASI ==================== -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <!-- Form Generate Token -->
          <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
            <div class="border-b border-slate-100 pb-2">
              <h3 class="text-sm font-bold text-slate-800">Generate Token Registrasi Publik</h3>
              <p class="text-xs text-slate-500 mt-0.5">
                Buat token terbatas untuk role tertentu, tentukan kuota dan masa berlaku. URL registrasi otomatis dibuat.
              </p>
            </div>

            <form id="generate-token-form" class="space-y-3">
              <div>
                <label for="tok-role" class="label-field">Role Tujuan <span class="text-rose-600">*</span></label>
                <select id="tok-role" required class="input-field">
                  ${roleConfigs
                    .map(
                      (r) =>
                        `<option value="${escapeHtml(r.roleId)}">${escapeHtml(r.name)} (${escapeHtml(r.roleId.toUpperCase())})</option>`
                    )
                    .join('')}
                </select>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="tok-quota" class="label-field">Kuota User <span class="text-rose-600">*</span></label>
                  <input
                    id="tok-quota"
                    type="number"
                    min="1"
                    max="1000"
                    required
                    value="10"
                    class="input-field"
                  />
                </div>
                <div>
                  <label for="tok-expires" class="label-field">Expired (Tanggal &amp; Jam) <span class="text-rose-600">*</span></label>
                  <input
                    id="tok-expires"
                    type="datetime-local"
                    required
                    value="${escapeHtml(getDefaultExpiryLocalValue(7))}"
                    class="input-field"
                  />
                </div>
              </div>

              <div>
                <label for="tok-note" class="label-field">Keterangan / Batch (Opsional)</label>
                <input
                  id="tok-note"
                  type="text"
                  placeholder="Contoh: Rekrutmen PJLP Gelombang 1"
                  class="input-field"
                />
              </div>

              <button type="submit" id="btn-generate-token" class="btn-primary w-full">
                Generate Token &amp; URL Registrasi
              </button>
            </form>

            ${
              lastCreatedToken
                ? (() => {
                    const url = buildRegistrationUrl(lastCreatedToken.token);
                    return `
                      <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-xs font-bold text-emerald-900">Token &amp; URL Berhasil Dibuat!</span>
                          <span class="badge-green uppercase">${escapeHtml(lastCreatedToken.roleId)}</span>
                        </div>
                        <div class="text-xs text-emerald-800">
                          Token: <strong class="font-mono">${escapeHtml(lastCreatedToken.token)}</strong> • Kuota: <strong>${lastCreatedToken.quota}</strong>
                        </div>
                        <div class="space-y-1">
                          <div class="text-[11px] font-semibold text-emerald-800">URL Registrasi Publik:</div>
                          <input
                            type="text"
                            readonly
                            value="${escapeHtml(url)}"
                            class="input-field text-xs font-mono bg-white"
                            onclick="this.select()"
                          />
                        </div>
                        <div class="flex flex-wrap gap-1.5 pt-1">
                          <button type="button" class="btn-primary text-xs px-3 py-1.5 copy-url-btn" data-url="${escapeHtml(url)}">
                            Salin URL
                          </button>
                          <button type="button" class="btn-secondary text-xs px-3 py-1.5 copy-token-btn" data-token="${escapeHtml(lastCreatedToken.token)}">
                            Salin Token
                          </button>
                          <a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="btn-secondary text-xs px-3 py-1.5">
                            Buka Link
                          </a>
                        </div>
                      </div>
                    `;
                  })()
                : ''
            }
          </div>

          <!-- Daftar Token Registrasi -->
          <div class="card p-4 lg:col-span-7 space-y-3 h-fit">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <h3 class="text-sm font-bold text-slate-800">Daftar Token Registrasi (${filteredTokens.length})</h3>
              <div class="flex flex-wrap gap-2">
                <select id="tok-filter-role" class="input-field w-36 text-xs py-1.5">
                  <option value="ALL">Semua Role</option>
                  ${roleConfigs
                    .map(
                      (r) =>
                        `<option value="${escapeHtml(r.roleId)}" ${tokenFilter.role === r.roleId ? 'selected' : ''}>${escapeHtml(r.name)}</option>`
                    )
                    .join('')}
                </select>
                <select id="tok-filter-status" class="input-field w-32 text-xs py-1.5">
                  <option value="ALL" ${tokenFilter.status === 'ALL' ? 'selected' : ''}>Semua Status</option>
                  <option value="active" ${tokenFilter.status === 'active' ? 'selected' : ''}>Aktif</option>
                  <option value="full" ${tokenFilter.status === 'full' ? 'selected' : ''}>Kuota Penuh</option>
                  <option value="expired" ${tokenFilter.status === 'expired' ? 'selected' : ''}>Expired</option>
                  <option value="inactive" ${tokenFilter.status === 'inactive' ? 'selected' : ''}>Nonaktif</option>
                </select>
              </div>
            </div>

            ${
              filteredTokens.length === 0
                ? `<div class="py-8 text-center text-sm text-slate-500">Belum ada token registrasi. Buat token baru di form sebelah kiri.</div>`
                : `<div class="divide-y divide-slate-100">
                    ${filteredTokens
                      .map((t) => {
                        const st = getTokenStatus(t);
                        const badgeClass =
                          st.code === 'active'
                            ? 'badge-green'
                            : st.code === 'full'
                              ? 'badge-yellow'
                              : 'badge-red';
                        const quota = Math.max(1, Number(t.quota) || 1);
                        const used = Math.max(0, Number(t.usedCount) || 0);
                        const pct = Math.min(100, Math.round((used / quota) * 100));
                        const regUrl = buildRegistrationUrl(t.token);
                        const rLabel = t.roleName || getRoleDisplayName(t.roleId, state.roles);

                        return `
                          <div class="py-3.5 space-y-2.5">
                            <div class="flex flex-wrap items-start justify-between gap-2">
                              <div class="min-w-0 space-y-1">
                                <div class="flex flex-wrap items-center gap-1.5">
                                  <span class="font-mono text-sm font-bold text-slate-800">${escapeHtml(t.token)}</span>
                                  <span class="badge-slate uppercase">${escapeHtml(rLabel)}</span>
                                  <span class="${badgeClass}">${escapeHtml(st.label)}</span>
                                </div>
                                ${t.note ? `<div class="text-xs text-slate-600">${escapeHtml(t.note)}</div>` : ''}
                                <div class="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                                  <span>Expired: <strong>${escapeHtml(formatDateTimeID(t.expiresAt))}</strong></span>
                                  <span>Dibuat: ${escapeHtml(formatDateTimeID(t.createdAt))} (${escapeHtml(t.createdByName || 'Admin')})</span>
                                </div>
                              </div>
                              <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  class="btn-secondary text-xs px-2.5 py-1 toggle-token-btn"
                                  data-token="${escapeHtml(t.token)}"
                                  data-active="${t.active !== false}"
                                >
                                  ${t.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                                </button>
                                <button
                                  type="button"
                                  class="btn-danger text-xs px-2.5 py-1 delete-token-btn"
                                  data-token="${escapeHtml(t.token)}"
                                >
                                  Hapus
                                </button>
                              </div>
                            </div>

                            <!-- Kuota Progress -->
                            <div class="space-y-1">
                              <div class="flex items-center justify-between text-[11px] text-slate-600">
                                <span>Kuota Terdaftar (Enrolled)</span>
                                <span class="font-bold">${used} / ${quota} (${pct}%)</span>
                              </div>
                              <div class="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                <div class="h-full ${pct >= 100 ? 'bg-amber-500' : 'bg-teal-600'}" style="width: ${pct}%"></div>
                              </div>
                            </div>

                            <!-- URL Registrasi -->
                            <div class="flex flex-wrap items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-2">
                              <input
                                type="text"
                                readonly
                                value="${escapeHtml(regUrl)}"
                                class="flex-1 min-w-[180px] bg-transparent text-[11px] font-mono text-slate-700 focus:outline-none"
                                onclick="this.select()"
                              />
                              <button
                                type="button"
                                class="btn-primary text-[11px] px-2.5 py-1 copy-url-btn"
                                data-url="${escapeHtml(regUrl)}"
                              >
                                Salin URL
                              </button>
                              <a
                                href="${escapeHtml(regUrl)}"
                                target="_blank"
                                rel="noopener"
                                class="btn-secondary text-[11px] px-2.5 py-1"
                              >
                                Buka
                              </a>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
            }
          </div>
        </div>
      </div>
    `;

    // Event Listeners — Validation Filters
    host.querySelector('#btn-val-tab-pending')?.addEventListener('click', () => {
      validationFilter.status = 'pending';
      validationFilter.role = 'ALL';
      render();
    });
    host.querySelector('#btn-val-tab-rejected')?.addEventListener('click', () => {
      validationFilter.status = 'rejected';
      validationFilter.role = 'ALL';
      render();
    });
    host.querySelector('#btn-refresh-token-tab')?.addEventListener('click', () => {
      loadData();
    });
    host.querySelectorAll('.val-role-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        validationFilter.role = btn.dataset.valRole || 'ALL';
        render();
      });
    });
    host.querySelector('#val-search-input')?.addEventListener('input', (e) => {
      validationFilter.search = e.target.value;
      render();
    });

    // Event Listeners — Lihat Berkas Guest (Modal)
    async function openGuestDocumentsModal(targetUser) {
      const existing = document.getElementById('guest-docs-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'guest-docs-modal';
      modal.className =
        'fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto';
      modal.innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
          <div class="bg-teal-800 text-white px-5 py-3.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-sm font-bold truncate">Berkas Pendaftar: ${escapeHtml(targetUser.displayName || targetUser.email)}</div>
              <div class="text-[11px] text-teal-100 truncate">${escapeHtml(targetUser.email || '')} • Role: ${escapeHtml((targetUser.requestedRole || '').toUpperCase())}</div>
            </div>
            <button type="button" id="btn-close-docs-modal" class="rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-xs font-semibold">
              Tutup
            </button>
          </div>
          <div id="guest-docs-modal-body" class="p-5 overflow-y-auto space-y-4 text-sm">
            <div class="py-8 text-center text-slate-500">Memuat berkas pendaftar...</div>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      const closeModal = () => modal.remove();
      modal.querySelector('#btn-close-docs-modal')?.addEventListener('click', closeModal);
      modal.addEventListener('click', (ev) => {
        if (ev.target === modal) closeModal();
      });

      const body = modal.querySelector('#guest-docs-modal-body');
      try {
        const docData = await getUserDocuments(targetUser.uid);
        const comp = getDocumentCompleteness(docData);
        const ktp = docData?.ktp;
        const foto = docData?.foto;
        const ijazah = docData?.ijazah;
        const npwp = docData?.npwp;
        const bpjs = docData?.bpjs;

        const renderStorageDocItem = (title, rec) => `
          <div class="rounded-xl border border-slate-200 p-3 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-800 text-xs">${escapeHtml(title)}</span>
              <span class="${rec?.url ? 'badge-green' : 'badge-yellow'}">${rec?.url ? 'Lengkap' : 'Belum diunggah'}</span>
            </div>
            ${
              rec?.url
                ? String(rec.mimeType || '').includes('pdf')
                  ? `<div class="flex items-center justify-between text-xs bg-slate-50 rounded-lg p-2">
                      <span class="truncate">${escapeHtml(rec.originalName || 'Dokumen.pdf')} (${formatBytes(rec.sizeBytes)})</span>
                      <a href="${escapeHtml(rec.url)}" target="_blank" rel="noopener" class="btn-secondary text-xs px-2.5 py-1">Buka PDF</a>
                    </div>`
                  : `<div class="flex items-center gap-3 bg-slate-50 rounded-lg p-2">
                      <a href="${escapeHtml(rec.url)}" target="_blank" rel="noopener" class="shrink-0">
                        <img src="${escapeHtml(rec.url)}" alt="${escapeHtml(title)}" class="w-24 h-16 object-cover rounded border border-slate-200 bg-white" />
                      </a>
                      <div class="text-xs min-w-0">
                        <div class="font-medium text-slate-700 truncate">${escapeHtml(rec.originalName || title)}</div>
                        <div class="text-[11px] text-slate-500">${formatBytes(rec.sizeBytes)}</div>
                        <a href="${escapeHtml(rec.url)}" target="_blank" rel="noopener" class="text-[11px] font-semibold text-teal-700 hover:underline">Buka ukuran penuh</a>
                      </div>
                    </div>`
                : `<div class="text-xs text-slate-400 italic">Belum ada file.</div>`
            }
          </div>
        `;

        body.innerHTML = `
          <div class="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
            <span class="text-xs font-semibold text-slate-700">Status Kelengkapan Berkas</span>
            <span class="${comp.isComplete ? 'badge-green' : 'badge-yellow'}">${comp.completedCount} / ${comp.totalCount} Lengkap (${comp.percent}%)</span>
          </div>

          <!-- KTP -->
          <div class="rounded-xl border border-slate-200 p-3 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-800 text-xs">1. File KTP</span>
              <span class="${ktp?.base64 ? 'badge-green' : 'badge-yellow'}">${ktp?.base64 ? 'Lengkap' : 'Belum diunggah'}</span>
            </div>
            ${
              ktp?.base64
                ? `<div class="space-y-1.5">
                    <img src="${escapeHtml(ktp.base64)}" alt="KTP" class="max-h-52 rounded-lg border border-slate-200 bg-slate-50 object-contain" />
                    <div class="text-[11px] text-slate-500">${escapeHtml(ktp.originalName || 'KTP')} • ${formatBytes(ktp.sizeBytes)}</div>
                  </div>`
                : `<div class="text-xs text-slate-400 italic">Belum ada file KTP.</div>`
            }
          </div>

          ${renderStorageDocItem('2. File Foto', foto)}
          ${renderStorageDocItem('3. Ijazah', ijazah)}

          <!-- NPWP -->
          <div class="rounded-xl border border-slate-200 p-3 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-800 text-xs">4. NPWP</span>
              <span class="${npwp?.number || npwp?.base64 ? 'badge-green' : 'badge-yellow'}">${npwp?.number || npwp?.base64 ? 'Lengkap' : 'Belum diisi'}</span>
            </div>
            <div class="text-xs text-slate-700">
              Nomor NPWP: <strong class="font-mono">${escapeHtml(npwp?.number || '-')}</strong>
            </div>
            ${
              npwp?.base64
                ? `<img src="${escapeHtml(npwp.base64)}" alt="NPWP" class="max-h-44 rounded-lg border border-slate-200 bg-slate-50 object-contain" />`
                : ''
            }
          </div>

          ${renderStorageDocItem('5. Kartu BPJS', bpjs)}
        `;
      } catch (err) {
        body.innerHTML = `<div class="text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat berkas pendaftar.')}</div>`;
      }
    }

    host.querySelectorAll('.btn-view-guest-docs').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = allUsers.find((u) => u.uid === btn.dataset.uid);
        if (target) openGuestDocumentsModal(target);
      });
    });

    // Event Listeners — Approve / Reject Guest
    host.querySelectorAll('.btn-approve-guest').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const target = allUsers.find((u) => u.uid === uid);
        if (!target) return;
        const reqRole = String(target.requestedRole || '').toLowerCase();
        const reqRoleLabel = target.requestedRoleName || getRoleDisplayName(reqRole, state.roles);

        const selectedUnits = Array.from(
          host.querySelectorAll(`.guest-unit-cb[data-uid="${CSS.escape(uid)}"]:checked`)
        ).map((el) => el.value);

        const okApprove = await confirmDialog({
          title: 'Setujui Pendaftaran?',
          text: `Setujui pendaftaran "${target.displayName || target.email}" dan aktifkan sebagai role ${reqRoleLabel}?`,
          confirmText: `Ya, Setujui (${reqRoleLabel})`,
          icon: 'question'
        });
        if (!okApprove) {
          return;
        }

        btn.disabled = true;
        btn.textContent = 'Menyetujui...';
        try {
          await approveGuestRegistration(
            target,
            { approvedRole: reqRole, units: selectedUnits },
            currentUser
          );
          await recordAuditLog(
            {
              action: 'APPROVE_GUEST_USER',
              target: target.email || target.uid,
              detail: `${target.displayName} disetujui menjadi role ${reqRole} (token: ${target.registrationTokenId || '-'})`
            },
            currentUser
          );
          await callbacks.onRefreshUsers?.();
          callbacks.onToast(
            `${target.displayName || target.email} berhasil disetujui sebagai ${reqRoleLabel}.`,
            'success'
          );
          await loadData();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menyetujui pendaftar.', 'error');
          btn.disabled = false;
          btn.textContent = `Setujui (${reqRole.toUpperCase()})`;
        }
      });
    });

    host.querySelectorAll('.btn-reject-guest').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const target = allUsers.find((u) => u.uid === uid);
        if (!target) return;
        const reason = await promptDialog({
          title: 'Tolak Pendaftaran?',
          text: `Tolak pendaftaran "${target.displayName || target.email}"? Masukkan alasan penolakan (opsional):`,
          inputPlaceholder: 'Alasan penolakan (opsional)...',
          confirmText: 'Ya, Tolak',
          icon: 'warning',
          danger: true
        });
        if (reason === null) return; // User clicked Cancel

        btn.disabled = true;
        try {
          await rejectGuestRegistration(target, reason, currentUser);
          await recordAuditLog(
            {
              action: 'REJECT_GUEST_USER',
              target: target.email || target.uid,
              detail: reason || 'Ditolak oleh Admin'
            },
            currentUser
          );
          callbacks.onToast(`Pendaftaran ${target.displayName || target.email} ditolak.`, 'warning');
          await loadData();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menolak pendaftar.', 'error');
          btn.disabled = false;
        }
      });
    });

    // Event Listeners — Generate Token Form
    host.querySelector('#generate-token-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const roleSelect = host.querySelector('#tok-role');
      const quotaInput = host.querySelector('#tok-quota');
      const expiresInput = host.querySelector('#tok-expires');
      const noteInput = host.querySelector('#tok-note');
      const submitBtn = host.querySelector('#btn-generate-token');

      const roleId = roleSelect.value;
      const roleName = getRoleDisplayName(roleId, state.roles);
      const quota = quotaInput.value;
      const expiresAt = expiresInput.value;
      const note = noteInput.value;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Membuat Token...';
      try {
        const created = await createRegistrationToken(
          { roleId, roleName, quota, expiresAt, note },
          currentUser
        );
        lastCreatedToken = created;
        await recordAuditLog(
          {
            action: 'CREATE_REG_TOKEN',
            target: created.token,
            detail: `Role: ${created.roleId}, Kuota: ${created.quota}, Expired: ${formatDateTimeID(created.expiresAt)}`
          },
          currentUser
        );
        callbacks.onToast(`Token ${created.token} berhasil dibuat!`, 'success');
        await loadData();
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal membuat token registrasi.', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Generate Token & URL Registrasi';
      }
    });

    // Event Listeners — Token Filters & Actions
    host.querySelector('#tok-filter-role')?.addEventListener('change', (e) => {
      tokenFilter.role = e.target.value;
      render();
    });
    host.querySelector('#tok-filter-status')?.addEventListener('change', (e) => {
      tokenFilter.status = e.target.value;
      render();
    });

    host.querySelectorAll('.copy-url-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await copyToClipboard(btn.dataset.url || '');
        callbacks.onToast(
          ok ? 'URL registrasi berhasil disalin ke clipboard!' : 'Gagal menyalin URL.',
          ok ? 'success' : 'error'
        );
      });
    });

    host.querySelectorAll('.copy-token-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await copyToClipboard(btn.dataset.token || '');
        callbacks.onToast(
          ok ? 'Kode token berhasil disalin!' : 'Gagal menyalin token.',
          ok ? 'success' : 'error'
        );
      });
    });

    host.querySelectorAll('.toggle-token-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tokenCode = btn.dataset.token;
        const nextActive = btn.dataset.active !== 'true';
        try {
          await toggleRegistrationTokenActive(tokenCode, nextActive);
          await recordAuditLog(
            {
              action: nextActive ? 'ACTIVATE_REG_TOKEN' : 'DEACTIVATE_REG_TOKEN',
              target: tokenCode
            },
            currentUser
          );
          callbacks.onToast(
            nextActive ? `Token ${tokenCode} diaktifkan kembali.` : `Token ${tokenCode} dinonaktifkan.`,
            'success'
          );
          await loadData();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status token.', 'error');
        }
      });
    });

    host.querySelectorAll('.delete-token-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tokenCode = btn.dataset.token;
        const okDelete = await confirmDialog({
          title: 'Hapus Token Registrasi?',
          text: `Hapus token registrasi "${tokenCode}" secara permanen?`,
          confirmText: 'Ya, Hapus',
          icon: 'warning',
          danger: true
        });
        if (!okDelete) return;
        try {
          await deleteRegistrationToken(tokenCode);
          if (lastCreatedToken?.token === tokenCode) lastCreatedToken = null;
          await recordAuditLog(
            { action: 'DELETE_REG_TOKEN', target: tokenCode },
            currentUser
          );
          callbacks.onToast(`Token ${tokenCode} berhasil dihapus.`, 'success');
          await loadData();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus token.', 'error');
        }
      });
    });
  }

  await loadData();
}
