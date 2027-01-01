import {
  get,
  increment,
  limitToLast,
  onDisconnect,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  remove,
  set,
  update
} from 'firebase/database';
import { isRtdbConfigured, rtdb } from '../firebase.js';
import {
  emailToLookupKey,
  makeDirectChatId,
  makeRoomChatId,
  normalizeEmail
} from './chatHelpers.js';

export function checkChatReady() {
  return Boolean(isRtdbConfigured && rtdb);
}

function assertRtdb() {
  if (!isRtdbConfigured || !rtdb) {
    throw new Error(
      'Realtime Database belum terkonfigurasi. Isi VITE_FIREBASE_DATABASE_URL di file environment (.env.development / .env.production).'
    );
  }
}

/**
 * Daftarkan data ringkas user sendiri ke `chat_email_lookup/{emailKey}`
 * agar user lain dapat mencari kontak tepat berdasarkan email tanpa membuka `/users`.
 */
export async function registerSelfInEmailLookup(user) {
  if (!checkChatReady() || !user?.uid) return;
  const email = normalizeEmail(user.email);
  const key = emailToLookupKey(email);
  if (!key) return;
  try {
    await set(ref(rtdb, `chat_email_lookup/${key}`), {
      uid: user.uid,
      displayName: String(user.displayName || user.username || 'Pegawai').trim(),
      email,
      whatsapp: String(user.whatsapp || user.phone || '').trim(),
      role: String(user.role || '').trim(),
      updatedAt: Date.now()
    });
  } catch (err) {
    console.warn('Gagal sinkron chat_email_lookup:', err);
  }
}

/**
 * Cari kontak tepat berdasarkan email.
 */
export async function searchContactByEmail(email) {
  assertRtdb();
  const key = emailToLookupKey(email);
  if (!key) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  const snap = await get(ref(rtdb, `chat_email_lookup/${key}`));
  if (!snap.exists()) return null;
  return snap.val();
}

/**
 * Kirim permintaan kontak ke user tujuan (butuh persetujuan sebelum chat pribadi dimulai).
 */
export async function sendContactRequest(currentUser, target) {
  assertRtdb();
  if (!currentUser?.uid || !target?.uid) {
    throw new Error('Data pengguna tidak lengkap.');
  }
  if (currentUser.uid === target.uid) {
    throw new Error('Tidak dapat menambahkan diri sendiri sebagai kontak.');
  }
  const now = Date.now();
  const myEmail = normalizeEmail(currentUser.email);
  const myName = String(currentUser.displayName || currentUser.username || 'Pegawai').trim();
  const myPhone = String(currentUser.whatsapp || currentUser.phone || '').trim();

  const existingSnap = await get(
    ref(rtdb, `chat_contacts/${currentUser.uid}/${target.uid}`)
  );
  if (existingSnap.exists()) {
    const existing = existingSnap.val();
    if (existing.status === 'approved') {
      throw new Error('Kontak ini sudah disetujui.');
    }
    if (existing.status === 'pending_sent') {
      throw new Error('Permintaan kontak sudah dikirim sebelumnya.');
    }
  }

  const updates = {};
  updates[`chat_contacts/${currentUser.uid}/${target.uid}`] = {
    uid: target.uid,
    name: String(target.displayName || target.name || target.email || 'Pegawai').trim(),
    phone: String(target.whatsapp || target.phone || '').trim(),
    email: normalizeEmail(target.email),
    status: 'pending_sent',
    chatId: '',
    createdAt: now,
    updatedAt: now
  };
  updates[`chat_contacts/${target.uid}/${currentUser.uid}`] = {
    uid: currentUser.uid,
    name: myName,
    phone: myPhone,
    email: myEmail,
    status: 'pending_received',
    chatId: '',
    createdAt: now,
    updatedAt: now
  };
  await update(ref(rtdb), updates);
}

/**
 * Setujui atau tolak permintaan kontak yang masuk.
 * Saat disetujui, ruang chat pribadi (`dm_{uidA}__{uidB}`) otomatis dibuat.
 */
export async function respondContactRequest(currentUser, contact, action) {
  assertRtdb();
  if (!currentUser?.uid || !contact?.uid) return '';
  const now = Date.now();
  const myUid = currentUser.uid;
  const peerUid = contact.uid;

  if (action === 'reject') {
    const updates = {};
    updates[`chat_contacts/${myUid}/${peerUid}/status`] = 'rejected';
    updates[`chat_contacts/${myUid}/${peerUid}/updatedAt`] = now;
    updates[`chat_contacts/${peerUid}/${myUid}/status`] = 'rejected';
    updates[`chat_contacts/${peerUid}/${myUid}/updatedAt`] = now;
    await update(ref(rtdb), updates);
    return '';
  }

  const chatId = makeDirectChatId(myUid, peerUid);
  const myName = String(currentUser.displayName || currentUser.username || 'Pegawai').trim();
  const peerName = String(contact.name || contact.email || 'Pegawai').trim();

  const updates = {};
  updates[`chat_contacts/${myUid}/${peerUid}/status`] = 'approved';
  updates[`chat_contacts/${myUid}/${peerUid}/chatId`] = chatId;
  updates[`chat_contacts/${myUid}/${peerUid}/updatedAt`] = now;

  updates[`chat_contacts/${peerUid}/${myUid}/status`] = 'approved';
  updates[`chat_contacts/${peerUid}/${myUid}/chatId`] = chatId;
  updates[`chat_contacts/${peerUid}/${myUid}/updatedAt`] = now;

  updates[`chats/${chatId}`] = {
    type: 'private',
    title: '',
    createdBy: myUid,
    createdAt: now,
    lastMessageText: 'Kontak disetujui. Mulai percakapan sekarang.',
    lastMessageType: 'system',
    lastMessageAt: now,
    lastSenderUid: myUid
  };
  updates[`chat_members/${chatId}/${myUid}`] = {
    role: 'member',
    displayName: myName,
    joinedAt: now
  };
  updates[`chat_members/${chatId}/${peerUid}`] = {
    role: 'member',
    displayName: peerName,
    joinedAt: now
  };
  updates[`user_chats/${myUid}/${chatId}`] = {
    type: 'private',
    title: peerName,
    peerUid,
    lastMessageText: 'Kontak disetujui. Mulai percakapan sekarang.',
    lastMessageType: 'system',
    lastMessageAt: now,
    unreadCount: 0,
    pinned: false,
    muted: false
  };
  updates[`user_chats/${peerUid}/${chatId}`] = {
    type: 'private',
    title: myName,
    peerUid: myUid,
    lastMessageText: 'Kontak disetujui. Mulai percakapan sekarang.',
    lastMessageType: 'system',
    lastMessageAt: now,
    unreadCount: 1,
    pinned: false,
    muted: false
  };
  await update(ref(rtdb), updates);
  return chatId;
}

export function subscribeContacts(uid, callback) {
  if (!checkChatReady() || !uid) {
    callback([]);
    return () => {};
  }
  const contactsRef = ref(rtdb, `chat_contacts/${uid}`);
  return onValue(contactsRef, (snap) => {
    if (!snap.exists()) {
      callback([]);
      return;
    }
    const obj = snap.val() || {};
    const list = Object.values(obj).sort(
      (a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
    );
    callback(list);
  });
}

export function subscribeUserChats(uid, callback) {
  if (!checkChatReady() || !uid) {
    callback([]);
    return () => {};
  }
  const chatsRef = ref(rtdb, `user_chats/${uid}`);
  return onValue(chatsRef, (snap) => {
    if (!snap.exists()) {
      callback([]);
      return;
    }
    const obj = snap.val() || {};
    const list = Object.entries(obj)
      .map(([chatId, data]) => ({ chatId, ...(data || {}) }))
      .sort((a, b) => {
        if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
        return Number(b.lastMessageAt || 0) - Number(a.lastMessageAt || 0);
      });
    callback(list);
  });
}

export function subscribeTotalUnread(uid, callback) {
  if (!checkChatReady() || !uid) {
    callback(0);
    return () => {};
  }
  const chatsRef = ref(rtdb, `user_chats/${uid}`);
  return onValue(
    chatsRef,
    (snap) => {
      if (!snap.exists()) {
        callback(0);
        return;
      }
      const obj = snap.val() || {};
      let total = 0;
      for (const item of Object.values(obj)) {
        total += Number(item?.unreadCount || 0);
      }
      callback(total);
    },
    () => callback(0)
  );
}

/**
 * Sinkron otomatis Chat Ruangan dari penempatan tetap `users.units`.
 * Setiap user akan otomatis terdaftar ke `room_{unitId}` sesuai `units` miliknya.
 */
export async function syncRoomChatsForUser(currentUser, units = [], allUsers = []) {
  if (!checkChatReady() || !currentUser?.uid) return [];
  const userUnitIds = Array.isArray(currentUser.units) ? currentUser.units.filter(Boolean) : [];
  if (userUnitIds.length === 0) return [];

  const unitMap = new Map(
    (units || []).map((u) => [String(u.unitId || u.id || ''), String(u.name || u.unitId || '')])
  );
  const now = Date.now();
  const syncedChatIds = [];

  for (const unitId of userUnitIds) {
    const chatId = makeRoomChatId(unitId);
    const roomTitle = unitMap.get(String(unitId)) || String(unitId).toUpperCase();
    syncedChatIds.push(chatId);

    const chatSnap = await get(ref(rtdb, `chats/${chatId}`));
    const updates = {};

    if (!chatSnap.exists()) {
      updates[`chats/${chatId}`] = {
        type: 'room',
        title: roomTitle,
        roomId: String(unitId),
        createdBy: currentUser.uid,
        createdAt: now,
        lastMessageText: `Ruang chat ${roomTitle} aktif`,
        lastMessageType: 'system',
        lastMessageAt: now,
        lastSenderUid: currentUser.uid
      };
    }

    // Daftarkan diri sendiri
    updates[`chat_members/${chatId}/${currentUser.uid}`] = {
      role: 'member',
      displayName: String(currentUser.displayName || currentUser.username || 'Pegawai').trim(),
      autoSynced: true,
      joinedAt: now
    };

    // Sinkron member lain dari direktori `allUsers` yang memiliki `unitId` sama
    const roomPeers = (allUsers || []).filter(
      (u) =>
        u?.uid &&
        u.active !== false &&
        Array.isArray(u.units) &&
        u.units.includes(unitId)
    );
    for (const peer of roomPeers) {
      updates[`chat_members/${chatId}/${peer.uid}`] = {
        role: 'member',
        displayName: String(peer.displayName || peer.username || 'Pegawai').trim(),
        autoSynced: true,
        joinedAt: now
      };
    }

    // Pastikan tampil di inbox user_chats milik currentUser
    const userChatSnap = await get(ref(rtdb, `user_chats/${currentUser.uid}/${chatId}`));
    if (!userChatSnap.exists()) {
      const chatData = chatSnap.exists() ? chatSnap.val() : {};
      updates[`user_chats/${currentUser.uid}/${chatId}`] = {
        type: 'room',
        title: roomTitle,
        roomId: String(unitId),
        lastMessageText: chatData.lastMessageText || `Ruang chat ${roomTitle} aktif`,
        lastMessageType: chatData.lastMessageType || 'system',
        lastMessageAt: Number(chatData.lastMessageAt || now),
        unreadCount: 0,
        pinned: false,
        muted: false
      };
    } else if (userChatSnap.val()?.title !== roomTitle) {
      updates[`user_chats/${currentUser.uid}/${chatId}/title`] = roomTitle;
    }

    await update(ref(rtdb), updates);
  }
  return syncedChatIds;
}

/**
 * Buat grup chat baru oleh user.
 */
export async function createGroupChat(currentUser, { title, memberUsers = [] }) {
  assertRtdb();
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Nama grup wajib diisi.');

  const groupRef = push(ref(rtdb, 'chats'));
  const chatId = `grp_${groupRef.key}`;
  const now = Date.now();
  const myName = String(currentUser.displayName || currentUser.username || 'Pegawai').trim();

  const updates = {};
  updates[`chats/${chatId}`] = {
    type: 'group',
    title: cleanTitle,
    createdBy: currentUser.uid,
    createdAt: now,
    lastMessageText: `${myName} membuat grup "${cleanTitle}"`,
    lastMessageType: 'system',
    lastMessageAt: now,
    lastSenderUid: currentUser.uid
  };
  updates[`chat_members/${chatId}/${currentUser.uid}`] = {
    role: 'owner',
    displayName: myName,
    joinedAt: now
  };
  updates[`user_chats/${currentUser.uid}/${chatId}`] = {
    type: 'group',
    title: cleanTitle,
    lastMessageText: `${myName} membuat grup "${cleanTitle}"`,
    lastMessageType: 'system',
    lastMessageAt: now,
    unreadCount: 0,
    pinned: false,
    muted: false
  };

  for (const m of memberUsers) {
    if (!m?.uid || m.uid === currentUser.uid) continue;
    updates[`chat_members/${chatId}/${m.uid}`] = {
      role: 'member',
      displayName: String(m.displayName || m.name || m.username || 'Pegawai').trim(),
      joinedAt: now
    };
    updates[`user_chats/${m.uid}/${chatId}`] = {
      type: 'group',
      title: cleanTitle,
      lastMessageText: `${myName} menambahkan Anda ke grup "${cleanTitle}"`,
      lastMessageType: 'system',
      lastMessageAt: now,
      unreadCount: 1,
      pinned: false,
      muted: false
    };
  }

  await update(ref(rtdb), updates);
  return chatId;
}

export async function addGroupMembers(chatId, chatTitle, memberUsers = []) {
  assertRtdb();
  const now = Date.now();
  const updates = {};
  for (const m of memberUsers) {
    if (!m?.uid) continue;
    updates[`chat_members/${chatId}/${m.uid}`] = {
      role: 'member',
      displayName: String(m.displayName || m.name || m.username || 'Pegawai').trim(),
      joinedAt: now
    };
    updates[`user_chats/${m.uid}/${chatId}`] = {
      type: 'group',
      title: String(chatTitle || 'Grup'),
      lastMessageText: 'Anda ditambahkan ke grup',
      lastMessageType: 'system',
      lastMessageAt: now,
      unreadCount: 1,
      pinned: false,
      muted: false
    };
  }
  await update(ref(rtdb), updates);
}

export async function leaveGroupChat(chatId, uid) {
  assertRtdb();
  const updates = {};
  updates[`chat_members/${chatId}/${uid}`] = null;
  updates[`user_chats/${uid}/${chatId}`] = null;
  await update(ref(rtdb), updates);
}

export function subscribeChatMembers(chatId, callback) {
  if (!checkChatReady() || !chatId) {
    callback([]);
    return () => {};
  }
  const membersRef = ref(rtdb, `chat_members/${chatId}`);
  return onValue(membersRef, (snap) => {
    if (!snap.exists()) {
      callback([]);
      return;
    }
    const obj = snap.val() || {};
    const list = Object.entries(obj).map(([uid, data]) => ({ uid, ...(data || {}) }));
    callback(list);
  });
}

export function subscribeMessages(chatId, limitCount = 50, callback) {
  if (!checkChatReady() || !chatId) {
    callback([]);
    return () => {};
  }
  const q = query(
    ref(rtdb, `chat_messages/${chatId}`),
    orderByChild('createdAt'),
    limitToLast(limitCount)
  );
  return onValue(q, (snap) => {
    if (!snap.exists()) {
      callback([]);
      return;
    }
    const obj = snap.val() || {};
    const list = Object.entries(obj)
      .map(([messageId, data]) => ({ messageId, ...(data || {}) }))
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
    callback(list);
  });
}

/**
 * Buat ID pesan baru untuk dipakai saat upload attachment ke Storage terlebih dahulu.
 */
export function reserveMessageId(chatId) {
  assertRtdb();
  return push(ref(rtdb, `chat_messages/${chatId}`)).key;
}

export async function sendMessage(
  chatId,
  currentUser,
  {
    messageId = null,
    type = 'text',
    text = '',
    attachment = null,
    replyTo = null,
    chatMeta = null,
    members = []
  }
) {
  assertRtdb();
  const cleanText = String(text || '').trim();
  if (type === 'text' && !cleanText) {
    throw new Error('Pesan tidak boleh kosong.');
  }

  const msgId = messageId || reserveMessageId(chatId);
  const now = Date.now();
  const senderName = String(
    currentUser.displayName || currentUser.username || 'Pegawai'
  ).trim();

  const msgPayload = {
    senderUid: currentUser.uid,
    senderName,
    type,
    text: cleanText,
    attachment: attachment || null,
    replyTo: replyTo
      ? {
          messageId: replyTo.messageId,
          senderName: replyTo.senderName || 'Pegawai',
          text:
            replyTo.text ||
            (replyTo.attachment ? `[${replyTo.attachment.fileName}]` : 'Pesan')
        }
      : null,
    createdAt: now,
    editedAt: null,
    deleted: false
  };

  const previewText =
    type === 'image'
      ? cleanText || '📷 Foto'
      : type === 'file'
        ? cleanText || `📎 ${attachment?.fileName || 'File'}`
        : cleanText;

  const updates = {};
  updates[`chat_messages/${chatId}/${msgId}`] = msgPayload;
  updates[`chats/${chatId}/lastMessageText`] = previewText;
  updates[`chats/${chatId}/lastMessageType`] = type;
  updates[`chats/${chatId}/lastMessageAt`] = now;
  updates[`chats/${chatId}/lastSenderUid`] = currentUser.uid;

  // Update inbox untuk pengirim (unread = 0)
  updates[`user_chats/${currentUser.uid}/${chatId}/lastMessageText`] = previewText;
  updates[`user_chats/${currentUser.uid}/${chatId}/lastMessageType`] = type;
  updates[`user_chats/${currentUser.uid}/${chatId}/lastMessageAt`] = now;
  updates[`user_chats/${currentUser.uid}/${chatId}/unreadCount`] = 0;

  // Update inbox untuk seluruh member lain (increment unreadCount)
  const memberUids = new Set((members || []).map((m) => m.uid).filter(Boolean));
  if (chatMeta?.peerUid) memberUids.add(chatMeta.peerUid);
  memberUids.delete(currentUser.uid);

  for (const mUid of memberUids) {
    updates[`user_chats/${mUid}/${chatId}/type`] = chatMeta?.type || 'group';
    if (chatMeta?.type === 'private') {
      updates[`user_chats/${mUid}/${chatId}/title`] = senderName;
      updates[`user_chats/${mUid}/${chatId}/peerUid`] = currentUser.uid;
    } else if (chatMeta?.title) {
      updates[`user_chats/${mUid}/${chatId}/title`] = chatMeta.title;
    }
    if (chatMeta?.roomId) {
      updates[`user_chats/${mUid}/${chatId}/roomId`] = chatMeta.roomId;
    }
    updates[`user_chats/${mUid}/${chatId}/lastMessageText`] = previewText;
    updates[`user_chats/${mUid}/${chatId}/lastMessageType`] = type;
    updates[`user_chats/${mUid}/${chatId}/lastMessageAt`] = now;
    updates[`user_chats/${mUid}/${chatId}/unreadCount`] = increment(1);
  }

  await update(ref(rtdb), updates);
  return msgId;
}

export async function editMessage(chatId, messageId, newText, currentUid) {
  assertRtdb();
  const clean = String(newText || '').trim();
  if (!clean) throw new Error('Teks pesan tidak boleh kosong.');
  const now = Date.now();
  await update(ref(rtdb, `chat_messages/${chatId}/${messageId}`), {
    text: clean,
    editedAt: now
  });
  await update(ref(rtdb, `user_chats/${currentUid}/${chatId}`), {
    lastMessageText: clean
  });
}

export async function deleteMessage(chatId, messageId) {
  assertRtdb();
  await update(ref(rtdb, `chat_messages/${chatId}/${messageId}`), {
    deleted: true,
    text: '',
    attachment: null,
    editedAt: Date.now()
  });
}

export async function markChatAsRead(uid, chatId) {
  if (!checkChatReady() || !uid || !chatId) return;
  try {
    await update(ref(rtdb, `user_chats/${uid}/${chatId}`), {
      unreadCount: 0
    });
  } catch {
    // ignore
  }
}

export function startOwnPresence(uid) {
  if (!checkChatReady() || !uid) return () => {};
  const connectedRef = ref(rtdb, '.info/connected');
  const myPresenceRef = ref(rtdb, `chat_presence/${uid}`);
  return onValue(connectedRef, (snap) => {
    if (snap.val() === true) {
      onDisconnect(myPresenceRef).set({
        online: false,
        lastSeen: Date.now()
      });
      set(myPresenceRef, {
        online: true,
        lastSeen: Date.now()
      });
    }
  });
}

export function subscribePresence(uid, callback) {
  if (!checkChatReady() || !uid) {
    callback(null);
    return () => {};
  }
  const pRef = ref(rtdb, `chat_presence/${uid}`);
  return onValue(pRef, (snap) => {
    callback(snap.exists() ? snap.val() : null);
  });
}

export function setTyping(chatId, uid, isTyping) {
  if (!checkChatReady() || !chatId || !uid) return;
  const tRef = ref(rtdb, `chat_typing/${chatId}/${uid}`);
  if (isTyping) {
    set(tRef, true).catch(() => {});
  } else {
    remove(tRef).catch(() => {});
  }
}

export function subscribeTyping(chatId, currentUid, callback) {
  if (!checkChatReady() || !chatId) {
    callback([]);
    return () => {};
  }
  const tRef = ref(rtdb, `chat_typing/${chatId}`);
  return onValue(tRef, (snap) => {
    if (!snap.exists()) {
      callback([]);
      return;
    }
    const obj = snap.val() || {};
    const typingUids = Object.entries(obj)
      .filter(([uid, val]) => val === true && uid !== currentUid)
      .map(([uid]) => uid);
    callback(typingUids);
  });
}
