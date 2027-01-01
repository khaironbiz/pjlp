<script>
  import {
    respondContactRequest,
    searchContactByEmail,
    sendContactRequest
  } from '../../services/chatService.js';

  let {
    currentUser = null,
    contacts = [],
    onOpenChat = () => {},
    onToast = () => {}
  } = $props();

  let emailQuery = $state('');
  let searching = $state(false);
  let searchResult = $state(null);
  let searchNotFound = $state(false);
  let sending = $state(false);
  let busyUid = $state('');

  let incoming = $derived(contacts.filter((c) => c.status === 'pending_received'));
  let sent = $derived(contacts.filter((c) => c.status === 'pending_sent'));
  let approved = $derived(contacts.filter((c) => c.status === 'approved'));

  async function handleSearch(e) {
    e?.preventDefault();
    const q = emailQuery.trim();
    if (!q) return;
    searching = true;
    searchResult = null;
    searchNotFound = false;
    try {
      const res = await searchContactByEmail(q);
      if (!res) {
        searchNotFound = true;
      } else {
        searchResult = res;
      }
    } catch (err) {
      onToast(err?.message || 'Gagal mencari email.', 'error');
    } finally {
      searching = false;
    }
  }

  async function handleSendRequest() {
    if (!searchResult) return;
    sending = true;
    try {
      await sendContactRequest(currentUser, searchResult);
      onToast('Permintaan kontak berhasil dikirim. Menunggu persetujuan.', 'success');
      searchResult = null;
      emailQuery = '';
    } catch (err) {
      onToast(err?.message || 'Gagal mengirim permintaan kontak.', 'error');
    } finally {
      sending = false;
    }
  }

  async function handleRespond(contact, action) {
    busyUid = contact.uid;
    try {
      const chatId = await respondContactRequest(currentUser, contact, action);
      if (action === 'approve') {
        onToast(`Kontak ${contact.name} disetujui.`, 'success');
        if (chatId) onOpenChat(chatId);
      } else {
        onToast(`Permintaan dari ${contact.name} ditolak.`, 'info');
      }
    } catch (err) {
      onToast(err?.message || 'Gagal memproses permintaan.', 'error');
    } finally {
      busyUid = '';
    }
  }
</script>

<div class="p-3 space-y-4 overflow-y-auto flex-1">
  <!-- Cari Kontak by Email -->
  <form onsubmit={handleSearch} class="space-y-2">
    <label for="chat-contact-email" class="block text-xs font-semibold text-slate-700">
      Cari Kontak Berdasarkan Email
    </label>
    <div class="flex gap-2">
      <input
        id="chat-contact-email"
        type="email"
        bind:value={emailQuery}
        placeholder="contoh@rspon.go.id"
        class="input-field flex-1"
      />
      <button
        type="submit"
        disabled={searching || !emailQuery.trim()}
        class="btn-primary px-4 py-2.5 sm:py-2 text-sm shrink-0 touch-manipulation disabled:opacity-50"
      >
        {searching ? 'Cari...' : 'Cari'}
      </button>
    </div>
  </form>

  {#if searchNotFound}
    <div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
      Email tersebut belum terdaftar di direktori chat. Pastikan pengguna sudah pernah membuka menu Chat minimal satu kali.
    </div>
  {/if}

  {#if searchResult}
    <div class="rounded-xl border border-teal-200 bg-teal-50/70 p-3 space-y-2">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="font-semibold text-sm text-slate-900 truncate">
            {searchResult.displayName || 'Pegawai'}
          </div>
          <div class="text-xs text-slate-600 truncate">{searchResult.email}</div>
          <div class="text-xs text-slate-600">
            HP: {searchResult.whatsapp || '-'}
          </div>
          <div class="text-[11px] text-slate-500 font-mono truncate">
            ID: {searchResult.uid}
          </div>
        </div>
      </div>
      {#if searchResult.uid === currentUser?.uid}
        <div class="text-xs text-slate-500 italic">Ini adalah akun Anda sendiri.</div>
      {:else}
        <button
          type="button"
          onclick={handleSendRequest}
          disabled={sending}
          class="w-full sm:w-auto btn-primary py-2.5 sm:py-1.5 px-4 text-xs font-semibold touch-manipulation disabled:opacity-50"
        >
          {sending ? 'Mengirim...' : 'Minta Persetujuan Kontak'}
        </button>
      {/if}
    </div>
  {/if}

  <!-- Permintaan Masuk -->
  {#if incoming.length > 0}
    <section class="space-y-2">
      <h3 class="text-xs font-bold uppercase tracking-wide text-amber-700">
        Permintaan Masuk ({incoming.length})
      </h3>
      <div class="space-y-2">
        {#each incoming as c (c.uid)}
          <div class="rounded-xl border border-amber-200 bg-white p-3 space-y-2">
            <div class="min-w-0">
              <div class="font-semibold text-sm text-slate-900 truncate">{c.name}</div>
              <div class="text-xs text-slate-600 truncate">{c.email}</div>
              <div class="text-xs text-slate-500">HP: {c.phone || '-'} • ID: {c.uid}</div>
            </div>
            <div class="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={busyUid === c.uid}
                onclick={() => handleRespond(c, 'approve')}
                class="w-full sm:flex-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold py-2.5 sm:py-1.5 touch-manipulation disabled:opacity-50"
              >
                Setujui
              </button>
              <button
                type="button"
                disabled={busyUid === c.uid}
                onclick={() => handleRespond(c, 'reject')}
                class="w-full sm:flex-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold py-2.5 sm:py-1.5 touch-manipulation disabled:opacity-50"
              >
                Tolak
              </button>
            </div>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  <!-- Kontak Disetujui -->
  <section class="space-y-2">
    <h3 class="text-xs font-bold uppercase tracking-wide text-slate-500">
      Kontak Saya ({approved.length})
    </h3>
    {#if approved.length === 0}
      <div class="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
        Belum ada kontak yang disetujui. Cari rekan lewat email di atas.
      </div>
    {:else}
      <div class="space-y-1.5">
        {#each approved as c (c.uid)}
          <div class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5">
            <div class="min-w-0">
              <div class="font-semibold text-sm text-slate-900 truncate">{c.name}</div>
              <div class="text-[11px] text-slate-500 truncate">
                {c.email}{c.phone ? ` • ${c.phone}` : ''}
              </div>
            </div>
            <button
              type="button"
              onclick={() => c.chatId && onOpenChat(c.chatId)}
              class="rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-semibold px-3 py-2 sm:py-1.5 shrink-0 touch-manipulation"
            >
              Chat
            </button>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Menunggu Persetujuan -->
  {#if sent.length > 0}
    <section class="space-y-2">
      <h3 class="text-xs font-bold uppercase tracking-wide text-slate-400">
        Menunggu Persetujuan ({sent.length})
      </h3>
      <div class="space-y-1.5">
        {#each sent as c (c.uid)}
          <div class="rounded-xl border border-slate-100 bg-slate-50 p-2.5">
            <div class="font-medium text-xs text-slate-800 truncate">{c.name}</div>
            <div class="text-[11px] text-slate-500 truncate">{c.email} • Pending</div>
          </div>
        {/each}
      </div>
    </section>
  {/if}
</div>
