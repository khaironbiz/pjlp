// Master instrumen penilaian kualitas pelayanan PJLP (Cleaner, Keamanan, Asper, Porter, Pramu Saji)

export const PJLP_SERVICE_ROLES = [
  { roleId: 'cleaner', label: 'Cleaner', shortLabel: 'Cleaner', badgeClass: 'bg-teal-50 text-teal-700 border-teal-200' },
  { roleId: 'keamanan', label: 'Keamanan', shortLabel: 'Keamanan', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { roleId: 'asper', label: 'Asper', shortLabel: 'Asper', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200' },
  { roleId: 'porter', label: 'Porter', shortLabel: 'Porter', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200' },
  { roleId: 'pramu_saji', label: 'Pramu Saji', shortLabel: 'Pramu Saji', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' }
];

export const PJLP_ROLE_IDS = PJLP_SERVICE_ROLES.map((r) => r.roleId);

export const DEFAULT_GROOMING_ISSUE_TAGS = [
  { id: 'seragam_kusut_kotor', label: 'Seragam kusut / kotor' },
  { id: 'rambut_jenggot', label: 'Rambut / jenggot tidak rapi' },
  { id: 'sepatu_tidak_standar', label: 'Sepatu tidak sesuai standar' },
  { id: 'kuku_kebersihan_diri', label: 'Kuku / kebersihan diri kurang' },
  { id: 'jilbab_tidak_rapi', label: 'Jilbab / penutup kepala kurang rapi' }
];

export const DEFAULT_ATRIBUT_ISSUE_TAGS = [
  { id: 'id_card', label: 'Tidak memakai ID Card / Nametag' },
  { id: 'apd_dasar', label: 'APD dasar tidak lengkap' },
  { id: 'peralatan_kerja', label: 'Alat kerja / HT / kelengkapan tidak dibawa' },
  { id: 'badge_seragam', label: 'Atribut / badge seragam tidak lengkap' }
];

export const DEFAULT_INSTRUMENTS = {
  cleaner: {
    roleId: 'cleaner',
    roleLabel: 'Cleaner',
    version: 1,
    active: true,
    groups: [
      {
        groupId: 'kebersihan_ruang',
        title: 'Kebersihan Area & Permukaan',
        order: 1,
        items: [
          { id: 'cl_01', label: 'Lantai bersih, kering, tidak licin & bebas debu/sampah', weight: 2, critical: true, active: true },
          { id: 'cl_02', label: 'Dinding, kaca, pintu & kusen bebas noda/sidik jari', weight: 1, critical: false, active: true },
          { id: 'cl_03', label: 'Plafon, sudut ruangan & ventilasi bebas sarang laba-laba/debu', weight: 1, critical: false, active: true },
          { id: 'cl_04', label: 'Meja layanan, kursi tunggu & pegangan tangan (handrail) bersih', weight: 1, critical: false, active: true }
        ]
      },
      {
        groupId: 'toilet_sanitasi',
        title: 'Toilet & Sanitasi',
        order: 2,
        items: [
          { id: 'cl_05', label: 'Kloset, urinoir & wastafel bersih tanpa kerak/noda', weight: 2, critical: true, active: true },
          { id: 'cl_06', label: 'Lantai toilet kering, bersih & ruangan bebas bau tidak sedap', weight: 2, critical: true, active: true },
          { id: 'cl_07', label: 'Cermin, kran air & saluran pembuangan bersih/tidak mampet', weight: 1, critical: false, active: true }
        ]
      },
      {
        groupId: 'pengelolaan_sampah',
        title: 'Pengelolaan Sampah & Limbah',
        order: 3,
        items: [
          { id: 'cl_08', label: 'Sampah medis (kuning) & non-medis (hitam) terpilah dengan benar', weight: 2, critical: true, active: true },
          { id: 'cl_09', label: 'Volume tempat sampah tidak melebihi 3/4 kapasitas & tertutup rapat', weight: 2, critical: true, active: true },
          { id: 'cl_10', label: 'Area spoelhoek / ruang janitor tertata rapi dan bersih', weight: 1, critical: false, active: true }
        ]
      },
      {
        groupId: 'consumables_peralatan',
        title: 'Consumables, Chemical & Peralatan',
        order: 4,
        items: [
          { id: 'cl_11', label: 'Stok sabun cuci tangan, tisu & handrub terisi', weight: 2, critical: true, active: true },
          { id: 'cl_12', label: 'Peralatan kebersihan (mop, troli, kain warna) sesuai standar & bersih', weight: 1, critical: false, active: true },
          { id: 'cl_13', label: 'Penggunaan wet floor sign (papan peringatan licin) saat mengepel', weight: 1, critical: true, active: true }
        ]
      },
      {
        groupId: 'sikap_responsivitas',
        title: 'Kedisiplinan & Responsivitas',
        order: 5,
        items: [
          { id: 'cl_14', label: 'Petugas siaga di zona tugas & respons cepat terhadap tumpahan/laporan', weight: 2, critical: true, active: true },
          { id: 'cl_15', label: 'Menerapkan 5S (Senyum, Salam, Sapa, Sopan, Santun) & APD lengkap', weight: 1, critical: false, active: true }
        ]
      }
    ]
  },
  keamanan: {
    roleId: 'keamanan',
    roleLabel: 'Keamanan',
    version: 1,
    active: true,
    groups: [
      {
        groupId: 'kesiapsiagaan_patroli',
        title: 'Kesiapsiagaan Pos & Patroli',
        order: 1,
        items: [
          { id: 'km_01', label: 'Petugas berada di pos/zona tugas dengan sikap sigap & waspada', weight: 2, critical: true, active: true },
          { id: 'km_02', label: 'Patroli rutin area gedung/parkir/koridor terlaksana & tercatat', weight: 2, critical: true, active: true }
        ]
      },
      {
        groupId: 'akses_pengunjung',
        title: 'Pengaturan Akses & Pelayanan Pengunjung',
        order: 2,
        items: [
          { id: 'km_03', label: 'Pengawasan akses pintu terbatas, jam besuk & identitas pengunjung tertib', weight: 2, critical: true, active: true },
          { id: 'km_04', label: 'Menerapkan 5S, ramah & komunikatif saat mengarahkan pasien/keluarga', weight: 1, critical: false, active: true },
          { id: 'km_05', label: 'Ketertiban arus kendaraan / drop-off / area tunggu terjaga', weight: 1, critical: false, active: true }
        ]
      },
      {
        groupId: 'peralatan_tanggap_darurat',
        title: 'Peralatan & Kesiapan Tanggap Darurat',
        order: 3,
        items: [
          { id: 'km_06', label: 'Alat komunikasi (HT/HP dinas) aktif & cepat merespons panggilan', weight: 2, critical: true, active: true },
          { id: 'km_07', label: 'Akses jalur evakuasi, pintu darurat & APAR bebas hambatan', weight: 2, critical: true, active: true }
        ]
      }
    ]
  },
  asper: {
    roleId: 'asper',
    roleLabel: 'Asper',
    version: 1,
    active: true,
    groups: [
      {
        groupId: 'lingkungan_pasien',
        title: 'Kerapian Lingkungan & Bed Pasien',
        order: 1,
        items: [
          { id: 'as_01', label: 'Bed pasien, linen & area sekitar pasien rapi, bersih dan nyaman', weight: 2, critical: true, active: true },
          { id: 'as_02', label: 'Bantuan mobilisasi & kebutuhan dasar pasien dilakukan aman dan sopan', weight: 2, critical: true, active: true }
        ]
      },
      {
        groupId: 'ppi_apd',
        title: 'Kepatuhan PPI & Keselamatan',
        order: 2,
        items: [
          { id: 'as_03', label: 'Kepatuhan kebersihan tangan (5 Moments) & penggunaan APD sesuai indikasi', weight: 2, critical: true, active: true },
          { id: 'as_04', label: 'Peralatan penunjang dasar (kursi roda, pispot, linen kotor) dikelola sesuai prosedur', weight: 1, critical: false, active: true }
        ]
      },
      {
        groupId: 'komunikasi_penunjang',
        title: 'Responsivitas & Komunikasi',
        order: 3,
        items: [
          { id: 'as_05', label: 'Respons cepat terhadap panggilan perawat/pasien & koordinasi tim baik', weight: 2, critical: true, active: true },
          { id: 'as_06', label: 'Sikap 5S, empati & menjaga privasi pasien selama pelayanan', weight: 1, critical: false, active: true }
        ]
      }
    ]
  },
  porter: {
    roleId: 'porter',
    roleLabel: 'Porter',
    version: 1,
    active: true,
    groups: [
      {
        groupId: 'ketepatan_mobilisasi',
        title: 'Ketepatan Waktu & Keamanan Pengantaran',
        order: 1,
        items: [
          { id: 'pt_01', label: 'Kecepatan respons & ketepatan waktu pengantaran pasien/berkas/sampel/barang', weight: 2, critical: true, active: true },
          { id: 'pt_02', label: 'Keselamatan pasien & keamanan barang/dokumen terjaga selama transportasi', weight: 2, critical: true, active: true }
        ]
      },
      {
        groupId: 'peralatan_sikap',
        title: 'Alat Angkut & Sikap Pelayanan',
        order: 2,
        items: [
          { id: 'pt_03', label: 'Kursi roda, brankar & troli angkut bersih, laik pakai dan parkir di tempatnya', weight: 1, critical: false, active: true },
          { id: 'pt_04', label: 'Menerapkan 5S, sopan di lift/koridor & mematuhi alur bersih/kotor', weight: 1, critical: false, active: true }
        ]
      }
    ]
  },
  pramu_saji: {
    roleId: 'pramu_saji',
    roleLabel: 'Pramu Saji',
    version: 1,
    active: true,
    groups: [
      {
        groupId: 'distribusi_higienitas',
        title: 'Distribusi & Higienitas Makanan',
        order: 1,
        items: [
          { id: 'ps_01', label: 'Ketepatan waktu distribusi & pengambilan alat makan pasien sesuai jadwal', weight: 2, critical: true, active: true },
          { id: 'ps_02', label: 'Kesesuaian diet/identitas etiket makanan & kebersihan penyajian', weight: 2, critical: true, active: true },
          { id: 'ps_03', label: 'Penggunaan APD penjamah makanan (hairnet, masker, sarung tangan/celemek)', weight: 2, critical: true, active: true }
        ]
      },
      {
        groupId: 'peralatan_sikap',
        title: 'Troli, Pantry & Sikap Pelayanan',
        order: 2,
        items: [
          { id: 'ps_04', label: 'Troli makanan & area pantry ruangan bersih, tertutup rapat dan bebas serangga', weight: 1, critical: true, active: true },
          { id: 'ps_05', label: 'Sikap 5S, ramah dan komunikatif saat menyajikan kepada pasien/keluarga', weight: 1, critical: false, active: true }
        ]
      }
    ]
  }
};

export function getRoleMeta(roleId) {
  const clean = String(roleId || '').trim().toLowerCase();
  return (
    PJLP_SERVICE_ROLES.find((r) => r.roleId === clean) || {
      roleId: clean,
      label: clean.toUpperCase(),
      shortLabel: clean.toUpperCase(),
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200'
    }
  );
}

export function buildStarterInstrumentTemplate(roleId, roleLabel = '') {
  const cleanId = String(roleId || 'custom').trim().toLowerCase();
  const label = String(roleLabel || cleanId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())).trim();
  const prefix = cleanId.replace(/[^a-z0-9]/g, '').slice(0, 3) || 'pj';
  return {
    roleId: cleanId,
    roleLabel: label,
    version: 1,
    active: true,
    groups: [
      {
        groupId: 'kesiapsiagaan_pelayanan',
        title: `Kesiapsiagaan & Pelayanan ${label}`,
        order: 1,
        items: [
          { id: `${prefix}_01`, label: 'Petugas siaga di area tugas sesuai jadwal & menjalankan SOP', weight: 2, critical: true, active: true },
          { id: `${prefix}_02`, label: 'Menerapkan 5S (Senyum, Salam, Sapa, Sopan, Santun) & responsif', weight: 1, critical: false, active: true }
        ]
      }
    ]
  };
}

export function normalizeInstrumentDoc(raw, fallbackRoleId = 'cleaner', fallbackRoleLabel = '') {
  const roleId = String(raw?.roleId || fallbackRoleId).trim().toLowerCase();
  const meta = getRoleMeta(roleId);
  const resolvedLabel = String(raw?.roleLabel || fallbackRoleLabel || meta.label).trim();
  const def = DEFAULT_INSTRUMENTS[roleId] || buildStarterInstrumentTemplate(roleId, resolvedLabel);

  const rawGroups = Array.isArray(raw?.groups) && raw.groups.length > 0 ? raw.groups : def.groups;
  const seenGroupIds = new Set();
  const seenItemIds = new Set();

  const groups = rawGroups
    .map((g, gIdx) => {
      const title = String(g?.title || '').trim();
      if (!title) return null;
      let groupId = String(g?.groupId || `grp_${gIdx + 1}`)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_')
        .slice(0, 32);
      if (!groupId || seenGroupIds.has(groupId)) groupId = `grp_${gIdx + 1}`;
      seenGroupIds.add(groupId);

      const rawItems = Array.isArray(g?.items) ? g.items : [];
      const items = rawItems
        .map((it, iIdx) => {
          const label = String(it?.label || '').trim();
          if (!label) return null;
          let id = String(it?.id || `${roleId.slice(0, 2)}_${gIdx + 1}_${iIdx + 1}`)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_')
            .slice(0, 32);
          if (!id || seenItemIds.has(id)) id = `${roleId.slice(0, 2)}_${gIdx + 1}_${iIdx + 1}_${seenItemIds.size}`;
          seenItemIds.add(id);
          const weightNum = Number(it?.weight);
          return {
            id,
            label,
            weight: Number.isFinite(weightNum) && weightNum > 0 ? Math.min(5, Math.round(weightNum)) : 1,
            critical: Boolean(it?.critical),
            active: it?.active !== false
          };
        })
        .filter(Boolean);

      return {
        groupId,
        title,
        order: Number.isFinite(Number(g?.order)) ? Number(g.order) : gIdx + 1,
        items
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);

  return {
    roleId,
    roleLabel: resolvedLabel,
    version: Number.isFinite(Number(raw?.version)) && Number(raw.version) > 0 ? Number(raw.version) : 1,
    active: raw?.active !== false,
    groups: groups.length > 0 ? groups : structuredClone(def.groups),
    updatedAt: raw?.updatedAt || null,
    updatedBy: raw?.updatedBy || null
  };
}

export function flattenActiveInstrumentItems(instrumentDoc) {
  const out = [];
  for (const g of instrumentDoc?.groups || []) {
    for (const it of g.items || []) {
      if (it.active === false) continue;
      out.push({ ...it, groupId: g.groupId, groupTitle: g.title });
    }
  }
  return out;
}

export function computeInstrumentScore(instrumentDoc, evalItems = []) {
  const activeItems = flattenActiveInstrumentItems(instrumentDoc);
  const evalMap = new Map((Array.isArray(evalItems) ? evalItems : []).map((e) => [e.id, e]));
  let totalWeight = 0;
  let okWeight = 0;
  let okCount = 0;
  let issueCount = 0;
  let naCount = 0;
  let pendingCount = 0;
  let criticalIssuesCount = 0;

  for (const it of activeItems) {
    const ev = evalMap.get(it.id);
    const status = ev?.status || 'pending';
    const w = Number(it.weight) > 0 ? Number(it.weight) : 1;
    if (status === 'ok') {
      okCount += 1;
      totalWeight += w;
      okWeight += w;
    } else if (status === 'issue') {
      issueCount += 1;
      totalWeight += w;
      if (it.critical) criticalIssuesCount += 1;
    } else if (status === 'na') {
      naCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  const scorePct = totalWeight > 0 ? Math.round((okWeight / totalWeight) * 1000) / 10 : null;
  return {
    totalItems: activeItems.length,
    okCount,
    issueCount,
    naCount,
    pendingCount,
    criticalIssuesCount,
    scorePct
  };
}
