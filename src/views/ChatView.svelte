<script>
  import { formatChatTime } from '../services/chatHelpers.js';
  import {
    checkChatReady,
    registerSelfInEmailLookup,
    startOwnPresence,
    subscribeContacts,
    subscribeUserChats,
    syncRoomChatsForUser
  } from '../services/chatService.js';
  import ChatContactsPanel from './chat/ChatContactsPanel.svelte';
  import ChatCreateGroupModal from './chat/ChatCreateGroupModal.svelte';
  import ChatThreadPanel from './chat/ChatThreadPanel.svelte';

  let { state: appState, callbacks } = $props();

  let subTab = $state('all'); // 'all' | 'rooms' | 'contacts'
  let chats = $state([]);
  let contacts = $state([]);
  let selectedChatId = $state('');
  let showCreateGroup = $state(false);
  let rtdbReady = $derived(checkChatReady());

  let approvedContacts = $derived(contacts.filter((c) => c.status === 'approved'));
  let pendingIncomingCount = $derived(
    contacts.filter((c) => c.status === 'pending_received').length
  );

  let visibleChats = $derived.by(() => {
    if (subTab === 'rooms') return chats.filter((c) => c.type === 'room');
    return chats;
  });

  let selectedChat = $derived(
    chats.find((c) => c.chatId === selectedChatId) || null
  );

  $effect(() => {
    const user = appState.currentUser;
    if (!rtdbReady || !user?.uid) return;

    registerSelfInEmailLookup(user);
    syncRoomChatsForUser(user, appState.units || [], appState.users || []).catch((err) => {
      console.warn('Gagal sinkron chat ruangan:', err);
    });

    const unsubPresence = startOwnPresence(user.uid);
    const unsubChats = subscribeUserChats(user.uid, (list) => {
      chats = list;
    });
    const unsubContacts = subscribeContacts(user.uid, (list) => {
      contacts = list;
    });

    return () => {
      unsubPresence?.();
      unsubChats?.();
      unsubContacts?.();
    };
  });

  function openChat(chatId) {
    selectedChatId = chatId;
    if (subTab === 'contacts') subTab = 'all';
  }

  function handleLeftGroup(chatId) {
    if (selectedChatId === chatId) selectedChatId = '';
  }
</script>

<section class="space-y-3">
  {#if !rtdbReady}
    <div class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 space-y-1">
      <div class="font-bold">Realtime Database belum dikonfigurasi</div>
      <p class="text-xs text-amber-800">
        Tambahkan <code class="font-mono bg-amber-100 px-1 rounded">VITE_FIREBASE_DATABASE_URL</code> di file
        <code class="font-mono bg-amber-100 px-1 rounded">.env.development</code> /
        <code class="font-mono bg-amber-100 px-1 rounded">.env.production</code> sesuai URL Realtime Database di Firebase Console, lalu jalankan ulang build/dev server.
      </p>
    </div>
  {:else}
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col md:flex-row md:h-[calc(100vh-12rem)] min-h-[68vh]">
      <!-- Panel Kiri: Sub-menu + Daftar Chat / Kontak -->
      <aside
        class="w-full md:w-80 lg:w-96 border-r border-slate-200 flex flex-col {selectedChat
          ? 'hidden md:flex'
          : 'flex'}"
      >
        <div class="p-3 border-b border-slate-200 space-y-2.5 shrink-0">
          <div class="flex items-center justify-between gap-2">
            <h1 class="text-base font-bold text-slate-900">Chat</h1>
            <button
              type="button"
              onclick={() => (showCreateGroup = true)}
              class="rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold px-3 py-2 sm:py-1.5 touch-manipulation"
            >
              + Grup
            </button>
          </div>

          <div class="flex gap-1 overflow-x-auto flex-nowrap">
            <button
              type="button"
              onclick={() => (subTab = 'all')}
              class="whitespace-nowrap shrink-0 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold touch-manipulation {subTab === 'all'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
            >
              Semua ({chats.length})
            </button>
            <button
              type="button"
              onclick={() => (subTab = 'rooms')}
              class="whitespace-nowrap shrink-0 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold touch-manipulation {subTab === 'rooms'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
            >
              Chat Ruangan
            </button>
            <button
              type="button"
              onclick={() => (subTab = 'contacts')}
              class="whitespace-nowrap shrink-0 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold touch-manipulation {subTab === 'contacts'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
            >
              Kontak
              {#if pendingIncomingCount > 0}
                <span class="ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 min-w-[16px]">
                  {pendingIncomingCount}
                </span>
              {/if}
            </button>
          </div>
        </div>

        {#if subTab === 'contacts'}
          <ChatContactsPanel
            currentUser={appState.currentUser}
            {contacts}
            onOpenChat={openChat}
            onToast={(msg, type) => callbacks?.onToast?.(msg, type)}
          />
        {:else}
          <div class="flex-1 overflow-y-auto divide-y divide-slate-100">
            {#if visibleChats.length === 0}
              <div class="p-6 text-center text-xs text-slate-500 space-y-1">
                {#if subTab === 'rooms'}
                  <p>Belum ada Chat Ruangan. Pastikan akun Anda memiliki penempatan ruangan (<code class="font-mono">units</code>).</p>
                {:else}
                  <p>Belum ada percakapan. Cari kontak di tab <strong>Kontak</strong> atau buat <strong>+ Grup</strong>.</p>
                {/if}
              </div>
            {:else}
              {#each visibleChats as c (c.chatId)}
                <button
                  type="button"
                  onclick={() => (selectedChatId = c.chatId)}
                  class="w-full text-left px-3 py-3 hover:bg-slate-50 transition-colors flex items-start justify-between gap-2 touch-manipulation {selectedChatId === c.chatId
                    ? 'bg-teal-50'
                    : 'bg-white'}"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="font-semibold text-sm text-slate-900 truncate">
                        {c.title || 'Percakapan'}
                      </span>
                      {#if c.type === 'room'}
                        <span class="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-teal-100 text-teal-800 shrink-0">
                          Ruangan
                        </span>
                      {:else if c.type === 'group'}
                        <span class="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 shrink-0">
                          Grup
                        </span>
                      {/if}
                    </div>
                    <div class="text-xs text-slate-500 truncate mt-0.5">
                      {c.lastMessageText || 'Belum ada pesan'}
                    </div>
                  </div>
                  <div class="flex flex-col items-end gap-1 shrink-0">
                    <span class="text-[10px] text-slate-400">
                      {formatChatTime(c.lastMessageAt)}
                    </span>
                    {#if Number(c.unreadCount || 0) > 0}
                      <span class="inline-flex items-center justify-center rounded-full bg-teal-700 text-white text-[10px] font-bold px-1.5 min-w-[18px] h-[18px]">
                        {c.unreadCount}
                      </span>
                    {/if}
                  </div>
                </button>
              {/each}
            {/if}
          </div>
        {/if}
      </aside>

      <!-- Panel Kanan: Ruang Percakapan -->
      <div class="flex-1 flex flex-col min-w-0 {!selectedChat ? 'hidden md:flex' : 'flex'}">
        {#if selectedChat}
          <ChatThreadPanel
            chat={selectedChat}
            currentUser={appState.currentUser}
            onBack={() => (selectedChatId = '')}
            onToast={(msg, type) => callbacks?.onToast?.(msg, type)}
            onLeftGroup={handleLeftGroup}
          />
        {:else}
          <div class="flex-1 flex items-center justify-center p-6 text-center text-sm text-slate-400">
            Pilih percakapan, buka <strong>Chat Ruangan</strong>, atau cari kontak untuk memulai chat.
          </div>
        {/if}
      </div>
    </div>
  {/if}
</section>

<ChatCreateGroupModal
  open={showCreateGroup}
  currentUser={appState.currentUser}
  {approvedContacts}
  onClose={() => (showCreateGroup = false)}
  onCreated={openChat}
  onToast={(msg, type) => callbacks?.onToast?.(msg, type)}
/>
