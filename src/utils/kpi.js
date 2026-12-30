export function clampNonNegativeInt(val) {
  const num = parseInt(val, 10);
  if (!Number.isFinite(num) || num < 0) return 0;
  return num;
}

export function normalizeSdmRow(row) {
  const total = clampNonNegativeInt(row.total);
  const rapi = Math.min(clampNonNegativeInt(row.rapi), total);
  const lengkap = Math.min(clampNonNegativeInt(row.lengkap), total);
  return {
    id: row.id,
    label: row.label,
    total,
    rapi,
    lengkap,
    note: row.note || ''
  };
}

export function computeReportMetrics(report) {
  const sdmList = Array.isArray(report.sdm) ? report.sdm.map(normalizeSdmRow) : [];
  let totalSDM = 0;
  let totalRapi = 0;
  let totalLengkap = 0;

  for (const row of sdmList) {
    totalSDM += row.total;
    totalRapi += row.rapi;
    totalLengkap += row.lengkap;
  }

  const hadir = clampNonNegativeInt(report.briefing?.hadir);
  const terlambat = clampNonNegativeInt(report.briefing?.terlambat);
  const absen = clampNonNegativeInt(report.briefing?.absen);
  const briefingTotal = hadir + terlambat + absen;

  const pctRapi = totalSDM > 0 ? Number(((totalRapi / totalSDM) * 100).toFixed(1)) : 0;
  const pctLengkap = totalSDM > 0 ? Number(((totalLengkap / totalSDM) * 100).toFixed(1)) : 0;
  const pctBriefing = totalSDM > 0 ? Number(((hadir / totalSDM) * 100).toFixed(1)) : 0;

  const findings = Array.isArray(report.findings) ? report.findings : [];
  const totalFindings = findings.length;
  const openFindings = findings.filter((f) => f.status !== 'Closed').length;
  const closedFindings = totalFindings - openFindings;

  return {
    totalSDM,
    totalRapi,
    totalLengkap,
    tidakRapi: Math.max(0, totalSDM - totalRapi),
    tidakLengkap: Math.max(0, totalSDM - totalLengkap),
    hadir,
    terlambat,
    absen,
    briefingTotal,
    briefingMatch: totalSDM === briefingTotal,
    pctRapi,
    pctLengkap,
    pctBriefing,
    totalFindings,
    openFindings,
    closedFindings
  };
}

export function checkSdmAnomalyWarnings(sdmList) {
  const warnings = [];
  for (const raw of sdmList || []) {
    const row = normalizeSdmRow(raw);
    const tidakRapi = row.total - row.rapi;
    const tidakLengkap = row.total - row.lengkap;
    if ((tidakRapi > 0 || tidakLengkap > 0) && !String(row.note || '').trim()) {
      warnings.push(
        `${row.label}: ada ${tidakRapi} tidak rapi / ${tidakLengkap} atribut tidak lengkap tanpa keterangan.`
      );
    }
  }
  return warnings;
}

export function aggregateReports(reports) {
  let totalShifts = 0;
  let sumTotalSDM = 0;
  let sumRapi = 0;
  let sumLengkap = 0;
  let sumHadir = 0;
  let totalFindings = 0;
  let closedFindings = 0;
  let openFindings = 0;

  const sdmByCategory = {};
  const findingsByCategory = {};

  for (const r of reports || []) {
    totalShifts += 1;
    const sdm = Array.isArray(r.sdm) ? r.sdm : [];
    for (const raw of sdm) {
      const row = normalizeSdmRow(raw);
      sumTotalSDM += row.total;
      sumRapi += row.rapi;
      sumLengkap += row.lengkap;

      if (!sdmByCategory[row.id]) {
        sdmByCategory[row.id] = {
          id: row.id,
          label: row.label,
          total: 0,
          rapi: 0,
          lengkap: 0
        };
      }
      sdmByCategory[row.id].total += row.total;
      sdmByCategory[row.id].rapi += row.rapi;
      sdmByCategory[row.id].lengkap += row.lengkap;
    }

    sumHadir += clampNonNegativeInt(r.briefing?.hadir);

    const findings = Array.isArray(r.findings) ? r.findings : [];
    for (const f of findings) {
      totalFindings += 1;
      if (f.status === 'Closed') closedFindings += 1;
      else openFindings += 1;
      const cat = f.category || 'Lainnya';
      findingsByCategory[cat] = (findingsByCategory[cat] || 0) + 1;
    }
  }

  const pctRapi = sumTotalSDM > 0 ? Number(((sumRapi / sumTotalSDM) * 100).toFixed(1)) : 0;
  const pctLengkap = sumTotalSDM > 0 ? Number(((sumLengkap / sumTotalSDM) * 100).toFixed(1)) : 0;
  const pctBriefing = sumTotalSDM > 0 ? Number(((sumHadir / sumTotalSDM) * 100).toFixed(1)) : 0;
  const pctClosed = totalFindings > 0 ? Number(((closedFindings / totalFindings) * 100).toFixed(1)) : 100;

  const sdmCategoryStats = Object.values(sdmByCategory).map((c) => ({
    ...c,
    pctRapi: c.total > 0 ? Number(((c.rapi / c.total) * 100).toFixed(1)) : 0,
    pctLengkap: c.total > 0 ? Number(((c.lengkap / c.total) * 100).toFixed(1)) : 0
  }));

  const findingDistribution = Object.entries(findingsByCategory)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalShifts,
    sumTotalSDM,
    sumRapi,
    sumLengkap,
    sumHadir,
    pctRapi,
    pctLengkap,
    pctBriefing,
    totalFindings,
    closedFindings,
    openFindings,
    pctClosed,
    sdmCategoryStats,
    findingDistribution
  };
}

export function aggregateByMonth(reports) {
  const buckets = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    reports: []
  }));
  for (const r of reports || []) {
    const m = Number(r.month);
    if (m >= 1 && m <= 12) {
      buckets[m - 1].reports.push(r);
    }
  }
  return buckets.map((b) => ({
    month: b.month,
    ...aggregateReports(b.reports)
  }));
}

export function aggregateByUnit(reports, unitsMap = {}) {
  const grouped = {};
  for (const r of reports || []) {
    const uid = r.unitId || 'unknown';
    if (!grouped[uid]) {
      grouped[uid] = {
        unitId: uid,
        unitName: r.unit || unitsMap[uid]?.name || uid,
        reports: []
      };
    }
    grouped[uid].reports.push(r);
  }
  return Object.values(grouped)
    .map((g) => ({
      unitId: g.unitId,
      unitName: g.unitName,
      ...aggregateReports(g.reports)
    }))
    .sort((a, b) => b.pctRapi - a.pctRapi);
}
