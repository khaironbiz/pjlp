<script>
  import { uploadChatAttachment } from '../../services/chatAttachmentService.js';
  import {
    CHAT_ACCEPT_ATTR,
    formatChatTime,
    formatFileSize,
    formatLastSeen,
    getFileCategoryLabel,
    validateChatFile
  } from '../../services/chatHelpers.js';
  import {
    deleteMessage,
    editMessage,
    leaveGroupChat,
    markChatAsRead,
    reserveMessageId,
    sendMessage,
    setTyping,
    subscribeChatMembers,
    subscribeMessages,
    subscribePresence,
    subscribeTyping
  } from '../../services/chatService.js';

  let {
    chat = null,
    currentUser = null,
    onBack = () => {},
    onToast = () => {},
    onLeftGroup = () => {}
  } = $props();

  let messages = $state([]);
  let members = $state([]);
  let peerPresence = $state(null);
  let typingUids = $state([]);
  let messageLimit = $state(40);
  let composerText = $state('');
  let replyTarget = $state(null);
  let editTarget = $state(null);
  let sending = $state(false);
  let uploadProgress = $state(0);
  let uploadingFile = $state(false);
  let previewImageUrl = $state('');
  let showMembersPanel = $state(false);

  let fileInputEl = $state(null);
  let scrollEl = $state(null);
  let typingTimer = null;

  let memberMap = $derived(
    new Map(members.map((m) => [m.uid, m.displayName || 'Pegawai']))
  );

  let typingLabel = $derived.by(() => {
    if (typingUids.length === 0) return '';
    const first = memberMap.get(typingUids[0]) || 'Seseorang';
    if (typingUids.length === 1) return `${first} sedang mengetik...`;
    return `${first} & ${typingUids.length - 1} lainnya sedang mengetik...`;
  });

  let headerSubtitle = $derived.by(() => {
    if (typingLabel) return typingLabel;
    if (chat?.type === 'private') return formatLastSeen(peerPresence);
    if (chat?.type === 'room') return `${members.length} anggota ruangan (otomatis)`;
    return `${members.length} anggota grup`;
  });

  $effect(() => {
    const cid = chat?.chatId;
    const uid = currentUser?.uid;
    const lim = messageLimit;
    if (!cid || !uid) return;

    const unsubMsgs = subscribeMessages(cid, lim, (list) => {
      messages = list;
      markChatAsRead(uid, cid);
      queueMicrotask(() => {
        if (scrollEl) {
          scrollEl.scrollTop = scrollEl.scrollHeight;
        }
      });
    });
    const unsubMembers = subscribeChatMembers(cid, (list) => {
      members = list;
    });
    const unsubTyping = subscribeTyping(cid, uid, (uids) => {
      typingUids = uids;
    });

    let unsubPresence = () => {};
    if (chat?.type === 'private' && chat?.peerUid) {
      unsubPresence = subscribePresence(chat.peerUid, (p) => {
        peerPresence = p;
      });
    } else {
      peerPresence = null;
    }

    return () => {
      unsubMsgs?.();
      unsubMembers?.();
      unsubTyping?.();
      unsubPresence?.();
      setTyping(cid, uid, false);
    };
  });

  function handleComposerInput() {
    if (!chat?.chatId || !currentUser?.uid) return;
    setTyping(chat.chatId, currentUser.uid, Boolean(composerText.trim()));
    if (typingTimer) clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      setTyping(chat.chatId, currentUser.uid, false);
    }, 2500);
  }

  async function handleSendText(e) {
    e?.preventDefault();
    const txt = composerText.trim();
    if (!txt || !chat?.chatId) return;
    sending = true;
    try {
      if (editTarget) {
        await editMessage(chat.chatId, editTarget.messageId, txt, currentUser.uid);
        editTarget = null;
        composerText = '';
        onToast('Pesan diperbarui.', 'success');
      } else {
        await sendMessage(chat.chatId, currentUser, {
          type: 'text',
          text: txt,
          replyTo: replyTarget,
          chatMeta: chat,
          members
        });
        composerText = '';
        replyTarget = null;
      }
      setTyping(chat.chatId, currentUser.uid, false);
    } catch (err) {
      onToast(err?.message || 'Gagal mengirim pesan.', 'error');
    } finally {
      sending = false;
    }
  }

  async function handleFileSelected(event) {
    const file = event.currentTarget?.files?.[0];
    if (event.currentTarget) event.currentTarget.value = '';
    if (!file || !chat?.chatId) return;

    const check = validateChatFile(file);
    if (!check.ok) {
      onToast(check.error, 'error');
      return;
    }

    uploadingFile = true;
    uploadProgress = 0;
    try {
      const msgId = reserveMessageId(chat.chatId);
      const attachment = await uploadChatAttachment({
        chatId: chat.chatId,
        messageId: msgId,
        file,
        uploadedByUid: currentUser.uid,
        onProgress: (pct) => {
          uploadProgress = pct;
        }
      });
      await sendMessage(chat.chatId, currentUser, {
        messageId: msgId,
        type: check.category === 'image' ? 'image' : 'file',
        text: composerText.trim(),
        attachment,
        replyTo: replyTarget,
        chatMeta: chat,
        members
      });
      composerText = '';
      replyTarget = null;
    } catch (err) {
      onToast(err?.message || 'Gagal mengunggah file.', 'error');
    } finally {
      uploadingFile = false;
      uploadProgress = 0;
    }
  }

  function startEdit(msg) {
    replyTarget = null;
    editTarget = msg;
    composerText = msg.text || '';
  }

  function startReply(msg) {
    editTarget = null;
    replyTarget = msg;
  }

  async function handleDelete(msg) {
    try {
      await deleteMessage(chat.chatId, msg.messageId);
      onToast('Pesan dihapus.', 'info');
    } catch (err) {
      onToast(err?.message || 'Gagal menghapus pesan.', 'error');
    }
  }

  async function handleLeaveGroup() {
    if (chat?.type !== 'group') return;
    try {
      await leaveGroupChat(chat.chatId, currentUser.uid);
      onToast('Anda keluar dari grup.', 'info');
      onLeftGroup(chat.chatId);
    } catch (err) {
      onToast(err?.message || 'Gagal keluar grup.', 'error');
    }
  }
</script>

<div class="flex flex-col h-full min-h-[60vh] bg-slate-50">
  <!-- Header Ruang Chat -->
  <div class="bg-white border-b border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2 shrink-0">
    <div class="flex items-center gap-2 min-w-0">
      <button
        type="button"
        onclick={onBack}
        class="md:hidden rounded-lg px-2.5 py-2 text-slate-700 hover:bg-slate-100 text-sm font-semibold shrink-0 touch-manipulation"
        aria-label="Kembali ke daftar chat"
      >
        ←
      </button>
      <div class="min-w-0">
        <div class="font-bold text-sm text-slate-900 truncate flex items-center gap-1.5">
          <span>{chat?.title || 'Percakapan'}</span>
          {#if chat?.type === 'room'}
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 shrink-0">
              Ruangan
            </span>
          {:else if chat?.type === 'group'}
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 shrink-0">
              Grup
            </span>
          {/if}
        </div>
        <div class="text-[11px] truncate {typingLabel ? 'text-teal-700 font-medium' : 'text-slate-500'}">
          {headerSubtitle}
        </div>
      </div>
    </div>

    <div class="flex items-center gap-1.5 shrink-0">
      {#if chat?.type !== 'private'}
        <button
          type="button"
          onclick={() => (showMembersPanel = !showMembersPanel)}
          class="rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 touch-manipulation"
        >
          Anggota ({members.length})
        </button>
      {/if}
      {#if chat?.type === 'group'}
        <button
          type="button"
          onclick={handleLeaveGroup}
          class="rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 px-2.5 py-1.5 text-xs font-medium text-rose-700 touch-manipulation"
        >
          Keluar
        </button>
      {/if}
    </div>
  </div>

  {#if showMembersPanel && chat?.type !== 'private'}
    <div class="bg-white border-b border-slate-200 px-3 py-2 max-h-36 overflow-y-auto shrink-0">
      <div class="text-[11px] font-semibold text-slate-500 mb-1">Daftar Anggota:</div>
      <div class="flex flex-wrap gap-1.5">
        {#each members as m (m.uid)}
          <span class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-700">
            {m.displayName || m.uid}
          </span>
        {/each}
      </div>
    </div>
  {/if}

  <!-- Daftar Pesan -->
  <div bind:this={scrollEl} class="flex-1 overflow-y-auto p-3 space-y-2.5">
    {#if messages.length >= messageLimit}
      <div class="text-center">
        <button
          type="button"
          onclick={() => (messageLimit += 40)}
          class="text-xs font-semibold text-teal-700 hover:underline py-1 px-3 touch-manipulation"
        >
          Muat pesan lebih lama
        </button>
      </div>
    {/if}

    {#if messages.length === 0}
      <div class="py-12 text-center text-xs text-slate-400">
        Belum ada pesan. Mulai percakapan sekarang.
      </div>
    {/if}

    {#each messages as msg (msg.messageId)}
      <div class="flex flex-col {msg.senderUid === currentUser?.uid ? 'items-end' : 'items-start'}">
        <div
          class="max-w-[85%] sm:max-w-[70%] rounded-2xl px-3 py-2 shadow-sm text-sm {msg.senderUid === currentUser?.uid
            ? 'bg-teal-700 text-white rounded-br-sm'
            : 'bg-white text-slate-900 border border-slate-200 rounded-bl-sm'}"
        >
          {#if chat?.type !== 'private' && msg.senderUid !== currentUser?.uid}
            <div class="text-[11px] font-bold text-teal-700 mb-0.5">
              {msg.senderName || 'Pegawai'}
            </div>
          {/if}

          {#if msg.replyTo && !msg.deleted}
            <div
              class="mb-1.5 rounded-lg px-2 py-1 text-[11px] border-l-2 {msg.senderUid === currentUser?.uid
                ? 'bg-teal-800/70 border-teal-200 text-teal-50'
                : 'bg-slate-100 border-teal-600 text-slate-600'}"
            >
              <div class="font-semibold">{msg.replyTo.senderName}</div>
              <div class="truncate">{msg.replyTo.text}</div>
            </div>
          {/if}

          {#if msg.deleted}
            <div class="italic text-xs opacity-75">Pesan telah dihapus</div>
          {:else}
            {#if msg.attachment && msg.attachment.category === 'image'}
              <button
                type="button"
                onclick={() => (previewImageUrl = msg.attachment.url)}
                class="block mb-1.5 overflow-hidden rounded-xl border border-black/10"
              >
                <img
                  src={msg.attachment.url}
                  alt={msg.attachment.fileName || 'Foto'}
                  class="max-h-64 w-auto object-contain bg-black/5"
                  loading="lazy"
                />
              </button>
            {:else if msg.attachment}
              <a
                href={msg.attachment.url}
                target="_blank"
                rel="noopener noreferrer"
                class="flex items-center gap-2.5 mb-1.5 rounded-xl p-2.5 border {msg.senderUid === currentUser?.uid
                  ? 'bg-teal-800/60 border-teal-500/40 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-900'}"
              >
                <span class="rounded-lg bg-white/90 text-teal-800 text-[10px] font-bold px-2 py-1 shrink-0 uppercase">
                  {getFileCategoryLabel(msg.attachment.category)}
                </span>
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-semibold truncate">{msg.attachment.fileName}</div>
                  <div class="text-[10px] opacity-80">{formatFileSize(msg.attachment.size)}</div>
                </div>
              </a>
            {/if}

            {#if msg.text}
              <div class="whitespace-pre-wrap break-words leading-relaxed">{msg.text}</div>
            {/if}
          {/if}

          <div class="flex items-center justify-end gap-2 mt-1 text-[10px] opacity-75">
            {#if msg.editedAt && !msg.deleted}
              <span>diedit</span>
            {/if}
            <span>{formatChatTime(msg.createdAt)}</span>
          </div>
        </div>

        {#if !msg.deleted}
          <div class="flex items-center gap-2 px-1 mt-0.5 text-[11px] text-slate-400">
            <button
              type="button"
              onclick={() => startReply(msg)}
              class="hover:text-teal-700 touch-manipulation"
            >
              Balas
            </button>
            {#if msg.senderUid === currentUser?.uid && msg.type === 'text'}
              <button
                type="button"
                onclick={() => startEdit(msg)}
                class="hover:text-teal-700 touch-manipulation"
              >
                Edit
              </button>
            {/if}
            {#if msg.senderUid === currentUser?.uid}
              <button
                type="button"
                onclick={() => handleDelete(msg)}
                class="hover:text-rose-600 touch-manipulation"
              >
                Hapus
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </div>

  <!-- Bar Reply / Edit -->
  {#if replyTarget || editTarget}
    <div class="bg-teal-50 border-t border-teal-200 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
      <div class="min-w-0 text-xs">
        <div class="font-semibold text-teal-800">
          {editTarget ? 'Edit pesan' : `Membalas ${replyTarget?.senderName || 'Pegawai'}`}
        </div>
        <div class="text-slate-600 truncate">
          {editTarget ? editTarget.text : replyTarget?.text || replyTarget?.attachment?.fileName}
        </div>
      </div>
      <button
        type="button"
        onclick={() => {
          replyTarget = null;
          editTarget = null;
          composerText = '';
        }}
        class="text-xs font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 touch-manipulation"
      >
        Batal
      </button>
    </div>
  {/if}

  {#if uploadingFile}
    <div class="bg-white border-t border-slate-200 px-3 py-1.5 text-xs text-teal-700 shrink-0">
      Mengunggah lampiran... {uploadProgress}%
      <div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
        <div class="h-full bg-teal-600 transition-all" style="width: {uploadProgress}%"></div>
      </div>
    </div>
  {/if}

  <!-- Composer Pesan -->
  <form onsubmit={handleSendText} class="bg-white border-t border-slate-200 p-2.5 flex items-end gap-2 shrink-0">
    <input
      bind:this={fileInputEl}
      type="file"
      accept={CHAT_ACCEPT_ATTR}
      onchange={handleFileSelected}
      class="hidden"
    />
    <button
      type="button"
      disabled={uploadingFile}
      onclick={() => fileInputEl?.click()}
      title="Lampirkan foto / PDF / Word / Excel / PPT (maks. 30 MB)"
      class="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 px-3 py-2.5 text-sm font-semibold shrink-0 touch-manipulation disabled:opacity-50"
    >
      📎
    </button>
    <textarea
      rows="1"
      bind:value={composerText}
      oninput={handleComposerInput}
      placeholder="Tulis pesan..."
      class="input-field flex-1 resize-none max-h-28 py-2.5 text-base sm:text-sm"
    ></textarea>
    <button
      type="submit"
      disabled={sending || uploadingFile || !composerText.trim()}
      class="rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2.5 text-sm font-semibold shrink-0 touch-manipulation disabled:opacity-50"
    >
      {editTarget ? 'Simpan' : 'Kirim'}
    </button>
  </form>
</div>

{#if previewImageUrl}
  <div
    class="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
    role="dialog"
    aria-modal="true"
  >
    <button
      type="button"
      onclick={() => (previewImageUrl = '')}
      class="absolute top-4 right-4 rounded-full bg-white/20 hover:bg-white/30 text-white px-3 py-1.5 text-sm font-semibold"
    >
      Tutup
    </button>
    <img src={previewImageUrl} alt="Preview Lampiran" class="max-h-[90vh] max-w-full rounded-lg" />
  </div>
{/if}
