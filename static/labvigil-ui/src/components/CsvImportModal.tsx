import { useState, type ChangeEvent } from 'react';
import {
  downloadCsvTemplate,
  importCsvIqc,
  ResolverInvokeError,
  triggerBrowserDownload,
} from '../api';
import type { ImportCsvIqcResponse } from '../types';

interface CsvImportModalProps {
  assayCode: string;
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
}

const SAMPLE_SAFE_CSV = `run_timestamp,l1_value,l2_value,reagent_lot_number,corrective_action_code,corrective_note
2026-12-01T14:00:00Z,6.01,9.50,LOT-HBA1C-04,,`;

export function CsvImportModal({
  assayCode,
  open,
  onClose,
  onImported,
}: CsvImportModalProps) {
  const [csvText, setCsvText] = useState(SAMPLE_SAFE_CSV);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportCsvIqcResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) return null;

  const handleDownloadTemplate = async () => {
    setErrorMessage(null);
    try {
      const res = await downloadCsvTemplate();
      triggerBrowserDownload(res.filename, res.content, 'text/csv;charset=utf-8');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setResult(null);
        setErrorMessage(null);
      }
    };
    reader.readAsText(file);
  };

  const handleSubmit = async () => {
    setBusy(true);
    setErrorMessage(null);
    setResult(null);
    try {
      const res = await importCsvIqc({ assayCode, csvText });
      setResult(res);
      if (res.imported) {
        await onImported();
      }
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorMessage(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorMessage(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lv-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="csv-modal-title">
      <div className="lv-modal">
        <div className="lv-card-header">
          <div>
            <h3 id="csv-modal-title" className="lv-card-title">
              Import Validated IQC CSV ({assayCode})
            </h3>
            <p className="lv-card-subtitle">
              Enforces strict headers, finite control bounds, and Zero-PHI Safe Harbor blocking prior to evaluation.
            </p>
          </div>
          <button type="button" className="lv-btn lv-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="lv-actions-row" style={{ marginBottom: '10px', justifyContent: 'space-between' }}>
          <button type="button" className="lv-btn lv-btn-sm" onClick={handleDownloadTemplate}>
            Download Validated CSV Template
          </button>
          <label className="lv-btn lv-btn-sm" style={{ cursor: 'pointer' }}>
            Upload .CSV File
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
          </label>
        </div>

        <div className="lv-field" style={{ marginBottom: '12px' }}>
          <label className="lv-label" htmlFor="lv-csv-textarea">
            CSV Payload (paste or edit)
          </label>
          <textarea
            id="lv-csv-textarea"
            className="lv-textarea lv-mono"
            style={{ minHeight: '130px' }}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
          />
        </div>

        {errorMessage && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '10px' }}>
            <div className="lv-alert-title">Import Rejected</div>
            <div>{errorMessage}</div>
          </div>
        )}

        {result && !result.imported && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '10px' }}>
            <div className="lv-alert-title">
              Validation Failed ({result.errorCode ?? 'CSV_VALIDATION_FAILED'})
            </div>
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              {result.errors.map((err, idx) => (
                <li key={`${err.rowNumber}-${err.code}-${idx}`} className="lv-mono">
                  Row {err.rowNumber} [{err.code}]: {err.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        {result && result.imported && (
          <div className="lv-alert lv-alert-ok" style={{ marginBottom: '10px' }}>
            <div className="lv-alert-title">
              Imported {result.results.length} IQC Run(s) into {assayCode}
            </div>
            <div style={{ marginTop: '4px' }}>
              {result.results.map((r) => (
                <div key={r.run.id} className="lv-mono">
                  Run #{r.run.runSeq}: {r.verdict} (L1 Z={r.run.l1Z.toFixed(2)}, L2 Z={r.run.l2Z.toFixed(2)})
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="lv-actions-row" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="lv-btn lv-btn-primary"
            disabled={busy || !csvText.trim()}
            onClick={handleSubmit}
          >
            {busy ? 'Evaluating CSV Rows…' : `Import into ${assayCode}`}
          </button>
        </div>
      </div>
    </div>
  );
}
