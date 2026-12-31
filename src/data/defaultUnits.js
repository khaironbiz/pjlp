export const DEFAULT_SDM_CATEGORIES = [
  { id: 'asper', label: 'SDM Asper' },
  { id: 'cleaner', label: 'SDM Cleaner' },
  { id: 'keamanan', label: 'SDM Keamanan' },
  { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)' }
];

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
    ]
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
