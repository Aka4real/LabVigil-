import { useEffect, useMemo, useState } from 'react';
import { GlossaryTooltip } from '../components/GlossaryTooltip';
import { FastPanelEntryDrawer, PanelEntryRow } from '../components/FastPanelEntryDrawer';
import { QcTelemetryHistoryCard } from '../components/QcTelemetryHistoryCard';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

interface TodayBenchViewProps {
  labId: string;
  onOpenCharts?: (assayId: string) => void;
  onOpenTickets?: () => void;
}

const CHIP_META: Record<
  string,
  { icon: string; label: string; bg: string; color: string; border: string }
> = {
  cleared: { icon: '✓', label: 'Cleared', bg: '#ECFDF3', color: '#067647', border: '#ABEFC6' },
  passed_after_retry: { icon: '✓', label: 'Passed after retry', bg: '#ECFDF3', color: '#067647', border: '#ABEFC6' },
  warning: { icon: '!', label: 'Warning', bg: '#FFFAEB', color: '#B54708', border: '#FEDF89' },
  due: { icon: '○', label: 'Pending / Due', bg: '#F2F4F7', color: '#344054', border: '#D0D5DD' },
  overdue: { icon: '⏱', label: 'Overdue', bg: '#FFFAEB', color: '#B54708', border: '#FDB022' },
  retrying: { icon: '↻', label: 'Retry required', bg: '#FEF3F2', color: '#B42318', border: '#FECDCA' },
  not_cleared: { icon: '✕', label: 'Not cleared', bg: '#FEF3F2', color: '#B42318', border: '#FECDCA' },
};

/**
 * Today Bench Workspace (`views/TodayBenchView.tsx`).
 * Answers the 4 plain-language daily questions with colour-blind-safe
 * traffic-light chips (word + icon + colour) filterable by department/analyzer.
 */
export function TodayBenchView({ labId, onOpenCharts, onOpenTickets }: TodayBenchViewProps) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof qmsApi.listTodayBenchBoard>>['items']>([]);
  const [summary, setSummary] = useState({
    dueToday: 0,
    failingCount: 0,
    retryingCount: 0,
    clearedCount: 0,
    overdueCount: 0,
    noCalibrationCount: 0,
  });
  const [deptFilter, setDeptFilter] = useState('');
  const [analyzerFilter, setAnalyzerFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const loadBoard = async () => {
    if (!labId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await qmsApi.listTodayBenchBoard(labId);
      setItems(res.items);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Today board.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBoard();
  }, [labId]);

  const departments = useMemo(
    () => Array.from(new Set(items.map((i) => i.department))).filter(Boolean),
    [items],
  );
  const analyzers = useMemo(
    () => Array.from(new Set(items.map((i) => i.analyzerId))).filter(Boolean),
    [items],
  );

  const filtered = useMemo(
    () =>
      items.filter((i) => {
        if (deptFilter && i.department !== deptFilter) return false;
        if (analyzerFilter && i.analyzerId !== analyzerFilter) return false;
        return true;
      }),
    [items, deptFilter, analyzerFilter],
  );

  const drawerRows: PanelEntryRow[] = useMemo(
    () =>
      filtered.slice(0, 12).map((i) => ({
        assayId: i.assayId,
        code: i.code,
        name: i.name,
        qcEventId: i.qcEvent?.id ?? null,
        reagentLotId: `lot-${i.code.toLowerCase()}`,
        controlLotL1Id: `ctrl-l1-${i.code.toLowerCase()}`,
        controlLotL2Id: `ctrl-l2-${i.code.toLowerCase()}`,
        l1Target: { mean: 100, sd: 5 },
        l2Target: { mean: 200, sd: 10 },
        isRetrying: i.statusChip === 'retrying' || i.statusChip === 'not_cleared',
      })),
    [filtered],
  );

  return (
    <section aria-label="Today QC Bench">
      <div className="lv-card" style={{ marginBottom: 16 }}>
        <div className="lv-card-header">
          <div>
            <h2 className="lv-card-title">
              Today&apos;s Bench <GlossaryTooltip term="QC" />
            </h2>
            <p className="lv-card-subtitle">{EN_COPY.compliancePosture}</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="lv-btn lv-btn-secondary" onClick={() => void loadBoard()} disabled={loading}>
              Refresh
            </button>
            <button type="button" className="lv-btn lv-btn-primary" onClick={() => setDrawerOpen(true)} disabled={filtered.length === 0}>
              Fast Panel Entry
            </button>
          </div>
        </div>

        {/* Four plain-language dashboard questions */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          <div className="lv-card" style={{ padding: 14 }}>
            <div className="lv-muted" style={{ fontSize: 12 }}>{EN_COPY.dashboardQuestions.dueToday}</div>
            <div className="lv-mono" style={{ fontSize: 28, fontWeight: 700 }}>{summary.dueToday + summary.overdueCount}</div>
            <div style={{ fontSize: 12 }}>{summary.overdueCount} overdue • {summary.clearedCount} cleared</div>
          </div>
          <div className="lv-card" style={{ padding: 14 }}>
            <div className="lv-muted" style={{ fontSize: 12 }}>{EN_COPY.dashboardQuestions.anythingFailing}</div>
            <div className="lv-mono" style={{ fontSize: 28, fontWeight: 700, color: summary.failingCount > 0 ? '#B42318' : '#067647' }}>
              {summary.failingCount}
            </div>
            <div style={{ fontSize: 12 }}>{summary.retryingCount} retrying now</div>
          </div>
          <div className="lv-card" style={{ padding: 14 }}>
            <div className="lv-muted" style={{ fontSize: 12 }}>{EN_COPY.dashboardQuestions.atRisk}</div>
            <div className="lv-mono" style={{ fontSize: 28, fontWeight: 700, color: summary.noCalibrationCount > 0 ? '#B54708' : undefined }}>
              {summary.noCalibrationCount}
            </div>
            <div style={{ fontSize: 12 }}>missing valid calibration</div>
          </div>
          <div className="lv-card" style={{ padding: 14 }}>
            <div className="lv-muted" style={{ fontSize: 12 }}>{EN_COPY.dashboardQuestions.needsApproval}</div>
            <div className="lv-mono" style={{ fontSize: 28, fontWeight: 700 }}>{summary.failingCount}</div>
            {onOpenTickets && (
              <button type="button" className="lv-btn lv-btn-secondary" style={{ marginTop: 4 }} onClick={onOpenTickets}>
                Review tickets
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <div className="lv-alert lv-alert-error" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="lv-card">
        <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h3 className="lv-card-title">Assay Clearance Board</h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select aria-label="Filter by department" className="lv-input" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
              <option value="">All departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select aria-label="Filter by analyser" className="lv-input" value={analyzerFilter} onChange={(e) => setAnalyzerFilter(e.target.value)}>
              <option value="">All analysers</option>
              {analyzers.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
        </div>

        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Assay</th>
                <th>Dept / Analyser</th>
                <th>Status</th>
                <th>Calibration</th>
                <th>Attempts</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="lv-muted" style={{ textAlign: 'center', padding: 20 }}>
                    {loading ? 'Loading bench board…' : 'No active QC assays found for the selected filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const chip = CHIP_META[item.statusChip] ?? CHIP_META.due!;
                  return (
                    <tr key={item.assayId}>
                      <td>
                        <strong>{item.code}</strong>
                        <div className="lv-muted" style={{ fontSize: 12 }}>{item.name}</div>
                        {item.tags.map((tag) => (
                          <span key={tag} className="lv-meta-tag" style={{ marginRight: 4, fontSize: 11 }}>{tag}</span>
                        ))}
                      </td>
                      <td>
                        <div>{item.department}</div>
                        <div className="lv-muted" style={{ fontSize: 12 }}>{item.analyzerId}</div>
                      </td>
                      <td>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '3px 9px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 600,
                            background: chip.bg,
                            color: chip.color,
                            border: `1px solid ${chip.border}`,
                          }}
                        >
                          <span aria-hidden="true">{chip.icon}</span>
                          {chip.label}
                        </span>
                      </td>
                      <td>
                        {item.hasValidCalibration ? (
                          <span style={{ color: '#067647', fontSize: 12 }}>Valid</span>
                        ) : (
                          <span style={{ color: '#B54708', fontSize: 12 }}>{EN_COPY.status.noValidCalibration}</span>
                        )}
                      </td>
                      <td className="lv-mono" style={{ fontSize: 12 }}>
                        {item.lastAttemptNo}/{item.maxRetries + 1}
                      </td>
                      <td>
                        {onOpenCharts && (
                          <button type="button" className="lv-btn lv-btn-secondary" onClick={() => onOpenCharts(item.assayId)}>
                            Chart
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <QcTelemetryHistoryCard refreshToken={items.length} limit={40} />

      <FastPanelEntryDrawer
        open={drawerOpen}
        labId={labId}
        title="Fast Panel QC Entry"
        rows={drawerRows}
        onClose={() => setDrawerOpen(false)}
        onSubmitted={() => void loadBoard()}
      />
    </section>
  );
}
