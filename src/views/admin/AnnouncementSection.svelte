<script>
  import { onMount } from 'svelte';
  import { getAnnouncement, recordAuditLog, saveAnnouncement } from '../../services/adminService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let loading = $state(true);
  let saving = $state(false);
  let active = $state(false);
  let level = $state('info');
  let message = $state('');

  async function handleSave(e) {
    e.preventDefault();
    saving = true;
    try {
      const saved = await saveAnnouncement({ active, level, message }, currentUser);
      await recordAuditLog(
        {
          action: 'UPDATE_ANNOUNCEMENT',
          target: 'announcement',
          detail: saved.active ? saved.message : 'Dinonaktifkan'
        },
        currentUser
      );
      callbacks.onAnnouncementUpdated?.(saved);
      callbacks.onToast('Pengumuman sistem berhasil diperbarui.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan pengumuman.', 'error');
    } finally {
      saving = false;
    }
  }

  onMount(async () => {
    try {
      const ann = await getAnnouncement();
      active = Boolean(ann?.active);
      level = ann?.level || 'info';
      message = ann?.message || '';
    } finally {
      loading = false;
    }
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat pengaturan pengumuman...</div>
{:else}
  <div class="card p-4 space-y-3 max-w-2xl">
    <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">
      Banner Pengumuman Sistem (Broadcast)
    </h3>
    <p class="text-xs text-slate-500">
      Pesan ini akan tampil di bagian atas aplikasi seluruh user yang login.
    </p>
    <form onsubmit={handleSave} class="space-y-3">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
        <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer py-1 touch-manipulation">
          <input type="checkbox" class="w-5 h-5 sm:w-4 sm:h-4 rounded text-teal-600" bind:checked={active} />
          <span>Tampilkan Banner Pengumuman</span>
        </label>
        <div>
          <select class="input-field" bind:value={level}>
            <option value="info">Info (Teal / Biru)</option>
            <option value="warning">Peringatan (Kuning)</option>
            <option value="danger">Penting / Mendesak (Merah)</option>
          </select>
        </div>
      </div>
      <div>
        <textarea
          rows="3"
          class="input-field"
          placeholder="Contoh: Batas akhir verifikasi laporan bulanan tgl 2 pukul 12.00 WIB."
          bind:value={message}
        ></textarea>
      </div>
      <button
        type="submit"
        disabled={saving}
        class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm"
      >
        {saving ? 'Menyimpan...' : 'Simpan Pengumuman'}
      </button>
    </form>
  </div>
{/if}
