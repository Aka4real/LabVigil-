import { useEffect, useState } from 'react';
import { RootCauseParetoSvg, type ParetoBucket } from '../components/RootCauseParetoSvg';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

interface DirectorDashboardViewProps {
  labId: string;
}

export function DirectorDashboardView({ labId }: DirectorDashboardViewProps) {
  const [metrics, setMetrics] = useState<Awaited<ReturnType<typeof qmsApi.getDirectorDashboard>>['metrics'] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!labId) return;
    qmsApi
      .getDirectorDashboard(labId)
      .then((r) => setMetrics(r.metrics))
      .catch((e) => setErr(e instanceof Error ? e.message : 'Unable to load dashboard metrics.'));
  }, [labId]);

  return (
    <section aria-label="Director Management Dashboard">
      <div className="lv-card" style={{ marginBottom: 14 }}>
        <h2 className="lv-card-title">Director Management Dashboard</h2>
        <p className="lv-card-subtitle">{EN_COPY.compliancePosture}</p>
      </div>

      {err && <div className="lv-alert lv-alert-error" style={{ marginBottom: 12 }}>{err}</div>}

      {metrics && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <div className="lv-card"><div className="lv-muted" style={{ fontSize: 12 }}>1st-attempt pass rate</div><div className="lv-mono" style={{ fontSize: 26, fontWeight: 700 }}>{metrics.firstAttemptPassPct}%</div></div>
            <div className="lv-card"><div className="lv-muted" style={{ fontSize: 12 }}>QC failure rate</div><div className="lv-mono" style={{ fontSize: 26, fontWeight: 700, color: metrics.failureRatePct > 5 ? '#B42318' : undefined }}>{metrics.failureRatePct}%</div></div>
            <div className="lv-card"><div className="lv-muted" style={{ fontSize: 12 }}>Calibration compliance</div><div className="lv-mono" style={{ fontSize: 26, fontWeight: 700 }}>{metrics.calibrationCompliancePct}%</div></div>
            <div className="lv-card"><div className="lv-muted" style={{ fontSize: 12 }}>Open investigations</div><div className="lv-mono" style={{ fontSize: 26, fontWeight: 700 }}>{metrics.openTickets}</div></div>
            <div className="lv-card"><div className="lv-muted" style={{ fontSize: 12 }}>Pending weekly reviews</div><div className="lv-mono" style={{ fontSize: 26, fontWeight: 700 }}>{metrics.pendingWeeklyReviews}</div></div>
            <div className="lv-card"><div className="lv-muted" style={{ fontSize: 12 }}>Unack. stock alerts</div><div className="lv-mono" style={{ fontSize: 26, fontWeight: 700 }}>{metrics.unackStockAlerts}</div></div>
          </div>

          <RootCauseParetoSvg data={metrics.rootCausePareto as ParetoBucket[]} />

          <div className="lv-card">
            <h3 className="lv-card-title" style={{ marginBottom: 8 }}>At-Risk Assays</h3>
            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr><th>Assay</th><th>Analyzer</th><th>Sigma</th><th>Lock Status</th></tr>
                </thead>
                <tbody>
                  {metrics.atRiskAssays.length === 0 ? (
                    <tr><td colSpan={4} className="lv-muted" style={{ textAlign: 'center', padding: 14 }}>No at-risk assays flagged.</td></tr>
                  ) : (
                    metrics.atRiskAssays.map((a) => (
                      <tr key={a.assayId}>
                        <td className="lv-mono"><strong>{a.code}</strong></td>
                        <td>{a.analyzerId}</td>
                        <td className="lv-mono">{a.sigmaScore !== null ? a.sigmaScore.toFixed(2) : '—'}</td>
                        <td><span className="lv-badge">{a.lockStatus}</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
