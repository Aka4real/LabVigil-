import { useCallback, useEffect, useState } from 'react';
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
import { AccreditationReadinessView } from './views/AccreditationReadinessView';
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
  const [selectedAssayCode, setSelectedAssayCode] = useState<string>('HBA1C');
  const [focusedCapaKey, setFocusedCapaKey] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [seedBusy, setSeedBusy] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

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
          // Ownership badge is opportunistic; CapaHub handles detailed fallback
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
    setSeedBusy(force ? 'Reseeding Practice Data…' : 'Loading Practice Data…');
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
          `Practice dataset loaded in ${poll.seedStatus.durationMs}ms • Primary CAPA: ${poll.seedStatus.jiraIssueKey} • Audit chain: ${poll.seedStatus.auditChainStatus}.`,
        );
      } else {
        setBannerInfo('Practice dataset synchronized.');
      }
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    } finally {
      setSeedBusy(null);
    }
  };

  const handleResetDemo = async () => {
    setConfirmReset(false);
    setSeedBusy('Clearing Practice Data…');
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
      setBannerInfo('All 12 Forge SQL tables and pending recovery markers cleared.');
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

  if (context.moduleKey === 'labvigil-capa-panel') {
    return <CapaPanelView issueKey={context.issueKey} compactPanel />;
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

  const openCapaCount = openCapas.length;
  const totalAttentionItems =
    lockedAssays.length +
    openCapas.length +
    quarantinedLots.length +
    overdueComps.length +
    activeExcursions.length;
  const hasCriticalHold = lockedAssays.length > 0 || openCapas.length > 0;

  return (
    <div className="lv-shell">
      {/* Header Bar */}
      <header className="lv-topbar">
        <div className="lv-brand">
          <div className="lv-brand-title-row">
            <h1 className="lv-brand-title">LabVigil</h1>
            <span className="lv-badge lv-badge-accent">Laboratory quality workspace</span>
            <span className="lv-badge">Zero-PHI • CLIA 2025 &amp; ISO 15189</span>
            {ownership && (
              <StatusBadge
                status={ownership.source}
                label={
                  ownership.source === 'TEAMWORK_GRAPH' && ownership.teams.length > 0
                    ? `Teams: ${ownership.teams.map((t) => t.displayName).join(', ')}`
                    : `Owner: ${ownership.fallbackOwners[0]?.displayName ?? ownership.projectKey ?? 'Jira Project'}`
                }
              />
            )}
          </div>
          <p className="lv-brand-sub">
            A clear view of daily quality control, reagent lot performance, CAPA investigations, and laboratory readiness.
          </p>
        </div>

        <div className="lv-actions-row">
          <RovoLaunchButton
            prompt={`Provide a pre-inspection summary for LabVigil across ${selectedAssayCode}, EP26 cumulative lot drift, open Jira CAPAs, CLIA 2025 PT/competency holds, and SHA-256 audit ledger verification.`}
          />
          {snapshot ? (
            <>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                disabled={seedBusy !== null}
                onClick={() => handleSeedDemo(true)}
              >
                {seedBusy ? seedBusy : 'Reseed Demo Cohort'}
              </button>
              {confirmReset ? (
                <>
                  <button
                    type="button"
                    className="lv-btn lv-btn-sm lv-btn-danger"
                    disabled={seedBusy !== null}
                    onClick={handleResetDemo}
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    className="lv-btn lv-btn-sm"
                    disabled={seedBusy !== null}
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="lv-btn lv-btn-sm lv-btn-danger"
                  disabled={seedBusy !== null}
                  onClick={() => setConfirmReset(true)}
                >
                  Reset Clean
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              className="lv-btn lv-btn-primary"
              disabled={seedBusy !== null || loading}
              onClick={() => handleSeedDemo(false)}
            >
              {seedBusy ?? 'Load practice data'}
            </button>
          )}
        </div>
      </header>

      {bannerError && (
        <div className="lv-alert lv-alert-danger" style={{ marginBottom: '14px' }}>
          <strong>Attention:</strong> {bannerError}
        </div>
      )}
      {bannerInfo && (
        <div className="lv-alert lv-alert-ok" style={{ marginBottom: '14px' }}>
          {bannerInfo}
        </div>
      )}

      {loading ? (
        <div className="lv-card">
          <h2 className="lv-card-title">Initializing LabVigil Persistence &amp; Quality Engine…</h2>
          <p className="lv-card-subtitle">
            Checking Forge SQL (TiDB) schema readiness and cryptographic audit ledger…
          </p>
        </div>
      ) : !snapshot ? (
        <div className="lv-card" style={{ maxWidth: '760px', margin: '24px auto' }}>
          <div className="lv-card-header">
            <div>
              <h2 className="lv-card-title">Your quality workspace is ready</h2>
              <p className="lv-card-subtitle">
                Start with a safe practice dataset. It contains fictional laboratory results, so you can explore the workflow without entering patient information.
              </p>
            </div>
            <StatusBadge
              status="ACTIVE"
              label={health?.schemaReady ? `Schema ${health.schemaVersion} Ready` : 'Schema Ready'}
            />
          </div>

          <div className="lv-alert" style={{ marginBottom: '16px' }}>
            <strong>What you can explore in the demo:</strong>
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              <li>7 multi-department assays (HbA1c, HGB, GLU, K, NA, AST, INR) + Ward POCT-ICU-04</li>
              <li>HbA1c Runs 1–9 cleanly ending on a Run 9 1_2s warning — ready for live Run 10 2_2s rejection</li>
              <li>4-lot CLSI EP26 sequence peaking at +5.86% cumulative drift vs Lot #1 (&gt; CD 4.00%)</li>
              <li>FRIDGE-CHEM-02 excursion, 4 CLIA 2025 competency profiles, 18 lookback accessions (ACC-2026-0412 RCV breach), &amp; 12 SHA-256 audit rows</li>
            </ul>
          </div>

          <button
            type="button"
            className="lv-btn lv-btn-primary"
            disabled={seedBusy !== null}
            onClick={() => handleSeedDemo(false)}
          >
            {seedBusy ?? 'Load practice data'}
          </button>
        </div>
      ) : (
        <>
          {/* Live Operational "Needs Attention" Triage Strip */}
          <section
            className={`lv-attention-bar ${
              totalAttentionItems === 0
                ? 'is-clear'
                : hasCriticalHold
                  ? 'is-critical'
                  : ''
            }`}
            aria-label="Operational attention summary"
          >
            <div className="lv-attention-lead">
              <StatusBadge
                status={
                  totalAttentionItems === 0
                    ? 'IN_CONTROL'
                    : hasCriticalHold
                      ? 'OUT_OF_CONTROL'
                      : 'WARNING'
                }
                label={
                  totalAttentionItems === 0
                    ? 'All Clear'
                    : `${totalAttentionItems} Action${totalAttentionItems === 1 ? '' : 's'} Needed`
                }
              />
              <div>
                <div className="lv-attention-title">
                  {totalAttentionItems === 0
                    ? 'All monitored assays, reagent lots, CAPA gates, and competencies are in control.'
                    : 'Active laboratory quality holds requiring review'}
                </div>
                <div className="lv-attention-sub">
                  {totalAttentionItems === 0
                    ? 'Audit chain verified and ready for routine daily testing.'
                    : 'Select any item below to jump straight to the required troubleshooting or release-gate action.'}
                </div>
              </div>
            </div>

            {totalAttentionItems > 0 && (
              <div className="lv-attention-chips">
                {lockedAssays.length > 0 && (
                  <button
                    type="button"
                    className="lv-attention-chip is-danger"
                    onClick={() => {
                      setSelectedAssayCode(lockedAssays[0].code);
                      setActiveTab('overview');
                    }}
                  >
                    <span>
                      {lockedAssays.length} Assay{lockedAssays.length === 1 ? '' : 's'} on Hold
                    </span>
                    <span className="lv-mono">({lockedAssays[0].code})</span>
                  </button>
                )}

                {openCapas.length > 0 && (
                  <button
                    type="button"
                    className="lv-attention-chip is-danger"
                    onClick={() => navigateToCapa(openCapas[0].jiraIssueKey)}
                  >
                    <span>
                      {openCapas.length} Open Investigation{openCapas.length === 1 ? '' : 's'}
                    </span>
                    <span className="lv-mono">({openCapas[0].jiraIssueKey})</span>
                  </button>
                )}

                {quarantinedLots.length > 0 && (
                  <button
                    type="button"
                    className="lv-attention-chip is-warn"
                    onClick={() => setActiveTab('lots')}
                  >
                    <span>
                      {quarantinedLots.length} Quarantined Lot{quarantinedLots.length === 1 ? '' : 's'}
                    </span>
                  </button>
                )}

                {overdueComps.length > 0 && (
                  <button
                    type="button"
                    className="lv-attention-chip is-warn"
                    onClick={() => setActiveTab('readiness')}
                  >
                    <span>
                      {overdueComps.length} Overdue Competenc{overdueComps.length === 1 ? 'y' : 'ies'}
                    </span>
                  </button>
                )}

                {activeExcursions.length > 0 && (
                  <button
                    type="button"
                    className="lv-attention-chip is-warn"
                    onClick={() => setActiveTab('readiness')}
                  >
                    <span>
                      {activeExcursions.length} Cold-Chain Excursion{activeExcursions.length === 1 ? '' : 's'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Main Horizontal 5-Tab Segmented Navigation */}
          <nav className="lv-tabs" role="tablist" aria-label="LabVigil sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              className={`lv-tab ${activeTab === 'overview' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              <span>Quality control</span>
              <span className="lv-badge lv-mono">{snapshot.assays.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lots'}
              className={`lv-tab ${activeTab === 'lots' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('lots')}
            >
              <span>Reagent lots</span>
              <span className="lv-badge lv-mono">
                {quarantinedLots.length} Holds
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'capa'}
              className={`lv-tab ${activeTab === 'capa' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('capa')}
            >
              <span>Investigations</span>
              <span
                className={`lv-badge lv-mono ${openCapaCount > 0 ? 'lv-badge-danger' : 'lv-badge-ok'}`}
              >
                {openCapaCount} Open
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'readiness'}
              className={`lv-tab ${activeTab === 'readiness' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('readiness')}
            >
              <span>Lab readiness</span>
              <span className="lv-badge lv-mono">
                {overdueComps.length} Hold
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audit'}
              className={`lv-tab ${activeTab === 'audit' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('audit')}
            >
              <span>Records &amp; reports</span>
              <StatusBadge status={snapshot.auditVerification.status} />
            </button>
          </nav>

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
              focusedCapaKey={focusedCapaKey}
              onSelectCapaKey={setFocusedCapaKey}
              onSnapshotChanged={loadSnapshotOnly}
            />
          )}

          {activeTab === 'readiness' && (
            <AccreditationReadinessView
              snapshot={snapshot}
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
    </div>
  );
}

export default App;
