import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  adjudicateLookback,
  getCapaPanelData,
  openJiraIssue,
  publishCapaToConfluence,
  ResolverInvokeError,
  updateCapaInvestigation,
} from '../api';
import { triggerBrowserDownload } from '../browserActions';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClipboardCheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  OctagonStopIcon,
  PlusIcon,
  ShieldCheckIcon,
} from '../components/Icons';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  CapaPanelDataResponse,
  PublishCapaToConfluenceResponse,
  RcvMethod,
} from '../types';
import {
  CAPA_SOURCE_LABELS,
  formatShortDate,
  formatSigned,
  formatTimestamp,
  getAssayFriendlyName,
  getAssayUnit,
  LOOKBACK_DISPOSITION_LABELS,
} from '../utils/formatters';

interface CapaPanelViewProps {
  issueKey?: string | null;
  siteUrl?: string | null;
  compactPanel?: boolean;
  onDataChanged?: () => Promise<void>;
}

type LookbackFilter = 'ALL' | 'ACTION_NEEDED' | 'CLEARED';

export function CapaPanelView({
  issueKey,
  siteUrl,
  compactPanel = false,
  onDataChanged,
}: CapaPanelViewProps) {
  const [data, setData] = useState<CapaPanelDataResponse | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | undefined>(
    issueKey ?? undefined,
  );
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  const [rootCauseDraft, setRootCauseDraft] = useState('');
  const [correctiveDraft, setCorrectiveDraft] = useState('');
  const [aggCountDraft, setAggCountDraft] = useState('0');
  const [rcvMethod, setRcvMethod] = useState<RcvMethod>('SYMMETRIC');
  const [lookbackFilter, setLookbackFilter] = useState<LookbackFilter>('ALL');
  const [showAddAccession, setShowAddAccession] = useState(false);

  const [retestDrafts, setRetestDrafts] = useState<Record<string, string>>({});
  const [newAccToken, setNewAccToken] = useState('ACC-2026-0412');
  const [newAccOrig, setNewAccOrig] = useState('6.8');
  const [newAccRetest, setNewAccRetest] = useState('7.4');
  const [newAccNotify, setNewAccNotify] = useState(false);
  const [publishResult, setPublishResult] =
    useState<PublishCapaToConfluenceResponse | null>(null);

  useEffect(() => {
    if (issueKey) {
      setSelectedKey(issueKey);
    }
  }, [issueKey]);

  const loadPanel = useCallback(async (targetKey?: string) => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const res = await getCapaPanelData({ issueKey: targetKey });
      setData(res);
      if (res.capa) {
        setRootCauseDraft(res.capa.rootCause ?? '');
        setCorrectiveDraft(res.capa.correctiveAction ?? '');
        setAggCountDraft(String(res.capa.aggregateSpecimenCount ?? 0));
        const nextDrafts: Record<string, string> = {};
        for (const spec of res.specimens) {
          nextDrafts[spec.accessionToken] =
            spec.retestValue !== null
              ? String(spec.retestValue)
              : String(spec.originalValue);
        }
        setRetestDrafts(nextDrafts);
      }
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPanel(selectedKey);
  }, [loadPanel, selectedKey]);

  const refreshAfterMutation = async (targetKey: string) => {
    await loadPanel(targetKey);
    if (onDataChanged) {
      await onDataChanged();
    }
  };

  const specimens = data?.specimens ?? [];
  const actionNeededSpecimens = useMemo(
    () =>
      specimens.filter(
        (s) =>
          s.disposition === 'CORRECTED_REPORT_REQUIRED' ||
          s.disposition === 'PENDING_RETEST' ||
          (s.exceedsRcv && !s.clinicianNotifiedAt),
      ),
    [specimens],
  );
  const clearedSpecimens = useMemo(
    () =>
      specimens.filter(
        (s) =>
          s.disposition === 'NO_IMPACT' ||
          s.disposition === 'CORRECTED_REPORT_ISSUED',
      ),
    [specimens],
  );

  const visibleSpecimens = useMemo(() => {
    if (lookbackFilter === 'ACTION_NEEDED') return actionNeededSpecimens;
    if (lookbackFilter === 'CLEARED') return clearedSpecimens;
    return specimens;
  }, [specimens, actionNeededSpecimens, clearedSpecimens, lookbackFilter]);

  if (loading && !data) {
    return (
      <div className="lv-card">
        <p className="lv-card-subtitle">Loading CAPA investigation &amp; release gate…</p>
      </div>
    );
  }

  if (!data || !data.found || !data.capa || !data.gate) {
    return (
      <div className="lv-card">
        <h3 className="lv-card-title">LabVigil CAPA Release Gate</h3>
        <p className="lv-card-subtitle" style={{ marginTop: '6px' }}>
          No LabVigil CAPA record is currently linked
          {selectedKey ? ` to ${selectedKey}` : ''}. Load the practice cohort in the LabVigil Global Console or trigger a QC rule rejection / reagent lot quarantine to open a linked CAPA.
        </p>
      </div>
    );
  }

  const { capa, assay, gate, allCapas } = data;
  const unit = assay ? getAssayUnit(assay.code) : '';
  const passedGates = gate.checklist.filter((c) => c.passed).length;
  const totalGates = gate.checklist.length;
  const progressPct = Math.round((passedGates / Math.max(1, totalGates)) * 100);

  const handleSaveRca = async () => {
    setBusyAction('saveRca');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await updateCapaInvestigation({
        jiraIssueKey: capa.jiraIssueKey,
        rootCause: rootCauseDraft,
        correctiveAction: correctiveDraft,
        aggregateSpecimenCount: Number(aggCountDraft) || 0,
      });
      await refreshAfterMutation(res.capa.jiraIssueKey);
      setInfoBanner('Root cause and corrective action saved. Release Gate re-evaluated.');
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorBanner(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorBanner(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdjudicate = async (
    accessionToken: string,
    originalValue: number,
    markClinicianNotified: boolean,
  ) => {
    const rawVal = Number(retestDrafts[accessionToken]);
    if (!Number.isFinite(rawVal) || rawVal <= 0) {
      setErrorBanner(`Enter a valid positive retest value for ${accessionToken}.`);
      return;
    }
    setBusyAction(`rcv-${accessionToken}`);
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await adjudicateLookback({
        jiraIssueKey: capa.jiraIssueKey,
        accessionToken,
        originalValue,
        retestValue: rawVal,
        method: rcvMethod,
        markClinicianNotified,
      });
      await refreshAfterMutation(capa.jiraIssueKey);
      setInfoBanner(
        markClinicianNotified
          ? `Corrected report issued and clinician notification logged for ${accessionToken}.`
          : `RCV lookback evaluated for ${accessionToken}: ${
              LOOKBACK_DISPOSITION_LABELS[res.specimen.disposition] ??
              res.specimen.disposition
            }.`,
      );
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddOpaqueAccession = async () => {
    const token = newAccToken.trim();
    const orig = Number(newAccOrig);
    const retest = Number(newAccRetest);
    if (
      !token ||
      !Number.isFinite(orig) ||
      orig <= 0 ||
      !Number.isFinite(retest) ||
      retest <= 0
    ) {
      setErrorBanner(
        'Enter a valid opaque accession token (Zero-PHI) and positive numeric original/retest values.',
      );
      return;
    }
    setBusyAction('add-accession');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await adjudicateLookback({
        jiraIssueKey: capa.jiraIssueKey,
        accessionToken: token,
        originalValue: orig,
        retestValue: retest,
        method: rcvMethod,
        markClinicianNotified: newAccNotify,
      });
      await refreshAfterMutation(capa.jiraIssueKey);
      const pctText =
        res.specimen.pctShift !== null
          ? `${formatSigned(res.specimen.pctShift, 2, '%')}`
          : 'N/A';
      setInfoBanner(
        `Evaluated accession ${token} (Δ ${pctText} vs ±${res.specimen.rcvThresholdPct.toFixed(2)}% RCV) → ${
          LOOKBACK_DISPOSITION_LABELS[res.specimen.disposition]
        }.`,
      );
      setShowAddAccession(false);
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorBanner(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorBanner(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteLookback = async () => {
    setBusyAction('lookbackComplete');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      await updateCapaInvestigation({
        jiraIssueKey: capa.jiraIssueKey,
        lookbackCompleted: true,
      });
      await refreshAfterMutation(capa.jiraIssueKey);
      setInfoBanner('Patient-impact lookback review marked complete.');
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSignOff = async () => {
    setBusyAction('signOff');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await updateCapaInvestigation({
        jiraIssueKey: capa.jiraIssueKey,
        signOff: true,
      });
      await refreshAfterMutation(res.capa.jiraIssueKey);
      setInfoBanner(
        res.gate.allowed
          ? `Supervisory sign-off recorded. ${capa.jiraIssueKey} now satisfies all Release Gate criteria and can transition to Done.`
          : `Supervisory sign-off recorded. Remaining items before closure: ${res.gate.missingRequirements.join(', ')}.`,
      );
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreFlightCheck = () => {
    setInfoBanner(null);
    if (gate.allowed) {
      setErrorBanner(null);
      setInfoBanner(
        `Pre-flight check passed: Jira workflow validator will allow ${capa.jiraIssueKey} to transition to Done.`,
      );
    } else {
      setErrorBanner(
        `Jira Transition Blocked (CAPA_GATE_BLOCKED): ${
          gate.errorMessage ?? gate.missingRequirements.join(' • ')
        }`,
      );
    }
  };

  const handlePublishConfluence = async () => {
    setBusyAction('confluence');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await publishCapaToConfluence({
        jiraIssueKey: capa.jiraIssueKey,
      });
      setPublishResult(res);
      await refreshAfterMutation(capa.jiraIssueKey);
      setInfoBanner(
        res.published
          ? `Published closed-loop CAPA Evidence Dossier to Confluence (${res.spaceKey ?? 'Space'}).`
          : `Confluence unavailable on this host (${res.reason ?? 'fallback'}). Evidence Dossier is ready below for Markdown/JSON download.`,
      );
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const rovoPrompt = `Investigate LabVigil CAPA ${capa.jiraIssueKey} (${
    assay?.code ?? 'LAB_WIDE'
  }, source ${capa.sourceType}). Summarize Westgard rules, EP26 cumulative reagent lot contributing clues, RCV lookback status, and remaining deterministic CAPA Release Gate prerequisites without PHI.`;

  return (
    <div className={compactPanel ? 'lv-panel-shell lv-stack' : 'lv-stack'}>
      {/* 1. Release Gate Header & Visual Readiness Progress */}
      <div className="lv-card">
        <div className="lv-card-header" style={{ marginBottom: '12px' }}>
          <div>
            <div className="lv-card-title-group">
              <ClipboardCheckIcon size={18} />
              <h3 className="lv-card-title lv-mono" style={{ fontSize: '18px' }}>
                {capa.jiraIssueKey}
              </h3>
              <StatusBadge
                status={capa.sourceType}
                label={CAPA_SOURCE_LABELS[capa.sourceType] ?? capa.sourceType}
              />
              <StatusBadge
                status={gate.allowed ? 'IN_CONTROL' : 'OUT_OF_CONTROL'}
                label={gate.allowed ? 'Ready for Done Transition' : 'Release Gate Blocked'}
              />
            </div>
            <p className="lv-card-subtitle">
              {assay
                ? `${assay.code} — ${getAssayFriendlyName(assay.code, assay.name)}`
                : 'Laboratory-Wide Nonconformity'}{' '}
              • {capa.isoClause} • {capa.cliaCitation}
            </p>
          </div>

          <div className="lv-actions-row">
            {allCapas.length > 1 && !issueKey && (
              <select
                aria-label="Switch active CAPA investigation"
                className="lv-select lv-mono"
                style={{ width: 'auto', minHeight: '34px', padding: '5px 10px', fontSize: '12.5px' }}
                value={capa.jiraIssueKey}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                {allCapas.map((c) => (
                  <option key={c.id} value={c.jiraIssueKey}>
                    {c.jiraIssueKey} — {CAPA_SOURCE_LABELS[c.sourceType] ?? c.sourceType}
                  </option>
                ))}
              </select>
            )}
            <RovoLaunchButton compact prompt={rovoPrompt} label="Ask QA Director" />
            {!compactPanel && (
              <button
                type="button"
                id="lv-open-capa-in-jira-btn"
                className="lv-btn lv-btn-sm"
                onClick={() => void openJiraIssue(capa.jiraIssueKey, siteUrl)}
              >
                <ExternalLinkIcon size={13} />
                <span>Open {capa.jiraIssueKey} in Jira</span>
              </button>
            )}
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={handlePreFlightCheck}
            >
              Test Workflow Gate
            </button>
          </div>
        </div>

        {/* Gate Progress Bar */}
        <div className="lv-well" style={{ marginBottom: '14px' }}>
          <div className="lv-actions-row" style={{ justifyContent: 'space-between', marginBottom: '6px', fontSize: '12.5px' }}>
            <strong>
              Release Gate Readiness: {passedGates} of {totalGates} criteria satisfied
            </strong>
            <span className="lv-mono" style={{ fontWeight: 700 }}>
              {progressPct}%
            </span>
          </div>
          <div className="lv-progress-track">
            <div
              className={`lv-progress-fill ${
                gate.allowed ? 'is-ok' : passedGates >= 3 ? 'is-warn' : 'is-danger'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {errorBanner && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '12px' }}>
            {errorBanner}
          </div>
        )}
        {infoBanner && (
          <div className="lv-alert lv-alert-ok" style={{ marginBottom: '12px' }}>
            {infoBanner}
          </div>
        )}

        {/* 5-Point Deterministic Release Gate Checklist Grid */}
        <div className="lv-checklist-grid">
          {gate.checklist.map((item) => (
            <div
              key={item.id}
              className={`lv-checklist-item ${item.passed ? 'is-pass' : 'is-fail'}`}
            >
              <div style={{ display: 'flex', gap: '9px', alignItems: 'flex-start' }}>
                <span
                  style={{
                    marginTop: '2px',
                    color: item.passed ? 'var(--lv-ok)' : 'var(--lv-danger)',
                    flex: '0 0 auto',
                  }}
                >
                  {item.passed ? <CheckCircleIcon size={16} /> : <OctagonStopIcon size={16} />}
                </span>
                <div>
                  <div style={{ fontWeight: 680, fontSize: '13px', lineHeight: 1.3 }}>
                    {item.label}
                  </div>
                  <div
                    style={{
                      fontSize: '12px',
                      color: 'var(--lv-text-secondary)',
                      marginTop: '3px',
                    }}
                  >
                    {item.detail}
                  </div>
                  <div
                    className="lv-mono"
                    style={{
                      fontSize: '10.5px',
                      color: 'var(--lv-text-muted)',
                      marginTop: '3px',
                    }}
                  >
                    {item.citation}
                  </div>
                </div>
              </div>
              <StatusBadge
                status={item.passed ? 'PASS' : 'REJECT'}
                label={item.passed ? 'Met' : 'Required'}
                compact
              />
            </div>
          ))}
        </div>

        <div
          className="lv-well"
          style={{
            marginTop: '12px',
            fontSize: '12px',
            color: 'var(--lv-text-secondary)',
          }}
        >
          <strong>Native Jira Workflow Gate:</strong> Attach{' '}
          <span className="lv-mono">&quot;LabVigil CLIA/ISO 15189 CAPA Release Gate&quot;</span>{' '}
          as a workflow validator on your Jira project&apos;s Done transition (Project Settings → Workflows) to block premature ticket closure automatically.
        </div>

        {/* Contributing Clues Strip */}
        {capa.suspectedFactors.length > 0 && (
          <div className="lv-alert lv-alert-warn" style={{ marginTop: '14px' }}>
            <div className="lv-alert-title">
              <AlertTriangleIcon size={15} />
              <span>Surfaced Investigation Clues (Requires Human Review)</span>
            </div>
            <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
              {capa.suspectedFactors.map((clue, idx) => (
                <li key={idx} style={{ fontSize: '12.5px', marginBottom: '2px' }}>
                  {clue}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 2. Root Cause, Corrective Action & Supervisory Sign-Off */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h4 className="lv-card-title">
              1. Root Cause Analysis &amp; Corrective Action
            </h4>
            <p className="lv-card-subtitle">
              Document substantive technical cause and preventive action (ISO 15189 §8.7). Generic "clerical error" and patient PHI are blocked.
            </p>
          </div>
          {capa.reviewerSignedAt && (
            <StatusBadge
              status="AUTHORIZED"
              label={`Signed ${formatTimestamp(capa.reviewerSignedAt, false)}`}
            />
          )}
        </div>

        <div className="lv-grid-2col" style={{ marginBottom: '12px' }}>
          <div className="lv-field">
            <div className="lv-label-row">
              <label className="lv-label" htmlFor="lv-rca-input">
                Investigated Root Cause
              </label>
              <span className="lv-hint lv-mono">
                {rootCauseDraft.trim().length}/12+ chars · Zero-PHI
              </span>
            </div>
            <textarea
              id="lv-rca-input"
              className="lv-textarea"
              placeholder="e.g., Compounded reagent lot drift across LOT-HBA1C-04 (+5.86% vs Lot #1) exceeded Critical Difference (±4.00%) during consecutive lot transitions."
              value={rootCauseDraft}
              onChange={(e) => setRootCauseDraft(e.target.value)}
            />
            <p className="lv-safety-hint">Do not type patient names.</p>
          </div>

          <div className="lv-field">
            <div className="lv-label-row">
              <label className="lv-label" htmlFor="lv-ca-input">
                Corrective &amp; Preventive Action
              </label>
              <span className="lv-hint lv-mono">
                {correctiveDraft.trim().length}/12+ chars · Zero-PHI
              </span>
            </div>
            <textarea
              id="lv-ca-input"
              className="lv-textarea"
              placeholder="e.g., Quarantined LOT-HBA1C-04, recalibrated analyzer on fresh lot, completed 95% RCV specimen lookback, and enforced EP26 cumulative drift check."
              value={correctiveDraft}
              onChange={(e) => setCorrectiveDraft(e.target.value)}
            />
            <p className="lv-safety-hint">Do not type patient names.</p>
          </div>
        </div>

        <div
          className="lv-actions-row"
          style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}
        >
          <div className="lv-field" style={{ width: '220px' }}>
            <label className="lv-label" htmlFor="lv-agg-count">
              Total Bracketed Specimens (LIS Count)
            </label>
            <input
              id="lv-agg-count"
              type="number"
              min={0}
              className="lv-input lv-mono"
              value={aggCountDraft}
              onChange={(e) => setAggCountDraft(e.target.value)}
            />
          </div>

          <div className="lv-actions-row">
            <button
              type="button"
              className="lv-btn lv-btn-primary"
              disabled={busyAction !== null}
              onClick={handleSaveRca}
            >
              {busyAction === 'saveRca'
                ? 'Validating & Saving…'
                : 'Save Investigation Findings'}
            </button>

            <button
              type="button"
              className="lv-btn lv-btn-soft"
              disabled={busyAction !== null}
              onClick={handleSignOff}
            >
              <ShieldCheckIcon size={15} />
              <span>
                {busyAction === 'signOff'
                  ? 'Recording Sign-Off…'
                  : capa.reviewerSignedAt
                    ? 'Refresh Supervisor Sign-Off'
                    : 'Record Supervisor Sign-Off'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* 3. Patient-Impact RCV Lookback Workbench */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <div className="lv-card-title-group">
              <h4 className="lv-card-title">
                2. Patient-Impact Lookback Review (95% RCV)
              </h4>
              <span className="lv-meta-tag">42 CFR 493.1291(k)</span>
            </div>
            <p className="lv-card-subtitle">
              Exposure window: {formatTimestamp(capa.bracketStartTs)} →{' '}
              {formatTimestamp(capa.bracketEndTs)} • De-identified accession tokens only
            </p>
          </div>

          <div className="lv-actions-row">
            <select
              aria-label="Reference Change Value formula"
              className="lv-select"
              style={{ width: 'auto', minHeight: '34px', padding: '5px 10px', fontSize: '12.5px' }}
              value={rcvMethod}
              onChange={(e) => setRcvMethod(e.target.value as RcvMethod)}
            >
              <option value="SYMMETRIC">Symmetric 95% RCV</option>
              <option value="LOG_NORMAL">Asymmetric Log-Normal RCV</option>
            </select>

            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={() => setShowAddAccession((v) => !v)}
            >
              <PlusIcon size={13} />
              <span>{showAddAccession ? 'Hide Form' : 'Evaluate Accession'}</span>
            </button>

            {!capa.lookbackCompleted && (
              <button
                type="button"
                className="lv-btn lv-btn-sm lv-btn-primary"
                disabled={busyAction !== null}
                onClick={handleCompleteLookback}
              >
                Mark Lookback Complete
              </button>
            )}
          </div>
        </div>

        {/* Filter Subtabs for rapid adjudication */}
        <div
          className="lv-actions-row"
          style={{ justifyContent: 'space-between', marginBottom: '12px' }}
        >
          <div className="lv-subtabs" role="tablist" aria-label="Filter lookback specimens">
            <button
              type="button"
              role="tab"
              aria-selected={lookbackFilter === 'ALL'}
              className={`lv-subtab ${lookbackFilter === 'ALL' ? 'is-active' : ''}`}
              onClick={() => setLookbackFilter('ALL')}
            >
              All Accessions ({specimens.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={lookbackFilter === 'ACTION_NEEDED'}
              className={`lv-subtab ${lookbackFilter === 'ACTION_NEEDED' ? 'is-active' : ''}`}
              onClick={() => setLookbackFilter('ACTION_NEEDED')}
            >
              Action Required ({actionNeededSpecimens.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={lookbackFilter === 'CLEARED'}
              className={`lv-subtab ${lookbackFilter === 'CLEARED' ? 'is-active' : ''}`}
              onClick={() => setLookbackFilter('CLEARED')}
            >
              Cleared ({clearedSpecimens.length})
            </button>
          </div>
        </div>

        {showAddAccession && (
          <div className="lv-well" style={{ marginBottom: '12px' }}>
            <div style={{ fontWeight: 680, fontSize: '12.5px', marginBottom: '8px' }}>
              Evaluate / Add Opaque Patient Accession Token
            </div>
            <div
              className="lv-actions-row"
              style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: '10px' }}
            >
              <div className="lv-field" style={{ minWidth: '156px' }}>
                <label className="lv-label" htmlFor="lv-new-acc-token">
                  Opaque Accession Token
                </label>
                <input
                  id="lv-new-acc-token"
                  className="lv-input lv-mono"
                  placeholder="ACC-2026-0412"
                  value={newAccToken}
                  onChange={(e) => setNewAccToken(e.target.value)}
                />
              </div>
              <div className="lv-field" style={{ width: '120px' }}>
                <label className="lv-label" htmlFor="lv-new-acc-orig">
                  Original ({unit || 'Val'})
                </label>
                <input
                  id="lv-new-acc-orig"
                  type="number"
                  step="0.01"
                  className="lv-input lv-mono"
                  value={newAccOrig}
                  onChange={(e) => setNewAccOrig(e.target.value)}
                />
              </div>
              <div className="lv-field" style={{ width: '120px' }}>
                <label className="lv-label" htmlFor="lv-new-acc-retest">
                  Retest ({unit || 'Val'})
                </label>
                <input
                  id="lv-new-acc-retest"
                  type="number"
                  step="0.01"
                  className="lv-input lv-mono"
                  value={newAccRetest}
                  onChange={(e) => setNewAccRetest(e.target.value)}
                />
              </div>
              <label
                className={`lv-check-card ${newAccNotify ? 'is-checked' : ''}`}
                style={{ padding: '8px 11px', alignItems: 'center' }}
              >
                <input
                  type="checkbox"
                  checked={newAccNotify}
                  onChange={(e) => setNewAccNotify(e.target.checked)}
                />
                <span className="lv-check-title" style={{ fontSize: '12px' }}>
                  Clinician Notified
                </span>
              </label>
              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={busyAction !== null}
                onClick={handleAddOpaqueAccession}
              >
                {busyAction === 'add-accession' ? 'Evaluating…' : 'Evaluate & Save'}
              </button>
            </div>
          </div>
        )}

        {visibleSpecimens.length === 0 ? (
          <div className="lv-alert">
            {specimens.length === 0
              ? `No individual lookback tokens attached to ${capa.jiraIssueKey} (aggregate LIS count: ${capa.aggregateSpecimenCount}).`
              : 'No lookback specimens match the active filter.'}
          </div>
        ) : (
          <div className="lv-table-wrap">
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Opaque Accession</th>
                  <th>Original</th>
                  <th>Retest Value</th>
                  <th>% Shift</th>
                  <th>95% RCV Limit</th>
                  <th>Disposition</th>
                  <th>Adjudication</th>
                </tr>
              </thead>
              <tbody>
                {visibleSpecimens.map((s) => {
                  const needsNotification =
                    s.disposition === 'CORRECTED_REPORT_REQUIRED' ||
                    (s.exceedsRcv && !s.clinicianNotifiedAt);
                  return (
                    <tr key={s.id}>
                      <td className="lv-mono" style={{ fontWeight: 700 }}>
                        {s.accessionToken}
                      </td>
                      <td className="lv-mono">
                        {s.originalValue.toFixed(2)} {unit}
                      </td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          aria-label={`Retest value for ${s.accessionToken}`}
                          className="lv-input lv-mono"
                          style={{ width: '92px', minHeight: '34px', padding: '4px 8px' }}
                          value={retestDrafts[s.accessionToken] ?? ''}
                          onChange={(e) =>
                            setRetestDrafts((prev) => ({
                              ...prev,
                              [s.accessionToken]: e.target.value,
                            }))
                          }
                        />
                      </td>
                      <td
                        className="lv-mono"
                        style={{
                          fontWeight: s.exceedsRcv ? 750 : 500,
                          color: s.exceedsRcv ? 'var(--lv-danger)' : undefined,
                        }}
                      >
                        {s.pctShift !== null ? formatSigned(s.pctShift, 2, '%') : '—'}
                      </td>
                      <td className="lv-mono">±{s.rcvThresholdPct.toFixed(2)}%</td>
                      <td>
                        <StatusBadge
                          status={s.disposition}
                          label={LOOKBACK_DISPOSITION_LABELS[s.disposition]}
                          compact
                        />
                        {s.clinicianNotifiedAt && (
                          <div
                            style={{
                              fontSize: '11px',
                              color: 'var(--lv-text-muted)',
                              marginTop: '2px',
                            }}
                          >
                            Notified {formatShortDate(s.clinicianNotifiedAt)}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="lv-actions-row">
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm"
                            disabled={busyAction !== null}
                            onClick={() =>
                              handleAdjudicate(s.accessionToken, s.originalValue, false)
                            }
                          >
                            Recalculate
                          </button>
                          {needsNotification && (
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm lv-btn-danger"
                              disabled={busyAction !== null}
                              onClick={() =>
                                handleAdjudicate(s.accessionToken, s.originalValue, true)
                              }
                            >
                              Issue Corrected Report
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 4. Closed-Loop Confluence & Inspection Dossier Footer */}
      <div className="lv-card lv-card-compact">
        <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
          <div>
            <strong style={{ fontSize: '13.5px' }}>
              Closed-Loop Inspection Evidence Dossier
            </strong>
            <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)', marginTop: '2px' }}>
              Statutory Retention Until: <strong>{formatShortDate(capa.retentionUntil)}</strong> (42 CFR 493.1105)
              {capa.confluencePageUrl && (
                <>
                  {' • '}
                  <a
                    href={capa.confluencePageUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: 'var(--lv-accent)', fontWeight: 600 }}
                  >
                    Open Confluence Page
                  </a>
                </>
              )}
            </div>
          </div>

          <div className="lv-actions-row">
            <button
              type="button"
              className="lv-btn lv-btn-primary lv-btn-sm"
              disabled={busyAction !== null}
              onClick={handlePublishConfluence}
            >
              <ExternalLinkIcon size={13} />
              <span>
                {busyAction === 'confluence' ? 'Publishing…' : 'Publish to Confluence'}
              </span>
            </button>
            {publishResult && (
              <>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${capa.jiraIssueKey}-evidence.md`,
                      publishResult.pack.markdown,
                      'text/markdown;charset=utf-8',
                    )
                  }
                >
                  <DownloadIcon size={13} />
                  <span>Markdown</span>
                </button>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${capa.jiraIssueKey}-evidence.json`,
                      JSON.stringify(publishResult.pack.jsonPayload, null, 2),
                      'application/json;charset=utf-8',
                    )
                  }
                >
                  <DownloadIcon size={13} />
                  <span>JSON</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
