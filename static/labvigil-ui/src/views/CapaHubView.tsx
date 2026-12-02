import { useEffect, useState } from 'react';
import { getTeamOwnership } from '../api';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  FullComplianceSnapshot,
  SpaceOwnershipResult,
} from '../types';
import { CapaPanelView } from './CapaPanelView';

interface CapaHubViewProps {
  snapshot: FullComplianceSnapshot;
  projectKey?: string | null;
  focusedCapaKey?: string | null;
  onSelectCapaKey: (key: string) => void;
  onSnapshotChanged: () => Promise<void>;
}

export function CapaHubView({
  snapshot,
  projectKey,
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

  return (
    <div className="lv-stack">
      {/* Teamwork Graph Ownership Card */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <div className="lv-actions-row">
              <h3 className="lv-card-title">Jira Space &amp; Team Ownership (Teamwork Graph)</h3>
              {ownership && <StatusBadge status={ownership.source} />}
            </div>
            <p className="lv-card-subtitle">
              Queries atlassianTeamsBySpace via Forge Teamwork Graph with automatic Jira REST + JQL fallback
            </p>
          </div>
          <div className="lv-actions-row">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={forceFallback}
                onChange={(e) => setForceFallback(e.target.checked)}
              />
              Simulate Jira REST Fallback
            </label>
            <RovoLaunchButton
              compact
              prompt="Summarize all open LabVigil CAPA records, identify responsible project/team owners, and list any release gate prerequisites blocking Done transitions."
            />
          </div>
        </div>

        {loadingOwnership && !ownership ? (
          <div className="lv-alert">Loading project team ownership…</div>
        ) : ownership ? (
          <div className="lv-field-grid">
            <div className="lv-alert">
              <div className="lv-metric-label">Jira Space Context</div>
              <div className="lv-mono" style={{ marginTop: '4px', fontWeight: 600 }}>
                Project: {ownership.projectKey ?? 'Auto-detect'}
              </div>
              {ownership.spaceAri && (
                <div className="lv-mono" style={{ fontSize: '10.5px', color: 'var(--lv-text-muted)', wordBreak: 'break-all', marginTop: '2px' }}>
                  {ownership.spaceAri}
                </div>
              )}
              {ownership.fallbackReason && (
                <div style={{ fontSize: '11px', color: 'var(--lv-text-secondary)', marginTop: '4px' }}>
                  Note: {ownership.fallbackReason}
                </div>
              )}
            </div>

            <div className="lv-alert">
              <div className="lv-metric-label">Atlassian Teams ({ownership.teams.length})</div>
              {ownership.teams.length === 0 ? (
                <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                  No linked Teamwork Graph teams; using Jira REST project/assignee ownership.
                </div>
              ) : (
                <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                  {ownership.teams.map((t) => (
                    <li key={t.id} style={{ fontSize: '12px' }}>
                      <strong>{t.displayName}</strong>
                      {t.description ? ` — ${t.description}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="lv-alert">
              <div className="lv-metric-label">
                Jira Fallback Owners &amp; Active CAPAs ({ownership.activeCapaIssueKeys.length})
              </div>
              <div style={{ marginTop: '4px', fontSize: '12px' }}>
                {ownership.fallbackOwners.length > 0
                  ? ownership.fallbackOwners
                      .map((o) => `${o.displayName} (${o.role})`)
                      .join(', ')
                  : 'Synthetic QA Lead'}
              </div>
              <div className="lv-mono" style={{ marginTop: '4px', fontSize: '11px', color: 'var(--lv-text-muted)' }}>
                Active Jira CAPAs: {ownership.activeCapaIssueKeys.join(', ') || 'None'}
              </div>
            </div>
          </div>
        ) : (
          <div className="lv-alert">Teamwork Graph context not yet resolved for this project.</div>
        )}
      </div>

      {/* Master CAPA Ledger Table */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h3 className="lv-card-title">CAPA Investigations Ledger ({snapshot.capas.length})</h3>
            <p className="lv-card-subtitle">
              1:1 linked Jira CAPAs gated by deterministic 4-point workflow validator
            </p>
          </div>
        </div>

        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Jira Key</th>
                <th>Assay</th>
                <th>Source</th>
                <th>Gate Status</th>
                <th>Recovery QC</th>
                <th>Specimens</th>
                <th>Retain Until</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.capas.map((c) => {
                const gate = snapshot.gateByCapaKey[c.jiraIssueKey];
                const isSelected = c.jiraIssueKey === selectedKey;
                return (
                  <tr
                    key={c.id}
                    onClick={() => onSelectCapaKey(c.jiraIssueKey)}
                    style={{
                      cursor: 'pointer',
                      backgroundColor: isSelected ? 'var(--lv-accent-soft)' : undefined,
                    }}
                  >
                    <td className="lv-mono" style={{ fontWeight: 700 }}>
                      {c.jiraIssueKey}
                    </td>
                    <td className="lv-mono">
                      {c.assayId ? (assayCodeById.get(c.assayId) ?? c.assayId) : 'LAB_WIDE'}
                    </td>
                    <td>
                      <StatusBadge status={c.sourceType} />
                    </td>
                    <td>
                      <StatusBadge
                        status={gate?.allowed ? 'IN_CONTROL' : 'OUT_OF_CONTROL'}
                        label={gate?.allowed ? 'GATE READY' : 'BLOCKED'}
                      />
                    </td>
                    <td className="lv-mono">
                      {c.repeatQcVerified ? 'Verified' : 'Pending'}
                    </td>
                    <td className="lv-mono">{c.aggregateSpecimenCount}</td>
                    <td className="lv-mono">{c.retentionUntil}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Embedded Full CAPA Panel Inspector */}
      {selectedKey && (
        <CapaPanelView
          issueKey={selectedKey}
          onDataChanged={onSnapshotChanged}
        />
      )}
    </div>
  );
}
