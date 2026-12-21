import { useState } from 'react';
import { qmsApi } from '../qmsApi';
import { EN_COPY } from '../i18n/en';

export type BulkEntity = 'personnel' | 'assays' | 'products' | 'lots' | 'qc_targets';

interface BulkCsvImportModalProps {
  labId: string;
  open: boolean;
  onClose: () => void;
  onImported?: () => void;
}

export function BulkCsvImportModal({ labId, open, onClose, onImported }: BulkCsvImportModalProps) {
  const [entity, setEntity] = useState<BulkEntity>('assays');
  const [csvText, setCsvText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    totalRows: number;
    validRows: Record<string, string>[];
    errors: Array<{ line: number; column: string; reason: string }>;
    phiBlocked: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open) return null;

  const handleDownloadTemplate = async () => {
    setError(null);
    const res = await qmsApi.getBulkCsvTemplate(entity);
    const blob = new Blob([res.content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Downloaded template ${res.filename}.`);
  };

  const handlePreview = async () => {
    setError(null);
    setNotice(null);
    const res = await qmsApi.previewBulkCsvImport(entity, csvText);
    setPreview(res.preview);
  };

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await qmsApi.confirmBulkCsvImport(labId, entity, csvText);
      if (res.phiBlocked) {
        setError('Import blocked by Zero-PHI Safe Harbor guard.');
      } else {
        setNotice(`Imported ${res.importedCount} row(s) (${res.rejectedCount} rejected).`);
        setPreview(null);
        setCsvText('');
        onImported?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lv-modal-backdrop" role="dialog" aria-modal="true" aria-label="Bulk CSV Import">
      <div className="lv-modal lv-stack" style={{ maxWidth: 680, width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 className="lv-card-title">Bulk CSV Import</h3>
          <button type="button" className="lv-btn lv-btn-sm" onClick={onClose}>Close</button>
        </div>
        <p className="lv-muted" style={{ fontSize: 13 }}>
          Download the template, paste CSV rows, preview row-level validation errors, then confirm import.
        </p>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="lv-select" value={entity} onChange={(e) => { setEntity(e.target.value as BulkEntity); setPreview(null); }}>
            <option value="personnel">Personnel</option>
            <option value="assays">Assays</option>
            <option value="products">Inventory Products</option>
            <option value="lots">Opening Lots</option>
            <option value="qc_targets">QC Target Limits</option>
          </select>
          <button type="button" className="lv-btn lv-touch-target" onClick={() => void handleDownloadTemplate()}>
            Download Template
          </button>
        </div>

        <label className="lv-field">
          <span>CSV Contents</span>
          <textarea
            className="lv-input lv-mono"
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="Paste CSV rows including header line…"
          />
          <span className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</span>
        </label>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="lv-btn lv-btn-primary lv-touch-target" onClick={() => void handlePreview()}>
            Preview & Validate Rows
          </button>
          {preview && preview.validRows.length > 0 && !preview.phiBlocked && (
            <button type="button" className="lv-btn lv-touch-target" disabled={busy} onClick={() => void handleConfirm()}>
              {busy ? 'Importing…' : `Confirm Import (${preview.validRows.length} rows)`}
            </button>
          )}
        </div>

        {error && <div className="lv-banner lv-banner-danger" role="alert">{error}</div>}
        {notice && <div className="lv-banner lv-banner-ok" role="status">{notice}</div>}

        {preview && (
          <div className="lv-stack">
            <div className={`lv-banner ${preview.phiBlocked || preview.errors.length > 0 ? 'lv-banner-warn' : 'lv-banner-ok'}`}>
              {preview.phiBlocked
                ? 'Blocked: patient-identifying data detected by Zero-PHI guard.'
                : `${preview.validRows.length} valid row(s), ${preview.errors.length} error(s) out of ${preview.totalRows} row(s).`}
            </div>
            {preview.errors.length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table className="lv-table">
                  <thead>
                    <tr><th>Line</th><th>Column</th><th>Reason</th></tr>
                  </thead>
                  <tbody>
                    {preview.errors.map((err, i) => (
                      <tr key={i}>
                        <td className="lv-mono">{err.line}</td>
                        <td className="lv-mono">{err.column}</td>
                        <td>{err.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
