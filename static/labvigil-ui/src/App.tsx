import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getForgeContext,
  getHealth,
  getTeamOwnership,
  getWorkspaceSnapshot,
  ResolverInvokeError,
  triggerResetDemo,
  triggerSeedDemo,
  waitForSeedOrReset,
} from './api';
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  DatabaseIcon,
  FileLockIcon,
  FlaskIcon,
  LabVigilMarkIcon,
  OctagonStopIcon,
  RefreshIcon,
  ShieldCheckIcon,
  TrashIcon,
} from './components/Icons';
import { RovoLaunchButton } from './components/RovoLaunchButton';
import { StatusBadge } from './components/StatusBadge';
import type {
  ForgeViewContext,
  FullComplianceSnapshot,
  HealthResponse,
  MainTabKey,
  SeedStatusRecord,
  SpaceOwnershipResult,
} from './types';
import { formatTimestamp } from './utils/formatters';
import {
  AccreditationReadinessView,
  type ReadinessSectionKey,
} from './views/AccreditationReadinessView';
import { AuditEvidenceView } from './views/AuditEvidenceView';
import { CapaHubView } from './views/CapaHubView';
import { CapaPanelView } from './views/CapaPanelView';
import { OverviewIqcView } from './views/OverviewIqcView';
import { ReagentLotsEp26View } from './views/ReagentLotsEp26View';

export function App() {
  const [context, setContext] = useState<ForgeViewContext>({
    moduleKey: 'labvigil-console',
    accountId: null,
    projectKey: null,
    issueKey: null,
    siteUrl: null,
  });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [seedStatus, setSeedStatus] = useState<SeedStatusRecord | null>(null);
  const [snapshot, setSnapshot] = useState<FullComplianceSnapshot | null>(null);
  const [ownership, setOwnership] = useState<SpaceOwnershipResult | null>(null);

  const [activeTab, setActiveTab] = useState<MainTabKey>('overview');
  const [readinessSection, setReadinessSection] = useState<ReadinessSectionKey>('PT');
  const [selectedAssayCode, setSelectedAssayCode] = useState<string>('HBA1C');
  const [focusedCapaKey, setFocusedCapaKey] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [seedBusy, setSeedBusy] = useState<string | null>(null);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!workspaceMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setWorkspaceMenuOpen(false);
        setConfirmReset(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setWorkspaceMenuOpen(false);
        setConfirmReset(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [workspaceMenuOpen]);

  const loadSnapshotOnly = useCallback(async () => {
    const res = await getWorkspaceSnapshot();
    setSeedStatus(res.seedStatus);
    if (res.snapshot && res.snapshot.assays.length > 0) {
      setSnapshot(res.snapshot);
      setSelectedAssayCode((prev) =>
        res.snapshot.assays.some((a) => a.code === prev)
          ? prev
          : res.snapshot.assays[0].code,
      );
    } else {
      setSnapshot(null);
    }
  }, []);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    try {
      const ctx = await getForgeContext();
      setContext(ctx);
      if (ctx.moduleKey === 'labvigil-capa-panel') {
        setLoading(false);
        return;
      }

      const [h, snapRes] = await Promise.all([
        getHealth(),
        getWorkspaceSnapshot(),
      ]);
      setHealth(h);
      setSeedStatus(snapRes.seedStatus ?? h.seedStatus);
      if (snapRes.snapshot && snapRes.snapshot.assays.length > 0) {
        setSnapshot(snapRes.snapshot);
        setSelectedAssayCode((prev) =>
          snapRes.snapshot.assays.some((a) => a.code === prev)
            ? prev
            : snapRes.snapshot.assays[0].code,
        );
      } else {
        setSnapshot(null);
      }

      getTeamOwnership({ projectKey: ctx.projectKey ?? undefined })
        .then((own) => setOwnership(own))
        .catch(() => {
          // Ownership tag is opportunistic; Investigations tab provides full details
        });
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setBannerError(`${error.errorCode}: ${error.message}`);
      } else {
        setBannerError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const handleSeedDemo = async (force = false) => {
    setConfirmReset(false);
    setWorkspaceMenuOpen(false);
    setSeedBusy(force ? 'Reloading Cohort…' : 'Loading Cohort…');
    setBannerError(null);
    setBannerInfo(null);
    try {
      const prevAt = seedStatus?.seededAt ?? null;
      await triggerSeedDemo({
        force,
        projectKey: context.projectKey ?? undefined,
        createJiraIssue: true,
      });
      const poll = await waitForSeedOrReset({
        targetSeeded: true,
        previousSeededAt: force ? prevAt : undefined,
        timeoutMs: 18_000,
        intervalMs: 700,
      });
      await loadSnapshotOnly();
      if (poll.completed && poll.seedStatus) {
        setBannerInfo(
          `Practice laboratory cohort loaded in ${poll.seedStatus.durationMs}ms • Linked CAPA: ${poll.seedStatus.jiraIssueKey} • Audit ledger verified.`,
        );
      } else {
        setBannerInfo('Practice laboratory cohort synchronized.');
      }
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    } finally {
      setSeedBusy(null);
    }
  };

  const handleResetDemo = async () => {
    setConfirmReset(false);
    setWorkspaceMenuOpen(false);
    setSeedBusy('Clearing Data…');
    setBannerError(null);
    setBannerInfo(null);
    try {
      await triggerResetDemo();
      await waitForSeedOrReset({
        targetSeeded: false,
        timeoutMs: 15_000,
        intervalMs: 700,
      });
      setSnapshot(null);
      setSeedStatus(null);
      setFocusedCapaKey(null);
      setBannerInfo('Workspace data cleared across all 12 Forge SQL tables.');
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    } finally {
      setSeedBusy(null);
    }
  };

  const navigateToCapa = (issueKey: string) => {
    setFocusedCapaKey(issueKey);
    setActiveTab('capa');
  };

  const navigateToReadiness = (section: ReadinessSectionKey) => {
    setReadinessSection(section);
    setActiveTab('readiness');
  };

  if (context.moduleKey === 'labvigil-capa-panel') {
    return (
      <CapaPanelView
        issueKey={context.issueKey}
        siteUrl={context.siteUrl}
        compactPanel
      />
    );
  }

  const lockedAssays = snapshot
    ? snapshot.assays.filter((a) => a.lockStatus !== 'IN_CONTROL')
    : [];
  const openCapas = snapshot
    ? snapshot.capas.filter((c) => !snapshot.gateByCapaKey[c.jiraIssueKey]?.allowed)
    : [];
  const quarantinedLots = snapshot
    ? snapshot.reagentLots.filter((l) => l.status.includes('QUARANTINED'))
    : [];
  const overdueComps = snapshot
    ? snapshot.staffEvaluations.filter((e) => e.authStatus === 'OVERDUE_HOLD')
    : [];
  const activeExcursions = snapshot
    ? snapshot.envLogs.filter((e) => e.excursionFlag)
    : [];
  const ptEscalations = snapshot
    ? snapshot.ptStreaks.filter((s) => s.requiresCapa || s.unsuccessfulPtEscalation)
    : [];

  const readinessAlerts =
    overdueComps.length + activeExcursions.length + ptEscalations.length;
  const totalAttentionItems =
    lockedAssays.length +
    openCapas.length +
    quarantinedLots.length +
    overdueComps.length +
    activeExcursions.length;
  const hasCriticalHold = lockedAssays.length > 0 || openCapas.length > 0;

  const ownerSummary =
    ownership?.source === 'TEAMWORK_GRAPH' && ownership.teams.length > 0
      ? ownership.teams.map((t) => t.displayName).join(', ')
      : ownership?.fallbackOwners[0]?.displayName ??
        ownership?.projectKey ??
        context.projectKey ??
        'Jira Project';

  return (
    <div className="lv-app">
      {/* Elevated Command Header & Integrated Navigation Bar */}
      <header className="lv-header-surface">
        <div className="lv-header-inner">
          <div className="lv-topbar">
            <div className="lv-brand">
              <span className="lv-brand-mark">
                <LabVigilMarkIcon size={32} />
              </span>
              <div className="lv-brand-copy">
                <div className="lv-brand-title-row">
                  <h1 className="lv-brand-title">LabVigil</h1>
                  <span className="lv-meta-tag">CLIA 2025 · ISO 15189</span>
                  <span className="lv-meta-tag">Zero-PHI</span>
                  {ownership && (
                    <span className="lv-meta-tag" title="Responsible Jira / Teamwork Graph Owner">
                      {ownerSummary}
                    </span>
                  )}
                </div>
                <p className="lv-brand-sub">
                  Clinical quality control, reagent lot drift tracking, closed-loop CAPA investigations, and accreditation readiness
                </p>
              </div>
            </div>

            <div className="lv-header-controls">
              <RovoLaunchButton
                label="Ask QA Director"
                prompt={`Provide a pre-inspection summary for LabVigil across ${selectedAssayCode}, EP26 cumulative lot drift, open Jira CAPAs, CLIA 2025 PT/competency holds, and SHA-256 audit ledger verification.`}
              />

              {snapshot ? (
                <div className="lv-menu-wrap" ref={menuRef}>
                  <button
                    type="button"
                    id="lv-workspace-data-menu-btn"
                    className="lv-btn"
                    aria-expanded={workspaceMenuOpen}
                    aria-haspopup="true"
                    disabled={seedBusy !== null}
                    onClick={() => {
                      setWorkspaceMenuOpen((prev) => !prev);
                      setConfirmReset(false);
                    }}
                  >
                    <DatabaseIcon size={14} />
                    <span>{seedBusy ?? 'Dataset'}</span>
                    <ChevronDownIcon size={14} />
                  </button>

                  {workspaceMenuOpen && (
                    <div className="lv-menu-popover" role="menu" aria-label="Workspace dataset actions">
                      <div className="lv-menu-section-label">Practice Cohort Controls</div>
                      <div className="lv-menu-meta">
                        <div>
                          <strong>Version:</strong>{' '}
                          <span className="lv-mono">{seedStatus?.datasetVersion ?? '2026.12.v1'}</span>
                        </div>
                        {(ownership?.projectKey ?? context.projectKey) && (
                          <div>
                            <strong>Jira Project:</strong>{' '}
                            <span className="lv-mono">{ownership?.projectKey ?? context.projectKey}</span>
                          </div>
                        )}
                        {seedStatus?.seededAt && (
                          <div>
                            <strong>Loaded:</strong> {formatTimestamp(seedStatus.seededAt)}
                          </div>
                        )}
                        <div>
                          <strong>Audit Chain:</strong>{' '}
                          <span className="lv-mono">{snapshot.auditVerification.verifiedCount} entries intact</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="lv-btn lv-btn-block"
                        disabled={seedBusy !== null}
                        onClick={() => handleSeedDemo(true)}
                      >
                        <RefreshIcon size={14} />
                        <span>Reload Practice Cohort</span>
                      </button>

                      {!confirmReset ? (
                        <button
                          type="button"
                          className="lv-btn lv-btn-danger lv-btn-block"
                          disabled={seedBusy !== null}
                          onClick={() => setConfirmReset(true)}
                        >
                          <TrashIcon size={14} />
                          <span>Clear All Workspace Data…</span>
                        </button>
                      ) : (
                        <div className="lv-alert lv-alert-danger" style={{ padding: '10px' }}>
                          <div style={{ fontSize: '12px', fontWeight: 650, marginBottom: '8px' }}>
                            Clear all 12 Forge SQL tables?
                          </div>
                          <div className="lv-actions-row">
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm lv-btn-danger"
                              disabled={seedBusy !== null}
                              onClick={handleResetDemo}
                            >
                              Confirm Clear
                            </button>
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm"
                              disabled={seedBusy !== null}
                              onClick={() => setConfirmReset(false)}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className="lv-btn lv-btn-primary"
                  disabled={seedBusy !== null || loading}
                  onClick={() => handleSeedDemo(false)}
                >
                  <DatabaseIcon size={14} />
                  <span>{seedBusy ?? 'Load Practice Cohort'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Primary 5-Section Navigation Bar */}
          {snapshot && (
            <nav className="lv-nav-tabs" role="tablist" aria-label="LabVigil workspace sections">
              <button
                type="button"
                role="tab"
                id="lv-tab-overview"
                aria-selected={activeTab === 'overview'}
                className={`lv-nav-tab ${activeTab === 'overview' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('overview')}
              >
                <ActivityIcon size={15} />
                <span>Daily QC</span>
                <span
                  className={`lv-tab-count ${
                    lockedAssays.length > 0 ? 'is-danger' : ''
                  }`}
                >
                  {lockedAssays.length > 0
                    ? `${lockedAssays.length} Hold`
                    : snapshot.assays.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                id="lv-tab-lots"
                aria-selected={activeTab === 'lots'}
                className={`lv-nav-tab ${activeTab === 'lots' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('lots')}
              >
                <FlaskIcon size={15} />
                <span>Reagent Lots</span>
                <span
                  className={`lv-tab-count ${
                    quarantinedLots.length > 0 ? 'is-warn' : 'is-ok'
                  }`}
                >
                  {quarantinedLots.length > 0
                    ? `${quarantinedLots.length} Hold`
                    : snapshot.reagentLots.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                id="lv-tab-capa"
                aria-selected={activeTab === 'capa'}
                className={`lv-nav-tab ${activeTab === 'capa' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('capa')}
              >
                <ClipboardCheckIcon size={15} />
                <span>Investigations</span>
                <span
                  className={`lv-tab-count ${
                    openCapas.length > 0 ? 'is-danger' : 'is-ok'
                  }`}
                >
                  {openCapas.length > 0 ? `${openCapas.length} Open` : 'Clear'}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                id="lv-tab-readiness"
                aria-selected={activeTab === 'readiness'}
                className={`lv-nav-tab ${activeTab === 'readiness' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('readiness')}
              >
                <ShieldCheckIcon size={15} />
                <span>Lab Readiness</span>
                <span
                  className={`lv-tab-count ${
                    readinessAlerts > 0 ? 'is-warn' : 'is-ok'
                  }`}
                >
                  {readinessAlerts > 0 ? `${readinessAlerts} Alert` : 'Ready'}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                id="lv-tab-audit"
                aria-selected={activeTab === 'audit'}
                className={`lv-nav-tab ${activeTab === 'audit' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('audit')}
              >
                <FileLockIcon size={15} />
                <span>Audit &amp; Evidence</span>
                <span
                  className={`lv-tab-count ${
                    snapshot.auditVerification.intact ? 'is-ok' : 'is-danger'
                  }`}
                >
                  {snapshot.auditVerification.intact ? 'Intact' : 'Alert'}
                </span>
              </button>
            </nav>
          )}
        </div>
      </header>

      {/* Main Content Shell */}
      <main className="lv-shell">
        {bannerError && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '14px' }}>
            <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
              <span>
                <strong>Action Blocked:</strong> {bannerError}
              </span>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() => setBannerError(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {bannerInfo && (
          <div className="lv-alert lv-alert-ok" style={{ marginBottom: '14px' }}>
            <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
              <span>{bannerInfo}</span>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() => setBannerInfo(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="lv-onboarding-card">
            <div className="lv-actions-row" style={{ gap: '12px' }}>
              <LabVigilMarkIcon size={36} />
              <div>
                <h2 className="lv-card-title" style={{ fontSize: '18px' }}>
                  Connecting to LabVigil Quality Engine…
                </h2>
                <p className="lv-card-subtitle">
                  Verifying Forge SQL schema readiness and tamper-evident SHA-256 audit ledger.
                </p>
              </div>
            </div>
          </div>
        ) : !snapshot ? (
          <div className="lv-onboarding-card">
            <div className="lv-card-header" style={{ marginBottom: '10px' }}>
              <div>
                <span className="lv-section-eyebrow">Clinical Quality Command</span>
                <h2 className="lv-card-title" style={{ fontSize: '21px', marginTop: '4px' }}>
                  Your laboratory quality workspace is ready
                </h2>
                <p className="lv-card-subtitle" style={{ fontSize: '13.5px', maxWidth: '640px' }}>
                  Load the synthetic multi-department practice cohort to explore live Westgard Six-Sigma QC, reagent lot drift quarantine, closed-loop Jira CAPA release gates, and CLIA 2025 inspections — with zero patient data.
                </p>
              </div>
              <StatusBadge
                status="ACTIVE"
                label={health?.schemaReady ? `SQL ${health.schemaVersion} Ready` : 'Engine Ready'}
              />
            </div>

            <div className="lv-feature-highlights">
              <div className="lv-well">
                <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '3px' }}>
                  1. Daily QC &amp; Anti-Repeat Governance
                </div>
                <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                  8 assays across Chemistry, Haematology, Coagulation &amp; ICU POCT. HbA1c Run #9 sits at a 1-2s warning ready for live Run #10 2-2s rejection.
                </div>
              </div>
              <div className="lv-well">
                <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '3px' }}>
                  2. CLSI EP26 Multi-Lot Drift Detection
                </div>
                <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                  4-lot HbA1c genealogy illustrating +5.86% compounded drift exceeding Critical Difference (±4.00%) while passing stepwise pairwise checks.
                </div>
              </div>
              <div className="lv-well">
                <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '3px' }}>
                  3. Closed-Loop Jira CAPA &amp; RCV Lookback
                </div>
                <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                  5-point Jira workflow release gate enforcing substantive root cause, recovery QC, 18-accession RCV lookback, and supervisor sign-off.
                </div>
              </div>
              <div className="lv-well">
                <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '3px' }}>
                  4. CLIA 2025 Readiness &amp; SHA-256 Ledger
                </div>
                <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                  CMS-3355-F PT streaks, ISO 15189 Annex A POCT comparability, cold-chain excursion quarantine, 6-element competency, and Confluence dossiers.
                </div>
              </div>
            </div>

            <button
              type="button"
              className="lv-btn lv-btn-primary"
              style={{ minHeight: '42px', padding: '9px 18px', fontSize: '14px' }}
              disabled={seedBusy !== null}
              onClick={() => handleSeedDemo(false)}
            >
              <DatabaseIcon size={15} />
              <span>{seedBusy ?? 'Load Practice Laboratory Cohort'}</span>
            </button>
          </div>
        ) : (
          <>
            {/* Priority Operational Triage Strip */}
            <section
              className={`lv-triage-strip ${
                totalAttentionItems === 0
                  ? 'is-clear'
                  : hasCriticalHold
                    ? 'is-critical'
                    : 'is-warn'
              }`}
              aria-label="Operational quality action queue"
            >
              <div className="lv-triage-lead">
                <span className="lv-triage-icon">
                  {totalAttentionItems === 0 ? (
                    <CheckCircleIcon size={17} />
                  ) : hasCriticalHold ? (
                    <OctagonStopIcon size={17} />
                  ) : (
                    <AlertTriangleIcon size={17} />
                  )}
                </span>
                <div>
                  <div className="lv-triage-title">
                    {totalAttentionItems === 0
                      ? 'All laboratory quality controls, lots, CAPA gates, and staff authorizations are clear'
                      : `${totalAttentionItems} quality item${totalAttentionItems === 1 ? '' : 's'} requiring review or sign-off`}
                  </div>
                  <div className="lv-triage-sub">
                    {totalAttentionItems === 0
                      ? 'Tamper-evident SHA-256 audit chain verified for routine analytical operations.'
                      : 'Select an item to jump directly to the required troubleshooting, quarantine, or release-gate step.'}
                  </div>
                </div>
              </div>

              {totalAttentionItems > 0 && (
                <div className="lv-triage-actions">
                  {lockedAssays.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-danger"
                      onClick={() => {
                        setSelectedAssayCode(lockedAssays[0].code);
                        setActiveTab('overview');
                      }}
                    >
                      <span>
                        {lockedAssays.length} Assay{lockedAssays.length === 1 ? '' : 's'} on Hold
                      </span>
                      <span className="lv-mono">({lockedAssays[0].code})</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}

                  {openCapas.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-danger"
                      onClick={() => navigateToCapa(openCapas[0].jiraIssueKey)}
                    >
                      <span>
                        {openCapas.length} Open CAPA{openCapas.length === 1 ? '' : 's'}
                      </span>
                      <span className="lv-mono">({openCapas[0].jiraIssueKey})</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}

                  {quarantinedLots.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-warn"
                      onClick={() => setActiveTab('lots')}
                    >
                      <span>
                        {quarantinedLots.length} Quarantined Lot{quarantinedLots.length === 1 ? '' : 's'}
                      </span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}

                  {overdueComps.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-warn"
                      onClick={() => navigateToReadiness('COMP')}
                    >
                      <span>
                        {overdueComps.length} Competency Hold{overdueComps.length === 1 ? '' : 's'}
                      </span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}

                  {activeExcursions.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-warn"
                      onClick={() => navigateToReadiness('COLD')}
                    >
                      <span>
                        {activeExcursions.length} Cold-Chain Alert{activeExcursions.length === 1 ? '' : 's'}
                      </span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}
                </div>
              )}
            </section>

            {activeTab === 'overview' && (
              <OverviewIqcView
                snapshot={snapshot}
                selectedAssayCode={selectedAssayCode}
                onSelectAssayCode={setSelectedAssayCode}
                onSnapshotChanged={loadSnapshotOnly}
                onNavigateToCapa={navigateToCapa}
              />
            )}

            {activeTab === 'lots' && (
              <ReagentLotsEp26View
                snapshot={snapshot}
                selectedAssayCode={selectedAssayCode}
                onSelectAssayCode={setSelectedAssayCode}
                onSnapshotChanged={loadSnapshotOnly}
                onNavigateToCapa={navigateToCapa}
              />
            )}

            {activeTab === 'capa' && (
              <CapaHubView
                snapshot={snapshot}
                projectKey={context.projectKey}
                siteUrl={context.siteUrl}
                focusedCapaKey={focusedCapaKey}
                onSelectCapaKey={setFocusedCapaKey}
                onSnapshotChanged={loadSnapshotOnly}
              />
            )}

            {activeTab === 'readiness' && (
              <AccreditationReadinessView
                snapshot={snapshot}
                activeSection={readinessSection}
                onSelectSection={setReadinessSection}
                onSnapshotChanged={loadSnapshotOnly}
                onNavigateToCapa={navigateToCapa}
              />
            )}

            {activeTab === 'audit' && (
              <AuditEvidenceView
                snapshot={snapshot}
                onSnapshotChanged={loadSnapshotOnly}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
