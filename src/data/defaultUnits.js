// Hirarki lokasi dinamis: Gedung -> Lantai -> Ruangan
export const DEFAULT_BUILDING_OPTIONS = [
  { id: 'A', label: 'Gedung A', order: 1, active: true },
  { id: 'B', label: 'Gedung B', order: 2, active: true },
  { id: 'C', label: 'Gedung C', order: 3, active: true }
];

// SB = Semi Basement, lalu Lantai 1-16 (default awal, dapat ditambah via Admin)
export const DEFAULT_FLOOR_OPTIONS = [
  { code: 'SB', label: 'Semi Basement (SB)', order: 0, active: true },
  ...Array.from({ length: 16 }, (_, i) => ({
    code: String(i + 1),
    label: `Lantai ${i + 1}`,
    order: i + 1,
    active: true
  }))
];

export const DEFAULT_LOCATION_CONFIG = {
  buildings: DEFAULT_BUILDING_OPTIONS,
  floors: DEFAULT_FLOOR_OPTIONS
};

// Backward-compatible exports (nilai default)
export const BUILDING_OPTIONS = DEFAULT_BUILDING_OPTIONS;
export const FLOOR_OPTIONS = DEFAULT_FLOOR_OPTIONS.map((f) => f.code);

export function normalizeBuildingId(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20);
}

export function normalizeFloorCode(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 12);
}

export function normalizeLocationConfig(raw) {
  const rawBuildings = Array.isArray(raw?.buildings) ? raw.buildings : DEFAULT_BUILDING_OPTIONS;
  const seenB = new Set();
  const buildings = [];
  rawBuildings.forEach((b, idx) => {
    const id = normalizeBuildingId(typeof b === 'string' ? b : b?.id);
    if (!id || seenB.has(id)) return;
    seenB.add(id);
    const label = String(typeof b === 'string' ? `Gedung ${id}` : b?.label || `Gedung ${id}`).trim();
    const order = Number.isFinite(Number(b?.order)) ? Number(b.order) : idx + 1;
    buildings.push({
      id,
      label: label || `Gedung ${id}`,
      order,
      active: b?.active !== false
    });
  });
  buildings.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id, 'id'));

  const rawFloors = Array.isArray(raw?.floors) ? raw.floors : DEFAULT_FLOOR_OPTIONS;
  const seenF = new Set();
  const floors = [];
  rawFloors.forEach((f, idx) => {
    const code = normalizeFloorCode(typeof f === 'string' ? f : f?.code);
    if (!code || seenF.has(code)) return;
    seenF.add(code);
    const defaultLabel = code === 'SB' ? 'Semi Basement (SB)' : `Lantai ${code}`;
    const label = String(typeof f === 'string' ? defaultLabel : f?.label || defaultLabel).trim();
    const numericFallback = /^\d+$/.test(code) ? Number(code) : code === 'SB' ? 0 : idx + 1;
    const order = Number.isFinite(Number(f?.order)) ? Number(f.order) : numericFallback;
    floors.push({
      code,
      label: label || defaultLabel,
      order,
      active: f?.active !== false
    });
  });
  floors.sort((a, b) => a.order - b.order || a.code.localeCompare(b.code, 'id'));

  return {
    buildings: buildings.length > 0 ? buildings : DEFAULT_BUILDING_OPTIONS.map((b) => ({ ...b })),
    floors: floors.length > 0 ? floors : DEFAULT_FLOOR_OPTIONS.map((f) => ({ ...f }))
  };
}

let activeLocationConfig = normalizeLocationConfig(DEFAULT_LOCATION_CONFIG);

export function setDynamicLocationConfig(config) {
  activeLocationConfig = normalizeLocationConfig(config);
  return activeLocationConfig;
}

export function getDynamicLocationConfig() {
  return activeLocationConfig;
}

export function getBuildingOptions({ includeInactive = false } = {}) {
  return includeInactive
    ? activeLocationConfig.buildings
    : activeLocationConfig.buildings.filter((b) => b.active !== false);
}

export function getFloorOptions({ includeInactive = false } = {}) {
  return includeInactive
    ? activeLocationConfig.floors
    : activeLocationConfig.floors.filter((f) => f.active !== false);
}

export function normalizeFloor(value) {
  return normalizeFloorCode(value);
}

export function formatBuildingLabel(buildingId) {
  const id = normalizeBuildingId(buildingId);
  if (!id) return '';
  const found = activeLocationConfig.buildings.find((b) => b.id === id);
  return found?.label || `Gedung ${id}`;
}

export function formatFloorLabel(floor) {
  const f = normalizeFloor(floor);
  if (!f) return '';
  const found = activeLocationConfig.floors.find((item) => item.code === f);
  if (found?.label) return found.label;
  return f === 'SB' ? 'Semi Basement (SB)' : `Lantai ${f}`;
}

export function formatUnitLocation(unit) {
  const bId = normalizeBuildingId(unit?.building);
  const fCode = normalizeFloor(unit?.floor);
  if (!bId || !fCode) return '';
  return `${formatBuildingLabel(bId)} • ${formatFloorLabel(fCode)}`;
}

/**
 * Render <option> ruangan dikelompokkan per Gedung -> Lantai memakai <optgroup>.
 * Urutan grup mengikuti urutan Gedung & Lantai di konfigurasi dinamis.
 * @param {Array} units
 * @param {(u:object)=>string} renderOption fungsi pembentuk HTML <option>
 */
export function renderGroupedUnitOptions(units, renderOption) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const bOrderMap = new Map(activeLocationConfig.buildings.map((b, i) => [b.id, i]));
  const fOrderMap = new Map(activeLocationConfig.floors.map((f, i) => [f.code, i]));
  const groups = new Map();
  for (const u of units || []) {
    const bId = normalizeBuildingId(u?.building);
    const fCode = normalizeFloor(u?.floor);
    const hasLoc = Boolean(bId && fCode);
    const bIdx = hasLoc ? (bOrderMap.has(bId) ? bOrderMap.get(bId) : 900) : 999;
    const fIdx = hasLoc ? (fOrderMap.has(fCode) ? fOrderMap.get(fCode) : 900) : 999;
    const key = hasLoc
      ? `${String(bIdx).padStart(4, '0')}|${bId}|${String(fIdx).padStart(4, '0')}|${fCode}`
      : '9999|zz|9999|zz';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(u);
  }
  return [...groups.keys()]
    .sort()
    .map((key) => {
      const list = groups.get(key);
      const label = key.startsWith('9999|') ? 'Lokasi belum diatur' : formatUnitLocation(list[0]);
      return `<optgroup label="${esc(label)}">${list.map(renderOption).join('')}</optgroup>`;
    })
    .join('');
}

export const DEFAULT_SDM_CATEGORIES = [
  { id: 'asper', label: 'SDM Asper' },
  { id: 'cleaner', label: 'SDM Cleaner' },
  { id: 'keamanan', label: 'SDM Keamanan' },
  { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)' }
];

export const STAFFING_PLOT_ROLES = [
  { roleId: 'cleaner', label: 'Cleaner' },
  { roleId: 'keamanan', label: 'Keamanan' },
  { roleId: 'asper', label: 'Asper' },
  { roleId: 'porter', label: 'Porter' },
  { roleId: 'pramu_saji', label: 'Pramu Saji' }
];

export function createDefaultStaffingPlot(activeRoles = ['cleaner', 'keamanan', 'asper', 'porter', 'pramu_saji']) {
  const activeSet = new Set(activeRoles);
  const out = {};
  for (const r of STAFFING_PLOT_ROLES) {
    out[r.roleId] = {
      active: activeSet.has(r.roleId),
      quota: { P: 0, S: 0, M: 0 }
    };
  }
  return out;
}

export function normalizeStaffingPlot(rawPlot, rolesList = STAFFING_PLOT_ROLES) {
  const hasExplicit = rawPlot && typeof rawPlot === 'object' && Object.keys(rawPlot).length > 0;
  const knownIds = new Set((rolesList || STAFFING_PLOT_ROLES).map((r) => r.roleId));
  if (hasExplicit) {
    Object.keys(rawPlot).forEach((k) => knownIds.add(k));
  }
  const defaultActiveIds = new Set(STAFFING_PLOT_ROLES.map((r) => r.roleId));
  const parseQ = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.min(999, Math.round(n)) : 0;
  };
  const out = {};
  for (const roleId of knownIds) {
    const entry = rawPlot?.[roleId];
    // Jika ruangan sudah pernah disetup plotingnya, role kustom baru default = false sampai Admin mencentangnya.
    const active = hasExplicit ? Boolean(entry?.active) : defaultActiveIds.has(roleId);
    const rawQ = entry?.quota || {};
    out[roleId] = {
      active,
      quota: {
        P: parseQ(rawQ.P),
        S: parseQ(rawQ.S),
        M: parseQ(rawQ.M)
      }
    };
  }
  return out;
}

export function getActivePlottedRolesForUnit(unit, rolesList = STAFFING_PLOT_ROLES) {
  const targetRoles = Array.isArray(rolesList) && rolesList.length > 0 ? rolesList : STAFFING_PLOT_ROLES;
  const plot = normalizeStaffingPlot(unit?.staffingPlot, targetRoles);
  return targetRoles.filter((r) => plot[r.roleId]?.active).map((r) => r.roleId);
}

export function computeTotalPlottedQuotaByShift(units = [], shiftCode = 'P', rolesList = STAFFING_PLOT_ROLES) {
  const targetRoles = Array.isArray(rolesList) && rolesList.length > 0 ? rolesList : STAFFING_PLOT_ROLES;
  const shift = ['P', 'S', 'M'].includes(String(shiftCode || '').toUpperCase())
    ? String(shiftCode).toUpperCase()
    : 'P';
  const totals = {};
  for (const r of targetRoles) totals[r.roleId] = 0;
  for (const u of units || []) {
    if (u?.active === false) continue;
    const plot = normalizeStaffingPlot(u?.staffingPlot, targetRoles);
    for (const r of targetRoles) {
      if (plot[r.roleId]?.active) {
        totals[r.roleId] += Number(plot[r.roleId]?.quota?.[shift] || 0);
      }
    }
  }
  return totals;
}

export const DEFAULT_CLEANER_CHECK_ITEMS = [
  { id: 'lantai', label: 'Kondisi Lantai', core: true },
  { id: 'dinding', label: 'Kondisi Dinding', core: true },
  { id: 'langit_langit', label: 'Kondisi Langit-langit', core: true },
  { id: 'aroma', label: 'Aroma / Bau', core: true }
];

export const CLEANER_LOCATION_TYPES = [
  {
    id: 'ruang_tindakan',
    label: 'Ruang Tindakan / Pelayanan',
    extraChecks: [
      { id: 'permukaan_kaca', label: 'Permukaan / Kaca / Meja' },
      { id: 'sampah_medis', label: 'Tempat Sampah Medis & Non-Medis' }
    ]
  },
  {
    id: 'toilet',
    label: 'Toilet / Kamar Mandi',
    extraChecks: [
      { id: 'kloset_wastafel', label: 'Kloset, Urinoir & Wastafel' },
      { id: 'tisu_sabun', label: 'Stok Tisu & Sabun Cuci Tangan' },
      { id: 'sampah_toilet', label: 'Tempat Sampah Toilet' }
    ]
  },
  {
    id: 'ruang_rawat',
    label: 'Ruang Rawat / Observasi',
    extraChecks: [
      { id: 'kaca_jendela', label: 'Kaca, Jendela & Tirai' },
      { id: 'sampah_rawat', label: 'Tempat Sampah Medis & Non-Medis' }
    ]
  },
  {
    id: 'koridor',
    label: 'Koridor / Ruang Tunggu / Lobi',
    extraChecks: [
      { id: 'kaca_pintu', label: 'Kaca, Pintu & Kursi Tunggu' },
      { id: 'sampah_umum', label: 'Tempat Sampah Umum' }
    ]
  },
  {
    id: 'tps_limbah',
    label: 'Area Limbah / Spoelhoek / Janitor',
    extraChecks: [
      { id: 'bak_limbah', label: 'Bak Spoelhoek & Saluran Air' },
      { id: 'pemilahan_sampah', label: 'Pemilahan & Kebersihan Wadah Limbah' }
    ]
  },
  {
    id: 'umum',
    label: 'Area Umum Lainnya',
    extraChecks: []
  }
];

export const FACILITY_ISSUE_CATEGORIES = [
  'Air & Sanitasi',
  'Listrik & Lampu',
  'Bangunan / Plafon / Lantai',
  'Pintu / Jendela / Kunci',
  'AC / Ventilasi',
  'Lainnya'
];

export const FACILITY_ISSUE_URGENCIES = [
  { id: 'Ringan', label: 'Ringan', desc: 'Tidak mengganggu layanan langsung' },
  { id: 'Sedang', label: 'Sedang', desc: 'Mengganggu kenyamanan / kebersihan' },
  { id: 'Darurat', label: 'Darurat', desc: 'Membahayakan / menghambat layanan' }
];

export function getDefaultCheckItemsForLocationType(typeId = 'umum') {
  const matched = CLEANER_LOCATION_TYPES.find((t) => t.id === typeId);
  const extras = matched?.extraChecks || [];
  return [
    ...DEFAULT_CLEANER_CHECK_ITEMS.map(({ id, label }) => ({ id, label })),
    ...extras.map(({ id, label }) => ({ id, label }))
  ];
}

export function buildTemplateCleanerLocations(unitId = 'unit') {
  const slug = String(unitId || 'unit').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'unit';
  if (slug === 'igd') {
    return [
      {
        locationId: 'igd-triase',
        name: 'Ruang Triase',
        locationType: 'ruang_tindakan',
        zoneGroup: 'Zona A',
        order: 1,
        active: true,
        checkItems: getDefaultCheckItemsForLocationType('ruang_tindakan')
      },
      {
        locationId: 'igd-resusitasi',
        name: 'Ruang Resusitasi',
        locationType: 'ruang_tindakan',
        zoneGroup: 'Zona A',
        order: 2,
        active: true,
        checkItems: getDefaultCheckItemsForLocationType('ruang_tindakan')
      },
      {
        locationId: 'igd-observasi',
        name: 'Ruang Observasi',
        locationType: 'ruang_rawat',
        zoneGroup: 'Zona A',
        order: 3,
        active: true,
        checkItems: getDefaultCheckItemsForLocationType('ruang_rawat')
      },
      {
        locationId: 'igd-koridor',
        name: 'Koridor & Ruang Tunggu IGD',
        locationType: 'koridor',
        zoneGroup: 'Zona B',
        order: 4,
        active: true,
        checkItems: getDefaultCheckItemsForLocationType('koridor')
      },
      {
        locationId: 'igd-toilet-pasien',
        name: 'Toilet Pasien / Pengunjung',
        locationType: 'toilet',
        zoneGroup: 'Zona B',
        order: 5,
        active: true,
        checkItems: getDefaultCheckItemsForLocationType('toilet')
      },
      {
        locationId: 'igd-toilet-petugas',
        name: 'Toilet Petugas & Spoelhoek',
        locationType: 'toilet',
        zoneGroup: 'Zona B',
        order: 6,
        active: true,
        checkItems: getDefaultCheckItemsForLocationType('toilet')
      }
    ];
  }
  return [
    {
      locationId: `${slug}-ruang-utama`,
      name: 'Area Pelayanan Utama',
      locationType: 'ruang_tindakan',
      zoneGroup: 'Zona A',
      order: 1,
      active: true,
      checkItems: getDefaultCheckItemsForLocationType('ruang_tindakan')
    },
    {
      locationId: `${slug}-koridor`,
      name: 'Koridor & Ruang Tunggu',
      locationType: 'koridor',
      zoneGroup: 'Zona A',
      order: 2,
      active: true,
      checkItems: getDefaultCheckItemsForLocationType('koridor')
    },
    {
      locationId: `${slug}-toilet-pasien`,
      name: 'Toilet Pasien / Pengunjung',
      locationType: 'toilet',
      zoneGroup: 'Zona B',
      order: 3,
      active: true,
      checkItems: getDefaultCheckItemsForLocationType('toilet')
    },
    {
      locationId: `${slug}-toilet-petugas`,
      name: 'Toilet Petugas',
      locationType: 'toilet',
      zoneGroup: 'Zona B',
      order: 4,
      active: true,
      checkItems: getDefaultCheckItemsForLocationType('toilet')
    }
  ];
}

export const DEFAULT_INSTALLATIONS = [
  {
    installationId: 'inst-gawat-darurat',
    name: 'Instalasi Gawat Darurat',
    code: 'IGD',
    headName: '',
    description: 'Pelayanan kegawatdaruratan 24 jam',
    active: true
  },
  {
    installationId: 'inst-rawat-intensif',
    name: 'Instalasi Rawat Intensif',
    code: 'IRI',
    headName: '',
    description: 'Perawatan intensif (ICU, HCU / Stroke Unit)',
    active: true
  },
  {
    installationId: 'inst-bedah-sentral',
    name: 'Instalasi Bedah Sentral',
    code: 'IBS',
    headName: '',
    description: 'Layanan kamar operasi dan tindakan bedah',
    active: true
  },
  {
    installationId: 'inst-rawat-inap',
    name: 'Instalasi Rawat Inap',
    code: 'IRNA',
    headName: '',
    description: 'Seluruh gedung dan kelas perawatan rawat inap',
    active: true
  },
  {
    installationId: 'inst-rawat-jalan',
    name: 'Instalasi Rawat Jalan',
    code: 'IRJ',
    headName: '',
    description: 'Poliklinik rawat jalan',
    active: true
  },
  {
    installationId: 'inst-laboratorium',
    name: 'Instalasi Laboratorium',
    code: 'LAB',
    headName: '',
    description: 'Layanan penunjang laboratorium klinik',
    active: true
  },
  {
    installationId: 'inst-radiologi',
    name: 'Instalasi Radiologi',
    code: 'RAD',
    headName: '',
    description: 'Layanan pencitraan diagnostik',
    active: true
  },
  {
    installationId: 'inst-farmasi',
    name: 'Instalasi Farmasi',
    code: 'FARM',
    headName: '',
    description: 'Pengelolaan dan pelayanan kefarmasian',
    active: true
  },
  {
    installationId: 'inst-rehab-medik',
    name: 'Instalasi Rehabilitasi Medik',
    code: 'IRM',
    headName: '',
    description: 'Layanan fisioterapi dan rehabilitasi',
    active: true
  },
  {
    installationId: 'inst-gizi',
    name: 'Instalasi Gizi',
    code: 'GIZI',
    headName: '',
    description: 'Penyelenggaraan makanan dan nutrisi pasien',
    active: true
  },
  {
    installationId: 'inst-cssd-laundry',
    name: 'Instalasi CSSD & Laundry',
    code: 'CSSD',
    headName: '',
    description: 'Sterilisasi sentral dan pengelolaan linen',
    active: true
  },
  {
    installationId: 'inst-rekam-medis',
    name: 'Instalasi Rekam Medis & Admisi',
    code: 'RM',
    headName: '',
    description: 'Pendaftaran pasien dan manajemen rekam medis',
    active: true
  }
];

export const DEFAULT_UNITS = [
  {
    unitId: 'igd',
    name: 'IGD',
    group: 'Pelayanan Kritis',
    installationId: 'inst-gawat-darurat',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan area triase, bed & toilet' },
      { id: 'c2', label: 'Troli emergensi & alat medis utama' },
      { id: 'c3', label: 'Gas medis (O2 sentral/tabung) & listrik' },
      { id: 'c4', label: 'Keamanan akses pintu, CCTV & APAR' }
    ],
    cleanerLocations: buildTemplateCleanerLocations('igd')
  },
  {
    unitId: 'icu',
    name: 'ICU',
    group: 'Pelayanan Kritis',
    installationId: 'inst-rawat-intensif',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan ruang isolasi, bed ICU & permukaan kritis' },
      { id: 'c2', label: 'Ventilator, monitor pasien & troli emergensi' },
      { id: 'c3', label: 'Suplai O2 sentral, vakum & cadangan UPS' },
      { id: 'c4', label: 'Kontrol akses pengunjung & kelengkapan APD' }
    ]
  },
  {
    unitId: 'hcu',
    name: 'HCU / Stroke Unit',
    group: 'Pelayanan Kritis',
    installationId: 'inst-rawat-intensif',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan bed pemantauan & area nurse station' },
      { id: 'c2', label: 'Bedside monitor, syringe pump & troli emergensi' },
      { id: 'c3', label: 'Gas medis & suhu ruangan sesuai standar' },
      { id: 'c4', label: 'Keamanan akses ruangan & jalur evakuasi' }
    ]
  },
  {
    unitId: 'ok',
    name: 'Kamar Operasi (OK)',
    group: 'Pelayanan Kritis',
    installationId: 'inst-bedah-sentral',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Sterilitas & kebersihan ruang tindakan bedah' },
      { id: 'c2', label: 'Mesin anestesi, lampu operasi & instrumen steril' },
      { id: 'c3', label: 'Tekanan udara positif, HEPA filter & gas medis' },
      { id: 'c4', label: 'Kepatuhan zona steril & akses pintu OK' }
    ]
  },
  {
    unitId: 'ranap-a',
    name: 'Rawat Inap Gedung A',
    group: 'Rawat Inap',
    installationId: 'inst-rawat-inap',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan kamar pasien, koridor & kamar mandi' },
      { id: 'c2', label: 'Nurse call, bed rail & kelengkapan linen' },
      { id: 'c3', label: 'AC, penerangan, air bersih & gas medis' },
      { id: 'c4', label: 'Ketertiban jam besuk & keamanan lantai' }
    ]
  },
  {
    unitId: 'ranap-b',
    name: 'Rawat Inap Gedung B',
    group: 'Rawat Inap',
    installationId: 'inst-rawat-inap',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan kamar pasien, koridor & kamar mandi' },
      { id: 'c2', label: 'Nurse call, bed rail & kelengkapan linen' },
      { id: 'c3', label: 'AC, penerangan, air bersih & gas medis' },
      { id: 'c4', label: 'Ketertiban jam besuk & keamanan lantai' }
    ]
  },
  {
    unitId: 'ranap-vip',
    name: 'Rawat Inap VIP / VVIP',
    group: 'Rawat Inap',
    installationId: 'inst-rawat-inap',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan suite VIP, pantry & toilet' },
      { id: 'c2', label: 'Fasilitas elektronik, nurse call & linen premium' },
      { id: 'c3', label: 'Kesiapan pramusaji & ketepatan distribusi diet' },
      { id: 'c4', label: 'Privasi, akses kartu & keamanan area VIP' }
    ]
  },
  {
    unitId: 'rajal',
    name: 'Rawat Jalan / Poliklinik',
    group: 'Rawat Jalan',
    installationId: 'inst-rawat-jalan',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan ruang tunggu, poli & toilet umum' },
      { id: 'c2', label: 'Sistem antrean, layar panggilan & kursi roda' },
      { id: 'c3', label: 'AC, pencahayaan & penunjuk arah layanan' },
      { id: 'c4', label: 'Pengaturan alur pasien & keamanan lobi' }
    ]
  },
  {
    unitId: 'lab',
    name: 'Laboratorium',
    group: 'Penunjang Medis',
    installationId: 'inst-laboratorium',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan ruang sampling & pengolahan sampel' },
      { id: 'c2', label: 'Suhu kulkas reagen & kesiapan alat analyzer' },
      { id: 'c3', label: 'Pengelolaan limbah infeksius & benda tajam' },
      { id: 'c4', label: 'Keamanan akses lab & kelengkapan APD' }
    ]
  },
  {
    unitId: 'radiologi',
    name: 'Radiologi',
    group: 'Penunjang Medis',
    installationId: 'inst-radiologi',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan ruang CT-Scan, MRI, X-Ray & ruang tunggu' },
      { id: 'c2', label: 'Kesiapan modalitas pencitraan & suhu ruangan' },
      { id: 'c3', label: 'Lampu indikator radiasi & kelengkapan apron Pb' },
      { id: 'c4', label: 'Keamanan akses zona radiasi & alur porter' }
    ]
  },
  {
    unitId: 'farmasi',
    name: 'Farmasi',
    group: 'Penunjang Medis',
    installationId: 'inst-farmasi',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan area racik, gudang & loket obat' },
      { id: 'c2', label: 'Pemantauan suhu & kelembapan penyimpanan obat' },
      { id: 'c3', label: 'Sistem antrean resep & keamanan lemari narkotika' },
      { id: 'c4', label: 'Keamanan akses ruang farmasi & APAR' }
    ]
  },
  {
    unitId: 'rehab',
    name: 'Rehabilitasi Medik',
    group: 'Penunjang Medis',
    installationId: 'inst-rehab-medik',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan ruang fisioterapi, matras & toilet difabel' },
      { id: 'c2', label: 'Kelayakan alat terapi & keamanan pegangan tangan' },
      { id: 'c3', label: 'Lantai anti-slip kering & akses kursi roda lancar' },
      { id: 'c4', label: 'Kesiapan porter bantu mobilitas pasien' }
    ]
  },
  {
    unitId: 'gizi',
    name: 'Instalasi Gizi',
    group: 'Penunjang Non-Medis',
    installationId: 'inst-gizi',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Higiene dapur, area pemorsian & troli makan' },
      { id: 'c2', label: 'Suhu chiller/freezer & penyimpanan bahan pangan' },
      { id: 'c3', label: 'Kepatuhan APD pramusaji (hairnet, masker, sarung tangan)' },
      { id: 'c4', label: 'Keamanan instalasi gas dapur & APAR' }
    ]
  },
  {
    unitId: 'cssd',
    name: 'CSSD & Laundry',
    group: 'Penunjang Non-Medis',
    installationId: 'inst-cssd-laundry',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Pemisahan zona kotor, bersih & steril terjaga' },
      { id: 'c2', label: 'Fungsi autoclave, mesin cuci & pengering linen' },
      { id: 'c3', label: 'Ketersediaan stok linen bersih & instrumen steril' },
      { id: 'c4', label: 'Kepatuhan APD petugas & keamanan ruang mesin' }
    ]
  },
  {
    unitId: 'registrasi',
    name: 'Admisi & Rekam Medis',
    group: 'Pelayanan Umum',
    installationId: 'inst-rekam-medis',
    active: true,
    sdmCategories: DEFAULT_SDM_CATEGORIES,
    checklistItems: [
      { id: 'c1', label: 'Kebersihan konter pendaftaran, lobi & area tunggu' },
      { id: 'c2', label: 'Kesiapan perangkat komputer, printer & mesin antrean' },
      { id: 'c3', label: 'Kerahasiaan dokumen & keamanan ruang penyimpanan RM' },
      { id: 'c4', label: 'Keamanan lobi utama, CCTV & APAR' }
    ]
  }
];
