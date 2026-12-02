import { useState } from 'react';
import {
  recordEnvReading,
  recordPtEvent,
  ResolverInvokeError,
} from '../api';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  FullComplianceSnapshot,
  StorageUnitType,
} from '../types';

interface AccreditationReadinessViewProps {
  snapshot: FullComplianceSnapshot;
  onSnapshotChanged: () => Promise<void>;
}

type ReadinessSubView = 'PT_POCT' | 'COLD_COMP';

export function AccreditationReadinessView({
  snapshot,
  onSnapshotChanged,
}: AccreditationReadinessViewProps) {
  const [subView, setSubView] = useState<ReadinessSubView>('PT_POCT');

  // PT Event Form state
  const [ptAssayCode, setPtAssayCode] = useState('HBA1C');
  const [ptProvider, setPtProvider] = useState('CAP Survey');
  const [ptEventCode, setPtEventCode] = useState('CAP-2026-C');
  const [ptDate, setPtDate] = useState('2026-12-01');
  const [ptScore, setPtScore] = useState('100');
  const [ptSigned, setPtSigned] = useState(true);

  // Env Sensor Form state
  const [envUnitId, setEnvUnitId] = useState('FRIDGE-CHEM-02');
  const [envUnitName, setEnvUnitName] = useState('Chemistry Reagent Fridge #2');
  const [envUnitType, setEnvUnitType] = useState<StorageUnitType>('FRIDGE_2_8');
  const [envMinLimit, setEnvMinLimit] = useState('2.0');
  const [envMaxLimit, setEnvMaxLimit] = useState('8.0');
  const [envRecMin, setEnvRecMin] = useState('2.6');
  const [envRecMax, setEnvRecMax] = useState('7.4');
  const [envRecCurr, setEnvRecCurr] = useState('5.1');
  const [envDuration, setEnvDuration] = useState('0');

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const assayCodeById = new Map(snapshot.assays.map((a) => [a.id, a.code]));

  const handleRecordPt = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await recordPtEvent({
        assayCode: ptAssayCode,
        providerName: ptProvider,
        eventCode: ptEventCode,
        eventDate: ptDate,
        scorePct: Number(ptScore),
        attestationSigned: ptSigned,
      });
      await onSnapshotChanged();
      setMsg(
        `PT Event ${res.event.eventCode} graded ${res.event.gradingStatus} (threshold ${res.event.passThresholdPct}%). ${res.streak.summary}${res.requiresBiannualAlternativeCheck ? ' Flagged for biannual alternative assessment (removed CMS-3355-F analyte).' : ''}`,
      );
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErr(`${error.errorCode}: ${error.message}`);
      } else {
        setErr(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecordEnv = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await recordEnvReading({
        storageUnitId: envUnitId,
        unitName: envUnitName,
        unitType: envUnitType,
        minLimitC: Number(envMinLimit),
        maxLimitC: Number(envMaxLimit),
        recordedMinC: Number(envRecMin),
        recordedMaxC: Number(envRecMax),
        recordedCurrC: Number(envRecCurr),
        durationMinutes: Number(envDuration) || 0,
      });
      await onSnapshotChanged();
      setMsg(
        res.log.excursionFlag
          ? `EXCURSION LOGGED on ${res.log.storageUnitId} (${res.log.recordedMinC}°C–${res.log.recordedMaxC}°C). Quarantined ${res.quarantinedCount} stored reagent lot(s).`
          : `Normal sensor log recorded for ${res.log.storageUnitId} (${res.log.recordedCurrC}°C within ${res.log.minLimitC}–${res.log.maxLimitC}°C).`,
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lv-stack">
      <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
        <div className="lv-subtabs" role="tablist" aria-label="Accreditation Readiness sections">
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'PT_POCT'}
            className={`lv-subtab ${subView === 'PT_POCT' ? 'is-active' : ''}`}
            onClick={() => setSubView('PT_POCT')}
          >
            CLIA 2025 PT &amp; ISO 15189 Annex A POCT
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'COLD_COMP'}
            className={`lv-subtab ${subView === 'COLD_COMP' ? 'is-active' : ''}`}
            onClick={() => setSubView('COLD_COMP')}
          >
            Cold-Chain Excursions &amp; 6-Element Competency
          </button>
        </div>

        <RovoLaunchButton
          compact
          prompt="Audit CLIA 2025 Subpart I PT rolling 3-event streaks, removed-analyte biannual checks, ISO 15189 Annex A POCT comparability (POCT-ICU-04), cold-chain excursions, and 6-element competency holds."
        />
      </div>

      {err && <div className="lv-alert lv-alert-danger">{err}</div>}
      {msg && <div className="lv-alert lv-alert-ok">{msg}</div>}

      {subView === 'PT_POCT' ? (
        <div className="lv-stack">
          {/* CMS-3355-F Rulebook Metrics */}
          <div className="lv-grid-metrics">
            <div className="lv-metric-tile">
              <div className="lv-metric-label">CMS-3355-F Newly Regulated</div>
              <div className="lv-metric-value lv-mono">{snapshot.clia2025Summary.newlyRegulatedCount}</div>
              <div className="lv-metric-note">Subpart I analytes (incl. HbA1c ±8%, hs-CRP)</div>
            </div>
            <div className="lv-metric-tile">
              <div className="lv-metric-label">Removed Subpart I Analytes</div>
              <div className="lv-metric-value lv-mono">{snapshot.clia2025Summary.removedCount}</div>
              <div className="lv-metric-note">Auto-flagged for 6-mo alt assessment</div>
            </div>
            <div className="lv-metric-tile">
              <div className="lv-metric-label">Immunohematology Ab Screen</div>
              <div className="lv-metric-value lv-mono">100%</div>
              <div className="lv-metric-note">Tightened from 80% + 10-yr retention</div>
            </div>
            <div className="lv-metric-tile">
              <div className="lv-metric-label">Ward POCT Comparability</div>
              <div className="lv-metric-value" style={{ fontSize: '14px', marginTop: '6px' }}>
                <StatusBadge
                  status={snapshot.poctComparability.comparable ? 'COMPARABLE' : 'REJECT'}
                  label={snapshot.poctComparability.comparable ? 'ANNEX A.3 PASS' : 'EXCEEDS DIFF'}
                />
              </div>
              <div className="lv-metric-note">
                {snapshot.poctComparability.deviceId} max Δ {snapshot.poctComparability.maxObservedDiffPct}%
              </div>
            </div>
          </div>

          {/* Rolling PT Streaks & History */}
          <div className="lv-grid-2col">
            <div className="lv-stack">
              <div className="lv-card">
                <div className="lv-card-header">
                  <div>
                    <h3 className="lv-card-title">Rolling 3-Event CLIA PT Performance</h3>
                    <p className="lv-card-subtitle">
                      2 consecutive or 2 of 3 unsatisfactory events triggers mandatory Subpart H CAPA escalation
                    </p>
                  </div>
                </div>
                <div className="lv-table-wrap" style={{ marginBottom: '12px' }}>
                  <table className="lv-table">
                    <thead>
                      <tr>
                        <th>Analyte</th>
                        <th>Events</th>
                        <th>Unsat (Last 3)</th>
                        <th>Status</th>
                        <th>Citation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.ptStreaks.map((st) => (
                        <tr key={st.analyteCode}>
                          <td className="lv-mono" style={{ fontWeight: 700 }}>
                            {st.analyteCode}
                          </td>
                          <td className="lv-mono">{st.eventsEvaluated}</td>
                          <td className="lv-mono">{st.unsatisfactoryInLast3} / 3</td>
                          <td>
                            <StatusBadge
                              status={st.unsuccessfulPtEscalation ? 'REJECT' : st.requiresCapa ? 'WARNING' : 'PASS'}
                              label={
                                st.unsuccessfulPtEscalation
                                  ? 'UNSUCCESSFUL PT'
                                  : st.requiresCapa
                                    ? 'CAPA REVIEW'
                                    : 'SATISFACTORY'
                              }
                            />
                          </td>
                          <td style={{ fontSize: '11px', color: 'var(--lv-text-secondary)' }}>
                            {st.summary}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="lv-table-wrap">
                  <table className="lv-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Analyte</th>
                        <th>Event</th>
                        <th>Score / Req</th>
                        <th>Status</th>
                        <th>Retain Until</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.ptEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="lv-mono">{ev.eventDate}</td>
                          <td className="lv-mono" style={{ fontWeight: 600 }}>
                            {assayCodeById.get(ev.assayId) ?? ev.assayId}
                          </td>
                          <td className="lv-mono" style={{ fontSize: '11px' }}>
                            {ev.providerName} {ev.eventCode}
                          </td>
                          <td className="lv-mono">
                            {ev.scorePct}% / {ev.passThresholdPct}%
                          </td>
                          <td>
                            <StatusBadge status={ev.gradingStatus} />
                          </td>
                          <td className="lv-mono">{ev.retentionUntil}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ISO 15189:2022 Normative Annex A POCT Card */}
              <div className="lv-card">
                <div className="lv-card-header">
                  <div>
                    <h3 className="lv-card-title">
                      ISO 15189:2022 Normative Annex A — Ward POCT Governance ({snapshot.poctComparability.deviceId})
                    </h3>
                    <p className="lv-card-subtitle">
                      {snapshot.poctComparability.citation}
                    </p>
                  </div>
                  <StatusBadge status={snapshot.poctComparability.comparable ? 'COMPARABLE' : 'REJECT'} />
                </div>
                <div className="lv-stack" style={{ gap: '8px' }}>
                  {snapshot.poctAnnexAClauses.map((cl) => (
                    <div key={cl.clause} className="lv-alert">
                      <strong className="lv-mono">Annex {cl.clause}: {cl.title}</strong>
                      <div style={{ marginTop: '2px', fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                        {cl.mandate}
                      </div>
                    </div>
                  ))}
                  <div className="lv-alert lv-alert-ok lv-mono">
                    POCT-ICU-04 vs Central Lab GLU Split-Sample Study (n={snapshot.poctComparability.sampleCount}): Mean Δ = {snapshot.poctComparability.meanAbsDiffPct}% • Max Δ = {snapshot.poctComparability.maxObservedDiffPct}% (Limit ±10.0%)
                  </div>
                </div>
              </div>
            </div>

            {/* Log PT Event Form */}
            <div className="lv-card">
              <div className="lv-card-header">
                <div>
                  <h3 className="lv-card-title">Record Proficiency Testing Event</h3>
                  <p className="lv-card-subtitle">
                    Supports CMS-3355-F analytes, 100% Blood Bank grading, and biannual alternative checks
                  </p>
                </div>
              </div>

              <div className="lv-stack" style={{ gap: '10px' }}>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-pt-assay">
                    Analyte Code
                  </label>
                  <select
                    id="lv-pt-assay"
                    className="lv-select lv-mono"
                    value={ptAssayCode}
                    onChange={(e) => setPtAssayCode(e.target.value)}
                  >
                    {snapshot.assays.map((a) => (
                      <option key={a.id} value={a.code}>
                        {a.code} ({a.name})
                      </option>
                    ))}
                    <option value="UNEXPECTED_ANTIBODY">UNEXPECTED_ANTIBODY (100% Req)</option>
                    <option value="LDH_ISOENZYMES">LDH_ISOENZYMES (CMS-3355-F Removed)</option>
                  </select>
                </div>

                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-pt-prov">
                      PT Provider
                    </label>
                    <input
                      id="lv-pt-prov"
                      className="lv-input"
                      value={ptProvider}
                      onChange={(e) => setPtProvider(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-pt-code">
                      Event Code
                    </label>
                    <input
                      id="lv-pt-code"
                      className="lv-input lv-mono"
                      value={ptEventCode}
                      onChange={(e) => setPtEventCode(e.target.value)}
                    />
                  </div>
                </div>

                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-pt-date">
                      Event Date
                    </label>
                    <input
                      id="lv-pt-date"
                      type="date"
                      className="lv-input lv-mono"
                      value={ptDate}
                      onChange={(e) => setPtDate(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-pt-score">
                      Score (%)
                    </label>
                    <input
                      id="lv-pt-score"
                      type="number"
                      min={0}
                      max={100}
                      className="lv-input lv-mono"
                      value={ptScore}
                      onChange={(e) => setPtScore(e.target.value)}
                    />
                  </div>
                </div>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                  <input
                    type="checkbox"
                    checked={ptSigned}
                    onChange={(e) => setPtSigned(e.target.checked)}
                  />
                  Director/Operator PT Attestation Signed (42 CFR 493.801)
                </label>

                <button
                  type="button"
                  className="lv-btn lv-btn-primary"
                  disabled={busy}
                  onClick={handleRecordPt}
                >
                  {busy ? 'Grading PT Event…' : 'Grade & Log PT Event'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="lv-stack">
          {/* Cold-Chain Excursion Section */}
          <div className="lv-grid-2col">
            <div className="lv-card">
              <div className="lv-card-header">
                <div>
                  <h3 className="lv-card-title">Cold-Chain Temperature Excursion Monitor</h3>
                  <p className="lv-card-subtitle">
                    Excursions automatically quarantine affected storage reagent lots across Forge SQL
                  </p>
                </div>
              </div>

              <div className="lv-table-wrap">
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Unit ID</th>
                      <th>Unit Name</th>
                      <th>Range Limit</th>
                      <th>Recorded Min / Max</th>
                      <th>Duration</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.envLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="lv-mono" style={{ fontWeight: 700 }}>
                          {log.storageUnitId}
                        </td>
                        <td>{log.unitName}</td>
                        <td className="lv-mono">
                          {log.minLimitC.toFixed(1)}–{log.maxLimitC.toFixed(1)}°C
                        </td>
                        <td className="lv-mono">
                          {log.recordedMinC.toFixed(1)} / {log.recordedMaxC.toFixed(1)}°C (curr {log.recordedCurrC.toFixed(1)}°C)
                        </td>
                        <td className="lv-mono">{log.durationMinutes} min</td>
                        <td>
                          <StatusBadge
                            status={log.excursionFlag ? 'EXCURSION' : 'PASS'}
                            label={log.excursionFlag ? 'EXCURSION' : 'IN RANGE'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lv-card">
              <div className="lv-card-header">
                <div>
                  <h3 className="lv-card-title">Log Sensor Reading / Simulate Excursion</h3>
                  <p className="lv-card-subtitle">
                    Exceeding max/min limit flags excursion &amp; quarantines stored lots
                  </p>
                </div>
              </div>
              <div className="lv-stack" style={{ gap: '8px' }}>
                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-id">Storage Unit ID</label>
                    <input
                      id="lv-env-id"
                      className="lv-input lv-mono"
                      value={envUnitId}
                      onChange={(e) => setEnvUnitId(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-type">Unit Type</label>
                    <select
                      id="lv-env-type"
                      className="lv-select"
                      value={envUnitType}
                      onChange={(e) => setEnvUnitType(e.target.value as StorageUnitType)}
                    >
                      <option value="FRIDGE_2_8">FRIDGE_2_8</option>
                      <option value="FREEZER_M20">FREEZER_M20</option>
                      <option value="FREEZER_M70">FREEZER_M70</option>
                      <option value="AMBIENT">AMBIENT</option>
                    </select>
                  </div>
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-env-name">Unit Name</label>
                  <input
                    id="lv-env-name"
                    className="lv-input"
                    value={envUnitName}
                    onChange={(e) => setEnvUnitName(e.target.value)}
                  />
                </div>
                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-minl">Min Limit (°C)</label>
                    <input id="lv-env-minl" type="number" step="0.1" className="lv-input lv-mono" value={envMinLimit} onChange={(e) => setEnvMinLimit(e.target.value)} />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-maxl">Max Limit (°C)</label>
                    <input id="lv-env-maxl" type="number" step="0.1" className="lv-input lv-mono" value={envMaxLimit} onChange={(e) => setEnvMaxLimit(e.target.value)} />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-rmin">Obs Min (°C)</label>
                    <input id="lv-env-rmin" type="number" step="0.1" className="lv-input lv-mono" value={envRecMin} onChange={(e) => setEnvRecMin(e.target.value)} />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-rmax">Obs Max (°C)</label>
                    <input id="lv-env-rmax" type="number" step="0.1" className="lv-input lv-mono" value={envRecMax} onChange={(e) => setEnvRecMax(e.target.value)} />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-curr">Current (°C)</label>
                    <input id="lv-env-curr" type="number" step="0.1" className="lv-input lv-mono" value={envRecCurr} onChange={(e) => setEnvRecCurr(e.target.value)} />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-dur">Minutes Out</label>
                    <input id="lv-env-dur" type="number" min={0} className="lv-input lv-mono" value={envDuration} onChange={(e) => setEnvDuration(e.target.value)} />
                  </div>
                </div>
                <button type="button" className="lv-btn lv-btn-primary" disabled={busy} onClick={handleRecordEnv}>
                  {busy ? 'Logging Sensor…' : 'Record Cold-Chain Sensor Reading'}
                </button>
              </div>
            </div>
          </div>

          {/* 6-Element CLIA Competency & QSO-25-10-CLIA Matrix */}
          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">
                  6-Element CLIA Competency &amp; QSO-25-10-CLIA Authorization Matrix
                </h3>
                <p className="lv-card-subtitle">
                  Year-1 6-mo &amp; 12-mo cadences from first testing date, initial training validation, 5-element PPM rule, RN BSN glucometer eligibility, &amp; virtual direct observation
                </p>
              </div>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Staff / Code</th>
                    <th>Role &amp; Platform</th>
                    <th>Cadence / Due</th>
                    <th>Elements</th>
                    <th>QSO-25-10-CLIA &amp; Checks</th>
                    <th>Authorization</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.staffCompetencies.map((comp) => {
                    const ev = snapshot.staffEvaluations.find((e) => e.staffCode === comp.staffCode);
                    const flags: string[] = [];
                    if (comp.virtualObsUsed) flags.push('Virtual Obs (QSO-25-10)');
                    if (comp.roleType === 'POCT_RN_BSN') flags.push('BSN POCT Eligible');
                    if (comp.roleType === 'PPM_PROVIDER') flags.push('PPM 5-Element Rule');
                    if (comp.isPoct) flags.push('ISO Annex A.4');
                    return (
                      <tr key={comp.id}>
                        <td>
                          <strong>{comp.staffDisplayName}</strong>
                          <div className="lv-mono" style={{ fontSize: '11px', color: 'var(--lv-text-muted)' }}>
                            {comp.staffCode}
                          </div>
                        </td>
                        <td>
                          <div className="lv-mono">{comp.roleType}</div>
                          <div style={{ fontSize: '11px', color: 'var(--lv-text-secondary)' }}>
                            {comp.assayOrPlatform}
                          </div>
                        </td>
                        <td className="lv-mono" style={{ fontSize: '11.5px' }}>
                          {comp.cycleType}
                          <br />
                          Due: {comp.dueDate}
                          <br />
                          1st Test: {comp.firstTestingDate}
                        </td>
                        <td className="lv-mono">
                          {ev ? `${ev.completedElementCount}/${ev.requiredElementCount}` : '—'}
                          {ev && ev.missingElements.length > 0 && (
                            <div style={{ fontSize: '10.5px', color: 'var(--lv-danger)', fontFamily: 'var(--lv-font-sans)' }}>
                              Missing: {ev.missingElements.join(', ')}
                            </div>
                          )}
                        </td>
                        <td style={{ fontSize: '11px' }}>
                          <div>{flags.join(' • ') || 'Standard CLIA 6-El'}</div>
                          {ev && ev.blockingReasons.length > 0 && (
                            <div style={{ color: 'var(--lv-danger)', marginTop: '2px' }}>
                              {ev.blockingReasons.join(' | ')}
                            </div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={ev?.authStatus ?? comp.authStatus} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
