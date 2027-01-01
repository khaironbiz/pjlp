<script>
  import { createGroupChat } from '../../services/chatService.js';

  let {
    open = false,
    currentUser = null,
    approvedContacts = [],
    onClose = () => {},
    onCreated = () => {},
    onToast = () => {}
  } = $props();

  let title = $state('');
  let selectedUids = $state([]);
  let saving = $state(false);

  function toggleUid(uid) {
    if (selectedUids.includes(uid)) {
      selectedUids = selectedUids.filter((id) => id !== uid);
    } else {
      selectedUids = [...selectedUids, uid];
    }
  }

  async function handleSubmit(e) {
    e?.preventDefault();
    if (!title.trim()) {
      onToast('Nama grup wajib diisi.', 'error');
      return;
    }
    saving = true;
    try {
      const memberUsers = approvedContacts
        .filter((c) => selectedUids.includes(c.uid))
        .map((c) => ({ uid: c.uid, displayName: c.name }));
      const chatId = await createGroupChat(currentUser, {
        title: title.trim(),
        memberUsers
      });
      title = '';
      selectedUids = [];
      onToast('Grup berhasil dibuat.', 'success');
      onCreated(chatId);
      onClose();
    } catch (err) {
      onToast(err?.message || 'Gagal membuat grup.', 'error');
    } finally {
      saving = false;
    }
  }
</script>

{#if open}
  <div class="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
    <form
      onsubmit={handleSubmit}
      class="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
    >
      <div class="flex items-center justify-between px-4 py-3 border-b border-slate-200">
        <h2 class="text-sm font-bold text-slate-900">Buat Grup Baru</h2>
        <button
          type="button"
          onclick={onClose}
          class="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 text-sm touch-manipulation"
        >
          Tutup
        </button>
      </div>

      <div class="p-4 space-y-4 overflow-y-auto flex-1">
        <div class="space-y-1.5">
          <label for="group-title-input" class="block text-xs font-semibold text-slate-700">
            Nama Grup
          </label>
          <input
            id="group-title-input"
            type="text"
            bind:value={title}
            placeholder="Misal: Koordinasi Shift Pagi"
            class="input-field w-full"
          />
        </div>

        <div class="space-y-2">
          <div class="text-xs font-semibold text-slate-700">
            Pilih Anggota dari Kontak ({selectedUids.length} dipilih)
          </div>
          {#if approvedContacts.length === 0}
            <div class="text-xs text-slate-500 bg-slate-50 rounded-lg p-3 border border-slate-200">
              Belum ada kontak yang disetujui. Anda tetap bisa membuat grup sekarang dan menambah anggota nanti.
            </div>
          {:else}
            <div class="space-y-1.5 max-h-56 overflow-y-auto">
              {#each approvedContacts as c (c.uid)}
                <label
                  class="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 cursor-pointer hover:bg-slate-50 touch-manipulation"
                >
                  <input
                    type="checkbox"
                    checked={selectedUids.includes(c.uid)}
                    onchange={() => toggleUid(c.uid)}
                    class="w-5 h-5 accent-teal-700 rounded shrink-0"
                  />
                  <div class="min-w-0">
                    <div class="text-sm font-medium text-slate-900 truncate">{c.name}</div>
                    <div class="text-[11px] text-slate-500 truncate">{c.email}</div>
                  </div>
                </label>
              {/each}
            </div>
          {/if}
        </div>
      </div>

      <div class="p-4 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          onclick={onClose}
          class="w-full sm:w-auto rounded-lg border border-slate-300 px-4 py-2.5 sm:py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 touch-manipulation"
        >
          Batal
        </button>
        <button
          type="submit"
          disabled={saving}
          class="w-full sm:flex-1 btn-primary py-2.5 sm:py-2 text-sm font-semibold touch-manipulation disabled:opacity-50"
        >
          {saving ? 'Menyimpan...' : 'Buat Grup'}
        </button>
      </div>
    </form>
  </div>
{/if}
