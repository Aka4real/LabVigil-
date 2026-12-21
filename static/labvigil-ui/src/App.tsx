import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  SlidersIcon,
  TrashIcon,
} from './components/Icons';
import { NotificationCenter } from './components/NotificationCenter';
import { RovoLaunchButton } from './components/RovoLaunchButton';
import { StatusBadge } from './components/StatusBadge';
import { qmsApi, type PresetRole } from './qmsApi';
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
import { CalibrationsView } from './views/CalibrationsView';
import { CapaHubView } from './views/CapaHubView';
import { CapaPanelView } from './views/CapaPanelView';
import { DirectorDashboardView } from './views/DirectorDashboardView';
import { OnboardingWizardView } from './views/OnboardingWizardView';
import { OverviewIqcView } from './views/OverviewIqcView';
import { PeopleSettingsView } from './views/PeopleSettingsView';
import { PlatformConsoleView } from './views/PlatformConsoleView';
import { ReagentLotsEp26View } from './views/ReagentLotsEp26View';
import { SetupCatalogView } from './views/SetupCatalogView';
import { StockRequisitionsView } from './views/StockRequisitionsView';
import { TicketsWorkbenchView } from './views/TicketsWorkbenchView';
import { TodayBenchView } from './views/TodayBenchView';
import { WeeklyReviewsView } from './views/WeeklyReviewsView';

type ThemeMode = 'light' | 'dark';
type NavGroup = 'Bench' | 'Governance' | 'Admin';

interface NavItemDef {
  id: MainTabKey;
  label: string;
  shortLabel: string;
  group: NavGroup;
  visible: boolean;
  badge?: string;
  badgeTone?: 'danger' | 'warn' | 'ok';
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem('lv-theme');
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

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

  const [activeLabId, setActiveLabId] = useState<string>('default-lab');
  const [labRole, setLabRole] = useState<PresetRole>('director');
  const [isPlatformAdmin, setIsPlatformAdmin] = useState<boolean>(true);
  const [capabilities, setCapabilities] = useState<string[]>([]);

  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [activeTab, setActiveTab] = useState<MainTabKey>('overview');
  const [chartsSubTab, setChartsSubTab] = useState<'iqc' | 'ep26'>('iqc');
  const [ticketsSubTab, setTicketsSubTab] = useState<'tickets' | 'capa'>('tickets');
  const [setupSubTab, setSetupSubTab] = useState<'catalog' | 'wizard'>('catalog');
  const [readinessSection, setReadinessSection] = useState<ReadinessSectionKey>('PT');
  const [selectedAssayCode, setSelectedAssayCode] = useState<string>('HBA1C');
  const [focusedCapaKey, setFocusedCapaKey] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [seedBusy, setSeedBusy] = useState<string | null>(null);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('lv-theme', theme);
    } catch {
      // ignore storage errors in restricted iframes
    }
  }, [theme]);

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
        setMobileMoreOpen(false);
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

  const loadLabContext = useCallback(async () => {
    try {
      const labCtx = await qmsApi.getCurrentLabContext();
      setActiveLabId(labCtx.activeLabId || 'default-lab');
      setLabRole(labCtx.role);
      setIsPlatformAdmin(Boolean(labCtx.isPlatformAdmin));
      setCapabilities(Array.isArray(labCtx.capabilities) ? labCtx.capabilities : []);
    } catch {
      // Standalone fallback preserves full console access when tenant tables are empty
    }
  }, []);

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
      await loadLabContext();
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
  }, [loadLabContext]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const handleSeedDemo = async (force = false, cohort: 'COHORT_A' | 'COHORT_B' = 'COHORT_A') => {
    setConfirmReset(false);
    setWorkspaceMenuOpen(false);
    setSeedBusy(force ? `Loading ${cohort === 'COHORT_B' ? 'Cohort B' : 'Cohort A'}…` : 'Loading Cohort…');
    setBannerError(null);
    setBannerInfo(null);
    try {
      const prevAt = seedStatus?.seededAt ?? null;
      await triggerSeedDemo({
        force,
        cohort,
        projectKey: context.projectKey ?? undefined,
        createJiraIssue: cohort === 'COHORT_A',
      });
      const poll = await waitForSeedOrReset({
        targetSeeded: true,
        previousSeededAt: force ? prevAt : undefined,
        timeoutMs: 18_000,
        intervalMs: 700,
      });
      await Promise.all([loadSnapshotOnly(), loadLabContext()]);
      if (cohort === 'COHORT_B') {
        setActiveTab('today');
      }
      if (poll.completed && poll.seedStatus) {
        setBannerInfo(
          `${cohort === 'COHORT_B' ? 'Cohort B (Selectra ProM + AutoBio 60-day)' : 'Cohort A (Codegeist accreditation)'} loaded in ${poll.seedStatus.durationMs}ms • Audit ledger verified.`,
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
      setBannerInfo('Workspace data cleared across Forge SQL tables.');
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    } finally {
      setSeedBusy(null);
    }
  };

  const selectTab = (tab: MainTabKey) => {
    setMobileMoreOpen(false);
    if (tab === 'lots') {
      setChartsSubTab('ep26');
      setActiveTab('overview');
      return;
    }
    if (tab === 'capa') {
      setTicketsSubTab('capa');
      setActiveTab('tickets');
      return;
    }
    setActiveTab(tab);
  };

  const navigateToCapa = (issueKey: string) => {
    setFocusedCapaKey(issueKey);
    setTicketsSubTab('capa');
    setActiveTab('tickets');
  };

  const navigateToReadiness = (section: ReadinessSectionKey) => {
    setReadinessSection(section);
    setActiveTab('readiness');
  };

  const hasCap = useCallback(
    (cap: string) => capabilities.length === 0 || capabilities.includes(cap),
    [capabilities],
  );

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

  const canDirector =
    isPlatformAdmin ||
    labRole === 'director' ||
    labRole === 'deputy_director' ||
    labRole === 'quality_manager' ||
    (hasCap('weekly_review.sign') && hasCap('audit.read'));
  const canPeople = isPlatformAdmin || hasCap('users.manage') || hasCap('settings.manage');

  const navItems: NavItemDef[] = useMemo(
    () => [
      { id: 'today', label: 'Today (Bench QC)', shortLabel: 'Today', group: 'Bench', visible: true },
      {
        id: 'overview',
        label: 'Charts & Analytics',
        shortLabel: 'Charts',
        group: 'Bench',
        visible: true,
        badge: lockedAssays.length > 0 ? `${lockedAssays.length} Hold` : snapshot ? String(snapshot.assays.length) : undefined,
        badgeTone: lockedAssays.length > 0 ? 'danger' : undefined,
      },
      {
        id: 'stock',
        label: 'Stock & Requisitions',
        shortLabel: 'Stock',
        group: 'Bench',
        visible: true,
        badge: quarantinedLots.length > 0 ? `${quarantinedLots.length} Hold` : undefined,
        badgeTone: quarantinedLots.length > 0 ? 'warn' : undefined,
      },
      { id: 'calibrations', label: 'Calibrations', shortLabel: 'Cal', group: 'Bench', visible: true },
      {
        id: 'tickets',
        label: 'Investigations & CAPA',
        shortLabel: 'Tickets',
        group: 'Governance',
        visible: true,
        badge: openCapas.length > 0 ? `${openCapas.length} Open` : undefined,
        badgeTone: openCapas.length > 0 ? 'danger' : undefined,
      },
      { id: 'reviews', label: 'Weekly Reviews', shortLabel: 'Reviews', group: 'Governance', visible: true },
      { id: 'director', label: 'Director Dashboard', shortLabel: 'KPIs', group: 'Governance', visible: canDirector },
      {
        id: 'readiness',
        label: 'Lab Readiness',
        shortLabel: 'Ready',
        group: 'Governance',
        visible: true,
        badge: readinessAlerts > 0 ? `${readinessAlerts}` : undefined,
        badgeTone: readinessAlerts > 0 ? 'warn' : undefined,
      },
      { id: 'setup', label: 'Setup & Catalog', shortLabel: 'Setup', group: 'Admin', visible: true },
      { id: 'people', label: 'People & Settings', shortLabel: 'People', group: 'Admin', visible: canPeople },
      {
        id: 'audit',
        label: 'Audit & Reports',
        shortLabel: 'Audit',
        group: 'Admin',
        visible: true,
        badge: snapshot ? (snapshot.auditVerification.intact ? 'Intact' : 'Alert') : undefined,
        badgeTone: snapshot ? (snapshot.auditVerification.intact ? 'ok' : 'danger') : undefined,
      },
      { id: 'platform', label: 'Platform Console', shortLabel: 'Platform', group: 'Admin', visible: isPlatformAdmin },
    ],
    [lockedAssays.length, snapshot, quarantinedLots.length, openCapas.length, canDirector, readinessAlerts, canPeople, isPlatformAdmin],
  );

  // Preserve standalone Jira CAPA issue panel mode 100% intact
  if (context.moduleKey === 'labvigil-capa-panel') {
    return (
      <CapaPanelView
        issueKey={context.issueKey}
        siteUrl={context.siteUrl}
        compactPanel
      />
    );
  }

  const ownerSummary =
    ownership?.source === 'TEAMWORK_GRAPH' && ownership.teams.length > 0
      ? ownership.teams.map((t) => t.displayName).join(', ')
      : ownership?.fallbackOwners[0]?.displayName ??
        ownership?.projectKey ??
        context.projectKey ??
        'Jira Project';

  const renderIconForTab = (id: MainTabKey) => {
    switch (id) {
      case 'today':
      case 'overview':
        return <ActivityIcon size={15} />;
      case 'stock':
      case 'lots':
        return <FlaskIcon size={15} />;
      case 'calibrations':
      case 'setup':
        return <SlidersIcon size={15} />;
      case 'tickets':
      case 'capa':
        return <ClipboardCheckIcon size={15} />;
      case 'reviews':
      case 'director':
      case 'readiness':
        return <ShieldCheckIcon size={15} />;
      case 'audit':
        return <FileLockIcon size={15} />;
      default:
        return <DatabaseIcon size={15} />;
    }
  };

  const renderCohortLoaderCard = (heading: string) => (
    <div className="lv-onboarding-card">
      <div className="lv-card-header" style={{ marginBottom: '10px', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <span className="lv-section-eyebrow">Clinical Quality Command</span>
          <h2 className="lv-card-title" style={{ fontSize: '21px', marginTop: '4px' }}>
            {heading}
          </h2>
          <p className="lv-card-subtitle" style={{ fontSize: '13.5px', maxWidth: '640px' }}>
            Choose a deterministic practice cohort (zero patient data) to explore live Westgard QC, root-cause investigation, reagent lot drift, and closed-loop CAPA release gates.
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
            Cohort A — Codegeist Accreditation
          </div>
          <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
            8 central/POCT assays, HbA1c Run #9 ready for live Run #10 2-2s rejection, 4-lot EP26 +5.86% drift, RCV lookback, and CLIA 2025 PT streaks.
          </div>
          <button
            type="button"
            className="lv-btn lv-btn-primary lv-touch-target"
            style={{ marginTop: 10 }}
            disabled={seedBusy !== null}
            onClick={() => void handleSeedDemo(false, 'COHORT_A')}
          >
            <DatabaseIcon size={14} />
            <span>{seedBusy ?? 'Load Cohort A'}</span>
          </button>
        </div>
        <div className="lv-well">
          <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '3px' }}>
            Cohort B — Selectra ProM + AutoBio 60-Day
          </div>
          <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
            Demo Diagnostics Lab with all 8 staff roles, 60-day QC history containing 3 planted diagnostic stories (Reagent shift, L2 control vial expiry, failed CHOL calibration), 8% low-stock lot, and weekly reviews.
          </div>
          <button
            type="button"
            className="lv-btn lv-touch-target"
            style={{ marginTop: 10 }}
            disabled={seedBusy !== null}
            onClick={() => void handleSeedDemo(true, 'COHORT_B')}
          >
            <DatabaseIcon size={14} />
            <span>{seedBusy ?? 'Load Cohort B (60-Day)'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  const visibleNavItems = navItems.filter((n) => n.visible);
  const mobilePrimaryIds: MainTabKey[] = ['today', 'overview', 'stock', 'tickets'];
  const mobilePrimary = mobilePrimaryIds
    .map((id) => visibleNavItems.find((n) => n.id === id))
    .filter((x): x is NavItemDef => Boolean(x));

  const effectiveTab: MainTabKey =
    activeTab === 'lots' ? 'overview' : activeTab === 'capa' ? 'tickets' : activeTab;

  return (
    <div className="lv-app">
      <header className="lv-header-surface">
        <div className="lv-header-inner" style={{ paddingBottom: 12 }}>
          <div className="lv-topbar" style={{ paddingBottom: 0 }}>
            <div className="lv-brand">
              <span className="lv-brand-mark">
                <LabVigilMarkIcon size={32} />
              </span>
              <div className="lv-brand-copy">
                <div className="lv-brand-title-row">
                  <h1 className="lv-brand-title">LabVigil</h1>
                  <span className="lv-meta-tag">CLIA 2025 · ISO 15189</span>
                  <span className="lv-meta-tag">Zero-PHI</span>
                  <span className="lv-meta-tag">{labRole.replace(/_/g, ' ')}</span>
                  {ownership && (
                    <span className="lv-meta-tag" title="Responsible Jira / Teamwork Graph Owner">
                      {ownerSummary}
                    </span>
                  )}
                </div>
                <p className="lv-brand-sub">
                  Designed to support ISO 15189-style record keeping and review — zero external egress, zero patient data.
                </p>
              </div>
            </div>

            <div className="lv-header-controls">
              <button
                type="button"
                className="lv-btn lv-touch-target"
                aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
                onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              >
                {theme === 'light' ? 'Dark' : 'Light'}
              </button>

              <NotificationCenter labId={activeLabId} />

              <RovoLaunchButton
                label="Ask QA Director"
                prompt={`Provide a pre-inspection summary for LabVigil across ${selectedAssayCode}, EP26 cumulative lot drift, open Jira CAPAs, CLIA 2025 PT/competency holds, and SHA-256 audit ledger verification.`}
              />

              <div className="lv-menu-wrap" ref={menuRef}>
                <button
                  type="button"
                  id="lv-workspace-data-menu-btn"
                  className="lv-btn lv-touch-target"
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
                        <strong>Active Cohort:</strong>{' '}
                        <span className="lv-mono">{seedStatus?.cohort ?? (snapshot ? 'COHORT_A' : 'None')}</span>
                      </div>
                      <div>
                        <strong>Active Lab:</strong>{' '}
                        <span className="lv-mono">{activeLabId}</span>
                      </div>
                      {seedStatus?.seededAt && (
                        <div>
                          <strong>Loaded:</strong> {formatTimestamp(seedStatus.seededAt)}
                        </div>
                      )}
                      {snapshot && (
                        <div>
                          <strong>Audit Chain:</strong>{' '}
                          <span className="lv-mono">{snapshot.auditVerification.verifiedCount} entries intact</span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="lv-btn lv-btn-block lv-touch-target"
                      disabled={seedBusy !== null}
                      onClick={() => void handleSeedDemo(true, 'COHORT_A')}
                    >
                      <RefreshIcon size={14} />
                      <span>Load Cohort A (Codegeist)</span>
                    </button>

                    <button
                      type="button"
                      className="lv-btn lv-btn-block lv-touch-target"
                      disabled={seedBusy !== null}
                      onClick={() => void handleSeedDemo(true, 'COHORT_B')}
                    >
                      <RefreshIcon size={14} />
                      <span>Load Cohort B (Selectra/AutoBio 60d)</span>
                    </button>

                    {!confirmReset ? (
                      <button
                        type="button"
                        className="lv-btn lv-btn-danger lv-btn-block lv-touch-target"
                        disabled={seedBusy !== null}
                        onClick={() => setConfirmReset(true)}
                      >
                        <TrashIcon size={14} />
                        <span>Clear All Workspace Data…</span>
                      </button>
                    ) : (
                      <div className="lv-alert lv-alert-danger" style={{ padding: '10px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 650, marginBottom: '8px' }}>
                          Clear all Forge SQL tables?
                        </div>
                        <div className="lv-actions-row">
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm lv-btn-danger"
                            disabled={seedBusy !== null}
                            onClick={() => void handleResetDemo()}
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
            </div>
          </div>
        </div>
      </header>

      <div className="lv-qms-layout">
        <aside className="lv-sidebar" aria-label="Primary navigation">
          {(['Bench', 'Governance', 'Admin'] as NavGroup[]).map((group) => {
            const groupItems = visibleNavItems.filter((n) => n.group === group);
            if (groupItems.length === 0) return null;
            return (
              <div key={group} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div className="lv-sidebar-group-label">{group}</div>
                {groupItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    id={`lv-nav-${item.id}`}
                    aria-current={effectiveTab === item.id ? 'page' : undefined}
                    className={`lv-sidebar-item ${effectiveTab === item.id ? 'is-active' : ''}`}
                    onClick={() => selectTab(item.id)}
                  >
                    {renderIconForTab(item.id)}
                    <span style={{ flex: 1 }}>{item.label}</span>
                    {item.badge && (
                      <span
                        className={`lv-tab-count ${item.badgeTone ? `is-${item.badgeTone}` : ''}`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </aside>

        <main className="lv-shell lv-shell-with-bottom-bar" style={{ maxWidth: '100%', width: '100%' }}>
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

          {snapshot && (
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
                        setChartsSubTab('iqc');
                        setActiveTab('overview');
                      }}
                    >
                      <span>{lockedAssays.length} Assay{lockedAssays.length === 1 ? '' : 's'} on Hold</span>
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
                      <span>{openCapas.length} Open CAPA{openCapas.length === 1 ? '' : 's'}</span>
                      <span className="lv-mono">({openCapas[0].jiraIssueKey})</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}
                  {quarantinedLots.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-warn"
                      onClick={() => selectTab('lots')}
                    >
                      <span>{quarantinedLots.length} Quarantined Lot{quarantinedLots.length === 1 ? '' : 's'}</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}
                  {overdueComps.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-warn"
                      onClick={() => navigateToReadiness('COMP')}
                    >
                      <span>{overdueComps.length} Competency Hold{overdueComps.length === 1 ? '' : 's'}</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}
                  {activeExcursions.length > 0 && (
                    <button
                      type="button"
                      className="lv-triage-pill is-warn"
                      onClick={() => navigateToReadiness('COLD')}
                    >
                      <span>{activeExcursions.length} Cold-Chain Alert{activeExcursions.length === 1 ? '' : 's'}</span>
                      <ChevronRightIcon size={13} />
                    </button>
                  )}
                </div>
              )}
            </section>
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
          ) : (
            <>
              {effectiveTab === 'today' && (
                <TodayBenchView
                  labId={activeLabId}
                  onOpenCharts={() => selectTab('overview')}
                  onOpenTickets={() => selectTab('tickets')}
                />
              )}

              {effectiveTab === 'overview' && (
                snapshot ? (
                  <div className="lv-stack">
                    <div className="lv-subtabs" role="tablist" aria-label="Charts and Analytics views">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={chartsSubTab === 'iqc'}
                        className={`lv-subtab lv-touch-target ${chartsSubTab === 'iqc' ? 'is-active' : ''}`}
                        onClick={() => setChartsSubTab('iqc')}
                      >
                        IQC, Youden, Sigma &amp; Historical Comparison
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={chartsSubTab === 'ep26'}
                        className={`lv-subtab lv-touch-target ${chartsSubTab === 'ep26' ? 'is-active' : ''}`}
                        onClick={() => setChartsSubTab('ep26')}
                      >
                        Reagent Lots &amp; EP26 Drift
                      </button>
                    </div>
                    {chartsSubTab === 'iqc' ? (
                      <OverviewIqcView
                        snapshot={snapshot}
                        selectedAssayCode={selectedAssayCode}
                        onSelectAssayCode={setSelectedAssayCode}
                        onSnapshotChanged={loadSnapshotOnly}
                        onNavigateToCapa={navigateToCapa}
                      />
                    ) : (
                      <ReagentLotsEp26View
                        snapshot={snapshot}
                        selectedAssayCode={selectedAssayCode}
                        onSelectAssayCode={setSelectedAssayCode}
                        onSnapshotChanged={loadSnapshotOnly}
                        onNavigateToCapa={navigateToCapa}
                      />
                    )}
                  </div>
                ) : renderCohortLoaderCard('Load a practice cohort to view IQC & EP26 charts')
              )}

              {effectiveTab === 'stock' && (
                <StockRequisitionsView labId={activeLabId} />
              )}

              {effectiveTab === 'calibrations' && (
                <CalibrationsView labId={activeLabId} />
              )}

              {effectiveTab === 'tickets' && (
                <div className="lv-stack">
                  <div className="lv-subtabs" role="tablist" aria-label="Tickets and CAPA views">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ticketsSubTab === 'tickets'}
                      className={`lv-subtab lv-touch-target ${ticketsSubTab === 'tickets' ? 'is-active' : ''}`}
                      onClick={() => setTicketsSubTab('tickets')}
                    >
                      Unified Tickets Workbench
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ticketsSubTab === 'capa'}
                      className={`lv-subtab lv-touch-target ${ticketsSubTab === 'capa' ? 'is-active' : ''}`}
                      onClick={() => setTicketsSubTab('capa')}
                    >
                      Jira CAPA &amp; 5-Point Gate
                    </button>
                  </div>
                  {ticketsSubTab === 'tickets' ? (
                    <TicketsWorkbenchView labId={activeLabId} />
                  ) : snapshot ? (
                    <CapaHubView
                      snapshot={snapshot}
                      projectKey={context.projectKey}
                      siteUrl={context.siteUrl}
                      focusedCapaKey={focusedCapaKey}
                      onSelectCapaKey={setFocusedCapaKey}
                      onSnapshotChanged={loadSnapshotOnly}
                    />
                  ) : (
                    renderCohortLoaderCard('Load Cohort A to view Jira CAPA Release Gate dossier')
                  )}
                </div>
              )}

              {effectiveTab === 'reviews' && (
                <WeeklyReviewsView labId={activeLabId} />
              )}

              {effectiveTab === 'director' && (
                <DirectorDashboardView labId={activeLabId} />
              )}

              {effectiveTab === 'readiness' && (
                snapshot ? (
                  <AccreditationReadinessView
                    snapshot={snapshot}
                    activeSection={readinessSection}
                    onSelectSection={setReadinessSection}
                    onSnapshotChanged={loadSnapshotOnly}
                    onNavigateToCapa={navigateToCapa}
                  />
                ) : renderCohortLoaderCard('Load Cohort A to explore CLIA 2025 PT, POCT & Competency')
              )}

              {effectiveTab === 'setup' && (
                <div className="lv-stack">
                  <div className="lv-subtabs" role="tablist" aria-label="Setup and Catalog views">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={setupSubTab === 'catalog'}
                      className={`lv-subtab lv-touch-target ${setupSubTab === 'catalog' ? 'is-active' : ''}`}
                      onClick={() => setSetupSubTab('catalog')}
                    >
                      Equipment, Panels &amp; CSV Import
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={setupSubTab === 'wizard'}
                      className={`lv-subtab lv-touch-target ${setupSubTab === 'wizard' ? 'is-active' : ''}`}
                      onClick={() => setSetupSubTab('wizard')}
                    >
                      10-Step Onboarding Wizard
                    </button>
                  </div>
                  {setupSubTab === 'catalog' ? (
                    <SetupCatalogView labId={activeLabId} />
                  ) : (
                    <OnboardingWizardView
                      labId={activeLabId}
                      onNavigate={(tab) => {
                        if (tab === 'people') selectTab('people');
                        else if (tab === 'stock') selectTab('stock');
                        else if (tab === 'setup') setSetupSubTab('catalog');
                      }}
                    />
                  )}
                </div>
              )}

              {effectiveTab === 'people' && (
                <PeopleSettingsView labId={activeLabId} />
              )}

              {effectiveTab === 'audit' && (
                snapshot ? (
                  <AuditEvidenceView
                    snapshot={snapshot}
                    labId={activeLabId}
                    onSnapshotChanged={loadSnapshotOnly}
                  />
                ) : renderCohortLoaderCard('Load a cohort to inspect SHA-256 Audit Ledger & 12 Reports')
              )}

              {effectiveTab === 'platform' && <PlatformConsoleView />}
            </>
          )}

          <footer className="lv-app-footer lv-no-print">
            <span>Designed to support ISO 15189-style record keeping and review.</span>
            <span>Runs on Atlassian · Zero external egress · Zero patient PHI</span>
          </footer>
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav className="lv-bottom-bar lv-no-print" aria-label="Mobile quick navigation">
        {mobilePrimary.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`lv-bottom-tab ${effectiveTab === item.id ? 'is-active' : ''}`}
            onClick={() => selectTab(item.id)}
          >
            {renderIconForTab(item.id)}
            <span>{item.shortLabel}</span>
          </button>
        ))}
        <button
          type="button"
          className={`lv-bottom-tab ${mobileMoreOpen ? 'is-active' : ''}`}
          aria-expanded={mobileMoreOpen}
          onClick={() => setMobileMoreOpen((v) => !v)}
        >
          <DatabaseIcon size={15} />
          <span>More</span>
        </button>
      </nav>

      {mobileMoreOpen && (
        <div className="lv-mobile-more-sheet lv-no-print" role="dialog" aria-label="More LabVigil modules">
          {visibleNavItems
            .filter((n) => !mobilePrimaryIds.includes(n.id))
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className={`lv-btn lv-touch-target ${effectiveTab === item.id ? 'lv-btn-primary' : ''}`}
                onClick={() => selectTab(item.id)}
              >
                {item.shortLabel}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

export default App;
