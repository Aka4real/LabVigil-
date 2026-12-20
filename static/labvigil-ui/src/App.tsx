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
    setSeedBusy(force ? 'Reseeding Synthetic Cohort…' : 'Seeding Synthetic Cohort…');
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
          `Demo cohort seeded in ${poll.seedStatus.durationMs}ms • Primary CAPA: ${poll.seedStatus.jiraIssueKey} • Audit chain: ${poll.seedStatus.auditChainStatus}.`,
        );
      } else {
        setBannerInfo('Async seed job completed and workspace synchronized.');
      }
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    } finally {
      setSeedBusy(null);
    }
  };

  const handleResetDemo = async () => {
    setSeedBusy('Clearing Demo Data…');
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
      setBannerInfo('All 12 Forge SQL tables and recovery KVS markers cleaned.');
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

  const openCapaCount = snapshot
    ? snapshot.capas.filter((c) => !snapshot.gateByCapaKey[c.jiraIssueKey]?.allowed).length
    : 0;

  return (
    <div className="lv-shell">
      {/* Header Bar */}
      <header className="lv-topbar">
        <div className="lv-brand">
          <div className="lv-brand-title-row">
            <h1 className="lv-brand-title">LabVigil</h1>
            <span className="lv-badge lv-badge-accent">Analytical Quality Console</span>
            <span className="lv-badge">Zero-PHI • Non-Device QMS (§3060)</span>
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
            CLIA 2025 (CMS-3355-F) &amp; ISO 15189:2022 Deterministic Westgard Sigma • EP26 Lot Drift • RCV Lookback • 4-Point Jira CAPA Release Gate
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
              <button
                type="button"
                className="lv-btn lv-btn-sm lv-btn-danger"
                disabled={seedBusy !== null}
                onClick={handleResetDemo}
              >
                Reset Clean
              </button>
            </>
          ) : (
            <button
              type="button"
              className="lv-btn lv-btn-primary"
              disabled={seedBusy !== null || loading}
              onClick={() => handleSeedDemo(false)}
            >
              {seedBusy ?? 'Seed Synthetic Lab Cohort'}
            </button>
          )}
        </div>
      </header>

      {bannerError && (
        <div className="lv-alert lv-alert-danger" style={{ marginBottom: '12px' }}>
          <strong>Attention:</strong> {bannerError}
        </div>
      )}
      {bannerInfo && (
        <div className="lv-alert lv-alert-ok" style={{ marginBottom: '12px' }}>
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
              <h2 className="lv-card-title">Welcome to LabVigil — Empty Quality Workspace</h2>
              <p className="lv-card-subtitle">
                Schema {health?.schemaVersion ?? 'v1'} is ready ({health?.schemaReady ? '12 Forge SQL tables initialized' : 'pending init'}). Load the synthetic zero-PHI clinical benchmark cohort to begin.
              </p>
            </div>
            <StatusBadge status="ACTIVE" label="Schema Ready" />
          </div>

          <div className="lv-alert" style={{ marginBottom: '14px' }}>
            <strong>Included Synthetic Benchmark Dataset (Zero-PHI):</strong>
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
            {seedBusy ?? 'Seed Synthetic Lab Cohort (<10s Async Worker)'}
          </button>
        </div>
      ) : (
        <>
          {/* Main Horizontal 5-Tab Strip */}
          <nav className="lv-tabs" role="tablist" aria-label="LabVigil sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              className={`lv-tab ${activeTab === 'overview' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              <span>Overview &amp; IQC</span>
              <span className="lv-badge lv-mono">{snapshot.assays.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lots'}
              className={`lv-tab ${activeTab === 'lots' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('lots')}
            >
              <span>Lots &amp; EP26</span>
              <span className="lv-badge lv-mono">
                {snapshot.reagentLots.filter((l) => l.status.includes('QUARANTINED')).length} Holds
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'capa'}
              className={`lv-tab ${activeTab === 'capa' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('capa')}
            >
              <span>CAPA Hub</span>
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
              <span>PT / POCT / Comp</span>
              <span className="lv-badge lv-mono">
                {snapshot.staffEvaluations.filter((e) => e.authStatus === 'OVERDUE_HOLD').length} Hold
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audit'}
              className={`lv-tab ${activeTab === 'audit' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('audit')}
            >
              <span>Audit &amp; Evidence</span>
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
