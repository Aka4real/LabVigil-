import { useEffect, useState } from 'react';
import { getTeamOwnership, openJiraIssue } from '../api';
import { ClipboardCheckIcon, ExternalLinkIcon, UsersIcon } from '../components/Icons';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  FullComplianceSnapshot,
  SpaceOwnershipResult,
} from '../types';
import {
  CAPA_SOURCE_LABELS,
  formatShortDate,
} from '../utils/formatters';
import { CapaPanelView } from './CapaPanelView';

interface CapaHubViewProps {
  snapshot: FullComplianceSnapshot;
  projectKey?: string | null;
  siteUrl?: string | null;
  focusedCapaKey?: string | null;
  onSelectCapaKey: (key: string) => void;
  onSnapshotChanged: () => Promise<void>;
}

export function CapaHubView({
  snapshot,
  projectKey,
  siteUrl,
  focusedCapaKey,
  onSelectCapaKey,
  onSnapshotChanged,
}: CapaHubViewProps) {
  const [ownership, setOwnership] = useState<SpaceOwnershipResult | null>(null);
  const [forceFallback, setForceFallback] = useState(false);
  const [loadingOwnership, setLoadingOwnership] = useState(false);

  const selectedKey =
    focusedCapaKey && snapshot.capas.some((c) => c.jiraIssueKey === focusedCapaKey)
      ? focusedCapaKey
      : snapshot.capas[0]?.jiraIssueKey ?? null;

  const assayCodeById = new Map(snapshot.assays.map((a) => [a.id, a.code]));

  const openCapas = snapshot.capas.filter(
    (c) => !snapshot.gateByCapaKey[c.jiraIssueKey]?.allowed,
  );
  const readyCapas = snapshot.capas.length - openCapas.length;
  const totalBracketedSpecimens = snapshot.capas.reduce(
    (acc, c) => acc + (c.aggregateSpecimenCount || 0),
    0,
  );

  const loadOwnership = async (simulateFallback: boolean) => {
    setLoadingOwnership(true);
    try {
      const res = await getTeamOwnership({
        projectKey: projectKey ?? undefined,
        forceFallback: simulateFallback,
      });
      setOwnership(res);
    } catch {
      setOwnership(null);
    } finally {
      setLoadingOwnership(false);
    }
  };

  useEffect(() => {
    void loadOwnership(forceFallback);
  }, [projectKey, forceFallback]);

  const ownerHeadline = loadingOwnership && !ownership
    ? 'Resolving…'
    : ownership?.teams && ownership.teams.length > 0
      ? ownership.teams.map((t) => t.displayName).join(', ')
      : ownership?.fallbackOwners && ownership.fallbackOwners.length > 0
        ? ownership.fallbackOwners.map((o) => o.displayName).join(', ')
        : ownership?.projectKey ?? 'QA Lead';

  return (
    <div className="lv-stack">
      {/* 1. Symmetric 4-Column CAPA Governance KPI Strip */}
      <section className="lv-kpi-grid" aria-label="CAPA investigations summary">
        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Open Release Gates</span>
            <StatusBadge
              status={openCapas.length > 0 ? 'OUT_OF_CONTROL' : 'IN_CONTROL'}
              label={openCapas.length > 0 ? 'Action Needed' : 'All Cleared'}
              compact
            />
          </div>
          <div className="lv-metric-value lv-mono">{openCapas.length}</div>
          <div className="lv-metric-note">
            Jira CAPAs blocked from transitioning to Done
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Gate-Verified CAPAs</span>
            <span className="lv-meta-tag lv-mono">{snapshot.capas.length} Total</span>
          </div>
          <div className="lv-metric-value lv-mono">{readyCapas}</div>
          <div className="lv-metric-note">
            Satisfying all 5 deterministic closure checks
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Bracketed Lookback Scope</span>
            <span className="lv-meta-tag">Zero-PHI</span>
          </div>
          <div className="lv-metric-value lv-mono">{totalBracketedSpecimens}</div>
          <div className="lv-metric-note">
            Opaque specimens evaluated for patient RCV impact
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Space &amp; Team Owner</span>
            {ownership && <StatusBadge status={ownership.source} compact />}
          </div>
          <div className="lv-metric-value" style={{ fontSize: '16.5px' }}>
            {ownerHeadline}
          </div>
          <div className="lv-metric-note">
            Project {ownership?.projectKey ?? projectKey ?? 'Auto-detected'}
            {(ownership?.spaceWorkItems?.length ?? 0) > 0
              ? ` • ${ownership!.spaceWorkItems!.length} TWG work items`
              : ''}
          </div>
        </div>
      </section>

      {/* 2. Master CAPA Queue & Streamlined Teamwork Graph Governance Bar */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <div className="lv-card-title-group">
              <ClipboardCheckIcon size={17} />
              <h3 className="lv-card-title">
                CAPA Investigations Queue ({snapshot.capas.length})
              </h3>
            </div>
            <p className="lv-card-subtitle">
              Select a linked Jira investigation below to complete root cause analysis, patient RCV lookback, and supervisor release sign-off
            </p>
          </div>

          <div className="lv-actions-row">
            <label
              className={`lv-check-card ${forceFallback ? 'is-checked' : ''}`}
              style={{ padding: '5px 10px', alignItems: 'center' }}
            >
              <input
                type="checkbox"
                checked={forceFallback}
                onChange={(e) => setForceFallback(e.target.checked)}
              />
              <span className="lv-check-title" style={{ fontSize: '12px' }}>
                Test Jira REST Fallback
              </span>
            </label>

            <RovoLaunchButton
              compact
              label="Triage Open CAPAs"
              prompt="Summarize all open LabVigil CAPA records, identify responsible project/team owners, and list any release gate prerequisites blocking Done transitions."
            />
          </div>
        </div>

        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Jira Ticket</th>
                <th>Assay / Scope</th>
                <th>Nonconformity Trigger</th>
                <th>Release Gate Progress</th>
                <th>Recovery QC</th>
                <th>Lookback Scope</th>
                <th>Statutory Retention</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.capas.map((c) => {
                const gate = snapshot.gateByCapaKey[c.jiraIssueKey];
                const passedCount = gate
                  ? gate.checklist.filter((item) => item.passed).length
                  : 0;
                const totalChecks = gate ? gate.checklist.length : 5;
                const isSelected = c.jiraIssueKey === selectedKey;

                return (
                  <tr
                    key={c.id}
                    className={isSelected ? 'is-selected' : ''}
                    onClick={() => onSelectCapaKey(c.jiraIssueKey)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="lv-mono" style={{ fontWeight: 750 }}>
                      <div className="lv-actions-row" style={{ gap: '8px', flexWrap: 'nowrap' }}>
                        <span>{c.jiraIssueKey}</span>
                        <button
                          type="button"
                          className="lv-btn lv-btn-sm"
                          style={{ padding: '2px 7px', minHeight: '24px', fontSize: '11px' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void openJiraIssue(c.jiraIssueKey, siteUrl);
                          }}
                          title={`Open ${c.jiraIssueKey} in Jira`}
                        >
                          <ExternalLinkIcon size={12} />
                          <span>Open</span>
                        </button>
                      </div>
                    </td>
                    <td className="lv-mono" style={{ fontWeight: 650 }}>
                      {c.assayId
                        ? assayCodeById.get(c.assayId) ?? c.assayId
                        : 'Lab-Wide'}
                    </td>
                    <td>
                      <StatusBadge
                        status={c.sourceType}
                        label={CAPA_SOURCE_LABELS[c.sourceType] ?? c.sourceType}
                        compact
                      />
                    </td>
                    <td>
                      <div className="lv-actions-row" style={{ gap: '8px' }}>
                        <StatusBadge
                          status={gate?.allowed ? 'IN_CONTROL' : 'OUT_OF_CONTROL'}
                          label={gate?.allowed ? 'Ready for Done' : 'Gate Blocked'}
                          compact
                        />
                        <span className="lv-mono" style={{ fontSize: '11.5px', color: 'var(--lv-text-secondary)' }}>
                          {passedCount}/{totalChecks}
                        </span>
                      </div>
                    </td>
                    <td>
                      <StatusBadge
                        status={c.repeatQcVerified ? 'PASS' : 'PENDING_VERIFICATION'}
                        label={c.repeatQcVerified ? 'Verified' : 'Pending'}
                        compact
                      />
                    </td>
                    <td className="lv-mono">{c.aggregateSpecimenCount} specimens</td>
                    <td style={{ fontSize: '12px', color: 'var(--lv-text-secondary)', whiteSpace: 'nowrap' }}>
                      {formatShortDate(c.retentionUntil)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Compact Teamwork Graph Ownership Context Footer */}
        {ownership && (
          <div
            className="lv-well"
            style={{
              marginTop: '12px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '12px',
            }}
          >
            <div className="lv-actions-row" style={{ gap: '8px' }}>
              <UsersIcon size={14} />
              <strong>Ownership Resolution:</strong>
              <span>
                {ownership.teams.length > 0
                  ? `Atlassian Teams: ${ownership.teams.map((t) => t.displayName).join(', ')}`
                  : ownership.fallbackOwners.length > 0
                    ? `Jira Fallback Owners: ${ownership.fallbackOwners
                        .map((o) => `${o.displayName} (${o.role === 'PROJECT_LEAD' ? 'Project Lead' : 'Assignee'})`)
                        .join(', ')}`
                    : 'Assigned to Laboratory QA Lead'}
              </span>
              {(ownership.spaceWorkItems?.length ?? 0) > 0 && (
                <span className="lv-meta-tag lv-mono">
                  {ownership.spaceWorkItems!.length} TWG Space Items
                </span>
              )}
            </div>
            {ownership.fallbackReason && (
              <span style={{ color: 'var(--lv-text-muted)', fontSize: '11.5px' }}>
                {ownership.fallbackReason}
              </span>
            )}
          </div>
        )}
      </div>

      {/* 3. Active CAPA Investigation & Release Gate Workbench */}
      {selectedKey && (
        <CapaPanelView
          issueKey={selectedKey}
          siteUrl={siteUrl}
          onDataChanged={onSnapshotChanged}
        />
      )}
    </div>
  );
}
