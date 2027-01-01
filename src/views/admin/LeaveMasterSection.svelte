<script>
  import {
    DEFAULT_LEAVE_CONFIG,
    LEAVE_TYPE_ORDER,
    getLeaveBadgeClass,
    getLeaveConfig,
    saveLeaveConfig
  } from '../../services/leaveService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let loading = $state(true);
  let saving = $state(false);
  let config = $state(structuredClone(DEFAULT_LEAVE_CONFIG));

  async function loadConfig() {
    loading = true;
    try {
      const cfg = await getLeaveConfig();
      config = structuredClone(cfg);
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal memuat Master Cuti.', 'error');
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    loadConfig();
  });

  async function handleSave(e) {
    e.preventDefault();
    saving = true;
    try {
      const saved = await saveLeaveConfig($state.snapshot(config), currentUser);
      config = structuredClone(saved);
      callbacks.onToast?.('Master Cuti berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast?.(err?.message || 'Gagal menyimpan Master Cuti.', 'error');
    } finally {
      saving = false;
    }
  }

  function handleResetDefault() {
    config = structuredClone(DEFAULT_LEAVE_CONFIG);
    callbacks.onToast?.('Form dikembalikan ke batas default. Klik Simpan untuk menerapkan.', 'info');
  }

  function openHolidaysTab() {
    if (!appState.adminSubTabs) appState.adminSubTabs = {};
    appState.adminSubTabs.admin_data = 'holidays';
    appState.adminSubTab = 'holidays';
  }
</script>

<div class="space-y-4">
  <div class="card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
    <div>
      <h2 class="text-base font-bold text-slate-900">Master Jenis & Batas Maksimal Cuti</h2>
      <p class="text-xs text-slate-600 mt-0.5">
        Atur batasan maksimal cuti sesuai ketentuan terbaru. Pegawai <strong>Shift</strong> dihitung hari kalender, sedangkan pegawai <strong>Non-Shift</strong> mengecualikan Sabtu, Minggu, dan tanggal merah.
      </p>
    </div>
    <button
      type="button"
      onclick={openHolidaysTab}
      class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs whitespace-nowrap shrink-0"
    >
      Kelola Tanggal Merah →
    </button>
  </div>

  {#if loading}
    <div class="card p-6 text-center text-sm text-slate-500">Memuat Master Cuti...</div>
  {:else}
    <form onsubmit={handleSave} class="space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        {#each LEAVE_TYPE_ORDER as code (code)}
          <div class="card p-4 space-y-3 border border-slate-200">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold shrink-0 {getLeaveBadgeClass(code)}">
                  {config[code].shortLabel}
                </span>
                <div class="font-semibold text-sm text-slate-900 truncate">{config[code].label}</div>
              </div>
              <label class="flex items-center gap-1.5 text-xs font-medium text-slate-700 shrink-0 touch-manipulation">
                <input
                  type="checkbox"
                  class="rounded text-teal-600 w-4 h-4"
                  bind:checked={config[code].active}
                />
                <span>Aktif</span>
              </label>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label class="block text-[11px] font-medium text-slate-600 mb-1" for="leave-label-{code}">
                  Nama Cuti
                </label>
                <input
                  id="leave-label-{code}"
                  type="text"
                  class="input-field"
                  bind:value={config[code].label}
                />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-slate-600 mb-1" for="leave-short-{code}">
                  Kode Badge Roster
                </label>
                <input
                  id="leave-short-{code}"
                  type="text"
                  maxlength="5"
                  class="input-field uppercase"
                  bind:value={config[code].shortLabel}
                />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <div>
                <label class="block text-[11px] font-medium text-slate-600 mb-1" for="leave-max-{code}">
                  Batas Maksimal
                </label>
                <input
                  id="leave-max-{code}"
                  type="number"
                  min="1"
                  max="365"
                  inputmode="numeric"
                  class="input-field"
                  bind:value={config[code].maxValue}
                />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-slate-600 mb-1" for="leave-unit-{code}">
                  Satuan
                </label>
                <select
                  id="leave-unit-{code}"
                  class="input-field"
                  bind:value={config[code].unit}
                >
                  <option value="day">Hari</option>
                  <option value="month">Bulan Kalender</option>
                </select>
              </div>
            </div>

            {#if code === 'sick'}
              <div class="rounded-lg border border-rose-200 bg-rose-50/50 p-3 space-y-2">
                <label class="flex items-center gap-2 text-xs font-semibold text-rose-800 touch-manipulation">
                  <input
                    type="checkbox"
                    class="rounded text-rose-600 w-4 h-4"
                    bind:checked={config[code].hospitalizedEnabled}
                  />
                  <span>Izinkan Cuti Sakit Dirawat Inap (wajib bukti dirawat)</span>
                </label>
                {#if config[code].hospitalizedEnabled}
                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-[11px] font-medium text-rose-800 mb-1" for="leave-hosp-max">
                        Maks. Rawat Inap
                      </label>
                      <input
                        id="leave-hosp-max"
                        type="number"
                        min="1"
                        max="12"
                        inputmode="numeric"
                        class="input-field"
                        bind:value={config[code].hospitalizedMaxValue}
                      />
                    </div>
                    <div>
                      <label class="block text-[11px] font-medium text-rose-800 mb-1" for="leave-hosp-unit">
                        Satuan
                      </label>
                      <select
                        id="leave-hosp-unit"
                        class="input-field"
                        bind:value={config[code].hospitalizedUnit}
                      >
                        <option value="month">Bulan Kalender</option>
                        <option value="day">Hari</option>
                      </select>
                    </div>
                  </div>
                {/if}
              </div>
            {/if}

            <div class="flex flex-wrap items-center gap-4 pt-1">
              <label class="flex items-center gap-1.5 text-xs text-slate-700 touch-manipulation">
                <input
                  type="checkbox"
                  class="rounded text-teal-600 w-4 h-4"
                  bind:checked={config[code].isAnnualQuota}
                />
                <span>Kuota Tahunan</span>
              </label>
              <label class="flex items-center gap-1.5 text-xs text-slate-700 touch-manipulation">
                <input
                  type="checkbox"
                  class="rounded text-teal-600 w-4 h-4"
                  bind:checked={config[code].requiresProof}
                />
                <span>Wajib Lampiran Bukti</span>
              </label>
            </div>

            <div>
              <label class="block text-[11px] font-medium text-slate-600 mb-1" for="leave-desc-{code}">
                Keterangan / Ketentuan
              </label>
              <textarea
                id="leave-desc-{code}"
                rows="2"
                class="input-field"
                bind:value={config[code].description}
              ></textarea>
            </div>
          </div>
        {/each}
      </div>

      <div class="card p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <button
          type="button"
          onclick={handleResetDefault}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2"
        >
          Reset ke Default
        </button>
        <button
          type="submit"
          disabled={saving}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2"
        >
          {saving ? 'Menyimpan...' : 'Simpan Master Cuti'}
        </button>
      </div>
    </form>
  {/if}
</div>
