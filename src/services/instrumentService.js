import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import {
  DEFAULT_INSTRUMENTS,
  buildStarterInstrumentTemplate,
  normalizeInstrumentDoc
} from '../data/defaultInstruments.js';
import {
  getDynamicPjlpServiceRoles,
  getDynamicRoleMeta
} from './roleService.js';

const LOCAL_INSTRUMENTS_KEY = 'pjlp_local_instruments_v1';
let memoryCache = null;

function readLocalInstruments() {
  try {
    const raw = localStorage.getItem(LOCAL_INSTRUMENTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalInstruments(map) {
  try {
    localStorage.setItem(LOCAL_INSTRUMENTS_KEY, JSON.stringify(map));
  } catch {
    // Abaikan jika storage penuh
  }
}

function buildMergedMap(rawMap = {}) {
  const dynamicRoles = getDynamicPjlpServiceRoles();
  const result = {};
  for (const r of dynamicRoles) {
    result[r.roleId] = normalizeInstrumentDoc(
      rawMap[r.roleId] || DEFAULT_INSTRUMENTS[r.roleId] || buildStarterInstrumentTemplate(r.roleId, r.label),
      r.roleId,
      r.label
    );
  }
  // Pertahankan juga instrumen historis lain yang ada di rawMap
  for (const [k, v] of Object.entries(rawMap || {})) {
    if (!result[k] && v) {
      const meta = getDynamicRoleMeta(k);
      result[k] = normalizeInstrumentDoc(v, k, meta.label);
    }
  }
  return result;
}

export async function getAllInstruments({ forceRefresh = false } = {}) {
  if (!forceRefresh && memoryCache) {
    return structuredClone(memoryCache);
  }

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDocs(collection(db, 'inspection_instruments'));
      const rawMap = {};
      snap.docs.forEach((d) => {
        rawMap[d.id] = { roleId: d.id, ...d.data() };
      });
      const merged = buildMergedMap(rawMap);
      memoryCache = merged;
      writeLocalInstruments(merged);
      return structuredClone(merged);
    } catch {
      const fallback = buildMergedMap(readLocalInstruments());
      memoryCache = fallback;
      return structuredClone(fallback);
    }
  }

  const localMerged = buildMergedMap(readLocalInstruments());
  memoryCache = localMerged;
  return structuredClone(localMerged);
}

export async function getInstrumentByRole(roleId, { forceRefresh = false } = {}) {
  const cleanId = String(roleId || '').trim().toLowerCase();
  if (!cleanId) return null;
  if (!forceRefresh && memoryCache?.[cleanId]) {
    return structuredClone(memoryCache[cleanId]);
  }
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'inspection_instruments', cleanId));
      if (snap.exists()) {
        const norm = normalizeInstrumentDoc({ roleId: snap.id, ...snap.data() }, cleanId);
        if (!memoryCache) memoryCache = buildMergedMap();
        memoryCache[cleanId] = norm;
        return structuredClone(norm);
      }
    } catch {
      // fallback ke default/local
    }
  }
  const all = await getAllInstruments({ forceRefresh: false });
  return all[cleanId] || normalizeInstrumentDoc(DEFAULT_INSTRUMENTS[cleanId] || {}, cleanId);
}

export async function saveInstrumentConfig(roleId, configInput, currentUser) {
  const cleanId = String(roleId || '').trim().toLowerCase();
  if (!cleanId) {
    throw new Error('Jenis tenaga PJLP tidak valid.');
  }
  const roleMeta = getDynamicRoleMeta(cleanId);
  const current = await getInstrumentByRole(cleanId);
  const nextVersion = Number(current?.version || 0) + 1;
  const normalized = normalizeInstrumentDoc(
    {
      ...configInput,
      roleId: cleanId,
      roleLabel: configInput?.roleLabel || roleMeta.label,
      version: nextVersion,
      updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
      updatedAt: new Date().toISOString()
    },
    cleanId,
    roleMeta.label
  );

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'inspection_instruments', cleanId),
      {
        ...normalized,
        serverUpdatedAt: serverTimestamp()
      },
      { merge: true }
    );
  }

  const localMap = readLocalInstruments();
  localMap[cleanId] = normalized;
  writeLocalInstruments(localMap);
  if (!memoryCache) memoryCache = buildMergedMap(localMap);
  memoryCache[cleanId] = normalized;
  return structuredClone(normalized);
}

export async function resetInstrumentToDefault(roleId, currentUser) {
  const cleanId = String(roleId || '').trim().toLowerCase();
  const roleMeta = getDynamicRoleMeta(cleanId);
  const def = DEFAULT_INSTRUMENTS[cleanId] || buildStarterInstrumentTemplate(cleanId, roleMeta.label);
  return saveInstrumentConfig(cleanId, structuredClone(def), currentUser);
}
