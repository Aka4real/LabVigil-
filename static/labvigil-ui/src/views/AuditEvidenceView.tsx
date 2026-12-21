import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  getEvidencePack,
  publishCapaToConfluence,
  verifyAuditChainNow,
} from '../api';
import { triggerBrowserDownload } from '../browserActions';
import {
  CheckCircleIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileLockIcon,
  SearchIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from '../components/Icons';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  AuditChainVerificationResult,
  CapaEvidencePack,
  FullComplianceSnapshot,
  PublishCapaToConfluenceResponse,
} from '../types';
import {
  CAPA_SOURCE_LABELS,
  formatAuditEventType,
  formatShortDate,
  formatTimestamp,
  type SemanticTone,
} from '../utils/formatters';

import { qmsApi } from '../qmsApi';
import {
  buildInspectionPackZipBlob,
  formatReportAsCsv,
  formatReportAsJson,
  REPORT_CATALOG,
  type ReportDatasetPayload,
  type ReportTypeId,
} from '../utils/reportExporter';

interface AuditEvidenceViewProps {
  snapshot: FullComplianceSnapshot;
  onSnapshotChanged: () => Promise<void>;
  labId?: string;
}

type AuditCategoryFilter = 'ALL' | 'QC' | 'LOT' | 'CAPA' | 'READINESS' | 'SYSTEM';

const CATEGORY_TONE: Record<'QC' | 'LOT' | 'CAPA' | 'READINESS' | 'SYSTEM', SemanticTone> = {
  QC: 'accent',
  LOT: 'warn',
  CAPA: 'danger',
  READINESS: 'info',
  SYSTEM: 'neutral',
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

function summarizePayload(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return rawJson.slice(0, 64);
    }
    const entries = Object.entries(parsed)
      .filter(([, value]) => {
        const t = typeof value;
        return t === 'string' || t === 'number' || t === 'boolean';
      })
      .slice(0, 3)
      .map(([key, value]) => {
        const str = String(value);
        return `${key}: ${str.length > 22 ? `${str.slice(0, 20)}…` : str}`;
      });
    return entries.length > 0 ? entries.join(' · ') : 'Structured JSON payload';
  } catch {
    return rawJson.slice(0, 64);
  }
}

function prettyJson(rawJson: string): string {
  try {
    return JSON.stringify(JSON.parse(rawJson), null, 2);
  } catch {
    return rawJson;
  }
}

function truncateHash(hash: string | null | undefined, start = 10, end = 6): string {
  if (!hash) return '—';
  if (hash.length <= start + end + 3) return hash;
  return `${hash.slice(0, start)}…${hash.slice(-end)}`;
}

export function AuditEvidenceView({
  snapshot,
  onSnapshotChanged,
  labId = 'default-lab',
}: AuditEvidenceViewProps) {
  const [selectedReportType, setSelectedReportType] = useState<ReportTypeId>('daily_qc');
  const [reportMsg, setReportMsg] = useState<string | null>(null);
  const [verification, setVerification] = useState<AuditChainVerificationResult>(
    snapshot.auditVerification,
  );
  const [selectedCapaKey, setSelectedCapaKey] = useState<string>(
    snapshot.capas[0]?.jiraIssueKey ?? '',
  );
  const [pack, setPack] = useState<CapaEvidencePack | null>(null);
  const [previewMode, setPreviewMode] = useState<'MARKDOWN' | 'XHTML' | 'JSON'>('MARKDOWN');
  const [publishRes, setPublishRes] = useState<PublishCapaToConfluenceResponse | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<AuditCategoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSeqNo, setExpandedSeqNo] = useState<number | null>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setVerification(snapshot.auditVerification);
  }, [snapshot.auditVerification]);

  useEffect(() => {
    if (!selectedCapaKey && snapshot.capas.length > 0) {
      setSelectedCapaKey(snapshot.capas[0].jiraIssueKey);
    }
  }, [snapshot.capas, selectedCapaKey]);

  const entityLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const assay of snapshot.assays) {
      map.set(assay.id, assay.code);
    }
    for (const lot of snapshot.reagentLots) {
      map.set(lot.id, lot.lotNumber);
    }
    for (const capa of snapshot.capas) {
      map.set(capa.id, capa.jiraIssueKey);
    }
    return map;
  }, [snapshot.assays, snapshot.reagentLots, snapshot.capas]);

  const formatEntityRef = (ref: string): string => {
    const resolved = entityLabelMap.get(ref);
    if (resolved) return resolved;
    if (UUID_PATTERN.test(ref)) return `${ref.slice(0, 8)}…`;
    return ref;
  };

  const sortedLedger = useMemo(
    () => snapshot.auditLedger.slice().sort((a, b) => b.seqNo - a.seqNo),
    [snapshot.auditLedger],
  );

  const filteredLedger = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedLedger.filter((row) => {
      const meta = formatAuditEventType(row.eventType);
      if (categoryFilter !== 'ALL' && meta.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const friendlyEntity = formatEntityRef(row.entityRef).toLowerCase();
      return (
        meta.label.toLowerCase().includes(q) ||
        row.eventType.toLowerCase().includes(q) ||
        row.entityRef.toLowerCase().includes(q) ||
        friendlyEntity.includes(q) ||
        row.actorAccountId.toLowerCase().includes(q) ||
        row.payloadJson.toLowerCase().includes(q)
      );
    });
  }, [sortedLedger, categoryFilter, searchQuery, entityLabelMap]);

  const categoryCounts = useMemo(() => {
    const counts: Record<AuditCategoryFilter, number> = {
      ALL: sortedLedger.length,
      QC: 0,
      LOT: 0,
      CAPA: 0,
      READINESS: 0,
      SYSTEM: 0,
    };
    for (const row of sortedLedger) {
      counts[formatAuditEventType(row.eventType).category] += 1;
    }
    return counts;
  }, [sortedLedger]);

  const handleVerifyChain = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await verifyAuditChainNow();
      setVerification(res.verification);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyDigest = async () => {
    if (!verification.latestHash) return;
    try {
      await navigator.clipboard?.writeText(verification.latestHash);
      setCopiedDigest(true);
      setTimeout(() => setCopiedDigest(false), 1800);
    } catch {
      // Clipboard may be unavailable inside restricted iframes
    }
  };

  const handleLoadEvidencePack = async (jiraKey?: string) => {
    const key = jiraKey ?? selectedCapaKey;
    if (!key) return;
    setBusy(true);
    setErrorMsg(null);
    setPublishRes(null);
    try {
      const res = await getEvidencePack({ jiraIssueKey: key });
      setPack(res.pack);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const handlePublishConfluence = async () => {
    if (!selectedCapaKey) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await publishCapaToConfluence({ jiraIssueKey: selectedCapaKey });
      setPublishRes(res);
      setPack(res.pack);
      await onSnapshotChanged();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lv-stack">
      {/* 4-Tile Integrity & Evidence KPI Strip */}
      <section className="lv-kpi-grid" aria-label="Audit integrity and evidence summary">
        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Audit Ledger Integrity</span>
            <StatusBadge status={verification.status} compact />
          </div>
          <div className="lv-metric-value">
            {verification.intact ? 'Chain Intact' : 'Tamper Alert'}
          </div>
          <div className="lv-metric-note">{verification.reason}</div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Verified Quality Events</span>
            <span className="lv-meta-tag">Append-Only</span>
          </div>
          <div className="lv-metric-value lv-mono">{verification.verifiedCount}</div>
          <div className="lv-metric-note">
            Immutable records chained from Genesis Hash
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Latest Chain Digest</span>
            <span className="lv-meta-tag lv-mono">Seq #{verification.latestSeqNo}</span>
          </div>
          <div
            className="lv-metric-value lv-mono"
            style={{ fontSize: '15px', whiteSpace: 'nowrap' }}
            title={verification.latestHash}
          >
            {truncateHash(verification.latestHash, 8, 4)}
          </div>
          <div className="lv-metric-note">Canonical sorted-key SHA-256 head</div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Inspection Dossiers</span>
            <span className="lv-meta-tag">42 CFR 493.1105</span>
          </div>
          <div className="lv-metric-value lv-mono">{snapshot.capas.length}</div>
          <div className="lv-metric-note">
            Zero-PHI Markdown, XHTML &amp; JSON evidence packs
          </div>
        </div>
      </section>

      {/* Card 1: Cryptographic Chain Verification Bar */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div className="lv-card-title-group">
            <span className="lv-section-eyebrow">Tamper-Evident Quality Recordkeeping</span>
            <h2 className="lv-card-title">SHA-256 Hash-Chained Audit Ledger</h2>
            <p className="lv-card-subtitle">
              Every daily QC run, reagent lot verification, CAPA action, and readiness record is cryptographically linked to detect retroactive edits.
            </p>
          </div>
          <div className="lv-actions-row" style={{ flexWrap: 'wrap' }}>
            <RovoLaunchButton
              compact
              prompt="Run verify-audit-ledger to confirm SHA-256 hash chain integrity and summarize the latest laboratory quality events."
            />
            <button
              type="button"
              id="lv-audit-verify-btn"
              className="lv-btn lv-btn-primary"
              disabled={busy}
              onClick={handleVerifyChain}
            >
              <ShieldCheckIcon size={15} />
              <span>{busy ? 'Verifying Chain…' : 'Re-Verify Audit Chain'}</span>
            </button>
          </div>
        </div>

        <div className={`lv-alert ${verification.intact ? 'lv-alert-ok' : 'lv-alert-danger'}`}>
          <div
            className="lv-actions-row"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}
          >
            <div style={{ minWidth: 0, flex: '1 1 320px' }}>
              <div className="lv-alert-title">
                {verification.intact ? (
                  <CheckCircleIcon size={15} />
                ) : (
                  <ShieldAlertIcon size={15} />
                )}
                <span>
                  {verification.intact
                    ? 'Cryptographic chain verified with zero discrepancies'
                    : 'Integrity warning — chain verification failed'}
                </span>
              </div>
              <div
                className="lv-mono"
                style={{ fontSize: '11.5px', wordBreak: 'break-all', marginTop: '3px' }}
              >
                Seq #{verification.latestSeqNo} · {verification.latestHash}
              </div>
            </div>
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={handleCopyDigest}
            >
              <CopyIcon size={13} />
              <span>{copiedDigest ? 'Copied' : 'Copy Digest'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Card 2: Inspection Evidence Pack & Confluence Publisher */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div className="lv-card-title-group">
            <span className="lv-section-eyebrow">
              ISO 15189:2022 · Accreditation Inspection Export
            </span>
            <h2 className="lv-card-title">Closed-Loop CAPA Evidence Dossier</h2>
            <p className="lv-card-subtitle">
              Preview or download a statutory retention-stamped dossier, or publish directly to Confluence REST v2.
            </p>
          </div>
          <div className="lv-actions-row" style={{ flexWrap: 'wrap' }}>
            {snapshot.capas.length > 0 && (
              <select
                id="lv-evidence-capa-select"
                aria-label="Select CAPA for Evidence Pack"
                className="lv-select"
                style={{ width: 'auto', minWidth: '220px' }}
                value={selectedCapaKey}
                onChange={(e) => setSelectedCapaKey(e.target.value)}
              >
                {snapshot.capas.map((c) => (
                  <option key={c.id} value={c.jiraIssueKey}>
                    {c.jiraIssueKey} — {CAPA_SOURCE_LABELS[c.sourceType] ?? c.sourceType}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              id="lv-evidence-preview-btn"
              className="lv-btn"
              disabled={busy || !selectedCapaKey}
              onClick={() => handleLoadEvidencePack()}
            >
              <FileLockIcon size={14} />
              <span>Preview Evidence Pack</span>
            </button>
            <button
              type="button"
              id="lv-evidence-publish-btn"
              className="lv-btn lv-btn-primary"
              disabled={busy || !selectedCapaKey}
              onClick={handlePublishConfluence}
            >
              <ExternalLinkIcon size={14} />
              <span>Publish to Confluence</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '12px' }}>
            {errorMsg}
          </div>
        )}

        {publishRes && (
          <div
            className={`lv-alert ${publishRes.published ? 'lv-alert-ok' : 'lv-alert-warn'}`}
            style={{ marginBottom: '12px' }}
          >
            {publishRes.published ? (
              <div className="lv-actions-row" style={{ flexWrap: 'wrap', gap: '8px' }}>
                <strong>Published to Confluence ({publishRes.spaceKey}):</strong>
                {publishRes.pageUrl ? (
                  <a
                    href={publishRes.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontWeight: 600 }}
                  >
                    {publishRes.pageUrl}
                  </a>
                ) : (
                  <span className="lv-mono">Page ID {publishRes.pageId}</span>
                )}
              </div>
            ) : (
              <div>
                <strong>Confluence Unavailable ({publishRes.reason ?? 'Fallback mode'}):</strong>{' '}
                Markdown, XHTML, and canonical JSON dossier generated below for offline inspection download.
              </div>
            )}
          </div>
        )}

        {pack ? (
          <div className="lv-stack-sm">
            <div className="lv-well">
              <div
                className="lv-actions-row"
                style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '14px' }}>{pack.title}</div>
                  <div className="lv-hint" style={{ marginTop: '2px' }}>
                    Retain until <strong>{formatShortDate(pack.retention.retainUntilDate)}</strong> ·{' '}
                    {pack.retention.yearsMinimum} yr minimum · {pack.retention.citation}
                  </div>
                </div>
                <StatusBadge
                  status={pack.gateResult.allowed ? 'GATE_READY' : 'OUT_OF_CONTROL'}
                  label={pack.gateResult.allowed ? 'Gate Verified' : 'Gate Open'}
                  compact
                />
              </div>
            </div>

            <div
              className="lv-actions-row"
              style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}
            >
              <div className="lv-subtabs" role="tablist" aria-label="Evidence pack preview format">
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === 'MARKDOWN'}
                  className={`lv-subtab ${previewMode === 'MARKDOWN' ? 'is-active' : ''}`}
                  onClick={() => setPreviewMode('MARKDOWN')}
                >
                  Markdown
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === 'XHTML'}
                  className={`lv-subtab ${previewMode === 'XHTML' ? 'is-active' : ''}`}
                  onClick={() => setPreviewMode('XHTML')}
                >
                  Confluence XHTML
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === 'JSON'}
                  className={`lv-subtab ${previewMode === 'JSON' ? 'is-active' : ''}`}
                  onClick={() => setPreviewMode('JSON')}
                >
                  Canonical JSON
                </button>
              </div>

              <div className="lv-actions-row" style={{ flexWrap: 'wrap', gap: '6px' }}>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${pack.jiraIssueKey}-evidence.md`,
                      pack.markdown,
                      'text/markdown;charset=utf-8',
                    )
                  }
                >
                  <DownloadIcon size={13} />
                  <span>.md</span>
                </button>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${pack.jiraIssueKey}-storage.xhtml`,
                      pack.storageXhtml,
                      'application/xhtml+xml;charset=utf-8',
                    )
                  }
                >
                  <DownloadIcon size={13} />
                  <span>.xhtml</span>
                </button>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${pack.jiraIssueKey}-evidence.json`,
                      JSON.stringify(pack.jsonPayload, null, 2),
                      'application/json;charset=utf-8',
                    )
                  }
                >
                  <DownloadIcon size={13} />
                  <span>.json</span>
                </button>
              </div>
            </div>

            <pre className="lv-code-preview">
              {previewMode === 'MARKDOWN'
                ? pack.markdown
                : previewMode === 'XHTML'
                  ? pack.storageXhtml
                  : JSON.stringify(pack.jsonPayload, null, 2)}
            </pre>
          </div>
        ) : (
          <div className="lv-alert">
            Select <strong>Preview Evidence Pack</strong> or <strong>Publish to Confluence</strong>{' '}
            to generate the Zero-PHI inspection dossier for{' '}
            <strong>{selectedCapaKey || 'the active CAPA'}</strong>.
          </div>
        )}
      </div>

      {/* Card 3: Chronological Immutable Audit Ledger Explorer */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div className="lv-card-title-group">
            <span className="lv-section-eyebrow">Immutable Event Log</span>
            <h2 className="lv-card-title">Chronological Audit Ledger Explorer</h2>
            <p className="lv-card-subtitle">
              Newest events shown first. Expand any row to inspect the canonical sorted-key JSON payload.
            </p>
          </div>
          <span className="lv-meta-tag lv-mono">
            {filteredLedger.length} / {sortedLedger.length} Entries
          </span>
        </div>

        <div
          className="lv-actions-row"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            marginBottom: '12px',
          }}
        >
          <div
            className="lv-subtabs"
            role="tablist"
            aria-label="Filter audit entries by category"
            style={{ maxWidth: '100%', overflowX: 'auto' }}
          >
            {(['ALL', 'QC', 'LOT', 'CAPA', 'READINESS', 'SYSTEM'] as AuditCategoryFilter[]).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={categoryFilter === cat}
                  className={`lv-subtab ${categoryFilter === cat ? 'is-active' : ''}`}
                  onClick={() => setCategoryFilter(cat)}
                >
                  <span>{cat === 'ALL' ? 'All' : cat}</span>
                  <span className="lv-mono lv-hint">{categoryCounts[cat]}</span>
                </button>
              ),
            )}
          </div>

          <div
            style={{
              position: 'relative',
              flex: '1 1 240px',
              maxWidth: '340px',
              minWidth: '200px',
            }}
          >
            <SearchIcon
              size={14}
              style={{
                position: 'absolute',
                left: '11px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--lv-text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              id="lv-audit-search"
              type="search"
              className="lv-input"
              style={{ paddingLeft: '32px' }}
              placeholder="Filter by event, assay, CAPA key, or payload…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {filteredLedger.length === 0 ? (
          <div className="lv-alert">
            No audit entries match the current filter. Clear the search box or switch to{' '}
            <strong>All</strong>.
          </div>
        ) : (
          <div className="lv-table-wrap">
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Seq</th>
                  <th>Timestamp</th>
                  <th>Event</th>
                  <th>Entity</th>
                  <th>Actor</th>
                  <th>SHA-256 Digest</th>
                  <th>Payload</th>
                </tr>
              </thead>
              <tbody>
                {filteredLedger.map((row) => {
                  const meta = formatAuditEventType(row.eventType);
                  const isExpanded = expandedSeqNo === row.seqNo;
                  return (
                    <Fragment key={row.seqNo}>
                      <tr className={isExpanded ? 'is-selected' : ''}>
                        <td className="lv-mono" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                          #{row.seqNo}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '12.5px' }}>
                          {formatTimestamp(row.eventTs)}
                        </td>
                        <td>
                          <div className="lv-actions-row" style={{ gap: '7px', flexWrap: 'wrap' }}>
                            <StatusBadge
                              status={row.eventType}
                              label={meta.category}
                              toneOverride={CATEGORY_TONE[meta.category]}
                              compact
                            />
                            <span style={{ fontWeight: 620 }}>{meta.label}</span>
                          </div>
                          <div className="lv-mono lv-hint" style={{ marginTop: '2px' }}>
                            {row.eventType}
                          </div>
                        </td>
                        <td className="lv-mono" style={{ fontSize: '12px' }} title={row.entityRef}>
                          {formatEntityRef(row.entityRef)}
                        </td>
                        <td
                          className="lv-mono"
                          style={{ fontSize: '12px' }}
                          title={row.actorAccountId}
                        >
                          {row.actorAccountId.length > 18
                            ? `${row.actorAccountId.slice(0, 16)}…`
                            : row.actorAccountId}
                        </td>
                        <td
                          className="lv-mono"
                          style={{ fontSize: '11.5px', whiteSpace: 'nowrap' }}
                          title={`prev=${row.prevHash}\nentry=${row.entryHash}`}
                        >
                          <div>{truncateHash(row.entryHash)}</div>
                          <div className="lv-hint">prev: {row.prevHash.slice(0, 8)}…</div>
                        </td>
                        <td>
                          <div
                            className="lv-actions-row"
                            style={{ justifyContent: 'space-between', gap: '8px' }}
                          >
                            <span
                              style={{
                                fontSize: '11.5px',
                                color: 'var(--lv-text-secondary)',
                                maxWidth: '210px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={row.payloadJson}
                            >
                              {summarizePayload(row.payloadJson)}
                            </span>
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedSeqNo((prev) =>
                                  prev === row.seqNo ? null : row.seqNo,
                                )
                              }
                            >
                              {isExpanded ? 'Hide' : 'Inspect'}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={7} style={{ background: 'var(--lv-surface-subtle)' }}>
                            <div className="lv-stack-sm">
                              <div className="lv-hint lv-mono" style={{ wordBreak: 'break-all' }}>
                                <strong>Prev Hash:</strong> {row.prevHash} &nbsp;·&nbsp;{' '}
                                <strong>Entry Hash:</strong> {row.entryHash} &nbsp;·&nbsp;{' '}
                                <strong>Entity Ref:</strong> {row.entityRef}
                              </div>
                              <pre className="lv-code-preview">{prettyJson(row.payloadJson)}</pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* M7: 12 Downloadable Reports & Client-Side Inspection Pack (ZIP) */}
      <div className="lv-card" style={{ marginTop: 16 }}>
        <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 className="lv-card-title">12 Downloadable Reports &amp; Inspection Pack (ZIP)</h3>
            <p className="lv-card-subtitle">
              Generated strictly inside the browser (zero external egress). Stamped with lab identity, period, timestamp, and sign-off status.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              aria-label="Select report type"
              className="lv-input"
              value={selectedReportType}
              onChange={(e) => setSelectedReportType(e.target.value as ReportTypeId)}
            >
              {REPORT_CATALOG.map((r) => (
                <option key={r.id} value={r.id}>{r.title}</option>
              ))}
            </select>
            <button
              type="button"
              className="lv-btn lv-btn-secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setReportMsg(null);
                setErrorMsg(null);
                try {
                  const end = new Date().toISOString().slice(0, 10);
                  const start = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
                  const res = await qmsApi.getReportDataset(labId, selectedReportType, start, end);
                  const csv = formatReportAsCsv(res.report as ReportDatasetPayload);
                  triggerBrowserDownload(`labvigil-${selectedReportType}.csv`, csv, 'text/csv;charset=utf-8');
                  setReportMsg(`Downloaded ${selectedReportType} CSV (${res.report.rows.length} rows).`);
                } catch (e) {
                  setErrorMsg(e instanceof Error ? e.message : 'Report export failed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Export CSV
            </button>
            <button
              type="button"
              className="lv-btn lv-btn-secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setReportMsg(null);
                setErrorMsg(null);
                try {
                  const end = new Date().toISOString().slice(0, 10);
                  const start = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
                  const res = await qmsApi.getReportDataset(labId, selectedReportType, start, end);
                  triggerBrowserDownload(`labvigil-${selectedReportType}.json`, formatReportAsJson(res.report as ReportDatasetPayload), 'application/json');
                  setReportMsg(`Downloaded ${selectedReportType} JSON.`);
                } catch (e) {
                  setErrorMsg(e instanceof Error ? e.message : 'Report export failed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Export JSON
            </button>
            <button
              type="button"
              className="lv-btn lv-btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setReportMsg(null);
                setErrorMsg(null);
                try {
                  const end = new Date().toISOString().slice(0, 10);
                  const start = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
                  const reports: ReportDatasetPayload[] = [];
                  for (const item of REPORT_CATALOG) {
                    const res = await qmsApi.getReportDataset(labId, item.id, start, end);
                    reports.push(res.report as ReportDatasetPayload);
                  }
                  const blob = buildInspectionPackZipBlob({
                    header: reports[0]!.header,
                    reports,
                    auditProofJson: JSON.stringify(verification, null, 2),
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `labvigil-inspection-pack-${end}.zip`;
                  a.click();
                  URL.revokeObjectURL(url);
                  setReportMsg('Downloaded Inspection Pack ZIP containing all 12 reports and SHA-256 audit proof.');
                } catch (e) {
                  setErrorMsg(e instanceof Error ? e.message : 'Inspection Pack export failed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Download Inspection Pack (ZIP)
            </button>
          </div>
        </div>
        {reportMsg && <div className="lv-alert lv-alert-success">{reportMsg}</div>}
      </div>
    </div>
  );
}
