import { useMemo, useRef, useState } from 'react';
import {
  recordEnvReading,
  recordPtEvent,
  recordStaffCompetency,
  ResolverInvokeError,
} from '../api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ShieldCheckIcon,
  ThermometerIcon,
  UsersIcon,
} from '../components/Icons';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  CompetencyCycleType,
  FullComplianceSnapshot,
  StaffCompetencyRecord,
  StaffRoleType,
  StorageUnitType,
} from '../types';
import {
  COMPETENCY_CYCLE_LABELS,
  formatShortDate,
  formatTimestamp,
  getAssayFriendlyName,
  STAFF_ROLE_LABELS,
  STORAGE_TYPE_LABELS,
} from '../utils/formatters';

export type ReadinessSectionKey = 'PT' | 'POCT' | 'COLD' | 'COMP';

interface AccreditationReadinessViewProps {
  snapshot: FullComplianceSnapshot;
  activeSection: ReadinessSectionKey;
  onSelectSection: (section: ReadinessSectionKey) => void;
  onSnapshotChanged: () => Promise<void>;
  onNavigateToCapa?: (issueKey: string) => void;
}

type RulebookTab = 'NEWLY_REGULATED' | 'REMOVED' | 'TIGHTENED';

export function AccreditationReadinessView({
  snapshot,
  activeSection,
  onSelectSection,
  onSnapshotChanged,
  onNavigateToCapa,
}: AccreditationReadinessViewProps) {
  const [showRulebook, setShowRulebook] = useState(false);
  const [rulebookTab, setRulebookTab] = useState<RulebookTab>('NEWLY_REGULATED');

  const todayIso = new Date().toISOString().slice(0, 10);
  const compEditorRef = useRef<HTMLDivElement | null>(null);

  // PT Event Form state
  const [ptAssayCode, setPtAssayCode] = useState('HBA1C');
  const [ptProvider, setPtProvider] = useState('CAP Survey');
  const [ptEventCode, setPtEventCode] = useState('CAP-2026-C');
  const [ptDate, setPtDate] = useState(todayIso);
  const [ptScore, setPtScore] = useState('100');
  const [ptSigned, setPtSigned] = useState(true);

  // Cold-Chain Sensor Form state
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

  const assayCodeById = useMemo(
    () => new Map(snapshot.assays.map((a) => [a.id, a.code])),
    [snapshot.assays],
  );

  // Derived readiness KPIs
  const ptEscalations = useMemo(
    () => snapshot.ptStreaks.filter((s) => s.requiresCapa || s.unsuccessfulPtEscalation),
    [snapshot.ptStreaks],
  );
  const satisfactoryStreaks = snapshot.ptStreaks.length - ptEscalations.length;
  const excursionLogs = useMemo(
    () => snapshot.envLogs.filter((e) => e.excursionFlag),
    [snapshot.envLogs],
  );
  const evalByStaffCode = useMemo(
    () => new Map(snapshot.staffEvaluations.map((e) => [e.staffCode, e])),
    [snapshot.staffEvaluations],
  );
  const competencyHolds = snapshot.staffCompetencies.filter(
    (c) => (evalByStaffCode.get(c.staffCode)?.authStatus ?? c.authStatus) === 'OVERDUE_HOLD',
  );
  const dueSoonComps = snapshot.staffCompetencies.filter(
    (c) => (evalByStaffCode.get(c.staffCode)?.authStatus ?? c.authStatus) === 'DUE_SOON',
  );
  const authorizedComps = snapshot.staffCompetencies.filter(
    (c) => (evalByStaffCode.get(c.staffCode)?.authStatus ?? c.authStatus) === 'AUTHORIZED',
  );

  const envPreviewOutOfRange = (() => {
    const minL = Number(envMinLimit);
    const maxL = Number(envMaxLimit);
    const rMin = Number(envRecMin);
    const rMax = Number(envRecMax);
    const rCurr = Number(envRecCurr);
    if (![minL, maxL, rMin, rMax, rCurr].every(Number.isFinite)) {
      return false;
    }
    return rMin < minL || rMax > maxL || rCurr < minL || rCurr > maxL;
  })();

  const trainingDateInvalid =
    Boolean(staffInitTrain && staffFirstTest) && staffInitTrain > staffFirstTest;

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
    setTimeout(() => {
      compEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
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
          ? `Temperature excursion logged on ${res.log.storageUnitId} (${res.log.recordedMinC}°C–${res.log.recordedMaxC}°C). Quarantined ${res.quarantinedCount} stored reagent lot(s).${res.createdCapa ? ` Auto-created linked Jira CAPA ${res.createdCapa.jiraIssueKey}.` : ''}`
          : `Normal reading recorded for ${res.log.storageUnitId} (${res.log.recordedCurrC}°C within ${res.log.minLimitC}–${res.log.maxLimitC}°C).`,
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
        `Competency updated for ${res.record.staffCode}: ${res.evaluation.authStatus} (${res.evaluation.completedElementCount}/${res.evaluation.requiredElementCount} elements). Next due: ${formatShortDate(res.record.dueDate)}.${res.evaluation.blockingReasons.length > 0 ? ` Blocking: ${res.evaluation.blockingReasons.join('; ')}` : ''}`,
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

  const poctPctOfLimit = Math.min(
    100,
    Math.max(0, (snapshot.poctComparability.maxObservedDiffPct / 10) * 100),
  );

  const competencyElements: Array<{
    id: string;
    title: string;
    sub: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    hidden?: boolean;
  }> = [
    {
      id: 'lv-comp-el1',
      title: '1. Direct Observation',
      sub: 'Routine patient sample handling, preparation & testing',
      checked: el1,
      onChange: setEl1,
    },
    {
      id: 'lv-comp-el2',
      title: '2. Result Reporting & Recording',
      sub: 'Monitoring accurate documentation and critical-value calls',
      checked: el2,
      onChange: setEl2,
    },
    {
      id: 'lv-comp-el3',
      title: '3. Records Review',
      sub: 'Intermediate QC results, PT logs & maintenance records',
      checked: el3,
      onChange: setEl3,
    },
    {
      id: 'lv-comp-el4',
      title: '4. Instrument Maintenance',
      sub: 'Direct observation of calibration, maintenance & function checks',
      checked: el4,
      onChange: setEl4,
      hidden: staffRole === 'PPM_PROVIDER',
    },
    {
      id: 'lv-comp-el5',
      title: '5. Blind Sample or PT Testing',
      sub: 'Previously analyzed specimens, blind controls or external PT',
      checked: el5,
      onChange: setEl5,
    },
    {
      id: 'lv-comp-el6',
      title: '6. Problem Solving',
      sub: 'Troubleshooting failed controls, flags and workflow errors',
      checked: el6,
      onChange: setEl6,
    },
  ];

  return (
    <div className="lv-stack">
      {/* Balanced 4-Tile Readiness KPI Strip */}
      <section className="lv-kpi-grid" aria-label="Laboratory accreditation readiness summary">
        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Proficiency Testing</span>
            <StatusBadge
              status={ptEscalations.length > 0 ? 'OUT_OF_CONTROL' : 'PASS'}
              label={
                ptEscalations.length > 0
                  ? `${ptEscalations.length} Escalation`
                  : 'Satisfactory'
              }
              compact
            />
          </div>
          <div className="lv-metric-value lv-mono">
            {satisfactoryStreaks}/{snapshot.ptStreaks.length} Passing
          </div>
          <div className="lv-metric-note">
            CLIA Subpart I rolling 3-event rule ({snapshot.clia2025Summary.newlyRegulatedCount} newly regulated)
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Ward POCT Comparability</span>
            <StatusBadge
              status={snapshot.poctComparability.comparable ? 'COMPARABLE' : 'REJECT'}
              label={snapshot.poctComparability.comparable ? 'Within ±10%' : 'Exceeds Limit'}
              compact
            />
          </div>
          <div className="lv-metric-value lv-mono">
            ±{snapshot.poctComparability.maxObservedDiffPct.toFixed(1)}%
          </div>
          <div className="lv-metric-note">
            {snapshot.poctComparability.deviceId} vs Central Lab {snapshot.poctComparability.assayCode} (n={snapshot.poctComparability.sampleCount})
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Cold-Chain Storage</span>
            <StatusBadge
              status={excursionLogs.length > 0 ? 'EXCURSION' : 'IN_CONTROL'}
              label={
                excursionLogs.length > 0
                  ? `${excursionLogs.length} Excursion`
                  : 'All In Range'
              }
              compact
            />
          </div>
          <div className="lv-metric-value lv-mono">{excursionLogs.length}</div>
          <div className="lv-metric-note">
            Excursions automatically quarantine stored reagent lots
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Staff Competency</span>
            <StatusBadge
              status={
                competencyHolds.length > 0
                  ? 'OVERDUE_HOLD'
                  : dueSoonComps.length > 0
                    ? 'DUE_SOON'
                    : 'AUTHORIZED'
              }
              compact
            />
          </div>
          <div className="lv-metric-value lv-mono">
            {authorizedComps.length}/{snapshot.staffCompetencies.length} Active
          </div>
          <div className="lv-metric-note">
            {competencyHolds.length > 0
              ? `${competencyHolds.length} overdue hold${competencyHolds.length === 1 ? '' : 's'} blocking testing`
              : '6-element CLIA & QSO-25-10-CLIA checks'}
          </div>
        </div>
      </section>

      {/* 4-Section Readiness Sub-Navigation & AI Review */}
      <div
        className="lv-actions-row"
        style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}
      >
        <div
          className="lv-subtabs"
          role="tablist"
          aria-label="Laboratory readiness sections"
          style={{ maxWidth: '100%', overflowX: 'auto' }}
        >
          <button
            type="button"
            id="lv-readiness-tab-pt"
            role="tab"
            aria-selected={activeSection === 'PT'}
            className={`lv-subtab ${activeSection === 'PT' ? 'is-active' : ''}`}
            onClick={() => onSelectSection('PT')}
          >
            <ShieldCheckIcon size={14} />
            <span>Proficiency Testing</span>
            {ptEscalations.length > 0 && (
              <span className="lv-tab-count is-danger">{ptEscalations.length}</span>
            )}
          </button>

          <button
            type="button"
            id="lv-readiness-tab-poct"
            role="tab"
            aria-selected={activeSection === 'POCT'}
            className={`lv-subtab ${activeSection === 'POCT' ? 'is-active' : ''}`}
            onClick={() => onSelectSection('POCT')}
          >
            <CheckCircleIcon size={14} />
            <span>Ward POCT (Annex A)</span>
          </button>

          <button
            type="button"
            id="lv-readiness-tab-cold"
            role="tab"
            aria-selected={activeSection === 'COLD'}
            className={`lv-subtab ${activeSection === 'COLD' ? 'is-active' : ''}`}
            onClick={() => onSelectSection('COLD')}
          >
            <ThermometerIcon size={14} />
            <span>Cold-Chain Storage</span>
            {excursionLogs.length > 0 && (
              <span className="lv-tab-count is-warn">{excursionLogs.length}</span>
            )}
          </button>

          <button
            type="button"
            id="lv-readiness-tab-comp"
            role="tab"
            aria-selected={activeSection === 'COMP'}
            className={`lv-subtab ${activeSection === 'COMP' ? 'is-active' : ''}`}
            onClick={() => onSelectSection('COMP')}
          >
            <UsersIcon size={14} />
            <span>Staff Competency</span>
            {competencyHolds.length > 0 && (
              <span className="lv-tab-count is-warn">{competencyHolds.length}</span>
            )}
          </button>
        </div>

        <RovoLaunchButton
          compact
          prompt="Audit CLIA 2025 Subpart I PT rolling 3-event streaks, removed-analyte biannual checks, ISO 15189 Annex A POCT comparability (POCT-ICU-04), cold-chain excursions, and 6-element competency holds."
        />
      </div>

      {err && (
        <div className="lv-alert lv-alert-danger">
          <div className="lv-alert-title">
            <AlertTriangleIcon size={15} />
            <span>Could not save readiness record</span>
          </div>
          <div>{err}</div>
        </div>
      )}

      {msg && (
        <div className="lv-alert lv-alert-ok">
          <div
            className="lv-actions-row"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}
          >
            <span>{msg}</span>
            {lastCreatedCapaKey && onNavigateToCapa && (
              <button
                type="button"
                className="lv-btn lv-btn-sm lv-btn-danger"
                onClick={() => onNavigateToCapa(lastCreatedCapaKey)}
              >
                <span>Open Linked CAPA ({lastCreatedCapaKey})</span>
                <ChevronRightIcon size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ===================== SECTION: PROFICIENCY TESTING ===================== */}
      {activeSection === 'PT' && (
        <div className="lv-workbench">
          <div className="lv-stack">
            <div className="lv-card">
              <div className="lv-card-header">
                <div className="lv-card-title-group">
                  <span className="lv-section-eyebrow">External Quality Assessment</span>
                  <h2 className="lv-card-title">Rolling 3-Event CLIA PT Performance</h2>
                  <p className="lv-card-subtitle">
                    Two consecutive or two of three unsatisfactory events automatically trigger a Subpart H CAPA investigation.
                  </p>
                </div>
              </div>

              <div className="lv-table-wrap">
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Assay</th>
                      <th>Events</th>
                      <th>Unsatisfactory (Last 3)</th>
                      <th>Status</th>
                      <th>Summary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.ptStreaks.map((st) => (
                      <tr key={st.analyteCode}>
                        <td>
                          <div style={{ fontWeight: 650 }}>
                            {getAssayFriendlyName(st.analyteCode)}
                          </div>
                          <div className="lv-mono lv-hint">{st.analyteCode}</div>
                        </td>
                        <td className="lv-mono">{st.eventsEvaluated}</td>
                        <td className="lv-mono">{st.unsatisfactoryInLast3} / 3</td>
                        <td>
                          <StatusBadge
                            status={
                              st.unsuccessfulPtEscalation
                                ? 'REJECT'
                                : st.requiresCapa
                                  ? 'WARNING'
                                  : 'PASS'
                            }
                            label={
                              st.unsuccessfulPtEscalation
                                ? 'Unsuccessful PT'
                                : st.requiresCapa
                                  ? 'CAPA Review'
                                  : 'Satisfactory'
                            }
                          />
                        </td>
                        <td style={{ fontSize: '12.5px', color: 'var(--lv-text-secondary)' }}>
                          {st.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lv-card">
              <div className="lv-card-header">
                <div className="lv-card-title-group">
                  <h3 className="lv-card-title">Graded PT Survey Events</h3>
                  <p className="lv-card-subtitle">
                    Chronological external survey submissions with statutory retention dates and linked investigations.
                  </p>
                </div>
                <span className="lv-meta-tag lv-mono">{snapshot.ptEvents.length} Events</span>
              </div>

              <div className="lv-table-wrap">
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Assay</th>
                      <th>Survey Event</th>
                      <th>Score</th>
                      <th>Outcome</th>
                      <th>CAPA / Retention</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.ptEvents.map((ev) => {
                      const code = assayCodeById.get(ev.assayId) ?? ev.assayId;
                      return (
                        <tr key={ev.id}>
                          <td className="lv-mono" style={{ whiteSpace: 'nowrap' }}>
                            {formatShortDate(ev.eventDate)}
                          </td>
                          <td>
                            <div style={{ fontWeight: 640 }}>
                              {getAssayFriendlyName(code)}
                            </div>
                            <div className="lv-mono lv-hint">{code}</div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 560 }}>{ev.providerName}</div>
                            <div className="lv-mono lv-hint">{ev.eventCode}</div>
                          </td>
                          <td className="lv-mono">
                            <strong>{ev.scorePct}%</strong>{' '}
                            <span className="lv-hint">(min {ev.passThresholdPct}%)</span>
                          </td>
                          <td>
                            <StatusBadge status={ev.gradingStatus} />
                          </td>
                          <td>
                            {ev.linkedCapaKey ? (
                              onNavigateToCapa ? (
                                <button
                                  type="button"
                                  className="lv-btn lv-btn-sm lv-btn-danger"
                                  onClick={() => onNavigateToCapa(ev.linkedCapaKey!)}
                                >
                                  <span>{ev.linkedCapaKey}</span>
                                  <ChevronRightIcon size={12} />
                                </button>
                              ) : (
                                <span className="lv-mono">{ev.linkedCapaKey}</span>
                              )
                            ) : (
                              <span className="lv-hint">
                                Retain until {formatShortDate(ev.retentionUntil)}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Collapsible CMS-3355-F Rulebook Reference */}
            <div className="lv-card">
              <div className="lv-card-header" style={{ marginBottom: showRulebook ? '14px' : 0 }}>
                <div className="lv-card-title-group">
                  <span className="lv-section-eyebrow">Regulatory Reference</span>
                  <h3 className="lv-card-title">
                    CMS-3355-F Rulebook &amp; Tightened Acceptance Limits
                  </h3>
                  <p className="lv-card-subtitle">
                    {snapshot.clia2025Summary.newlyRegulatedCount} newly regulated analytes ·{' '}
                    {snapshot.clia2025Summary.removedCount} removed analytes (6-month alt checks) ·{' '}
                    {snapshot.clia2025Summary.tightenedLimits.length} tightened quantitative limits
                  </p>
                </div>
                <button
                  type="button"
                  id="lv-toggle-cms3355-catalog"
                  className="lv-btn lv-btn-sm"
                  aria-expanded={showRulebook}
                  onClick={() => setShowRulebook((v) => !v)}
                >
                  <span>{showRulebook ? 'Hide Catalog' : 'Explore Catalog'}</span>
                  {showRulebook ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
                </button>
              </div>

              {showRulebook && (
                <div className="lv-stack-sm">
                  <div
                    className="lv-subtabs"
                    role="tablist"
                    aria-label="CMS-3355-F rulebook category"
                    style={{ maxWidth: '100%', overflowX: 'auto' }}
                  >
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
                      Tightened Limits ({snapshot.clia2025Summary.tightenedLimits.length})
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
                            <th>Regulatory Shift</th>
                          </tr>
                        </thead>
                        <tbody>
                          {snapshot.clia2025Summary.tightenedLimits.map((t) => (
                            <tr key={t.code}>
                              <td className="lv-mono" style={{ fontWeight: 700 }}>
                                {t.code}
                              </td>
                              <td>{t.name}</td>
                              <td className="lv-mono">{t.legacyLimit}</td>
                              <td className="lv-mono" style={{ fontWeight: 650 }}>
                                {t.clia2025Limit}
                              </td>
                              <td style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                                {t.regulatoryShift}{' '}
                                <span className="lv-mono lv-hint">({t.citation})</span>
                              </td>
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
                              <td className="lv-mono" style={{ fontWeight: 700 }}>
                                {entry.code}
                              </td>
                              <td>{entry.name}</td>
                              <td className="lv-mono" style={{ fontSize: '11.5px' }}>
                                {entry.section}
                              </td>
                              <td style={{ fontSize: '12.5px' }}>{entry.acceptanceCriteria}</td>
                              <td className="lv-mono" style={{ fontSize: '11.5px' }}>
                                {entry.citation}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <aside className="lv-workbench-rail lv-mobile-order-first">
            <div className="lv-card">
              <div className="lv-card-header">
                <div className="lv-card-title-group">
                  <span className="lv-section-eyebrow">Log Survey Result</span>
                  <h3 className="lv-card-title">Record Proficiency Testing Event</h3>
                  <p className="lv-card-subtitle">
                    Grades CMS-3355-F analytes, 100% Blood Bank thresholds, and biannual alternative checks.
                  </p>
                </div>
              </div>

              <div className="lv-stack-sm">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-pt-assay">
                    Analyte
                  </label>
                  <select
                    id="lv-pt-assay"
                    className="lv-select"
                    value={ptAssayCode}
                    onChange={(e) => setPtAssayCode(e.target.value)}
                  >
                    {snapshot.assays.map((a) => (
                      <option key={a.id} value={a.code}>
                        {getAssayFriendlyName(a.code, a.name)} ({a.code})
                      </option>
                    ))}
                    <option value="UNEXPECTED_ANTIBODY">
                      Unexpected Antibody Screen (100% Req)
                    </option>
                    <option value="LDH_ISOENZYMES">
                      LDH Isoenzymes (CMS-3355-F Removed)
                    </option>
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

                <label className={`lv-check-card ${ptSigned ? 'is-checked' : ''}`}>
                  <input
                    id="lv-pt-signed"
                    type="checkbox"
                    checked={ptSigned}
                    onChange={(e) => setPtSigned(e.target.checked)}
                  />
                  <div>
                    <div className="lv-check-title">
                      Director &amp; Operator Attestation Signed
                    </div>
                    <div className="lv-check-sub">
                      42 CFR 493.801 — confirms independent PT testing without referral
                    </div>
                  </div>
                </label>

                <button
                  type="button"
                  id="lv-pt-submit-btn"
                  className="lv-btn lv-btn-primary lv-btn-block"
                  disabled={busy}
                  onClick={handleRecordPt}
                >
                  {busy ? 'Grading PT Event…' : 'Grade & Log PT Event'}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* ===================== SECTION: WARD POCT ===================== */}
      {activeSection === 'POCT' && (
        <div className="lv-grid-2col">
          <div className="lv-card">
            <div className="lv-card-header">
              <div className="lv-card-title-group">
                <span className="lv-section-eyebrow">Split-Sample Verification</span>
                <h2 className="lv-card-title">
                  Central Lab vs Ward Device Comparability
                </h2>
                <p className="lv-card-subtitle">
                  {snapshot.poctComparability.deviceId} compared against central lab{' '}
                  {getAssayFriendlyName(snapshot.poctComparability.assayCode)} (tolerance ±10.0%).
                </p>
              </div>
              <StatusBadge
                status={snapshot.poctComparability.comparable ? 'COMPARABLE' : 'REJECT'}
                label={
                  snapshot.poctComparability.comparable ? 'Comparable' : 'Exceeds Tolerance'
                }
              />
            </div>

            <div className="lv-stack-sm">
              <div className="lv-grid-3col">
                <div className="lv-well">
                  <div className="lv-metric-label">Paired Samples</div>
                  <div className="lv-metric-value lv-mono" style={{ marginTop: '4px' }}>
                    {snapshot.poctComparability.sampleCount}
                  </div>
                  <div className="lv-hint">Zero-PHI split runs</div>
                </div>
                <div className="lv-well">
                  <div className="lv-metric-label">Mean Abs. Diff</div>
                  <div className="lv-metric-value lv-mono" style={{ marginTop: '4px' }}>
                    {snapshot.poctComparability.meanAbsDiffPct.toFixed(2)}%
                  </div>
                  <div className="lv-hint">Average bias vs lab</div>
                </div>
                <div className="lv-well">
                  <div className="lv-metric-label">Max Observed Diff</div>
                  <div className="lv-metric-value lv-mono" style={{ marginTop: '4px' }}>
                    {snapshot.poctComparability.maxObservedDiffPct.toFixed(2)}%
                  </div>
                  <div className="lv-hint">Allowable limit ±10.0%</div>
                </div>
              </div>

              <div className="lv-well">
                <div
                  className="lv-actions-row"
                  style={{ justifyContent: 'space-between', marginBottom: '6px' }}
                >
                  <span style={{ fontSize: '12.5px', fontWeight: 640 }}>
                    Observed Deviation vs ±10.0% Limit
                  </span>
                  <span className="lv-mono" style={{ fontSize: '12px', fontWeight: 700 }}>
                    {snapshot.poctComparability.maxObservedDiffPct.toFixed(2)}% / 10.00%
                  </span>
                </div>
                <div className="lv-progress-track">
                  <div
                    className={`lv-progress-fill ${
                      !snapshot.poctComparability.comparable
                        ? 'is-danger'
                        : poctPctOfLimit > 75
                          ? 'is-warn'
                          : 'is-ok'
                    }`}
                    style={{ width: `${poctPctOfLimit}%` }}
                  />
                </div>
              </div>

              <div
                className={`lv-alert ${
                  snapshot.poctComparability.comparable ? 'lv-alert-ok' : 'lv-alert-danger'
                }`}
              >
                <div className="lv-alert-title">
                  {snapshot.poctComparability.comparable ? (
                    <CheckCircleIcon size={15} />
                  ) : (
                    <AlertTriangleIcon size={15} />
                  )}
                  <span>
                    {snapshot.poctComparability.comparable
                      ? 'Ward device meets ISO 15189 comparability criteria'
                      : 'Ward device exceeds allowable difference — hold clinical use'}
                  </span>
                </div>
                <div style={{ fontSize: '12.5px' }}>{snapshot.poctComparability.citation}</div>
              </div>
            </div>
          </div>

          <div className="lv-card">
            <div className="lv-card-header">
              <div className="lv-card-title-group">
                <span className="lv-section-eyebrow">Normative Standard</span>
                <h2 className="lv-card-title">ISO 15189:2022 Annex A Governance</h2>
                <p className="lv-card-subtitle">
                  Core bedside testing obligations enforced across ward devices and nursing staff.
                </p>
              </div>
            </div>

            <div className="lv-stack-sm">
              {snapshot.poctAnnexAClauses.map((cl) => (
                <div key={cl.clause} className="lv-checklist-item is-pass">
                  <div>
                    <div
                      className="lv-actions-row"
                      style={{ gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}
                    >
                      <span className="lv-meta-tag lv-mono">Annex {cl.clause}</span>
                      <strong style={{ fontSize: '13.5px' }}>{cl.title}</strong>
                    </div>
                    <div style={{ fontSize: '12.5px', color: 'var(--lv-text-secondary)' }}>
                      {cl.mandate}
                    </div>
                  </div>
                  <StatusBadge status="PASS" label="Tracked" compact />
                </div>
              ))}

              <button
                type="button"
                className="lv-btn lv-btn-soft lv-btn-block"
                onClick={() => onSelectSection('COMP')}
              >
                <UsersIcon size={15} />
                <span>Review POCT Operator Authorizations</span>
                <ChevronRightIcon size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== SECTION: COLD-CHAIN STORAGE ===================== */}
      {activeSection === 'COLD' && (
        <div className="lv-workbench">
          <div className="lv-card">
            <div className="lv-card-header">
              <div className="lv-card-title-group">
                <span className="lv-section-eyebrow">Environmental Monitoring</span>
                <h2 className="lv-card-title">Storage Unit Temperature Monitor</h2>
                <p className="lv-card-subtitle">
                  Out-of-range readings automatically quarantine reagent lots stored in that unit and open a linked investigation.
                </p>
              </div>
              <span className="lv-meta-tag lv-mono">{snapshot.envLogs.length} Readings</span>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Storage Unit</th>
                    <th>Limit</th>
                    <th>Observed</th>
                    <th>Duration</th>
                    <th>Status</th>
                    <th>CAPA</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.envLogs.map((log) => (
                    <tr key={log.id}>
                      <td>
                        <div style={{ fontWeight: 650 }}>{log.unitName}</div>
                        <div className="lv-hint">
                          <span className="lv-mono">{log.storageUnitId}</span> ·{' '}
                          {STORAGE_TYPE_LABELS[log.unitType] ?? log.unitType}
                        </div>
                        <div className="lv-hint">
                          Logged {formatTimestamp(log.loggedAt, false)}
                        </div>
                      </td>
                      <td className="lv-mono" style={{ whiteSpace: 'nowrap' }}>
                        {log.minLimitC.toFixed(1)}–{log.maxLimitC.toFixed(1)}°C
                      </td>
                      <td className="lv-mono" style={{ whiteSpace: 'nowrap' }}>
                        <div>
                          {log.recordedMinC.toFixed(1)}–{log.recordedMaxC.toFixed(1)}°C
                        </div>
                        <div className="lv-hint">Curr {log.recordedCurrC.toFixed(1)}°C</div>
                      </td>
                      <td className="lv-mono" style={{ whiteSpace: 'nowrap' }}>
                        {log.durationMinutes} min
                      </td>
                      <td>
                        <StatusBadge
                          status={log.excursionFlag ? 'EXCURSION' : 'IN_CONTROL'}
                          label={log.excursionFlag ? 'Excursion' : 'In Range'}
                        />
                      </td>
                      <td>
                        {log.linkedCapaKey ? (
                          onNavigateToCapa ? (
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm lv-btn-danger"
                              onClick={() => onNavigateToCapa(log.linkedCapaKey!)}
                            >
                              <span>{log.linkedCapaKey}</span>
                              <ChevronRightIcon size={12} />
                            </button>
                          ) : (
                            <span className="lv-mono">{log.linkedCapaKey}</span>
                          )
                        ) : (
                          <span className="lv-hint">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <aside className="lv-workbench-rail lv-mobile-order-first">
            <div className="lv-card">
              <div className="lv-card-header">
                <div className="lv-card-title-group">
                  <span className="lv-section-eyebrow">Manual Sensor Entry</span>
                  <h3 className="lv-card-title">Log Sensor Reading</h3>
                  <p className="lv-card-subtitle">
                    Enter observed readings or simulate a cold-chain excursion to test automatic lot quarantine.
                  </p>
                </div>
              </div>

              <div className="lv-stack-sm">
                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-id">
                      Storage Unit ID
                    </label>
                    <input
                      id="lv-env-id"
                      className="lv-input lv-mono"
                      value={envUnitId}
                      onChange={(e) => setEnvUnitId(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-type">
                      Unit Type
                    </label>
                    <select
                      id="lv-env-type"
                      className="lv-select"
                      value={envUnitType}
                      onChange={(e) => setEnvUnitType(e.target.value as StorageUnitType)}
                    >
                      {(Object.keys(STORAGE_TYPE_LABELS) as StorageUnitType[]).map((type) => (
                        <option key={type} value={type}>
                          {STORAGE_TYPE_LABELS[type]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-env-name">
                    Unit Name
                  </label>
                  <input
                    id="lv-env-name"
                    className="lv-input"
                    value={envUnitName}
                    onChange={(e) => setEnvUnitName(e.target.value)}
                  />
                </div>

                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-minl">
                      Min Limit (°C)
                    </label>
                    <input
                      id="lv-env-minl"
                      type="number"
                      step="0.1"
                      className="lv-input lv-mono"
                      value={envMinLimit}
                      onChange={(e) => setEnvMinLimit(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-maxl">
                      Max Limit (°C)
                    </label>
                    <input
                      id="lv-env-maxl"
                      type="number"
                      step="0.1"
                      className="lv-input lv-mono"
                      value={envMaxLimit}
                      onChange={(e) => setEnvMaxLimit(e.target.value)}
                    />
                  </div>
                </div>

                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-rmin">
                      Obs Min (°C)
                    </label>
                    <input
                      id="lv-env-rmin"
                      type="number"
                      step="0.1"
                      className="lv-input lv-mono"
                      value={envRecMin}
                      onChange={(e) => setEnvRecMin(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-rmax">
                      Obs Max (°C)
                    </label>
                    <input
                      id="lv-env-rmax"
                      type="number"
                      step="0.1"
                      className="lv-input lv-mono"
                      value={envRecMax}
                      onChange={(e) => setEnvRecMax(e.target.value)}
                    />
                  </div>
                </div>

                <div className="lv-field-grid">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-curr">
                      Current (°C)
                    </label>
                    <input
                      id="lv-env-curr"
                      type="number"
                      step="0.1"
                      className="lv-input lv-mono"
                      value={envRecCurr}
                      onChange={(e) => setEnvRecCurr(e.target.value)}
                    />
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-env-dur">
                      Minutes Out
                    </label>
                    <input
                      id="lv-env-dur"
                      type="number"
                      min={0}
                      className="lv-input lv-mono"
                      value={envDuration}
                      onChange={(e) => setEnvDuration(e.target.value)}
                    />
                  </div>
                </div>

                {envPreviewOutOfRange && (
                  <div className="lv-alert lv-alert-warn">
                    <div className="lv-alert-title">
                      <AlertTriangleIcon size={15} />
                      <span>Out-of-range reading detected</span>
                    </div>
                    <div style={{ fontSize: '12px' }}>
                      Submitting will flag a temperature excursion, quarantine reagent lots stored in{' '}
                      <span className="lv-mono">{envUnitId}</span>, and open a linked CAPA.
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  id="lv-env-submit-btn"
                  className="lv-btn lv-btn-primary lv-btn-block"
                  disabled={busy}
                  onClick={handleRecordEnv}
                >
                  {busy ? 'Logging Reading…' : 'Record Sensor Reading'}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* ===================== SECTION: STAFF COMPETENCY ===================== */}
      {activeSection === 'COMP' && (
        <div className="lv-stack">
          <div className="lv-card">
            <div className="lv-card-header">
              <div className="lv-card-title-group">
                <span className="lv-section-eyebrow">Authorization Matrix</span>
                <h2 className="lv-card-title">
                  6-Element CLIA Competency &amp; QSO-25-10-CLIA Staff Matrix
                </h2>
                <p className="lv-card-subtitle">
                  Validates training-before-testing dates, Year-1 6- and 12-month cadences, 5-element PPM rules, RN BSN POCT eligibility, and virtual observation.
                </p>
              </div>
              <span className="lv-meta-tag lv-mono">
                {snapshot.staffCompetencies.length} Staff
              </span>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Staff Member</th>
                    <th>Role &amp; Platform</th>
                    <th>Evaluation Cadence</th>
                    <th>Elements</th>
                    <th>Policy Flags &amp; Holds</th>
                    <th>Authorization</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.staffCompetencies.map((comp) => {
                    const ev = evalByStaffCode.get(comp.staffCode);
                    const completed = ev?.completedElementCount ?? 0;
                    const required = ev?.requiredElementCount ?? 6;
                    const pct = required > 0 ? Math.min(100, (completed / required) * 100) : 0;
                    const authStatus = ev?.authStatus ?? comp.authStatus;
                    const flags: string[] = [];
                    if (comp.virtualObsUsed) flags.push('Virtual Obs (QSO-25-10)');
                    if (comp.roleType === 'POCT_RN_BSN') flags.push('BSN POCT Eligible');
                    if (comp.roleType === 'PPM_PROVIDER') flags.push('5-Element PPM Rule');
                    if (comp.isPoct) flags.push('ISO Annex A.4');

                    return (
                      <tr
                        key={comp.id}
                        className={comp.staffCode === editingStaffCode ? 'is-selected' : ''}
                      >
                        <td>
                          <div style={{ fontWeight: 660 }}>{comp.staffDisplayName}</div>
                          <div className="lv-mono lv-hint">{comp.staffCode}</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 560 }}>
                            {STAFF_ROLE_LABELS[comp.roleType] ?? comp.roleType}
                          </div>
                          <div className="lv-hint">{comp.assayOrPlatform}</div>
                        </td>
                        <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 560 }}>
                            {COMPETENCY_CYCLE_LABELS[comp.cycleType] ?? comp.cycleType}
                          </div>
                          <div className="lv-hint">
                            Due {formatShortDate(comp.dueDate)} · 1st test{' '}
                            {formatShortDate(comp.firstTestingDate)}
                          </div>
                        </td>
                        <td style={{ minWidth: '125px' }}>
                          <div
                            className="lv-mono"
                            style={{ fontSize: '12px', fontWeight: 650, marginBottom: '4px' }}
                          >
                            {completed}/{required} complete
                          </div>
                          <div className="lv-progress-track">
                            <div
                              className={`lv-progress-fill ${
                                completed < required ? 'is-danger' : 'is-ok'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {ev && ev.missingElements.length > 0 && (
                            <div
                              style={{
                                fontSize: '11px',
                                color: 'var(--lv-danger)',
                                marginTop: '4px',
                              }}
                            >
                              Missing: {ev.missingElements.join(', ')}
                            </div>
                          )}
                        </td>
                        <td style={{ fontSize: '12px', maxWidth: '250px' }}>
                          <div style={{ color: 'var(--lv-text-secondary)' }}>
                            {flags.join(' · ') || 'Standard CLIA 6-element'}
                          </div>
                          {ev && ev.blockingReasons.length > 0 && (
                            <div
                              style={{
                                color: 'var(--lv-danger)',
                                fontWeight: 560,
                                marginTop: '3px',
                              }}
                            >
                              {ev.blockingReasons.join(' · ')}
                            </div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={authStatus} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm"
                            onClick={() => loadCompetencyDraft(comp)}
                          >
                            Load in Editor
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lv-card" ref={compEditorRef}>
            <div className="lv-card-header">
              <div className="lv-card-title-group">
                <span className="lv-section-eyebrow">Assessment Editor</span>
                <h3 className="lv-card-title">
                  Record or Remediate Competency ({editingStaffCode})
                </h3>
                <p className="lv-card-subtitle">
                  Confirm initial training precedes first patient testing, check required CLIA elements ({staffRole === 'PPM_PROVIDER' ? '5 required for PPM' : '6 required'}), and attest assessor qualification.
                </p>
              </div>
              {staffRole === 'PPM_PROVIDER' && (
                <span className="lv-meta-tag">PPM 5-Element Rule Active</span>
              )}
            </div>

            <div className="lv-stack-sm">
              <div className="lv-grid-3col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-code">
                    Staff Code (Zero-PHI)
                  </label>
                  <input
                    id="lv-comp-code"
                    className="lv-input lv-mono"
                    value={editingStaffCode}
                    onChange={(e) => setEditingStaffCode(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-name">
                    Display Credential
                  </label>
                  <input
                    id="lv-comp-name"
                    className="lv-input"
                    value={staffDisplayName}
                    onChange={(e) => setStaffDisplayName(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-role">
                    CLIA Role Type
                  </label>
                  <select
                    id="lv-comp-role"
                    className="lv-select"
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as StaffRoleType)}
                  >
                    <option value="MLS">{STAFF_ROLE_LABELS.MLS}</option>
                    <option value="MLT">{STAFF_ROLE_LABELS.MLT}</option>
                    <option value="TECH_SUPERVISOR">{STAFF_ROLE_LABELS.TECH_SUPERVISOR}</option>
                    <option value="PPM_PROVIDER">{STAFF_ROLE_LABELS.PPM_PROVIDER}</option>
                    <option value="POCT_RN_BSN">{STAFF_ROLE_LABELS.POCT_RN_BSN}</option>
                  </select>
                </div>
              </div>

              <div className="lv-grid-3col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-platform">
                    Assay / Platform
                  </label>
                  <input
                    id="lv-comp-platform"
                    className="lv-input"
                    value={staffPlatform}
                    onChange={(e) => setStaffPlatform(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-cycle">
                    Cadence Cycle
                  </label>
                  <select
                    id="lv-comp-cycle"
                    className="lv-select"
                    value={staffCycle}
                    onChange={(e) => setStaffCycle(e.target.value as CompetencyCycleType)}
                  >
                    <option value="YEAR1_6MO">{COMPETENCY_CYCLE_LABELS.YEAR1_6MO}</option>
                    <option value="YEAR1_12MO">{COMPETENCY_CYCLE_LABELS.YEAR1_12MO}</option>
                    <option value="ANNUAL">{COMPETENCY_CYCLE_LABELS.ANNUAL}</option>
                    <option value="NEW_METHOD">{COMPETENCY_CYCLE_LABELS.NEW_METHOD}</option>
                  </select>
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-done">
                    Completed Date
                  </label>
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
                  <label className="lv-label" htmlFor="lv-comp-train">
                    Initial Training Date
                  </label>
                  <input
                    id="lv-comp-train"
                    type="date"
                    className="lv-input lv-mono"
                    value={staffInitTrain}
                    onChange={(e) => setStaffInitTrain(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-comp-first">
                    First Patient Testing Date
                  </label>
                  <input
                    id="lv-comp-first"
                    type="date"
                    className="lv-input lv-mono"
                    value={staffFirstTest}
                    onChange={(e) => setStaffFirstTest(e.target.value)}
                  />
                </div>
              </div>

              {trainingDateInvalid && (
                <div className="lv-alert lv-alert-warn">
                  <div className="lv-alert-title">
                    <AlertTriangleIcon size={15} />
                    <span>Training sequence violation</span>
                  </div>
                  <div style={{ fontSize: '12.5px' }}>
                    Initial training ({formatShortDate(staffInitTrain)}) must occur on or before the
                    first patient testing date ({formatShortDate(staffFirstTest)}).
                  </div>
                </div>
              )}

              <div>
                <div className="lv-label" style={{ marginBottom: '7px' }}>
                  Required CLIA Competency Elements
                </div>
                <div className="lv-check-grid">
                  {competencyElements
                    .filter((el) => !el.hidden)
                    .map((el) => (
                      <label
                        key={el.id}
                        className={`lv-check-card ${el.checked ? 'is-checked' : ''}`}
                      >
                        <input
                          id={el.id}
                          type="checkbox"
                          checked={el.checked}
                          onChange={(e) => el.onChange(e.target.checked)}
                        />
                        <div>
                          <div className="lv-check-title">{el.title}</div>
                          <div className="lv-check-sub">{el.sub}</div>
                        </div>
                      </label>
                    ))}
                </div>
              </div>

              <div>
                <div className="lv-label" style={{ marginBottom: '7px' }}>
                  Governance &amp; Assessor Attestations
                </div>
                <div className="lv-check-grid">
                  <label className={`lv-check-card ${staffIsPoct ? 'is-checked' : ''}`}>
                    <input
                      id="lv-comp-poct"
                      type="checkbox"
                      checked={staffIsPoct}
                      onChange={(e) => setStaffIsPoct(e.target.checked)}
                    />
                    <div>
                      <div className="lv-check-title">Ward POCT Authorization</div>
                      <div className="lv-check-sub">ISO 15189:2022 Annex A.4 bedside operator</div>
                    </div>
                  </label>

                  <label className={`lv-check-card ${virtualObs ? 'is-checked' : ''}`}>
                    <input
                      id="lv-comp-virtual"
                      type="checkbox"
                      checked={virtualObs}
                      onChange={(e) => setVirtualObs(e.target.checked)}
                    />
                    <div>
                      <div className="lv-check-title">Virtual Real-Time Observation</div>
                      <div className="lv-check-sub">Permitted under QSO-25-10-CLIA guidance</div>
                    </div>
                  </label>

                  <label
                    className={`lv-check-card ${assessorQualified ? 'is-checked' : ''}`}
                  >
                    <input
                      id="lv-comp-assessor"
                      type="checkbox"
                      checked={assessorQualified}
                      onChange={(e) => setAssessorQualified(e.target.checked)}
                    />
                    <div>
                      <div className="lv-check-title">Qualified Assessor Sign-Off</div>
                      <div className="lv-check-sub">42 CFR 493.1449 technical consultant/supervisor</div>
                    </div>
                  </label>
                </div>
              </div>

              <div className="lv-actions-row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  id="lv-comp-submit-btn"
                  className="lv-btn lv-btn-primary"
                  disabled={busy || !editingStaffCode.trim()}
                  onClick={handleSaveCompetency}
                >
                  {busy ? 'Evaluating Competency…' : 'Evaluate & Save Competency'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
