import { useEffect, useState } from 'react';
import {
  getEvidencePack,
  publishCapaToConfluence,
  verifyAuditChainNow,
} from '../api';
import { triggerBrowserDownload } from '../browserActions';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  AuditChainVerificationResult,
  CapaEvidencePack,
  FullComplianceSnapshot,
  PublishCapaToConfluenceResponse,
} from '../types';

interface AuditEvidenceViewProps {
  snapshot: FullComplianceSnapshot;
  onSnapshotChanged: () => Promise<void>;
}

export function AuditEvidenceView({
  snapshot,
  onSnapshotChanged,
}: AuditEvidenceViewProps) {
  const [verification, setVerification] = useState<AuditChainVerificationResult>(
    snapshot.auditVerification,
  );
  const [selectedCapaKey, setSelectedCapaKey] = useState<string>(
    snapshot.capas[0]?.jiraIssueKey ?? '',
  );
  const [pack, setPack] = useState<CapaEvidencePack | null>(null);
  const [previewMode, setPreviewMode] = useState<'MARKDOWN' | 'XHTML' | 'JSON'>('MARKDOWN');
  const [publishRes, setPublishRes] = useState<PublishCapaToConfluenceResponse | null>(null);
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
      {/* Cryptographic SHA-256 Chain Verification Card */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <div className="lv-actions-row">
              <h3 className="lv-card-title">Tamper-Evident SHA-256 Audit Ledger</h3>
              <StatusBadge status={verification.status} />
            </div>
            <p className="lv-card-subtitle">
              Canonical sorted-key JSON SHA-256 hash chaining across {verification.verifiedCount} immutable entries
            </p>
          </div>
          <div className="lv-actions-row">
            <RovoLaunchButton
              compact
              prompt="Run verify-audit-ledger to confirm SHA-256 hash chain integrity and summarize the latest laboratory quality events."
            />
            <button
              type="button"
              className="lv-btn lv-btn-primary"
              disabled={busy}
              onClick={handleVerifyChain}
            >
              {busy ? 'Verifying Hashes…' : 'Verify SHA-256 Chain'}
            </button>
          </div>
        </div>

        <div className={`lv-alert ${verification.intact ? 'lv-alert-ok' : 'lv-alert-danger'}`}>
          <div>
            <strong>{verification.status}</strong> — {verification.reason}
          </div>
          <div className="lv-mono" style={{ fontSize: '11px', marginTop: '4px', wordBreak: 'break-all' }}>
            Latest Seq #{verification.latestSeqNo} • SHA-256: {verification.latestHash}
          </div>
        </div>
      </div>

      {/* Inspection Evidence Pack Exporter & Confluence Publisher */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h3 className="lv-card-title">ISO 15189:2022 / CLIA 2025 Inspection Evidence Pack</h3>
            <p className="lv-card-subtitle">
              Export 42 CFR 493.1105-stamped closed-loop CAPA dossier as Markdown, JSON, or publish to Confluence REST v2
            </p>
          </div>
          <div className="lv-actions-row">
            {snapshot.capas.length > 0 && (
              <select
                aria-label="Select CAPA for Evidence Pack"
                className="lv-select lv-mono"
                style={{ width: 'auto' }}
                value={selectedCapaKey}
                onChange={(e) => setSelectedCapaKey(e.target.value)}
              >
                {snapshot.capas.map((c) => (
                  <option key={c.id} value={c.jiraIssueKey}>
                    {c.jiraIssueKey} ({c.sourceType})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="lv-btn"
              disabled={busy || !selectedCapaKey}
              onClick={() => handleLoadEvidencePack()}
            >
              Preview Evidence Pack
            </button>
            <button
              type="button"
              className="lv-btn lv-btn-primary"
              disabled={busy || !selectedCapaKey}
              onClick={handlePublishConfluence}
            >
              Publish to Confluence
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '10px' }}>
            {errorMsg}
          </div>
        )}

        {publishRes && (
          <div
            className={`lv-alert ${publishRes.published ? 'lv-alert-ok' : 'lv-alert-warn'}`}
            style={{ marginBottom: '10px' }}
          >
            {publishRes.published ? (
              <div>
                <strong>Published to Confluence ({publishRes.spaceKey}):</strong>{' '}
                {publishRes.pageUrl ? (
                  <a href={publishRes.pageUrl} target="_blank" rel="noreferrer">
                    {publishRes.pageUrl}
                  </a>
                ) : (
                  <span className="lv-mono">Page ID {publishRes.pageId}</span>
                )}
              </div>
            ) : (
              <div>
                <strong>Confluence Unavailable ({publishRes.reason ?? 'Fallback mode'}):</strong>{' '}
                Seamless Markdown &amp; canonical JSON Evidence Pack generated below for inspection download.
              </div>
            )}
          </div>
        )}

        {pack ? (
          <div className="lv-stack" style={{ gap: '10px' }}>
            <div className="lv-actions-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div className="lv-mono" style={{ fontSize: '11.5px' }}>
                Retention: <strong>{pack.retention.retainUntilDate}</strong> ({pack.retention.yearsMinimum} yr) • {pack.retention.citation}
              </div>
              <div className="lv-actions-row" style={{ flexWrap: 'wrap', gap: '6px' }}>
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
                  Download Markdown (.md)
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
                  Download XHTML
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
                  Download JSON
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
            Click <strong>Preview Evidence Pack</strong> or <strong>Publish to Confluence</strong> to render the Zero-PHI inspection dossier for {selectedCapaKey || 'the active CAPA'}.
          </div>
        )}
      </div>

      {/* Immutable Audit Ledger Table */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h3 className="lv-card-title">Chronological Immutable Audit Entries ({snapshot.auditLedger.length})</h3>
            <p className="lv-card-subtitle">
              Newest events listed first; chained from 64-zero Genesis Hash
            </p>
          </div>
        </div>
        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Seq</th>
                <th>Timestamp</th>
                <th>Event Type</th>
                <th>Entity Ref</th>
                <th>Actor</th>
                <th>Entry Hash</th>
                <th>Canonical Payload</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.auditLedger
                .slice()
                .sort((a, b) => b.seqNo - a.seqNo)
                .map((row) => (
                  <tr key={row.seqNo}>
                    <td className="lv-mono" style={{ fontWeight: 700 }}>
                      #{row.seqNo}
                    </td>
                    <td className="lv-mono" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                      {row.eventTs.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="lv-mono" style={{ fontSize: '11px', fontWeight: 600 }}>
                      {row.eventType}
                    </td>
                    <td className="lv-mono" style={{ fontSize: '11px' }}>
                      {row.entityRef}
                    </td>
                    <td className="lv-mono" style={{ fontSize: '11px' }}>
                      {row.actorAccountId.slice(0, 16)}
                    </td>
                    <td className="lv-mono" style={{ fontSize: '11px' }} title={`prev=${row.prevHash}\nentry=${row.entryHash}`}>
                      {row.entryHash.slice(0, 12)}…
                    </td>
                    <td className="lv-mono" style={{ fontSize: '10.5px', maxWidth: '340px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.payloadJson}>
                      {row.payloadJson}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
