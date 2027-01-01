import { formatDateID, formatPct, getMonthNameID } from './format.js';
import { computeReportMetrics } from './kpi.js';

export function buildWhatsAppText(report) {
  const m = computeReportMetrics(report);
  const lines = [
    `*LAPORAN SUPERVISOR SHIFT — ${report.unit || report.unitId}*`,
    `Tanggal: ${formatDateID(report.date)} | Shift: ${report.shift}`,
    `Waktu Lapor: ${report.reportTime || '-'}`,
    `Pembuat Laporan: ${report.supervisor?.name || '-'}`,
    '',
    '*A. KONDISI UMUM*',
    `- Kebersihan: ${report.conditions?.cleanliness || '-'}`,
    `- Fasilitas: ${report.conditions?.facility || '-'}`,
    `- Keamanan: ${report.conditions?.security || '-'}`,
    '',
    '*B. KEPATUHAN SDM*',
    `- Total SDM: ${m.totalSDM} orang`,
    `- Grooming Rapi: ${m.totalRapi}/${m.totalSDM} (${formatPct(m.pctRapi)})`,
    `- Atribut Lengkap: ${m.totalLengkap}/${m.totalSDM} (${formatPct(m.pctLengkap)})`
  ];

  for (const row of report.sdm || []) {
    const notePart = row.note ? ` | Ket: ${row.note}` : '';
    lines.push(`  • ${row.label}: ${row.total} org (Rapi ${row.rapi}, Lengkap ${row.lengkap})${notePart}`);
  }

  lines.push(
    '',
    '*C. BRIEFING SHIFT*',
    `- Hadir Tepat Waktu: ${m.hadir} (${formatPct(m.pctBriefing)}) | Terlambat: ${m.terlambat} | Absen: ${m.absen}`,
    `- Status Kecocokan: ${m.briefingMatch ? 'Cocok' : 'Cek ulang'}`
  );
  if (report.briefing?.note) {
    lines.push(`- Catatan: ${report.briefing.note}`);
  }

  const issueChecks = (report.checklist || []).filter((c) => c.status !== 'Baik');
  lines.push('', '*D. CEKLIS KRITIS*');
  if (issueChecks.length === 0) {
    lines.push('- Seluruh item ceklis kritis dalam kondisi Baik.');
  } else {
    for (const c of issueChecks) {
      lines.push(`- ${c.label}: ${c.status}${c.note ? ` (${c.note})` : ''}`);
    }
  }

  lines.push('', `*E. TEMUAN / KOMPLAIN (${m.totalFindings} total, ${m.openFindings} belum selesai)*`);
  if (!report.findings || report.findings.length === 0) {
    lines.push('- Nihil.');
  } else {
    report.findings.forEach((f, idx) => {
      lines.push(
        `${idx + 1}. [${f.time || '-'}] ${f.category} (${f.status}) — ${f.detail} | Tindak lanjut: ${f.action || '-'} | PIC: ${f.pic || '-'}`
      );
    });
  }

  lines.push(
    '',
    '*F. HANDOVER SHIFT BERIKUTNYA*',
    report.handover || '-',
    '',
    `Pembuat Laporan: ${report.supervisor?.name || '-'}`,
    `Penerima Shift Berikutnya: ${report.validation?.receiverName || '-'}`
  );
  if (report.validation?.managerName) {
    lines.push(`Koordinator / Ka.Ru: ${report.validation.managerName}`);
  }
  return lines.join('\n');
}

export async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback di bawah
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function csvEscape(val) {
  let s = val === null || val === undefined ? '' : String(val);
  // Cegah CSV Formula Injection saat dibuka di Excel/spreadsheet
  if (/^[=+@\t\r]|^-.+/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerCsvDownload(filename, rows) {
  const csvContent = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadReportCsv(report) {
  const m = computeReportMetrics(report);
  const rows = [
    ['LAPORAN SUPERVISOR SHIFT', report.unit || report.unitId],
    ['Tanggal', report.date, 'Shift', report.shift, 'Waktu Lapor', report.reportTime || '-'],
    ['Supervisor', report.supervisor?.name || '-', 'NIP', report.supervisor?.nip || '-'],
    ['Kebersihan', report.conditions?.cleanliness || '-', 'Fasilitas', report.conditions?.facility || '-', 'Keamanan', report.conditions?.security || '-'],
    [],
    ['Kategori SDM', 'Total', 'Rapi', 'Tidak Rapi', 'Lengkap', 'Tidak Lengkap', 'Keterangan']
  ];
  for (const row of report.sdm || []) {
    rows.push([
      row.label,
      row.total,
      row.rapi,
      row.total - row.rapi,
      row.lengkap,
      row.total - row.lengkap,
      row.note || ''
    ]);
  }
  rows.push(['TOTAL', m.totalSDM, m.totalRapi, m.tidakRapi, m.totalLengkap, m.tidakLengkap, `Rapi ${formatPct(m.pctRapi)} | Lengkap ${formatPct(m.pctLengkap)}`]);
  rows.push([]);
  rows.push(['Briefing Hadir', m.hadir, 'Terlambat', m.terlambat, 'Absen', m.absen, `Tepat Waktu ${formatPct(m.pctBriefing)}`]);
  rows.push([]);
  rows.push(['Ceklis Kritis', 'Status', 'Catatan']);
  for (const c of report.checklist || []) {
    rows.push([c.label, c.status, c.note || '']);
  }
  rows.push([]);
  rows.push(['Waktu', 'Kategori Temuan', 'Kronologi (Tanpa PII)', 'Tindak Lanjut', 'Status', 'PIC']);
  for (const f of report.findings || []) {
    rows.push([f.time || '', f.category || '', f.detail || '', f.action || '', f.status || '', f.pic || '']);
  }
  rows.push([]);
  rows.push(['Handover', report.handover || '']);

  const fname = `laporan-shift_${report.unitId || 'unit'}_${report.date || 'tgl'}_${report.shiftCode || 'S'}.csv`;
  triggerCsvDownload(fname, rows);
}

export function downloadReportsListCsv(reports, filename = 'riwayat-laporan-shift.csv') {
  const rows = [
    [
      'Tanggal',
      'Shift',
      'Ruangan',
      'Supervisor',
      'Total SDM',
      '% Grooming Rapi',
      '% Atribut Lengkap',
      '% Briefing Tepat Waktu',
      'Total Temuan',
      'Temuan Terbuka',
      'Status Kunci',
      'Handover'
    ]
  ];
  for (const r of reports || []) {
    const m = computeReportMetrics(r);
    rows.push([
      r.date,
      r.shift,
      r.unit || r.unitId,
      r.supervisor?.name || '-',
      m.totalSDM,
      formatPct(m.pctRapi),
      formatPct(m.pctLengkap),
      formatPct(m.pctBriefing),
      m.totalFindings,
      m.openFindings,
      r.validation?.locked ? 'Terkunci / Disetujui' : 'Terbuka',
      r.handover || ''
    ]);
  }
  triggerCsvDownload(filename, rows);
}

export function buildMissingReminderWhatsAppText({
  date,
  shiftCode,
  missingByShift,
  draftByShift = {},
  briefingStatusByShift = {},
  scheduledByShift = {}
}) {
  const lines = [
    `*PENGINGAT KEPATUHAN OPERASIONAL SHIFT (v2)*`,
    `Tanggal: ${formatDateID(date)}`
  ];

  const shiftLabels = {
    P: 'Shift Pagi (P)',
    S: 'Shift Siang (S)',
    M: 'Shift Malam (M)'
  };

  const targetShifts = shiftCode === 'ALL' ? ['P', 'S', 'M'] : [shiftCode];
  let totalPending = 0;

  for (const code of targetShifts) {
    const missingList = missingByShift[code] || [];
    const draftList = draftByShift[code] || [];
    const briefingStatus = briefingStatusByShift[code] || '';
    totalPending += missingList.length + draftList.length;

    const spvNote = scheduledByShift[code] ? ` — Jaga: ${scheduledByShift[code]}` : '';
    lines.push('', `*${shiftLabels[code]}${spvNote}*`);
    if (briefingStatus) {
      lines.push(`• Status Shift: ${briefingStatus}`);
    }

    if (missingList.length === 0 && draftList.length === 0) {
      lines.push('• Inspeksi Ruangan: Semua ruangan sudah selesai diinspeksi. Terima kasih!');
    } else {
      if (missingList.length > 0) {
        lines.push(`• Belum Diinspeksi (${missingList.length} ruangan):`);
        missingList.forEach((u, idx) => {
          lines.push(`  ${idx + 1}. ${u.name}`);
        });
      }
      if (draftList.length > 0) {
        lines.push(`• Masih Draft / Belum Diselesaikan (${draftList.length} ruangan):`);
        draftList.forEach((u, idx) => {
          lines.push(`  ${idx + 1}. ${u.name}`);
        });
      }
    }
  }

  if (totalPending > 0) {
    lines.push(
      '',
      'Mohon kesediaan Supervisor terkait untuk segera melengkapi Briefing, Inspeksi Lapangan, dan Handover Shift. Terima kasih.'
    );
  }
  return lines.join('\n');
}

export function downloadJsonBackup(payload, filename = 'backup-laporan-supervisor.json') {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadUsersCsv(users, filename = 'daftar-users-pjlp.csv') {
  const rows = [
    ['Nama Lengkap', 'Username', 'Email', 'NIP', 'Jenis Kelamin', 'Tanggal Lahir', 'Nomor WhatsApp', 'Role', 'Ruangan', 'Status']
  ];
  for (const u of users || []) {
    const roles = Array.isArray(u.roles) && u.roles.length > 0 ? u.roles : u.role ? [u.role] : [];
    const hasAllUnits = roles.includes('admin') || roles.includes('manajemen');
    const status = u.isInvite
      ? 'Menunggu Login Google'
      : u.role === 'guest' || u.approvalStatus === 'pending'
        ? 'Menunggu Validasi'
        : u.approvalStatus === 'rejected'
          ? 'Ditolak'
          : u.active !== false
            ? 'Aktif'
            : 'Nonaktif';
    rows.push([
      u.displayName || '',
      u.username || '',
      u.email || '',
      u.nip || '',
      u.gender || '',
      u.birthDate || '',
      u.whatsapp || '',
      roles.join('; '),
      hasAllUnits ? 'Semua Ruangan' : (u.units || []).join('; '),
      status
    ]);
  }
  triggerCsvDownload(filename, rows);
}

export function downloadYearlyRecapCsv(monthlyRows, year, unitLabel) {
  const rows = [
    [`REKAP TAHUNAN ${year} — ${unitLabel}`],
    [],
    ['Bulan', 'Total Shift', 'Total SDM', '% Grooming Rapi', '% Atribut Lengkap', '% Briefing Tepat Waktu', 'Total Temuan', 'Temuan Closed', 'Temuan Terbuka']
  ];
  for (const m of monthlyRows) {
    rows.push([
      getMonthNameID(m.month),
      m.totalShifts,
      m.sumTotalSDM,
      formatPct(m.pctRapi),
      formatPct(m.pctLengkap),
      formatPct(m.pctBriefing),
      m.totalFindings,
      m.closedFindings,
      m.openFindings
    ]);
  }
  triggerCsvDownload(`rekap-tahunan_${year}_${unitLabel.replace(/\s+/g, '-').toLowerCase()}.csv`, rows);
}

export function downloadAuditLogsCsv(logs, filename = 'audit-log-aktivitas.csv') {
  const rows = [
    ['Waktu', 'Petugas', 'Role', 'Aksi', 'Target', 'Keterangan']
  ];
  for (const l of logs || []) {
    const dt = l.timestamp ? new Date(l.timestamp).toLocaleString('id-ID') : '-';
    rows.push([
      dt,
      l.actorName || '-',
      l.actorRole || '-',
      l.action || '-',
      l.target || '-',
      l.detail || '-'
    ]);
  }
  triggerCsvDownload(filename, rows);
}

export function downloadDailyPlansCsv(plans, filename = 'rekap-kegiatan-pjlp.csv') {
  const statusMap = {
    planned: 'Perencanaan',
    draft_realization: 'Draft Realisasi',
    submitted: 'Menunggu Verifikasi',
    approved: 'Disetujui',
    revision: 'Perlu Revisi'
  };
  const rows = [
    [
      'Tanggal',
      'Shift',
      'Role',
      'Nama Petugas',
      'Jumlah Kegiatan',
      'Total Target Qty',
      'Total Realisasi Qty',
      'Capaian (%)',
      'Status',
      'Diverifikasi Oleh',
      'Catatan Perencanaan',
      'Catatan Realisasi',
      'Catatan Verifikasi'
    ]
  ];
  for (const p of plans || []) {
    const items = Array.isArray(p.items) ? p.items : [];
    const target = items.reduce((s, it) => s + (Number(it.plannedQty) || 0), 0);
    const actual = items.reduce((s, it) => s + (Number(it.actualQty) || 0), 0);
    const pct = target > 0 ? Math.min(200, Math.round((actual / target) * 100)) : 0;
    rows.push([
      p.date || '',
      p.shiftLabel || p.shiftCode || '',
      (p.roleId || '').toUpperCase(),
      p.userName || '',
      items.length,
      target,
      actual,
      `${pct}%`,
      statusMap[p.status] || p.status || '',
      p.verifiedByName || '-',
      p.note || '',
      p.realizationNote || '',
      p.verificationNote || ''
    ]);
  }
  triggerCsvDownload(filename, rows);
}

export function downloadV2InspectionsCsv(
  inspections,
  dynamicRoles = [],
  filename = 'rekap-inspeksi-shift-v2.csv'
) {
  const roleHeaders = dynamicRoles.map((r) => `Skor ${r.label} (%)`);
  const rows = [
    [
      'Tanggal',
      'Shift',
      'Ruangan',
      'Supervisor',
      'Status Inspeksi',
      'Verifikasi Ka.Ru',
      'Skor Gabungan (%)',
      ...roleHeaders,
      'Temuan Kritis',
      'Kondisi Sarpras',
      'Catatan Handover'
    ]
  ];
  for (const insp of inspections || []) {
    const roleScores = dynamicRoles.map((r) => {
      const ev = insp.serviceEvaluations?.[r.roleId];
      if (!ev?.applicable || ev.scorePct === null || ev.scorePct === undefined) return '-';
      return formatPct(ev.scorePct);
    });
    const karuStatus = insp.validation?.locked
      ? `Disetujui (${insp.validation?.approvedByName || 'Ka.Ru'})`
      : 'Menunggu Ka.Ru';
    rows.push([
      insp.date || '',
      insp.shiftCode || '',
      insp.unitName || insp.unitId || '',
      insp.inspector?.name || '-',
      insp.status === 'completed' ? 'Selesai' : 'Draft',
      karuStatus,
      insp.overallScorePct !== null && insp.overallScorePct !== undefined
        ? formatPct(insp.overallScorePct)
        : '-',
      ...roleScores,
      Number(insp.totalCriticalIssues || 0),
      insp.facilitySummary?.condition || 'Normal',
      insp.unitHandoverNote || ''
    ]);
  }
  triggerCsvDownload(filename, rows);
}

export function downloadV2YearlyRecapCsv(monthlyRows, year, scopeLabel) {
  const rows = [
    [`REKAP OPERASIONAL SHIFT TAHUNAN ${year} — ${scopeLabel}`],
    [],
    [
      'Bulan',
      'Shift Briefing',
      'Inspeksi Ruangan',
      'Kunci Ka.Ru',
      '% Kehadiran',
      '% Grooming Rapi',
      '% Atribut Lengkap',
      'Rata-rata Skor Pelayanan (%)',
      'Temuan Kritis',
      'Total Insiden',
      'Insiden Closed',
      'Insiden Terbuka'
    ]
  ];
  for (const m of monthlyRows || []) {
    rows.push([
      getMonthNameID(m.month),
      m.totalBriefings,
      m.totalInspections,
      m.lockedInspections,
      m.pctKehadiran !== null ? formatPct(m.pctKehadiran) : '-',
      m.pctGrooming !== null ? formatPct(m.pctGrooming) : '-',
      m.pctAtribut !== null ? formatPct(m.pctAtribut) : '-',
      m.avgScorePct !== null ? formatPct(m.avgScorePct) : '-',
      m.totalCriticals,
      m.totalIncidents,
      m.closedIncidents,
      m.openIncidents
    ]);
  }
  triggerCsvDownload(
    `rekap-shift-tahunan-v2_${year}_${String(scopeLabel || 'all').replace(/\s+/g, '-').toLowerCase()}.csv`,
    rows
  );
}
