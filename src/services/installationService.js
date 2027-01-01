import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { DEFAULT_INSTALLATIONS } from '../data/defaultUnits.js';

const LOCAL_INSTALLATIONS_KEY = 'pjlp_local_installations_v1';

function readLocalInstallations() {
  try {
    const raw = localStorage.getItem(LOCAL_INSTALLATIONS_KEY);
    if (!raw) {
      localStorage.setItem(LOCAL_INSTALLATIONS_KEY, JSON.stringify(DEFAULT_INSTALLATIONS));
      return structuredClone(DEFAULT_INSTALLATIONS);
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(LOCAL_INSTALLATIONS_KEY, JSON.stringify(DEFAULT_INSTALLATIONS));
      return structuredClone(DEFAULT_INSTALLATIONS);
    }
    return parsed;
  } catch {
    return structuredClone(DEFAULT_INSTALLATIONS);
  }
}

function writeLocalInstallations(list) {
  localStorage.setItem(LOCAL_INSTALLATIONS_KEY, JSON.stringify(list));
}

export async function getInstallations() {
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDocs(collection(db, 'installations'));
      if (snap.empty) {
        return structuredClone(DEFAULT_INSTALLATIONS);
      }
      return snap.docs
        .map((d) => ({ installationId: d.id, ...d.data() }))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'id'));
    } catch (err) {
      console.warn('Gagal memuat instalasi dari Firestore, menggunakan default:', err);
      return structuredClone(DEFAULT_INSTALLATIONS);
    }
  }
  return readLocalInstallations().sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'id')
  );
}

export async function seedDefaultInstallationsToFirestore() {
  if (!isFirebaseConfigured || !db) {
    const existing = readLocalInstallations();
    const existingIds = new Set(existing.map((i) => i.installationId));
    const toAdd = DEFAULT_INSTALLATIONS.filter((i) => !existingIds.has(i.installationId));
    const merged = [...existing, ...structuredClone(toAdd)].sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''), 'id')
    );
    if (toAdd.length > 0) {
      writeLocalInstallations(merged);
    }
    return {
      installations: merged,
      addedCount: toAdd.length,
      skippedCount: DEFAULT_INSTALLATIONS.length - toAdd.length
    };
  }
  const existingSnap = await getDocs(collection(db, 'installations'));
  const existingIds = new Set(existingSnap.docs.map((d) => d.id));
  let addedCount = 0;
  for (const inst of DEFAULT_INSTALLATIONS) {
    if (existingIds.has(inst.installationId)) continue;
    await setDoc(doc(db, 'installations', inst.installationId), {
      ...inst,
      updatedAt: serverTimestamp()
    });
    addedCount += 1;
  }
  const installations = await getInstallations();
  return {
    installations,
    addedCount,
    skippedCount: DEFAULT_INSTALLATIONS.length - addedCount
  };
}

export async function saveInstallation(input) {
  const cleanId = String(input.installationId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleanId) throw new Error('ID Instalasi wajib diisi (huruf/angka/tanda hubung).');
  if (!input.name?.trim()) throw new Error('Nama instalasi wajib diisi.');

  const payload = {
    installationId: cleanId,
    name: input.name.trim(),
    code: String(input.code || '').trim().toUpperCase(),
    headName: String(input.headName || '').trim(),
    description: String(input.description || '').trim(),
    active: input.active !== false
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'installations', cleanId),
      { ...payload, updatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  const list = readLocalInstallations();
  const idx = list.findIndex((x) => x.installationId === cleanId);
  if (idx >= 0) {
    list[idx] = { ...payload, updatedAt: new Date().toISOString() };
  } else {
    list.push({ ...payload, updatedAt: new Date().toISOString() });
  }
  writeLocalInstallations(list);
  return payload;
}

export async function toggleInstallationActive(installationId, active) {
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'installations', installationId), {
      active: Boolean(active),
      updatedAt: serverTimestamp()
    });
    return;
  }
  const list = readLocalInstallations();
  const idx = list.findIndex((x) => x.installationId === installationId);
  if (idx >= 0) {
    list[idx].active = Boolean(active);
    list[idx].updatedAt = new Date().toISOString();
    writeLocalInstallations(list);
  }
}
