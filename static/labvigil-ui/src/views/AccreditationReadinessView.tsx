import { useState } from 'react';
import {
  recordEnvReading,
  recordPtEvent,
  recordStaffCompetency,
  ResolverInvokeError,
} from '../api';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  CompetencyCycleType,
  FullComplianceSnapshot,
  StaffCompetencyRecord,
  StaffRoleType,
  StorageUnitType,
} from '../types';

interface AccreditationReadinessViewProps {
  snapshot: FullComplianceSnapshot;
  onSnapshotChanged: () => Promise<void>;
  onNavigateToCapa?: (issueKey: string) => void;
}

type ReadinessSubView = 'PT_POCT' | 'COLD_COMP';
type RulebookTab = 'NEWLY_REGULATED' | 'REMOVED' | 'TIGHTENED';

export function AccreditationReadinessView({
  snapshot,
  onSnapshotChanged,
  onNavigateToCapa,
}: AccreditationReadinessViewProps) {
  const [subView, setSubView] = useState<ReadinessSubView>('PT_POCT');
  const [showRulebook, setShowRulebook] = useState(false);
  const [rulebookTab, setRulebookTab] = useState<RulebookTab>('NEWLY_REGULATED');

  const todayIso = new Date().toISOString().slice(0, 10);

  // PT Event Form state
  const [ptAssayCode, setPtAssayCode] = useState('HBA1C');
  const [ptProvider, setPtProvider] = useState('CAP Survey');
  const [ptEventCode, setPtEventCode] = useState('CAP-2026-C');
  const [ptDate, setPtDate] = useState(todayIso);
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

  // Staff Competency Editor state
  const [editingStaffCode, setEditingStaffCode] = useState('STF-MLS-02');
  const [staffDisplayName, setStaffDisplayName] = useState('A. Patel, MLS(ASCP)');
  const [staffRole, setStaffRole] = useState<StaffRoleType>('MLS');
  const [staffPlatform, setStaffPlatform] = useState('Roche Cobas Chemistry & HPLC');
  const [staffIsPoct, setStaffIsPoct] = useState(false);
  const [staffFirstTest, setStaffFirstTest] = useState('2026-06-01');
  const [staffInitTrain, setStaffInitTrain] = useState('2026-05-25');
  const [staffCycle, setStaffCycle] = useState<CompetencyCycleType>('YEAR1_6MO');
  const [el1, setEl1] = useState(true);
  const [el2, setEl2] = useState(true);
  const [el3, setEl3] = useState(true);
  const [el4, setEl4] = useState(true);
  const [el5, setEl5] = useState(true);
  const [el6, setEl6] = useState(true);
  const [virtualObs, setVirtualObs] = useState(false);
  const [assessorQualified, setAssessorQualified] = useState(true);
  const [compCompletedDate, setCompCompletedDate] = useState(todayIso);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [lastCreatedCapaKey, setLastCreatedCapaKey] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const assayCodeById = new Map(snapshot.assays.map((a) => [a.id, a.code]));

  const loadCompetencyDraft = (comp: StaffCompetencyRecord) => {
    setEditingStaffCode(comp.staffCode);
    setStaffDisplayName(comp.staffDisplayName);
    setStaffRole(comp.roleType);
    setStaffPlatform(comp.assayOrPlatform);
    setStaffIsPoct(comp.isPoct);
    setStaffFirstTest(comp.firstTestingDate);
    setStaffInitTrain(comp.initialTrainingDate);
    setStaffCycle(comp.cycleType);
    setEl1(comp.el1DirectObs);
    setEl2(comp.el2Reporting);
    setEl3(comp.el3RecordsReview);
    setEl4(comp.el4MaintObs);
    setEl5(comp.el5BlindPt);
    setEl6(comp.el6ProblemSolving);
    setVirtualObs(comp.virtualObsUsed);
    setAssessorQualified(comp.assessorQualified);
    setCompCompletedDate(comp.completedDate ?? todayIso);
  };

  const handleRecordPt = async () => {
    setBusy(true);
    setMsg(null);
    setLastCreatedCapaKey(null);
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
      if (res.createdCapa) {
        setLastCreatedCapaKey(res.createdCapa.jiraIssueKey);
      }
      const altText = res.alternativeSchedule.required
        ? ` Mandatory biannual (every ${res.alternativeSchedule.cadenceMonths} mo) alternative accuracy check due ${res.alternativeSchedule.nextDueDate ?? 'pending'} (${res.alternativeSchedule.citation}).`
        : '';
      const capaText = res.createdCapa
        ? ` Auto-created linked Jira CAPA ${res.createdCapa.jiraIssueKey}.`
        : '';
      setMsg(
        `PT Event ${res.event.eventCode} graded ${res.event.gradingStatus} (threshold ${res.event.passThresholdPct}%). ${res.streak.summary}${altText}${capaText}`,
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
    setLastCreatedCapaKey(null);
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
      if (res.createdCapa) {
        setLastCreatedCapaKey(res.createdCapa.jiraIssueKey);
      }
      setMsg(
        res.log.excursionFlag
          ? `EXCURSION LOGGED on ${res.log.storageUnitId} (${res.log.recordedMinC}°C–${res.log.recordedMaxC}°C). Quarantined ${res.quarantinedCount} stored reagent lot(s).${res.createdCapa ? ` Auto-created linked Jira CAPA ${res.createdCapa.jiraIssueKey}.` : ''}`
          : `Normal sensor log recorded for ${res.log.storageUnitId} (${res.log.recordedCurrC}°C within ${res.log.minLimitC}–${res.log.maxLimitC}°C).`,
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

  const handleSaveCompetency = async () => {
    setBusy(true);
    setMsg(null);
    setLastCreatedCapaKey(null);
    setErr(null);
    try {
      const res = await recordStaffCompetency({
        staffCode: editingStaffCode,
        staffDisplayName,
        roleType: staffRole,
        assayOrPlatform: staffPlatform,
        isPoct: staffIsPoct,
        firstTestingDate: staffFirstTest,
        initialTrainingDate: staffInitTrain,
        cycleType: staffCycle,
        el1DirectObs: el1,
        el2Reporting: el2,
        el3RecordsReview: el3,
        el4MaintObs: el4,
        el5BlindPt: el5,
        el6ProblemSolving: el6,
        virtualObsUsed: virtualObs,
        assessorQualified,
        completedDate: compCompletedDate.trim() || null,
      });
      await onSnapshotChanged();
      setMsg(
        `Competency updated for ${res.record.staffCode}: ${res.evaluation.authStatus} (${res.evaluation.completedElementCount}/${res.evaluation.requiredElementCount} elements). Next due: ${res.record.dueDate}.${res.evaluation.blockingReasons.length > 0 ? ` Blocking: ${res.evaluation.blockingReasons.join('; ')}` : ''}`,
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
      {msg && (
        <div className="lv-alert lv-alert-ok">
          <div className="lv-actions-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <span>{msg}</span>
            {lastCreatedCapaKey && onNavigateToCapa && (
              <button
                type="button"
                className="lv-btn lv-btn-sm lv-btn-danger"
                onClick={() => onNavigateToCapa(lastCreatedCapaKey)}
              >
                Open Linked Jira CAPA ({lastCreatedCapaKey})
              </button>
            )}
          </div>
        </div>
      )}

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

          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">CMS-3355-F Regulatory Catalog &amp; Tightened Acceptance Limits</h3>
                <p className="lv-card-subtitle">
                  {snapshot.clia2025Summary.newlyRegulatedCount} newly regulated analytes • {snapshot.clia2025Summary.removedCount} removed analytes (auto 6-month alternative checks) • {snapshot.clia2025Summary.tightenedLimits.length} tightened Subpart I limits
                </p>
              </div>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() => setShowRulebook((v) => !v)}
              >
                {showRulebook ? 'Hide Rulebook Catalog' : 'Explore CMS-3355-F Catalog'}
              </button>
            </div>

            {showRulebook && (
              <div className="lv-stack" style={{ gap: '10px' }}>
                <div className="lv-subtabs" role="tablist" aria-label="CMS-3355-F Rulebook Category">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rulebookTab === 'NEWLY_REGULATED'}
                    className={`lv-subtab ${rulebookTab === 'NEWLY_REGULATED' ? 'is-active' : ''}`}
                    onClick={() => setRulebookTab('NEWLY_REGULATED')}
                  >
                    Newly Regulated ({snapshot.clia2025Summary.newlyRegulatedAnalytes.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rulebookTab === 'REMOVED'}
                    className={`lv-subtab ${rulebookTab === 'REMOVED' ? 'is-active' : ''}`}
                    onClick={() => setRulebookTab('REMOVED')}
                  >
                    Removed / 6-Mo Alt Check ({snapshot.clia2025Summary.removedAnalytes.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rulebookTab === 'TIGHTENED'}
                    className={`lv-subtab ${rulebookTab === 'TIGHTENED' ? 'is-active' : ''}`}
                    onClick={() => setRulebookTab('TIGHTENED')}
                  >
                    Tightened Quantitative Limits ({snapshot.clia2025Summary.tightenedLimits.length})
                  </button>
                </div>

                {rulebookTab === 'TIGHTENED' ? (
                  <div className="lv-table-wrap">
                    <table className="lv-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Analyte</th>
                          <th>Legacy Limit</th>
                          <th>CMS-3355-F Limit</th>
                          <th>Shift / Citation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshot.clia2025Summary.tightenedLimits.map((t) => (
                          <tr key={t.code}>
                            <td className="lv-mono" style={{ fontWeight: 700 }}>{t.code}</td>
                            <td>{t.name}</td>
                            <td className="lv-mono">{t.legacyLimit}</td>
                            <td className="lv-mono" style={{ fontWeight: 600 }}>{t.clia2025Limit}</td>
                            <td style={{ fontSize: '11px' }}>{t.regulatoryShift} ({t.citation})</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="lv-table-wrap">
                    <table className="lv-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Analyte Name</th>
                          <th>Section</th>
                          <th>Acceptance / Mandate</th>
                          <th>Citation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(rulebookTab === 'NEWLY_REGULATED'
                          ? snapshot.clia2025Summary.newlyRegulatedAnalytes
                          : snapshot.clia2025Summary.removedAnalytes
                        ).map((entry) => (
                          <tr key={entry.code}>
                            <td className="lv-mono" style={{ fontWeight: 700 }}>{entry.code}</td>
                            <td>{entry.name}</td>
                            <td className="lv-mono" style={{ fontSize: '11px' }}>{entry.section}</td>
                            <td style={{ fontSize: '11.5px' }}>{entry.acceptanceCriteria}</td>
                            <td className="lv-mono" style={{ fontSize: '11px' }}>{entry.citation}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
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
                        <th>CAPA / Retain</th>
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
                          <td className="lv-mono" style={{ fontSize: '11px' }}>
                            {ev.linkedCapaKey ? (
                              onNavigateToCapa ? (
                                <button
                                  type="button"
                                  className="lv-btn lv-btn-sm lv-btn-danger"
                                  onClick={() => onNavigateToCapa(ev.linkedCapaKey!)}
                                >
                                  {ev.linkedCapaKey}
                                </button>
                              ) : (
                                ev.linkedCapaKey
                              )
                            ) : (
                              ev.retentionUntil
                            )}
                          </td>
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
                  <div
                    className={`lv-alert ${snapshot.poctComparability.comparable ? 'lv-alert-ok' : 'lv-alert-danger'} lv-mono`}
                  >
                    {snapshot.poctComparability.deviceId} vs Central Lab {snapshot.poctComparability.assayCode} Comparability (n={snapshot.poctComparability.sampleCount}): Mean Δ = {snapshot.poctComparability.meanAbsDiffPct}% • Max Δ = {snapshot.poctComparability.maxObservedDiffPct}% (Limit ±10.0%)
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
                      <th>Linked CAPA</th>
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
                        <td className="lv-mono" style={{ fontSize: '11px' }}>
                          {log.linkedCapaKey ? (
                            onNavigateToCapa ? (
                              <button
                                type="button"
                                className="lv-btn lv-btn-sm lv-btn-danger"
                                onClick={() => onNavigateToCapa(log.linkedCapaKey!)}
                              >
                                {log.linkedCapaKey}
                              </button>
                            ) : (
                              log.linkedCapaKey
                            )
                          ) : (
                            '—'
                          )}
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
                    <th>Action</th>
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
                        <td>
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm"
                            onClick={() => loadCompetencyDraft(comp)}
                          >
                            Edit / Remediate
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">
                  Record / Remediate Staff Competency ({editingStaffCode})
                </h3>
                <p className="lv-card-subtitle">
                  Validates training-before-testing date sequence, Year-1 6-mo &amp; 12-mo cadences, 6 elements (5 for PPM_PROVIDER), &amp; QSO-25-10-CLIA virtual direct observation eligibility.
                </p>
              </div>
            </div>

            <div className="lv-stack" style={{ gap: '10px' }}>
              <div className="lv-grid-3col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-code">Staff Code (Zero-PHI)</label>
                  <input
                    id="lv-comp-code"
                    className="lv-input lv-mono"
                    value={editingStaffCode}
                    onChange={(e) => setEditingStaffCode(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-name">Display Credential</label>
                  <input
                    id="lv-comp-name"
                    className="lv-input"
                    value={staffDisplayName}
                    onChange={(e) => setStaffDisplayName(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-role">CLIA Role Type</label>
                  <select
                    id="lv-comp-role"
                    className="lv-select lv-mono"
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as StaffRoleType)}
                  >
                    <option value="MLS">MLS (6 Elements)</option>
                    <option value="MLT">MLT (6 Elements)</option>
                    <option value="TECH_SUPERVISOR">TECH_SUPERVISOR (6 Elements)</option>
                    <option value="PPM_PROVIDER">PPM_PROVIDER (5 Elements, No El4 Maint)</option>
                    <option value="POCT_RN_BSN">POCT_RN_BSN (QSO-25-10 Glucometer Eligible)</option>
                  </select>
                </div>
              </div>

              <div className="lv-grid-3col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-platform">Assay / Platform</label>
                  <input
                    id="lv-comp-platform"
                    className="lv-input"
                    value={staffPlatform}
                    onChange={(e) => setStaffPlatform(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-cycle">Cadence Cycle</label>
                  <select
                    id="lv-comp-cycle"
                    className="lv-select lv-mono"
                    value={staffCycle}
                    onChange={(e) => setStaffCycle(e.target.value as CompetencyCycleType)}
                  >
                    <option value="YEAR1_6MO">YEAR1_6MO (+6 mo from 1st test)</option>
                    <option value="YEAR1_12MO">YEAR1_12MO (+12 mo from 1st test)</option>
                    <option value="ANNUAL">ANNUAL (+12 mo annual renewal)</option>
                  </select>
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-done">Completed Date</label>
                  <input
                    id="lv-comp-done"
                    type="date"
                    className="lv-input lv-mono"
                    value={compCompletedDate}
                    onChange={(e) => setCompCompletedDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="lv-grid-2col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-train">Initial Training Date</label>
                  <input
                    id="lv-comp-train"
                    type="date"
                    className="lv-input lv-mono"
                    value={staffInitTrain}
                    onChange={(e) => setStaffInitTrain(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-first">First Patient Testing Date</label>
                  <input
                    id="lv-comp-first"
                    type="date"
                    className="lv-input lv-mono"
                    value={staffFirstTest}
                    onChange={(e) => setStaffFirstTest(e.target.value)}
                  />
                </div>
              </div>

              <div className="lv-actions-row" style={{ flexWrap: 'wrap', gap: '12px', fontSize: '12px' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={el1} onChange={(e) => setEl1(e.target.checked)} />
                  El 1: Direct Observation
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={el2} onChange={(e) => setEl2(e.target.checked)} />
                  El 2: Reporting / Recording
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={el3} onChange={(e) => setEl3(e.target.checked)} />
                  El 3: Records Review
                </label>
                {staffRole !== 'PPM_PROVIDER' && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <input type="checkbox" checked={el4} onChange={(e) => setEl4(e.target.checked)} />
                    El 4: Instrument Maintenance
                  </label>
                )}
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={el5} onChange={(e) => setEl5(e.target.checked)} />
                  El 5: Blind Sample / PT
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={el6} onChange={(e) => setEl6(e.target.checked)} />
                  El 6: Problem Solving
                </label>
              </div>

              <div className="lv-actions-row" style={{ flexWrap: 'wrap', gap: '14px', fontSize: '12px' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={staffIsPoct} onChange={(e) => setStaffIsPoct(e.target.checked)} />
                  Ward POCT (ISO 15189 Annex A.4)
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={virtualObs} onChange={(e) => setVirtualObs(e.target.checked)} />
                  Virtual Real-Time Obs (QSO-25-10-CLIA)
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input type="checkbox" checked={assessorQualified} onChange={(e) => setAssessorQualified(e.target.checked)} />
                  Qualified 42 CFR 493.1449 Assessor
                </label>
              </div>

              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={busy || !editingStaffCode.trim()}
                onClick={handleSaveCompetency}
              >
                {busy ? 'Evaluating Competency…' : 'Evaluate & Save CLIA Competency'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
