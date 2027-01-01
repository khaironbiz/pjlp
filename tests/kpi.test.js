import { describe, expect, it } from 'vitest';
import {
  aggregateReports,
  checkSdmAnomalyWarnings,
  computeReportMetrics
} from '../src/utils/kpi.js';
import {
  computeCleanerPerformanceRecap,
  computeCleanerReportSummary,
  getPerformanceGrade
} from '../src/services/cleanerReportService.js';
import { computePlanMetrics } from '../src/services/activityService.js';

describe('Supervisor Report KPI (kpi.js)', () => {
  it('computes SDM totals, briefing match, percentages, and findings accurately', () => {
    const metrics = computeReportMetrics({
      sdm: [
        { id: 'asper', label: 'SDM Asper', total: 10, rapi: 9, lengkap: 10, note: '1 sepatu tidak standar' },
        { id: 'cleaner', label: 'SDM Cleaner', total: 5, rapi: 6, lengkap: 5, note: '' } // rapi clamped to total=5
      ],
      briefing: { hadir: 12, terlambat: 2, absen: 1 },
      findings: [
        { category: 'Kebersihan', status: 'Closed' },
        { category: 'Sarpras', status: 'Open' }
      ]
    });

    expect(metrics.totalSDM).toBe(15);
    expect(metrics.totalRapi).toBe(14);
    expect(metrics.totalLengkap).toBe(15);
    expect(metrics.briefingTotal).toBe(15);
    expect(metrics.briefingMatch).toBe(true);
    expect(metrics.pctRapi).toBe(93.3);
    expect(metrics.pctLengkap).toBe(100);
    expect(metrics.pctBriefing).toBe(80);
    expect(metrics.openFindings).toBe(1);
    expect(metrics.closedFindings).toBe(1);
  });

  it('flags SDM rows with grooming/attribute gaps missing notes', () => {
    const warnings = checkSdmAnomalyWarnings([
      { id: 'asper', label: 'SDM Asper', total: 4, rapi: 3, lengkap: 4, note: '' },
      { id: 'cleaner', label: 'SDM Cleaner', total: 4, rapi: 3, lengkap: 4, note: 'Sudah ditegur' }
    ]);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('SDM Asper');
  });

  it('aggregates multiple shift reports across categories', () => {
    const agg = aggregateReports([
      {
        sdm: [{ id: 'cleaner', label: 'Cleaner', total: 4, rapi: 4, lengkap: 3 }],
        briefing: { hadir: 4 },
        findings: [{ category: 'Sanitasi', status: 'Closed' }]
      },
      {
        sdm: [{ id: 'cleaner', label: 'Cleaner', total: 6, rapi: 5, lengkap: 6 }],
        briefing: { hadir: 5 },
        findings: [{ category: 'Sanitasi', status: 'Open' }]
      }
    ]);

    expect(agg.totalShifts).toBe(2);
    expect(agg.sumTotalSDM).toBe(10);
    expect(agg.pctRapi).toBe(90);
    expect(agg.pctLengkap).toBe(90);
    expect(agg.pctBriefing).toBe(90);
    expect(agg.pctClosed).toBe(50);
    expect(agg.findingDistribution[0]).toEqual({ category: 'Sanitasi', count: 2 });
  });
});

describe('Cleaner Performance KPI (cleanerReportService.js)', () => {
  it('computes location completion and issue counts', () => {
    const summary = computeCleanerReportSummary([
      {
        checks: [
          { status: 'ok' },
          { status: 'ok' }
        ]
      },
      {
        checks: [
          { status: 'ok' },
          { status: 'issue' }
        ]
      },
      {
        checks: [
          { status: 'ok' },
          { status: 'pending' }
        ]
      }
    ]);

    expect(summary.totalLocations).toBe(3);
    expect(summary.checkedLocations).toBe(2);
    expect(summary.cleanLocations).toBe(1);
    expect(summary.issueLocations).toBe(1);
    expect(summary.completionPct).toBe(67);
  });

  it('computes weighted 40/30/30 cleaner performance score and grade', () => {
    const recap = computeCleanerPerformanceRecap({
      reports: [
        {
          date: '2027-01-01',
          unitId: 'igd',
          unitName: 'IGD',
          cleaner: { uid: 'c1', name: 'Budi' },
          status: 'approved',
          hadRevision: false,
          summary: { completionPct: 100, issueLocations: 0 }
        },
        {
          date: '2027-01-02',
          unitId: 'igd',
          unitName: 'IGD',
          cleaner: { uid: 'c1', name: 'Budi' },
          status: 'revision',
          hadRevision: true,
          summary: { completionPct: 80, issueLocations: 1 }
        }
      ],
      rosterMap: {
        '2027-01-01': { shifts: { P: [{ uid: 'c1', name: 'Budi' }] } },
        '2027-01-02': { shifts: { P: [{ uid: 'c1', name: 'Budi' }] } }
      }
    });

    const budi = recap.byCleaner[0];
    // avgCompletion = 90 (40% -> 36), compliance = 100 (30% -> 30), firstPassApproval = 50 (30% -> 15) => 81
    expect(budi.avgCompletionPct).toBe(90);
    expect(budi.compliancePct).toBe(100);
    expect(budi.approvalRatePct).toBe(50);
    expect(budi.score).toBe(81);
    expect(budi.grade.label).toBe('Baik');
    expect(getPerformanceGrade(95).label).toBe('Sangat Baik');
    expect(getPerformanceGrade(50).label).toBe('Perlu Pembinaan');
  });
});

describe('Daily Activity Plan Metrics (activityService.js)', () => {
  it('computes achievement percentage capped at 200%', () => {
    const normal = computePlanMetrics({
      status: 'submitted',
      items: [
        { plannedQty: 5, actualQty: 4 },
        { plannedQty: 5, actualQty: 6 }
      ]
    });
    expect(normal.totalPlannedQty).toBe(10);
    expect(normal.totalActualQty).toBe(10);
    expect(normal.achievementPct).toBe(100);
    expect(normal.hasRealization).toBe(true);

    const capped = computePlanMetrics({
      status: 'submitted',
      items: [{ plannedQty: 2, actualQty: 10 }]
    });
    expect(capped.achievementPct).toBe(200);
  });
});
