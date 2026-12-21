import { useEffect, useMemo, useRef, useState } from 'react';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

export interface PanelEntryRow {
  assayId: string;
  code: string;
  name: string;
  qcEventId: string | null;
  reagentLotId: string;
  reagentLotOptions?: Array<{ id: string; label: string }>;
  controlLotL1Id: string;
  controlLotL2Id: string;
  l1Target: { mean: number; sd: number };
  l2Target: { mean: number; sd: number };
  isRetrying?: boolean;
}

interface FastPanelEntryDrawerProps {
  open: boolean;
  labId: string;
  title: string;
  rows: PanelEntryRow[];
  onClose: () => void;
  onSubmitted?: () => void;
}

interface DraftValues {
  l1: string;
  l2: string;
  reagentLotId: string;
  comment: string;
  correctiveActionCode: string;
  clientRequestId: string;
}

const DRAFT_KEY_PREFIX = 'lv:fast_panel_draft:';
const CORRECTIVE_OPTIONS = [
  { value: '', label: 'Select action taken before re-run…' },
  { value: 'REMIXED_RERAN_VIAL', label: 'Remixed / re-ran vial' },
  { value: 'NEW_QC_VIAL', label: 'Fresh QC vial' },
  { value: 'CONTROL_RECONSTITUTED', label: 'Control reconstituted' },
  { value: 'NEW_REAGENT_LOT', label: 'New reagent lot' },
  { value: 'RECALIBRATED', label: 'Recalibrated' },
  { value: 'PROBE_MAINTENANCE', label: 'Probe / optics maintenance' },
  { value: 'OTHER_WITH_NOTE', label: 'Other (add note below)' },
];

function computePreviewZ(raw: string, mean: number, sd: number): number | null {
  const num = Number(raw);
  if (!raw.trim() || !Number.isFinite(num) || sd <= 0) return null;
  return Math.round(((num - mean) / sd) * 100) / 100;
}

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

/**
 * Keyboard-first panel QC entry drawer (`Enter` advances down/across),
 * live Z-score preview, two-open-lots chooser, offline `localStorage` draft queue
 * with idempotent `client_request_id`, and `Saved / Saving / Offline — will send` state.
 */
export function FastPanelEntryDrawer({
  open,
  labId,
  title,
  rows,
  onClose,
  onSubmitted,
}: FastPanelEntryDrawerProps) {
  const storageKey = `${DRAFT_KEY_PREFIX}${labId}`;
  const [drafts, setDrafts] = useState<Record<string, DraftValues>>({});
  const [syncState, setSyncState] = useState<'saved' | 'saving' | 'offline'>('saved');
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [pendingOutlierRow, setPendingOutlierRow] = useState<{ assayId: string; maxAbsZ: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    let savedMap: Record<string, DraftValues> = {};
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) savedMap = JSON.parse(raw) as Record<string, DraftValues>;
    } catch {
      savedMap = {};
    }
    const next: Record<string, DraftValues> = {};
    for (const r of rows) {
      next[r.assayId] = savedMap[r.assayId] ?? {
        l1: '',
        l2: '',
        reagentLotId: r.reagentLotId,
        comment: '',
        correctiveActionCode: '',
        clientRequestId: makeClientRequestId(),
      };
    }
    setDrafts(next);
    setResults({});
    setPendingOutlierRow(null);
  }, [open, rows, storageKey]);

  const persistDrafts = (next: Record<string, DraftValues>) => {
    setDrafts(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSyncState(navigator.onLine ? 'saved' : 'offline');
    } catch {
      // Ignore storage quota issues gracefully
    }
  };

  const updateField = (assayId: string, field: keyof DraftValues, val: string) => {
    const existing = drafts[assayId] ?? {
      l1: '',
      l2: '',
      reagentLotId: '',
      comment: '',
      correctiveActionCode: '',
      clientRequestId: makeClientRequestId(),
    };
    persistDrafts({
      ...drafts,
      [assayId]: { ...existing, [field]: val },
    });
  };

  const readyRows = useMemo(
    () => rows.filter((r) => Boolean(drafts[r.assayId]?.l1.trim() && drafts[r.assayId]?.l2.trim())),
    [rows, drafts],
  );

  const submitRow = async (row: PanelEntryRow, outlierConfirmed = false) => {
    const d = drafts[row.assayId];
    if (!d || !d.l1.trim() || !d.l2.trim()) return;
    setSyncState('saving');
    try {
      const res = await qmsApi.submitDailyQcRun({
        labId,
        assayId: row.assayId,
        qcEventId: row.qcEventId,
        reagentLotId: d.reagentLotId || row.reagentLotId,
        clientRequestId: d.clientRequestId,
        comment: d.comment.trim() || null,
        correctiveActionCode: d.correctiveActionCode || null,
        correctiveNote: d.correctiveActionCode === 'OTHER_WITH_NOTE' ? d.comment.trim() : null,
        outlierConfirmed,
        observations: [
          { levelNo: 1, value: Number(d.l1), controlLotId: row.controlLotL1Id },
          { levelNo: 2, value: Number(d.l2), controlLotId: row.controlLotL2Id },
        ],
      });
      if (res.status === 'needs_outlier_confirmation') {
        setPendingOutlierRow({ assayId: row.assayId, maxAbsZ: res.maxAbsZ });
        setSyncState('saved');
        return;
      }
      setResults((prev) => ({ ...prev, [row.assayId]: { ok: res.ok, text: res.message } }));
      if (res.ok || res.status === 'rejected') {
        const updated = { ...drafts };
        delete updated[row.assayId];
        persistDrafts(updated);
      }
      setSyncState('saved');
    } catch (err) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncState('offline');
        setResults((prev) => ({
          ...prev,
          [row.assayId]: { ok: false, text: EN_COPY.offlineStates.offline },
        }));
      } else {
        setSyncState('saved');
        setResults((prev) => ({
          ...prev,
          [row.assayId]: { ok: false, text: err instanceof Error ? err.message : 'Submission failed' },
        }));
      }
    }
  };

  const handleSubmitAll = async () => {
    setSubmitting(true);
    for (const r of readyRows) {
      await submitRow(r, false);
    }
    setSubmitting(false);
    onSubmitted?.();
  };

  if (!open) return null;

  return (
    <div className="lv-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="lv-card" style={{ maxWidth: 920, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="lv-card-header">
          <div>
            <h3 className="lv-card-title">{title}</h3>
            <p className="lv-card-subtitle">
              Press Enter to move to the next input. Values stay saved locally if your connection drops.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="lv-badge">
              {syncState === 'saving'
                ? EN_COPY.offlineStates.saving
                : syncState === 'offline'
                  ? EN_COPY.offlineStates.offline
                  : EN_COPY.offlineStates.saved}
            </span>
            <button type="button" className="lv-btn lv-btn-secondary" onClick={onClose}>
              {EN_COPY.closeLabel}
            </button>
          </div>
        </div>

        <p className="lv-safety-hint" role="note" style={{ marginBottom: 12 }}>
          {EN_COPY.freeTextSafetyHint}
        </p>

        {pendingOutlierRow && (
          <div className="lv-alert lv-alert-warning" style={{ marginBottom: 12 }}>
            <strong>Check typing mistake:</strong> Entered value is {pendingOutlierRow.maxAbsZ.toFixed(2)} SD from target (&gt; 5 SD).{' '}
            <button
              type="button"
              className="lv-btn lv-btn-secondary"
              style={{ marginLeft: 8 }}
              onClick={async () => {
                const target = rows.find((r) => r.assayId === pendingOutlierRow.assayId);
                setPendingOutlierRow(null);
                if (target) await submitRow(target, true);
              }}
            >
              Confirm real value &amp; save
            </button>
          </div>
        )}

        <div className="lv-table-wrap">
          <table className="lv-table">
            <thead>
              <tr>
                <th>Assay</th>
                <th>Reagent Lot</th>
                <th>Level 1</th>
                <th>Level 2</th>
                <th>Action / Note (if retry)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => {
                const d = drafts[row.assayId];
                const z1 = computePreviewZ(d?.l1 ?? '', row.l1Target.mean, row.l1Target.sd);
                const z2 = computePreviewZ(d?.l2 ?? '', row.l2Target.mean, row.l2Target.sd);
                const res = results[row.assayId];
                return (
                  <tr key={row.assayId}>
                    <td>
                      <strong>{row.code}</strong>
                      <div className="lv-muted" style={{ fontSize: 12 }}>{row.name}</div>
                    </td>
                    <td>
                      {row.reagentLotOptions && row.reagentLotOptions.length > 1 ? (
                        <select
                          aria-label={`${row.code} reagent lot`}
                          value={d?.reagentLotId ?? row.reagentLotId}
                          onChange={(e) => updateField(row.assayId, 'reagentLotId', e.target.value)}
                          className="lv-input"
                        >
                          {row.reagentLotOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>{opt.label}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="lv-mono" style={{ fontSize: 12 }}>{row.reagentLotId.slice(0, 10)}</span>
                      )}
                    </td>
                    <td>
                      <input
                        ref={(el) => { inputRefs.current[idx * 2] = el; }}
                        type="text"
                        inputMode="decimal"
                        aria-label={`${row.code} Level 1`}
                        className="lv-input lv-mono"
                        style={{ width: 92 }}
                        value={d?.l1 ?? ''}
                        onChange={(e) => updateField(row.assayId, 'l1', e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            inputRefs.current[idx * 2 + 1]?.focus();
                          }
                        }}
                      />
                      {z1 !== null && (
                        <div className="lv-mono" style={{ fontSize: 11, color: Math.abs(z1) > 3 ? '#B42318' : Math.abs(z1) > 2 ? '#B54708' : '#067647' }}>
                          {z1 >= 0 ? '+' : ''}{z1.toFixed(2)} SD
                        </div>
                      )}
                    </td>
                    <td>
                      <input
                        ref={(el) => { inputRefs.current[idx * 2 + 1] = el; }}
                        type="text"
                        inputMode="decimal"
                        aria-label={`${row.code} Level 2`}
                        className="lv-input lv-mono"
                        style={{ width: 92 }}
                        value={d?.l2 ?? ''}
                        onChange={(e) => updateField(row.assayId, 'l2', e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            inputRefs.current[(idx + 1) * 2]?.focus();
                          }
                        }}
                      />
                      {z2 !== null && (
                        <div className="lv-mono" style={{ fontSize: 11, color: Math.abs(z2) > 3 ? '#B42318' : Math.abs(z2) > 2 ? '#B54708' : '#067647' }}>
                          {z2 >= 0 ? '+' : ''}{z2.toFixed(2)} SD
                        </div>
                      )}
                    </td>
                    <td>
                      {row.isRetrying && (
                        <select
                          aria-label={`${row.code} corrective action`}
                          className="lv-input"
                          style={{ marginBottom: 4, width: '100%' }}
                          value={d?.correctiveActionCode ?? ''}
                          onChange={(e) => updateField(row.assayId, 'correctiveActionCode', e.target.value)}
                        >
                          {CORRECTIVE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        aria-label={`${row.code} comment`}
                        placeholder="Short note (no patient names)"
                        className="lv-input"
                        style={{ width: '100%' }}
                        value={d?.comment ?? ''}
                        onChange={(e) => updateField(row.assayId, 'comment', e.target.value)}
                      />
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {res ? (
                        <span style={{ color: res.ok ? '#067647' : '#B42318' }}>{res.text}</span>
                      ) : (
                        <span className="lv-muted">Pending</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 14 }}>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="lv-btn lv-btn-primary"
            disabled={submitting || readyRows.length === 0}
            onClick={handleSubmitAll}
          >
            {submitting ? 'Saving…' : `Submit ${readyRows.length} QC Run(s)`}
          </button>
        </div>
      </div>
    </div>
  );
}
