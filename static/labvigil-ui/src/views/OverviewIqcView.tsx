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
import {
  ActivityIcon,
  AlertTriangleIcon,
  ChevronRightIcon,
  LockIcon,
  SlidersIcon,
  UnlockIcon,
  UploadIcon,
} from '../components/Icons';
import { HistoricalComparisonPanel } from '../components/HistoricalComparisonPanel';
import { LeveyJenningsSvg } from '../components/LeveyJenningsSvg';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { SigmaMatrixSvg } from '../components/SigmaMatrixSvg';
import { StatusBadge } from '../components/StatusBadge';
import { YoudenPlotSvg } from '../components/YoudenPlotSvg';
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
import {
  ACTION_CODE_LABELS,
  computePreviewZ,
  formatGoalPack,
  formatRuleBadge,
  formatRuleMode,
  formatShortDate,
  formatSigned,
  formatStatusLabel,
  formatTimestamp,
  formatValueWithUnit,
  getAssayFriendlyName,
  getAssayUnit,
} from '../utils/formatters';

interface OverviewIqcViewProps {
  snapshot: FullComplianceSnapshot;
  selectedAssayCode: string;
  onSelectAssayCode: (code: string) => void;
  onSnapshotChanged: () => Promise<void>;
  onNavigateToCapa?: (issueKey: string) => void;
}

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
  const unit = getAssayUnit(assay.code);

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

  const orderedRuns = useMemo(
    () => runs.slice().sort((a, b) => a.runSeq - b.runSeq),
    [runs],
  );
  const latestRun = orderedRuns[orderedRuns.length - 1] ?? null;

  const selectedLot = lots.find((l) => l.id === selectedLotId) ?? lots[lots.length - 1];
  const selectedLotNumber = selectedLot?.lotNumber;

  const activeLimitSummary =
    activeL1Limit && activeL2Limit
      ? `L1 Target ${activeL1Limit.targetMean} ${unit === '%' ? '%' : unit} (±1s = ${activeL1Limit.targetSd}) • L2 Target ${activeL2Limit.targetMean} ${unit === '%' ? '%' : unit} (±1s = ${activeL2Limit.targetSd})`
      : undefined;

  const previewL1 = computePreviewZ(l1Input, l1Mean, l1Sd);
  const previewL2 = computePreviewZ(l2Input, l2Mean, l2Sd);

  const handleSubmitRun = async () => {
    const v1 = Number(l1Input);
    const v2 = Number(l2Input);
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) {
      setErrorMsg('Enter valid numeric values for both Level 1 and Level 2 controls.');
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

  const handleSelectRuleMode = async (nextMode: RuleMode) => {
    if (nextMode === assay.ruleMode) return;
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
      setErrorMsg('Enter a valid Target Mean, positive Target 1s (> 0), and Baseline N (≥ 1).');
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
  const hasUnverifiedStats =
    activeL1Limit?.statsSource === 'MFR_UNVERIFIED' ||
    activeL2Limit?.statsSource === 'MFR_UNVERIFIED';

  return (
    <div className="lv-stack">
      {/* 1. Multi-Department Assay Roster Selector (FIRST, so selection drives everything below!) */}
      <section className="lv-roster-bar" aria-label="Monitored assays">
        <div className="lv-roster-header">
          <span className="lv-section-eyebrow">
            Select Monitored Assay ({snapshot.assays.length})
          </span>
          <div className="lv-actions-row" style={{ gap: '12px', fontSize: '11.5px', color: 'var(--lv-text-muted)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <span className="lv-status-orb" /> In Control
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <span className="lv-status-orb is-warn" /> Early Warning
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <span className="lv-status-orb is-danger" /> On Hold
            </span>
          </div>
        </div>

        <div className="lv-assay-roster" role="tablist" aria-label="Assay selector">
          {snapshot.assays.map((item) => {
            const isSelected = item.code === assay.code;
            const itemRuns = snapshot.qcRunsByAssay[item.code] ?? [];
            const itemLatest = itemRuns[itemRuns.length - 1];
            const isLocked = item.lockStatus !== 'IN_CONTROL';
            const hasWarning = !isLocked && itemLatest?.verdict === 'WARNING';

            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`lv-assay-tab-${item.code}`}
                aria-selected={isSelected}
                className={`lv-assay-card ${isSelected ? 'is-selected' : ''} ${isLocked ? 'is-locked' : ''}`}
                onClick={() => onSelectAssayCode(item.code)}
              >
                <div className="lv-assay-card-top">
                  <span className="lv-assay-code-wrap">
                    <span
                      className={`lv-status-orb ${
                        isLocked ? 'is-danger' : hasWarning ? 'is-warn' : ''
                      }`}
                    />
                    <span className="lv-assay-code">{item.code}</span>
                  </span>
                  {item.sigmaScore !== null && (
                    <span className="lv-assay-sigma">{item.sigmaScore.toFixed(1)}σ</span>
                  )}
                </div>
                <div className="lv-assay-name">
                  {getAssayFriendlyName(item.code, item.name)}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Symmetric 4-Column Selected Assay Operational Summary */}
      <section className="lv-kpi-grid" aria-label={`${assay.code} summary metrics`}>
        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Assay Status</span>
            <StatusBadge status={assay.lockStatus} compact />
          </div>
          <div className="lv-metric-value" style={{ fontSize: '18px' }}>
            {getAssayFriendlyName(assay.code, assay.name)}
          </div>
          <div className="lv-metric-note">
            {assay.department} · {assay.analyzerId}
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Latest QC Run</span>
            {latestRun && <StatusBadge status={latestRun.verdict} compact />}
          </div>
          <div className="lv-metric-value lv-mono">
            {latestRun ? `Run #${latestRun.runSeq}` : 'No Runs'}
          </div>
          <div className="lv-metric-note">
            {latestRun
              ? `L1 ${formatValueWithUnit(latestRun.l1Value, assay.code)} · L2 ${formatValueWithUnit(latestRun.l2Value, assay.code)}`
              : 'Submit a daily QC run to begin'}
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Six-Sigma ({formatGoalPack(assay.goalPack)})</span>
            <span className="lv-meta-tag lv-mono">TEa ±{assay.teaPct.toFixed(1)}%</span>
          </div>
          <div className="lv-metric-value lv-mono">
            {assay.sigmaScore !== null ? `${assay.sigmaScore.toFixed(2)}σ` : '—'}
          </div>
          <div className="lv-metric-note">
            {formatRuleMode(assay.ruleMode)} ({assay.activeRules.length} active rules)
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Active Lot &amp; Targets</span>
            <StatusBadge
              status={hasUnverifiedStats ? 'MFR_UNVERIFIED' : 'LAB_20PT'}
              label={hasUnverifiedStats ? 'Insert Limits' : '20-pt Verified'}
              compact
            />
          </div>
          <div className="lv-metric-value lv-mono" style={{ fontSize: '16.5px' }}>
            {selectedLot?.lotNumber ?? 'Default Lot'}
          </div>
          <div className="lv-metric-note">
            {selectedLot ? formatStatusLabel(selectedLot.status) : 'Active reagent'}
          </div>
        </div>
      </section>

      {/* 3. Main 2-Column Analytical Workbench */}
      <div className="lv-workbench">
        {/* Left Primary Column: Control Plot + Six-Sigma Matrix */}
        <div className="lv-stack">
          <LeveyJenningsSvg
            assayCode={assay.code}
            assayName={getAssayFriendlyName(assay.code, assay.name)}
            runs={runs}
            reagentLots={lots}
            limitVersions={limitVersions}
            activeLimitLabel={activeLimitSummary}
          />

          <SigmaMatrixSvg
            selectedAssay={assay}
            allAssays={snapshot.assays}
            comparisonsByAssay={snapshot.goalPackComparisons}
            switchingPack={switchingPack}
            onSwitchGoalPack={handleSwitchGoalPack}
            onSelectAssayCode={onSelectAssayCode}
          />

          <div className="lv-grid-2col" style={{ gap: 14 }}>
            <YoudenPlotSvg assayCode={assay.code} runs={runs} />
            <HistoricalComparisonPanel
              assayCode={assay.code}
              runs={runs}
              analyzerLabel={assay.analyzerId}
            />
          </div>
        </div>

        {/* Right Bench Action Column: Governance Lock (if locked) + Live Z-Score QC Runner */}
        <div className="lv-stack lv-workbench-rail">
          {/* Anti-Repeat Corrective Action Governance Card — Top priority when locked! */}
          {(assay.lockStatus === 'OUT_OF_CONTROL' || pendingAction) && (
            <div
              className="lv-card"
              style={{
                borderColor: pendingAction ? 'var(--lv-ok-border)' : 'var(--lv-danger-border)',
              }}
            >
              <div className="lv-card-header" style={{ marginBottom: '12px' }}>
                <div>
                  <div className="lv-card-title-group">
                    {pendingAction ? <UnlockIcon size={16} /> : <LockIcon size={16} />}
                    <h3 className="lv-card-title">
                      {pendingAction
                        ? 'Recovery QC Window Unlocked'
                        : `Assay on Hold — ${assay.code}`}
                    </h3>
                  </div>
                  <p className="lv-card-subtitle">
                    {pendingAction
                      ? 'Corrective intervention documented. Submit a passing recovery QC run below to lift the hold.'
                      : 'Do not release affected patient results or repeat QC blindly. Log troubleshooting first (42 CFR 493.1256(d)).'}
                  </p>
                </div>
                <StatusBadge
                  status={pendingAction ? 'IN_CONTROL' : 'BLOCKED_REPEAT'}
                  label={pendingAction ? 'Ready for Recovery' : 'Hard Locked'}
                />
              </div>

              {pendingAction ? (
                <div className="lv-alert lv-alert-ok">
                  <div className="lv-alert-title">
                    Logged: {ACTION_CODE_LABELS[pendingAction.actionCode]}
                  </div>
                  <div style={{ fontSize: '12.5px' }}>{pendingAction.note}</div>
                  <div style={{ fontSize: '11.5px', marginTop: '5px', opacity: 0.9 }}>
                    Recorded {formatTimestamp(pendingAction.loggedAt)}
                  </div>
                </div>
              ) : (
                <div className="lv-stack-sm">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-action-code">
                      Corrective Intervention Performed
                    </label>
                    <select
                      id="lv-action-code"
                      className="lv-select"
                      value={actionCode}
                      onChange={(e) => setActionCode(e.target.value as CorrectiveActionCode)}
                    >
                      {(Object.keys(ACTION_CODE_LABELS) as CorrectiveActionCode[]).map((code) => (
                        <option key={code} value={code}>
                          {ACTION_CODE_LABELS[code]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lv-field">
                    <div className="lv-label-row">
                      <label className="lv-label" htmlFor="lv-action-note">
                        Troubleshooting Note
                      </label>
                      <span className="lv-hint">Zero-PHI</span>
                    </div>
                    <textarea
                      id="lv-action-note"
                      className="lv-textarea"
                      style={{ minHeight: '76px' }}
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                    />
                  </div>

                  <button
                    type="button"
                    className="lv-btn lv-btn-primary lv-btn-block"
                    disabled={loggingAction || !actionNote.trim()}
                    onClick={handleLogCorrectiveAction}
                  >
                    <UnlockIcon size={14} />
                    <span>
                      {loggingAction
                        ? 'Recording Intervention…'
                        : 'Log Intervention & Unlock Recovery QC'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Live Bench QC Run Entry Card */}
          <div className="lv-card">
            <div className="lv-card-header" style={{ marginBottom: '12px' }}>
              <div>
                <div className="lv-card-title-group">
                  <ActivityIcon size={16} />
                  <h3 className="lv-card-title">Evaluate Daily QC Run</h3>
                  <span className="lv-meta-tag lv-mono">Run #{runs.length + 1}</span>
                </div>
                <p className="lv-card-subtitle">
                  {assay.code === 'HBA1C' && runs.length === 9 && assay.lockStatus === 'IN_CONTROL'
                    ? 'Run #9 triggered an early 1-2s warning. Evaluating 6.24% / 9.72% demonstrates a consecutive 2-2s rejection.'
                    : isLockedWithoutAction
                      ? 'Submitting without a logged corrective action above will be blocked by Anti-Repeat governance.'
                      : pendingAction
                        ? 'Enter post-intervention recovery control values to verify return to control.'
                        : `Enter Level 1 & Level 2 measurements in ${unit} for deterministic Westgard evaluation.`}
                </p>
              </div>
            </div>

            {/* Level 1 & Level 2 Entry Wells with Live Z-Score Preview */}
            <div className="lv-qc-entry-grid" style={{ marginBottom: '12px' }}>
              <div
                className={`lv-control-box ${
                  previewL1.valid && previewL1.tone === 'danger'
                    ? 'is-danger'
                    : previewL1.valid && previewL1.tone === 'warn'
                      ? 'is-warn'
                      : ''
                }`}
              >
                <div className="lv-label-row">
                  <label className="lv-label" htmlFor="lv-qc-l1">
                    Level 1 (Normal)
                  </label>
                  {previewL1.valid && (
                    <StatusBadge
                      status="ACTIVE"
                      toneOverride={previewL1.tone}
                      label={`Z ${formatSigned(previewL1.z, 2, 's')}`}
                      compact
                    />
                  )}
                </div>
                <div className="lv-control-input-wrap">
                  <input
                    id="lv-qc-l1"
                    type="number"
                    step="0.01"
                    className="lv-control-input"
                    value={l1Input}
                    onChange={(e) => setL1Input(e.target.value)}
                  />
                  <span className="lv-control-unit">{unit}</span>
                </div>
                <div className="lv-control-meta">
                  <span className="lv-mono">
                    μ {l1Mean} ± {l1Sd}
                  </span>
                  <span>{previewL1.valid ? previewL1.zoneLabel : 'Enter value'}</span>
                </div>
              </div>

              <div
                className={`lv-control-box ${
                  previewL2.valid && previewL2.tone === 'danger'
                    ? 'is-danger'
                    : previewL2.valid && previewL2.tone === 'warn'
                      ? 'is-warn'
                      : ''
                }`}
              >
                <div className="lv-label-row">
                  <label className="lv-label" htmlFor="lv-qc-l2">
                    Level 2 (Abnormal)
                  </label>
                  {previewL2.valid && (
                    <StatusBadge
                      status="ACTIVE"
                      toneOverride={previewL2.tone}
                      label={`Z ${formatSigned(previewL2.z, 2, 's')}`}
                      compact
                    />
                  )}
                </div>
                <div className="lv-control-input-wrap">
                  <input
                    id="lv-qc-l2"
                    type="number"
                    step="0.01"
                    className="lv-control-input"
                    value={l2Input}
                    onChange={(e) => setL2Input(e.target.value)}
                  />
                  <span className="lv-control-unit">{unit}</span>
                </div>
                <div className="lv-control-meta">
                  <span className="lv-mono">
                    μ {l2Mean} ± {l2Sd}
                  </span>
                  <span>{previewL2.valid ? previewL2.zoneLabel : 'Enter value'}</span>
                </div>
              </div>
            </div>

            <div className="lv-field" style={{ marginBottom: '12px' }}>
              <div className="lv-label-row">
                <label className="lv-label" htmlFor="lv-qc-lot">
                  Reagent Lot in Use
                </label>
                {selectedLot?.status.includes('QUARANTINED') && (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 650,
                      color: 'var(--lv-warn)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <AlertTriangleIcon size={12} /> Quarantined Lot Selected
                  </span>
                )}
              </div>
              <select
                id="lv-qc-lot"
                className="lv-select lv-mono"
                value={selectedLotId}
                onChange={(e) => setSelectedLotId(e.target.value)}
              >
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.lotNumber} — {formatStatusLabel(l.status)}
                  </option>
                ))}
              </select>
            </div>

            <div className="lv-stack-sm" style={{ gap: '8px' }}>
              <button
                type="button"
                id="lv-submit-qc-run-btn"
                className="lv-btn lv-btn-primary lv-btn-block"
                style={{ minHeight: '44px' }}
                disabled={submitting}
                onClick={handleSubmitRun}
              >
                <span>
                  {submitting
                    ? 'Evaluating Westgard Rules…'
                    : `Evaluate ${assay.code} Run #${runs.length + 1}`}
                </span>
              </button>

              <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
                {assay.code === 'HBA1C' && assay.lockStatus === 'IN_CONTROL' ? (
                  <button
                    type="button"
                    className="lv-btn lv-btn-sm"
                    onClick={() => {
                      setL1Input('6.24');
                      setL2Input('9.72');
                    }}
                  >
                    Preset 2-2s Demo (6.24 / 9.72)
                  </button>
                ) : assay.code === 'HBA1C' && pendingAction ? (
                  <button
                    type="button"
                    className="lv-btn lv-btn-sm"
                    onClick={() => {
                      setL1Input('6.02');
                      setL2Input('9.51');
                    }}
                  >
                    Preset Recovery (6.02 / 9.51)
                  </button>
                ) : (
                  <button
                    type="button"
                    className="lv-btn lv-btn-sm"
                    onClick={() => {
                      setL1Input(l1Mean.toFixed(2));
                      setL2Input(l2Mean.toFixed(2));
                    }}
                  >
                    Fill Target Means
                  </button>
                )}

                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() => setCsvModalOpen(true)}
                >
                  <UploadIcon size={13} />
                  <span>Batch CSV Import</span>
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="lv-alert lv-alert-danger" style={{ marginTop: '12px' }}>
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
                style={{ marginTop: '12px' }}
              >
                <div className="lv-actions-row" style={{ justifyContent: 'space-between', marginBottom: '4px' }}>
                  <strong>
                    Run #{lastResult.run.runSeq} Evaluated
                  </strong>
                  <StatusBadge status={lastResult.errorCode ?? lastResult.verdict} compact />
                </div>
                <div style={{ fontSize: '12.5px' }}>{lastResult.explanation}</div>

                {lastResult.unverifiedStatsNotice && (
                  <div style={{ marginTop: '6px', fontSize: '11.5px', fontWeight: 600 }}>
                    CLIA 42 CFR 493.1256(d)(10) Advisory: Evaluated against unverified manufacturer package-insert limits. Establish a 20-point in-house laboratory Mean &amp; SD.
                  </div>
                )}

                {lastResult.contributingClues.length > 0 && (
                  <div style={{ marginTop: '6px', fontSize: '12px' }}>
                    <strong>Contributing Clue:</strong> {lastResult.contributingClues.join(' • ')}
                  </div>
                )}

                {lastResult.createdCapa && onNavigateToCapa && (
                  <div style={{ marginTop: '10px' }}>
                    <button
                      type="button"
                      className="lv-btn lv-btn-sm lv-btn-danger"
                      onClick={() => onNavigateToCapa(lastResult.createdCapa!.jiraIssueKey)}
                    >
                      <span>Open CAPA Investigation ({lastResult.createdCapa.jiraIssueKey})</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 4. Full-Width QC Evaluation History & Policy Controls */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <div className="lv-card-title-group">
              <h3 className="lv-card-title">{assay.code} QC Evaluation Log</h3>
              <span className="lv-meta-tag">Policy {assay.policyVersion}</span>
            </div>
            <p className="lv-card-subtitle">
              Complete run chronology with locked Z-scores, rule evaluations, and linked corrective actions
            </p>
          </div>

          <div className="lv-actions-row">
            {/* Clear Segmented Rule Mode Toggle instead of ambiguous arrow button */}
            <div className="lv-subtabs" role="group" aria-label="Westgard rule mode">
              <button
                type="button"
                disabled={switchingRuleMode}
                className={`lv-subtab ${assay.ruleMode === 'CLASSIC_MULTIRULE' ? 'is-active' : ''}`}
                onClick={() => handleSelectRuleMode('CLASSIC_MULTIRULE')}
              >
                Classic Multirule
              </button>
              <button
                type="button"
                disabled={switchingRuleMode}
                className={`lv-subtab ${assay.ruleMode === 'WESTGARD_SIGMA' ? 'is-active' : ''}`}
                onClick={() => handleSelectRuleMode('WESTGARD_SIGMA')}
              >
                Westgard Sigma
              </button>
            </div>

            <button
              type="button"
              className={`lv-btn lv-btn-sm ${showLimitEditor ? 'lv-btn-soft' : ''}`}
              onClick={() => setShowLimitEditor((v) => !v)}
            >
              <SlidersIcon size={13} />
              <span>
                {showLimitEditor
                  ? 'Hide Target Limits'
                  : `Control Limits (${limitVersions.length})`}
              </span>
            </button>

            <RovoLaunchButton
              compact
              label="Analyze Trend"
              prompt={`Inspect ${assay.code} QC status (lock=${assay.lockStatus}, sigma=${assay.sigmaScore ?? 'N/A'}), Westgard violations, and EP26 lot drift clues without PHI.`}
            />
          </div>
        </div>

        {/* Collapsible Control Lots & Versioned Target Limits Panel */}
        {showLimitEditor && (
          <div className="lv-well" style={{ marginBottom: '16px' }}>
            <div className="lv-card-header" style={{ marginBottom: '12px' }}>
              <div>
                <h4 className="lv-card-title" style={{ fontSize: '14px' }}>
                  Temporal Control Limit Versioning ({assay.code})
                </h4>
                <p className="lv-card-subtitle">
                  Publishing a new target Mean / 1s closes the previous interval without mutating historical Z-scores (42 CFR 493.1256(d)(10)).
                </p>
              </div>
            </div>

            {hasUnverifiedStats && (
              <div className="lv-alert lv-alert-warn" style={{ marginBottom: '12px' }}>
                <strong>Package-Insert Limits Active:</strong> Establish a 20-point in-house laboratory Mean &amp; SD to complete verification.
              </div>
            )}

            <div className="lv-grid-2col">
              <div className="lv-table-wrap">
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Level</th>
                      <th>Control Lot</th>
                      <th>Target Mean / 1s</th>
                      <th>Verification</th>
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
                          <td className="lv-mono" style={{ fontSize: '12px' }}>
                            {cLot?.lotNumber ?? 'Control Lot'}
                            {cLot && !cLot.isActive ? ' (Retired)' : ''}
                          </td>
                          <td className="lv-mono">
                            μ={lv.targetMean} · 1s={lv.targetSd}
                          </td>
                          <td>
                            <StatusBadge
                              status={lv.statsSource}
                              label={
                                lv.statsSource === 'LAB_20PT'
                                  ? `20-pt Lab (n=${lv.baselineN})`
                                  : `Insert (n=${lv.baselineN})`
                              }
                              compact
                            />
                          </td>
                          <td className="lv-mono" style={{ fontSize: '11.5px' }}>
                            {formatShortDate(lv.effectiveFrom)} →{' '}
                            {isCurrent ? 'Active' : formatShortDate(lv.effectiveTo)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="lv-stack-sm">
                <div className="lv-grid-2col" style={{ gap: '10px' }}>
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-lim-level">
                      Control Level
                    </label>
                    <select
                      id="lv-lim-level"
                      className="lv-select"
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
                      Statistics Basis
                    </label>
                    <select
                      id="lv-lim-source"
                      className="lv-select"
                      value={limStatsSource}
                      onChange={(e) => setLimStatsSource(e.target.value as ControlStatsSource)}
                    >
                      <option value="LAB_20PT">In-House Verified (≥20 pts)</option>
                      <option value="MFR_UNVERIFIED">Package Insert (Unverified)</option>
                    </select>
                  </div>
                </div>

                <div className="lv-grid-3col">
                  <div className="lv-field">
                    <label className="lv-label" htmlFor="lv-lim-mean">
                      Target Mean ({unit})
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
                      Target 1 SD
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
                    New Control Material Lot Number (optional rotation)
                  </label>
                  <input
                    id="lv-lim-lot"
                    className="lv-input lv-mono"
                    placeholder="Leave blank to keep current lot, or e.g. QC-L1-2027-02"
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
                  {savingLimit
                    ? 'Publishing Limit Version…'
                    : `Publish Level ${limLevelNo} Target Limits`}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Run</th>
                <th>Evaluated</th>
                <th>Level 1 (Z-Score)</th>
                <th>Level 2 (Z-Score)</th>
                <th>Verdict</th>
                <th>Triggered Rules</th>
                <th>Intervention / CAPA</th>
              </tr>
            </thead>
            <tbody>
              {runs
                .slice()
                .sort((a, b) => b.runSeq - a.runSeq)
                .map((r) => {
                  const findings = [...r.rejections, ...r.warnings];
                  return (
                    <tr key={r.id}>
                      <td className="lv-mono" style={{ fontWeight: 750 }}>
                        R{r.runSeq}
                      </td>
                      <td style={{ fontSize: '12.5px', color: 'var(--lv-text-secondary)', whiteSpace: 'nowrap' }}>
                        {formatTimestamp(r.runTimestamp)}
                      </td>
                      <td className="lv-mono">
                        <strong>{formatValueWithUnit(r.l1Value, assay.code)}</strong>{' '}
                        <span style={{ color: 'var(--lv-text-muted)', fontSize: '12px' }}>
                          ({formatSigned(r.l1Z, 2, 's')})
                        </span>
                      </td>
                      <td className="lv-mono">
                        <strong>{formatValueWithUnit(r.l2Value, assay.code)}</strong>{' '}
                        <span style={{ color: 'var(--lv-text-muted)', fontSize: '12px' }}>
                          ({formatSigned(r.l2Z, 2, 's')})
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={r.verdict} compact />
                      </td>
                      <td>
                        {findings.length === 0 ? (
                          <span style={{ color: 'var(--lv-text-muted)' }}>None</span>
                        ) : (
                          <div className="lv-actions-row" style={{ gap: '4px' }}>
                            {findings.map((w, idx) => (
                              <span
                                key={`${w.rule}-${idx}`}
                                className="lv-meta-tag lv-mono"
                                title={w.message}
                              >
                                {formatRuleBadge(w.rule)}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        {r.linkedCapaKey && onNavigateToCapa ? (
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm lv-btn-danger"
                            onClick={() => onNavigateToCapa(r.linkedCapaKey!)}
                          >
                            <span>CAPA {r.linkedCapaKey}</span>
                            <ChevronRightIcon size={12} />
                          </button>
                        ) : r.correctiveActionCode ? (
                          <span className="lv-meta-tag">
                            {ACTION_CODE_LABELS[r.correctiveActionCode]}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--lv-text-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>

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
