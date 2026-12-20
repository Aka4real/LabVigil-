import { useEffect, useMemo, useState } from 'react';
import {
  createControlLimitVersion,
  logCorrectiveAction,
  ResolverInvokeError,
  submitQcRun,
  switchGoalPack,
  switchRuleMode,
} from '../api';
import { CsvImportModal } from '../components/CsvImportModal';
import { LeveyJenningsSvg } from '../components/LeveyJenningsSvg';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { SigmaMatrixSvg } from '../components/SigmaMatrixSvg';
import { StatusBadge } from '../components/StatusBadge';
import type {
  ControlLevelNo,
  ControlStatsSource,
  CorrectiveActionCode,
  FullComplianceSnapshot,
  LabAssayRecord,
  QualityGoalPackId,
  RuleMode,
  SubmitQcRunResponse,
} from '../types';

interface OverviewIqcViewProps {
  snapshot: FullComplianceSnapshot;
  selectedAssayCode: string;
  onSelectAssayCode: (code: string) => void;
  onSnapshotChanged: () => Promise<void>;
  onNavigateToCapa?: (issueKey: string) => void;
}

const ACTION_CODE_LABELS: Record<CorrectiveActionCode, string> = {
  NEW_REAGENT_LOT: 'Switched / Quarantined Reagent Lot',
  RECALIBRATED: 'Recalibrated Assay',
  NEW_QC_VIAL: 'Loaded Fresh QC Vial',
  PROBE_MAINTENANCE: 'Performed Sample Probe / Optics Maintenance',
  CONTROL_RECONSTITUTED: 'Reconstituted Fresh Lyophilized Control',
};

function computeDefaultRunInputs(
  assay: LabAssayRecord,
  meanL1: number,
  sdL1: number,
  meanL2: number,
  sdL2: number,
  hasPendingUnlock: boolean,
): { l1: string; l2: string } {
  if (assay.code === 'HBA1C') {
    if (assay.lockStatus === 'OUT_OF_CONTROL' && hasPendingUnlock) {
      return { l1: '6.02', l2: '9.51' };
    }
    if (assay.lockStatus === 'OUT_OF_CONTROL') {
      return { l1: '6.03', l2: '9.52' };
    }
    return { l1: '6.24', l2: '9.72' };
  }
  if (assay.lockStatus === 'OUT_OF_CONTROL') {
    return { l1: meanL1.toFixed(2), l2: meanL2.toFixed(2) };
  }
  return {
    l1: (meanL1 + 0.4 * sdL1).toFixed(2),
    l2: (meanL2 + 0.4 * sdL2).toFixed(2),
  };
}

export function OverviewIqcView({
  snapshot,
  selectedAssayCode,
  onSelectAssayCode,
  onSnapshotChanged,
  onNavigateToCapa,
}: OverviewIqcViewProps) {
  const assay = useMemo(
    () =>
      snapshot.assays.find((a) => a.code === selectedAssayCode) ??
      snapshot.assays[0],
    [snapshot.assays, selectedAssayCode],
  );

  const runs = snapshot.qcRunsByAssay[assay.code] ?? [];
  const lots = snapshot.reagentLots.filter((l) => l.assayId === assay.id);
  const controlLots = snapshot.controlLotsByAssay[assay.code] ?? [];
  const limitVersions = snapshot.limitVersionsByAssay[assay.code] ?? [];
  const pendingAction = snapshot.pendingCorrectiveActions[assay.code] ?? null;

  const activeL1Limit =
    limitVersions.find((v) => v.levelNo === 1 && !v.effectiveTo) ??
    limitVersions.find((v) => v.levelNo === 1);
  const activeL2Limit =
    limitVersions.find((v) => v.levelNo === 2 && !v.effectiveTo) ??
    limitVersions.find((v) => v.levelNo === 2);

  const l1Mean = activeL1Limit?.targetMean ?? 6.0;
  const l1Sd = activeL1Limit?.targetSd ?? 0.1;
  const l2Mean = activeL2Limit?.targetMean ?? 9.5;
  const l2Sd = activeL2Limit?.targetSd ?? 0.15;

  const [l1Input, setL1Input] = useState('6.24');
  const [l2Input, setL2Input] = useState('9.72');
  const [selectedLotId, setSelectedLotId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [switchingPack, setSwitchingPack] = useState(false);
  const [switchingRuleMode, setSwitchingRuleMode] = useState(false);
  const [csvModalOpen, setCsvModalOpen] = useState(false);

  const [showLimitEditor, setShowLimitEditor] = useState(false);
  const [limLevelNo, setLimLevelNo] = useState<ControlLevelNo>(1);
  const [limMean, setLimMean] = useState('6.00');
  const [limSd, setLimSd] = useState('0.10');
  const [limStatsSource, setLimStatsSource] = useState<ControlStatsSource>('LAB_20PT');
  const [limBaselineN, setLimBaselineN] = useState('20');
  const [limNewControlLot, setLimNewControlLot] = useState('');
  const [savingLimit, setSavingLimit] = useState(false);

  const [actionCode, setActionCode] = useState<CorrectiveActionCode>('NEW_REAGENT_LOT');
  const [actionNote, setActionNote] = useState(
    'Quarantined suspect drifted reagent lot and calibrated fresh non-drifted cartridge.',
  );
  const [loggingAction, setLoggingAction] = useState(false);

  const [lastResult, setLastResult] = useState<SubmitQcRunResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const defaults = computeDefaultRunInputs(
      assay,
      l1Mean,
      l1Sd,
      l2Mean,
      l2Sd,
      Boolean(pendingAction),
    );
    setL1Input(defaults.l1);
    setL2Input(defaults.l2);
    const preferredLot =
      lots.find((l) => l.status === 'ACTIVE') ?? lots[lots.length - 1];
    setSelectedLotId(preferredLot?.id ?? '');
    setLastResult(null);
    setErrorMsg(null);
  }, [assay.code, assay.lockStatus, pendingAction !== null]);

  useEffect(() => {
    const lv =
      limitVersions.find((v) => v.levelNo === limLevelNo && !v.effectiveTo) ??
      limitVersions.find((v) => v.levelNo === limLevelNo);
    if (lv) {
      setLimMean(String(lv.targetMean));
      setLimSd(String(lv.targetSd));
      setLimStatsSource(lv.statsSource);
      setLimBaselineN(String(lv.baselineN));
    }
  }, [assay.code, limLevelNo, limitVersions]);

  const latestRun = runs[runs.length - 1] ?? null;
  const openCapas = snapshot.capas.filter((c) => !c.gateReady).length;
  const overdueStaff = snapshot.staffEvaluations.filter(
    (s) => s.authStatus === 'OVERDUE_HOLD',
  ).length;
  const driftHolds = snapshot.reagentLots.filter((l) =>
    l.status.includes('QUARANTINED'),
  ).length;
  const selectedLotNumber =
    lots.find((l) => l.id === selectedLotId)?.lotNumber ?? lots[0]?.lotNumber;

  const activeLimitSummary = activeL1Limit && activeL2Limit
    ? `L1 μ=${activeL1Limit.targetMean} (1s=${activeL1Limit.targetSd}, ${activeL1Limit.statsSource}) • L2 μ=${activeL2Limit.targetMean} (1s=${activeL2Limit.targetSd})`
    : undefined;

  const handleSubmitRun = async () => {
    const v1 = Number(l1Input);
    const v2 = Number(l2Input);
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) {
      setErrorMsg('Enter valid finite numeric values for both Level 1 and Level 2 QC.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await submitQcRun({
        assayCode: assay.code,
        l1Value: v1,
        l2Value: v2,
        reagentLotId: selectedLotId || undefined,
      });
      setLastResult(res);
      await onSnapshotChanged();
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorMsg(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorMsg(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogCorrectiveAction = async () => {
    setLoggingAction(true);
    setErrorMsg(null);
    try {
      await logCorrectiveAction({
        assayCode: assay.code,
        actionCode,
        note: actionNote,
      });
      await onSnapshotChanged();
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorMsg(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorMsg(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setLoggingAction(false);
    }
  };

  const handleSwitchGoalPack = async (assayCode: string, goalPack: QualityGoalPackId) => {
    setSwitchingPack(true);
    setErrorMsg(null);
    try {
      await switchGoalPack({ assayCode, goalPack });
      await onSnapshotChanged();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setSwitchingPack(false);
    }
  };

  const handleToggleRuleMode = async () => {
    const nextMode: RuleMode =
      assay.ruleMode === 'CLASSIC_MULTIRULE' ? 'WESTGARD_SIGMA' : 'CLASSIC_MULTIRULE';
    setSwitchingRuleMode(true);
    setErrorMsg(null);
    try {
      await switchRuleMode({ assayCode: assay.code, ruleMode: nextMode });
      await onSnapshotChanged();
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorMsg(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorMsg(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setSwitchingRuleMode(false);
    }
  };

  const handleCreateLimitVersion = async () => {
    const mean = Number(limMean);
    const sd = Number(limSd);
    const n = Number(limBaselineN);
    if (!Number.isFinite(mean) || !Number.isFinite(sd) || sd <= 0 || !Number.isFinite(n) || n < 1) {
      setErrorMsg('Enter finite Target Mean, strictly positive Target SD (> 0), and Baseline N (>= 1).');
      return;
    }
    setSavingLimit(true);
    setErrorMsg(null);
    try {
      await createControlLimitVersion({
        assayCode: assay.code,
        levelNo: limLevelNo,
        targetMean: mean,
        targetSd: sd,
        statsSource: limStatsSource,
        baselineN: n,
        newControlLotNumber: limNewControlLot.trim() || undefined,
      });
      setLimNewControlLot('');
      await onSnapshotChanged();
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorMsg(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorMsg(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setSavingLimit(false);
    }
  };

  const isLockedWithoutAction =
    assay.lockStatus === 'OUT_OF_CONTROL' && !pendingAction;

  return (
    <div className="lv-stack">
      {/* KPI Overview Strip */}
      <div className="lv-grid-metrics">
        <div className="lv-metric-tile">
          <div className="lv-metric-label">{assay.code} Assay Lock</div>
          <div className="lv-metric-value" style={{ fontSize: '15px', marginTop: '6px' }}>
            <StatusBadge status={assay.lockStatus} />
          </div>
          <div className="lv-metric-note">
            {assay.department} • {assay.analyzerId}
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-label">Latest Run &amp; Rules</div>
          <div className="lv-metric-value lv-mono">
            {latestRun ? `Run #${latestRun.runSeq}` : 'None'}
          </div>
          <div className="lv-metric-note">
            {latestRun
              ? `${latestRun.verdict}${latestRun.warnings.length > 0 ? ` (${latestRun.warnings.map((w) => w.rule).join(', ')})` : ''}`
              : 'No runs evaluated'}
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-label">Six-Sigma ({assay.goalPack})</div>
          <div className="lv-metric-value lv-mono">
            {assay.sigmaScore !== null ? `${assay.sigmaScore.toFixed(2)}σ` : '—'}
          </div>
          <div className="lv-metric-note">
            TEa {assay.teaPct.toFixed(2)}% • {assay.activeRules.join(', ')}
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-label">Quarantined Lots</div>
          <div className="lv-metric-value lv-mono">{driftHolds}</div>
          <div className="lv-metric-note">EP26 cumulative &amp; cold-chain holds</div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-label">Open CAPAs / Holds</div>
          <div className="lv-metric-value lv-mono">
            {openCapas} / {overdueStaff}
          </div>
          <div className="lv-metric-note">Open CAPA gates • Staff auth holds</div>
        </div>
      </div>

      {/* Multi-department Assay Selector Strip */}
      <div className="lv-assay-strip" role="tablist" aria-label="Assay workspace selector">
        {snapshot.assays.map((item) => {
          const isSelected = item.code === assay.code;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`lv-assay-pill ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectAssayCode(item.code)}
            >
              <strong className="lv-mono">{item.code}</strong>
              <span style={{ color: 'var(--lv-text-muted)', fontSize: '11px' }}>
                {item.sigmaScore !== null ? `${item.sigmaScore.toFixed(1)}σ` : ''}
              </span>
              <StatusBadge status={item.lockStatus} />
            </button>
          );
        })}
      </div>

      {/* Main Split Workspace */}
      <div className="lv-grid-2col">
        <div className="lv-stack">
          <LeveyJenningsSvg
            assayCode={assay.code}
            runs={runs}
            reagentLots={lots}
            activeLimitLabel={activeLimitSummary}
          />

          {/* Recent QC Runs Table */}
          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">{assay.code} QC Evaluation History</h3>
                <p className="lv-card-subtitle">
                  Policy {assay.policyVersion} ({assay.ruleMode.replace(/_/g, ' ')})
                </p>
              </div>
              <div className="lv-actions-row" style={{ flexWrap: 'wrap', gap: '6px' }}>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  disabled={switchingRuleMode}
                  onClick={handleToggleRuleMode}
                  title="Toggle between Classic Multirule (includes 1_2s warning) and Westgard Sigma Mode"
                >
                  {switchingRuleMode
                    ? 'Switching Rules…'
                    : assay.ruleMode === 'CLASSIC_MULTIRULE'
                      ? 'Mode: Classic → Sigma'
                      : 'Mode: Sigma → Classic'}
                </button>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() => setShowLimitEditor((v) => !v)}
                >
                  {showLimitEditor ? 'Hide Control Limits' : `Control Limits (${limitVersions.length})`}
                </button>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() => setCsvModalOpen(true)}
                >
                  Import CSV IQC
                </button>
                <RovoLaunchButton
                  compact
                  prompt={`Inspect ${assay.code} QC status (lock=${assay.lockStatus}, sigma=${assay.sigmaScore ?? 'N/A'}), Westgard violations, and EP26 lot drift clues without PHI.`}
                />
              </div>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Seq</th>
                    <th>Timestamp</th>
                    <th>L1 (Z)</th>
                    <th>L2 (Z)</th>
                    <th>Verdict</th>
                    <th>Rules</th>
                    <th>Intervention / CAPA</th>
                  </tr>
                </thead>
                <tbody>
                  {runs
                    .slice()
                    .sort((a, b) => b.runSeq - a.runSeq)
                    .map((r) => (
                      <tr key={r.id}>
                        <td className="lv-mono" style={{ fontWeight: 700 }}>
                          R{r.runSeq}
                        </td>
                        <td className="lv-mono" style={{ fontSize: '11px' }}>
                          {r.runTimestamp.replace('T', ' ').slice(0, 19)}
                        </td>
                        <td className="lv-mono">
                          {r.l1Value.toFixed(2)} ({r.l1Z >= 0 ? `+${r.l1Z.toFixed(2)}` : r.l1Z.toFixed(2)})
                        </td>
                        <td className="lv-mono">
                          {r.l2Value.toFixed(2)} ({r.l2Z >= 0 ? `+${r.l2Z.toFixed(2)}` : r.l2Z.toFixed(2)})
                        </td>
                        <td>
                          <StatusBadge status={r.verdict} />
                        </td>
                        <td className="lv-mono" style={{ fontSize: '11px' }}>
                          {[...r.rejections, ...r.warnings].map((w) => w.rule).join(', ') || '—'}
                        </td>
                        <td className="lv-mono" style={{ fontSize: '11px' }}>
                          {r.correctiveActionCode ?? r.linkedCapaKey ?? '—'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Rail: Live IQC Runner, Anti-Repeat Governance & Sigma/QGI */}
        <div className="lv-stack">
          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">Evaluate QC Run ({assay.code})</h3>
                <p className="lv-card-subtitle">
                  {assay.code === 'HBA1C' && runs.length === 9 && assay.lockStatus === 'IN_CONTROL'
                    ? 'Run 9 holds 1_2s warning — pre-filled Run 10 (6.24 / 9.72) triggers 2_2s rejection.'
                    : isLockedWithoutAction
                      ? 'Assay OUT_OF_CONTROL — repeat run without logged troubleshooting triggers REPEAT_QC_BLOCKED.'
                      : pendingAction
                        ? `Corrective action (${pendingAction.actionCode}) logged — submit recovery QC to unlock.`
                        : 'Submit Level 1 & Level 2 control values for deterministic Westgard Sigma check.'}
                </p>
              </div>
            </div>

            <div className="lv-field-grid" style={{ marginBottom: '10px' }}>
              <div className="lv-field">
                <label className="lv-label" htmlFor="lv-qc-l1">
                  Level 1 Control Value
                </label>
                <input
                  id="lv-qc-l1"
                  type="number"
                  step="0.01"
                  className="lv-input lv-mono"
                  value={l1Input}
                  onChange={(e) => setL1Input(e.target.value)}
                />
              </div>
              <div className="lv-field">
                <label className="lv-label" htmlFor="lv-qc-l2">
                  Level 2 Control Value
                </label>
                <input
                  id="lv-qc-l2"
                  type="number"
                  step="0.01"
                  className="lv-input lv-mono"
                  value={l2Input}
                  onChange={(e) => setL2Input(e.target.value)}
                />
              </div>
            </div>

            <div className="lv-field" style={{ marginBottom: '10px' }}>
              <label className="lv-label" htmlFor="lv-qc-lot">
                Active Reagent Lot
              </label>
              <select
                id="lv-qc-lot"
                className="lv-select lv-mono"
                value={selectedLotId}
                onChange={(e) => setSelectedLotId(e.target.value)}
              >
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.lotNumber} ({l.status.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            </div>

            <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={submitting}
                onClick={handleSubmitRun}
              >
                {submitting ? 'Evaluating Westgard Rules…' : `Submit Run #${runs.length + 1}`}
              </button>
              {assay.code === 'HBA1C' && assay.lockStatus === 'IN_CONTROL' && (
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() => {
                    setL1Input('6.24');
                    setL2Input('9.72');
                  }}
                >
                  Preset Run 10 (6.24 / 9.72)
                </button>
              )}
            </div>

            {errorMsg && (
              <div className="lv-alert lv-alert-danger" style={{ marginTop: '10px' }}>
                {errorMsg}
              </div>
            )}

            {lastResult && (
              <div
                className={`lv-alert ${
                  lastResult.verdict === 'ACCEPT'
                    ? 'lv-alert-ok'
                    : lastResult.verdict === 'WARNING'
                      ? 'lv-alert-warn'
                      : 'lv-alert-danger'
                }`}
                style={{ marginTop: '10px' }}
              >
                <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
                  <strong>
                    Run #{lastResult.run.runSeq} → {lastResult.errorCode ?? lastResult.verdict}
                  </strong>
                  <StatusBadge status={lastResult.verdict} />
                </div>
                <div style={{ marginTop: '4px' }}>{lastResult.explanation}</div>
                {lastResult.unverifiedStatsNotice && (
                  <div style={{ marginTop: '6px', fontSize: '11.5px', fontWeight: 600 }}>
                    42 CFR 493.1256(d)(10) Advisory: Evaluated using unverified manufacturer package-insert limits (MFR_UNVERIFIED). Establish a 20-point in-house laboratory Mean &amp; SD.
                  </div>
                )}
                {lastResult.contributingClues.length > 0 && (
                  <div style={{ marginTop: '6px', fontSize: '11.5px' }}>
                    <strong>Investigation Clue:</strong> {lastResult.contributingClues.join(' • ')}
                  </div>
                )}
                {lastResult.createdCapa && onNavigateToCapa && (
                  <div style={{ marginTop: '8px' }}>
                    <button
                      type="button"
                      className="lv-btn lv-btn-sm lv-btn-danger"
                      onClick={() => onNavigateToCapa(lastResult.createdCapa!.jiraIssueKey)}
                    >
                      Open Linked Jira CAPA ({lastResult.createdCapa.jiraIssueKey})
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Anti-Repeat Corrective Action Unlock Box */}
          {(assay.lockStatus === 'OUT_OF_CONTROL' || pendingAction) && (
            <div className="lv-card">
              <div className="lv-card-header">
                <div>
                  <h3 className="lv-card-title">
                    Anti-Repeat Governance Unlock ({assay.code})
                  </h3>
                  <p className="lv-card-subtitle">
                    CLIA 42 CFR 493.1256(d): troubleshoot root condition before repeating failed QC.
                  </p>
                </div>
                <StatusBadge
                  status={pendingAction ? 'IN_CONTROL' : 'BLOCKED_REPEAT'}
                  label={pendingAction ? 'RECOVERY UNLOCKED' : 'HARD LOCKED'}
                />
              </div>

              {pendingAction ? (
                <div className="lv-alert lv-alert-ok">
                  <div className="lv-alert-title">
                    Corrective Action Logged ({pendingAction.actionCode})
                  </div>
                  <div>{pendingAction.note}</div>
                  <div className="lv-mono" style={{ fontSize: '11px', marginTop: '4px' }}>
                    Submit recovery QC above (e.g. L1=6.02, L2=9.51) to return {assay.code} to IN CONTROL.
                  </div>
                </div>
              ) : (
                <div className="lv-stack" style={{ gap: '8px' }}>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-action-code">
                      Intervention Type
                    </label>
                    <select
                      id="lv-action-code"
                      className="lv-select"
                      value={actionCode}
                      onChange={(e) => setActionCode(e.target.value as CorrectiveActionCode)}
                    >
                      {(Object.keys(ACTION_CODE_LABELS) as CorrectiveActionCode[]).map((code) => (
                        <option key={code} value={code}>
                          {ACTION_CODE_LABELS[code]} ({code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-action-note">
                      De-Identified Troubleshooting Note (Zero-PHI)
                    </label>
                    <textarea
                      id="lv-action-note"
                      className="lv-textarea"
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="lv-btn lv-btn-primary"
                    disabled={loggingAction || !actionNote.trim()}
                    onClick={handleLogCorrectiveAction}
                  >
                    {loggingAction ? 'Recording Intervention…' : 'Log Corrective Action & Unlock Repeat QC'}
                  </button>
                </div>
              )}
            </div>
          )}

          <SigmaMatrixSvg
            selectedAssay={assay}
            allAssays={snapshot.assays}
            comparisonsByAssay={snapshot.goalPackComparisons}
            switchingPack={switchingPack}
            onSwitchGoalPack={handleSwitchGoalPack}
          />
        </div>
      </div>

      {showLimitEditor && (
        <div className="lv-card">
          <div className="lv-card-header">
            <div>
              <h3 className="lv-card-title">
                Control Lots &amp; Versioned Target Limits ({assay.code})
              </h3>
              <p className="lv-card-subtitle">
                Creating a new Mean/1s version or swapping a QC control lot closes the prior version at effectiveFrom so historical Z-scores never drift retroactively (42 CFR 493.1256(d)(10)).
              </p>
            </div>
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={() => setShowLimitEditor(false)}
            >
              Close
            </button>
          </div>

          {(activeL1Limit?.statsSource === 'MFR_UNVERIFIED' ||
            activeL2Limit?.statsSource === 'MFR_UNVERIFIED') && (
            <div className="lv-alert lv-alert-warn" style={{ marginBottom: '12px' }}>
              <strong>Unverified Manufacturer Package-Insert Limits Active:</strong> Establish a 20-point in-house laboratory Mean &amp; SD (`LAB_20PT`) per 42 CFR 493.1256(d)(10).
            </div>
          )}

          <div className="lv-grid-2col">
            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Level</th>
                    <th>Control Lot</th>
                    <th>Mean / 1s</th>
                    <th>Stats Source</th>
                    <th>Effective Window</th>
                  </tr>
                </thead>
                <tbody>
                  {limitVersions.map((lv) => {
                    const cLot = controlLots.find((c) => c.id === lv.controlLotId);
                    const isCurrent = !lv.effectiveTo;
                    return (
                      <tr key={lv.id}>
                        <td className="lv-mono" style={{ fontWeight: 700 }}>
                          L{lv.levelNo}
                        </td>
                        <td className="lv-mono" style={{ fontSize: '11.5px' }}>
                          {cLot?.lotNumber ?? lv.controlLotId}
                          {cLot && !cLot.isActive ? ' (Retired)' : ''}
                        </td>
                        <td className="lv-mono">
                          μ={lv.targetMean} / 1s={lv.targetSd}
                        </td>
                        <td>
                          <StatusBadge
                            status={lv.statsSource === 'LAB_20PT' ? 'PASS' : 'WARNING'}
                            label={`${lv.statsSource} (n=${lv.baselineN})`}
                          />
                        </td>
                        <td className="lv-mono" style={{ fontSize: '11px' }}>
                          {lv.effectiveFrom.slice(0, 10)} → {isCurrent ? 'ACTIVE' : lv.effectiveTo?.slice(0, 10)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="lv-stack" style={{ gap: '8px' }}>
              <div className="lv-grid-2col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-lim-level">
                    Control Level
                  </label>
                  <select
                    id="lv-lim-level"
                    className="lv-select lv-mono"
                    value={limLevelNo}
                    onChange={(e) => setLimLevelNo(Number(e.target.value) as ControlLevelNo)}
                  >
                    <option value={1}>Level 1 (Normal)</option>
                    <option value={2}>Level 2 (Abnormal)</option>
                    {assay.controlLevels === 3 && <option value={3}>Level 3 (High)</option>}
                  </select>
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-lim-source">
                    Statistics Source
                  </label>
                  <select
                    id="lv-lim-source"
                    className="lv-select lv-mono"
                    value={limStatsSource}
                    onChange={(e) => setLimStatsSource(e.target.value as ControlStatsSource)}
                  >
                    <option value="LAB_20PT">LAB_20PT (Verified ≥20 pts)</option>
                    <option value="MFR_UNVERIFIED">MFR_UNVERIFIED (Package Insert)</option>
                  </select>
                </div>
              </div>

              <div className="lv-grid-3col">
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-lim-mean">
                    Target Mean (μ)
                  </label>
                  <input
                    id="lv-lim-mean"
                    type="number"
                    step="0.01"
                    className="lv-input lv-mono"
                    value={limMean}
                    onChange={(e) => setLimMean(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-lim-sd">
                    Target 1s
                  </label>
                  <input
                    id="lv-lim-sd"
                    type="number"
                    step="0.001"
                    className="lv-input lv-mono"
                    value={limSd}
                    onChange={(e) => setLimSd(e.target.value)}
                  />
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor="lv-lim-n">
                    Baseline N
                  </label>
                  <input
                    id="lv-lim-n"
                    type="number"
                    min={1}
                    className="lv-input lv-mono"
                    value={limBaselineN}
                    onChange={(e) => setLimBaselineN(e.target.value)}
                  />
                </div>
              </div>

              <div className="lv-field">
                <label className="lv-label" htmlFor="lv-lim-lot">
                  New Control Material Lot Number (optional swap)
                </label>
                <input
                  id="lv-lim-lot"
                  className="lv-input lv-mono"
                  placeholder="Leave blank to keep active control lot, or e.g. QC-L1-2027-02"
                  value={limNewControlLot}
                  onChange={(e) => setLimNewControlLot(e.target.value)}
                />
              </div>

              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={savingLimit}
                onClick={handleCreateLimitVersion}
              >
                {savingLimit ? 'Saving Version…' : `Publish L${limLevelNo} Control Limit Version`}
              </button>
            </div>
          </div>
        </div>
      )}

      <CsvImportModal
        assayCode={assay.code}
        defaultLotNumber={selectedLotNumber}
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        onImported={onSnapshotChanged}
      />
    </div>
  );
}
