import { useEffect, useState } from 'react';
import { authApi, type QcTelemetryRecordDto } from '../authApi';
import { formatTimestamp } from '../utils/formatters';

interface QcTelemetryHistoryCardProps {
  refreshToken?: number | string;
  limit?: number;
  title?: string;
}

const VERDICT_STYLE: Record<string, { bg: string; color: string; border: string; label: string }> = {
  ACCEPT: { bg: 'var(--lv-ok-bg)', color: 'var(--lv-ok)', border: 'var(--lv-ok-border)', label: 'PASS' },
  WARNING: { bg: 'var(--lv-warn-bg)', color: 'var(--lv-warn)', border: 'var(--lv-warn-border)', label: 'WARNING' },
  REJECT: { bg: 'var(--lv-danger-bg)', color: 'var(--lv-danger)', border: 'var(--lv-danger-border)', label: 'REJECT' },
  VOIDED: { bg: 'var(--lv-surface-well)', color: 'var(--lv-text-muted)', border: 'var(--lv-border)', label: 'VOIDED' },
};

export function QcTelemetryHistoryCard({
  refreshToken,
  limit = 40,
  title = 'Immutable QC Telemetry & Operator History',
}: QcTelemetryHistoryCardProps) {
  const [records, setRecords] = useState<QcTelemetryRecordDto[]>([]);
  const [filterOperator, setFilterOperator] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    authApi
      .listQcTelemetryHistory(limit)
      .then((res) => {
        if (!cancelled) setRecords(res.records);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load QC telemetry.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [limit, refreshToken]);

  const operators = Array.from(new Set(records.map((r) => r.operatorName))).filter(Boolean).sort();
  const visible = filterOperator ? records.filter((r) => r.operatorName === filterOperator) : records;

  return (
    <div className="lv-card" style={{ marginTop: 16 }}>
      <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 className="lv-card-title">{title}</h3>
          <p className="lv-card-subtitle">
            Every QC run is permanently attributed to the signed-in operator profile, role, timestamp, and verdict.
          </p>
        </div>
        <select
          aria-label="Filter telemetry by operator"
          className="lv-input"
          value={filterOperator}
          onChange={(e) => setFilterOperator(e.target.value)}
        >
          <option value="">All staff ({operators.length})</option>
          {operators.map((op) => (
            <option key={op} value={op}>{op}</option>
          ))}
        </select>
      </div>

      {error && <div className="lv-alert lv-alert-danger" style={{ marginBottom: 10 }}>{error}</div>}

      <div className="lv-table-wrap">
        <table className="lv-table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Assay</th>
              <th>Performed By</th>
              <th>L1 / Z</th>
              <th>L2 / Z</th>
              <th>Verdict</th>
              <th>Rules / Notes</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={7} className="lv-muted" style={{ textAlign: 'center', padding: 18 }}>
                  {loading ? 'Loading immutable QC telemetry…' : 'No QC runs recorded yet for this laboratory.'}
                </td>
              </tr>
            ) : (
              visible.map((r) => {
                const st = VERDICT_STYLE[r.verdict] ?? VERDICT_STYLE.ACCEPT!;
                const rules = [...r.rejections, ...r.warnings].map((f) => f.rule).filter(Boolean);
                return (
                  <tr key={r.runId}>
                    <td className="lv-mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                      {formatTimestamp(r.runTimestamp)}
                    </td>
                    <td>
                      <strong>{r.assayCode}</strong>
                      <div className="lv-muted" style={{ fontSize: 11.5 }}>{r.analyzerId || r.assayName}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{r.operatorName}</div>
                      <span className="lv-meta-tag" style={{ fontSize: 10.5 }}>{r.operatorRoleLabel}</span>
                    </td>
                    <td className="lv-mono" style={{ fontSize: 12 }}>
                      {r.l1Value !== null ? r.l1Value.toFixed(2) : '—'}{' '}
                      <span className="lv-muted">({r.l1Z !== null ? `${r.l1Z >= 0 ? '+' : ''}${r.l1Z.toFixed(2)}z` : '—'})</span>
                    </td>
                    <td className="lv-mono" style={{ fontSize: 12 }}>
                      {r.l2Value !== null ? r.l2Value.toFixed(2) : '—'}{' '}
                      <span className="lv-muted">({r.l2Z !== null ? `${r.l2Z >= 0 ? '+' : ''}${r.l2Z.toFixed(2)}z` : '—'})</span>
                    </td>
                    <td>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: st.bg,
                          color: st.color,
                          border: `1px solid ${st.border}`,
                        }}
                      >
                        {st.label}
                      </span>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {rules.length > 0 ? <span className="lv-mono">{rules.join(', ')}</span> : <span className="lv-muted">In control</span>}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
