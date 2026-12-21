import { useEffect, useState } from 'react';
import { GlossaryTooltip } from '../components/GlossaryTooltip';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

interface CalibrationsViewProps {
  labId: string;
}

export function CalibrationsView({ labId }: CalibrationsViewProps) {
  const [cals, setCals] = useState<Awaited<ReturnType<typeof qmsApi.listCalibrations>>['calibrations']>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [assayId, setAssayId] = useState('');
  const [calType, setCalType] = useState<'blank' | 'single_point' | 'two_point' | 'multi_point' | 'factor'>('two_point');
  const [outcome, setOutcome] = useState<'passed' | 'failed'>('passed');
  const [factorOrSlope, setFactorOrSlope] = useState('1.00');
  const [rSquared, setRSquared] = useState('0.998');
  const [calibratorLotId, setCalibratorLotId] = useState('');
  const [remarks, setRemarks] = useState('');

  const load = async () => {
    if (!labId) return;
    setLoading(true);
    try {
      const res = await qmsApi.listCalibrations(labId);
      setCals(res.calibrations);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load calibrations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [labId]);

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    if (!assayId.trim()) {
      setErr('Assay ID is required.');
      return;
    }
    try {
      const res = await qmsApi.recordCalibration({
        labId,
        assayId: assayId.trim(),
        calibrationType: calType,
        outcome,
        factorOrSlope: factorOrSlope ? Number(factorOrSlope) : null,
        rSquared: rSquared ? Number(rSquared) : null,
        calibratorLotId: calibratorLotId.trim() || null,
        remarks: remarks.trim() || null,
      });
      setMsg(
        res.autoTicketRecommended
          ? 'Calibration recorded as failed. Assay marked Not cleared — open an investigation ticket.'
          : res.triggeredQcEventId
            ? 'Calibration saved. Post-calibration QC event created (assay Not cleared until QC passes).'
            : 'Calibration saved.',
      );
      setRemarks('');
      await load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not save calibration.');
    }
  };

  const handleCountersign = async (id: string, decision: 'approve' | 'reject') => {
    setErr(null);
    setMsg(null);
    try {
      await qmsApi.countersignCalibration(labId, id, decision);
      setMsg(`Calibration ${decision === 'approve' ? 'approved & superseded prior valid record' : 'rejected'}.`);
      await load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Countersign failed.');
    }
  };

  return (
    <section aria-label="Calibrations">
      <div className="lv-card" style={{ marginBottom: 16 }}>
        <div className="lv-card-header">
          <div>
            <h2 className="lv-card-title">
              Calibrations <GlossaryTooltip term="Calibration" />
            </h2>
            <p className="lv-card-subtitle">
              Track valid, expiring, failed, and pending-countersign calibrations. Saving triggers post-calibration QC.
            </p>
          </div>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
        </div>

        {msg && <div className="lv-alert lv-alert-success" style={{ marginBottom: 10 }}>{msg}</div>}
        {err && <div className="lv-alert lv-alert-error" style={{ marginBottom: 10 }}>{err}</div>}

        <form onSubmit={handleRecord} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <input className="lv-input" placeholder="Assay ID" value={assayId} onChange={(e) => setAssayId(e.target.value)} aria-label="Assay ID" />
          <select className="lv-input" value={calType} onChange={(e) => setCalType(e.target.value as typeof calType)} aria-label="Calibration type">
            <option value="blank">Blank</option>
            <option value="single_point">Single point</option>
            <option value="two_point">Two point</option>
            <option value="multi_point">Multi point</option>
            <option value="factor">Factor</option>
          </select>
          <select className="lv-input" value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)} aria-label="Outcome">
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
          </select>
          <input className="lv-input lv-mono" inputMode="decimal" placeholder="Factor / Slope" value={factorOrSlope} onChange={(e) => setFactorOrSlope(e.target.value)} aria-label="Factor or slope" />
          <input className="lv-input lv-mono" inputMode="decimal" placeholder="r²" value={rSquared} onChange={(e) => setRSquared(e.target.value)} aria-label="R squared" />
          <input className="lv-input" placeholder="Calibrator lot ID (optional)" value={calibratorLotId} onChange={(e) => setCalibratorLotId(e.target.value)} aria-label="Calibrator lot ID" />
          <input className="lv-input" placeholder="Remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} aria-label="Calibration remarks" />
          <button type="submit" className="lv-btn lv-btn-primary">Record Calibration</button>
        </form>
        <p className="lv-safety-hint" style={{ marginTop: 6 }}>{EN_COPY.freeTextSafetyHint}</p>
      </div>

      <div className="lv-card">
        <h3 className="lv-card-title" style={{ marginBottom: 10 }}>Calibration History &amp; Review Queue</h3>
        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Assay</th>
                <th>Type</th>
                <th>Factor / r²</th>
                <th>Outcome</th>
                <th>Status</th>
                <th>Expires</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {cals.length === 0 ? (
                <tr><td colSpan={7} className="lv-muted" style={{ textAlign: 'center', padding: 18 }}>No calibrations recorded yet.</td></tr>
              ) : (
                cals.map((c) => (
                  <tr key={c.id}>
                    <td className="lv-mono">{c.assayId.slice(0, 12)}</td>
                    <td>{c.calibrationType}</td>
                    <td className="lv-mono">{c.factorOrSlope ?? '—'} / {c.rSquared ?? '—'}</td>
                    <td>{c.outcome}</td>
                    <td><span className="lv-badge">{c.status}</span></td>
                    <td className="lv-mono">{c.expiresAt ? c.expiresAt.slice(0, 10) : '—'}</td>
                    <td>
                      {c.status === 'pending_review' && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="lv-btn lv-btn-primary" onClick={() => void handleCountersign(c.id, 'approve')}>Approve</button>
                          <button type="button" className="lv-btn lv-btn-secondary" onClick={() => void handleCountersign(c.id, 'reject')}>Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
