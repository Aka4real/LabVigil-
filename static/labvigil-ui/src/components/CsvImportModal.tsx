import { useEffect, useState, type ChangeEvent } from 'react';
import {
  downloadCsvTemplate,
  importCsvIqc,
  ResolverInvokeError,
} from '../api';
import { triggerBrowserDownload } from '../browserActions';
import type { ImportCsvIqcResponse } from '../types';
import { formatSigned } from '../utils/formatters';
import { DownloadIcon, ShieldCheckIcon, UploadIcon } from './Icons';
import { StatusBadge } from './StatusBadge';

interface CsvImportModalProps {
  assayCode: string;
  defaultLotNumber?: string;
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
}

function buildSampleSafeCsv(lotNumber?: string): string {
  const lot = lotNumber && lotNumber.trim() ? lotNumber.trim() : 'LOT-HBA1C-04';
  return [
    'run_timestamp,l1_value,l2_value,l3_value,reagent_lot_number,operator_note',
    `2026-12-01T14:00:00Z,6.01,9.50,,${lot},Routine daily quality control check`,
  ].join('\n');
}

function buildSamplePhiBlockedCsv(lotNumber?: string): string {
  const lot = lotNumber && lotNumber.trim() ? lotNumber.trim() : 'LOT-HBA1C-04';
  return [
    'run_timestamp,l1_value,l2_value,l3_value,reagent_lot_number,operator_note',
    `2026-12-01T14:05:00Z,6.02,9.51,,${lot},Patient Jane Doe MRN-44912 DOB 1978-05-14 retest`,
  ].join('\n');
}

export function CsvImportModal({
  assayCode,
  defaultLotNumber,
  open,
  onClose,
  onImported,
}: CsvImportModalProps) {
  const [csvText, setCsvText] = useState(() => buildSampleSafeCsv(defaultLotNumber));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportCsvIqcResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCsvText(buildSampleSafeCsv(defaultLotNumber));
      setResult(null);
      setErrorMessage(null);
    }
  }, [open, assayCode, defaultLotNumber]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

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
    <div
      className="lv-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="lv-modal">
        <div className="lv-card-header">
          <div>
            <div className="lv-card-title-group">
              <h3 id="csv-modal-title" className="lv-card-title">
                Batch Import Daily QC Runs
              </h3>
              <span className="lv-meta-tag lv-mono">{assayCode}</span>
            </div>
            <p className="lv-card-subtitle">
              Validates CSV columns and blocks any patient identifiers (HIPAA 18 Safe Harbor check) before saving.
            </p>
          </div>
          <button type="button" className="lv-btn lv-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div
          className="lv-well"
          style={{
            marginBottom: '12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <div className="lv-actions-row">
            <button type="button" className="lv-btn lv-btn-sm" onClick={handleDownloadTemplate}>
              <DownloadIcon size={13} />
              <span>CSV Template</span>
            </button>
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={() => {
                setCsvText(buildSampleSafeCsv(defaultLotNumber));
                setResult(null);
                setErrorMessage(null);
              }}
            >
              Safe Example
            </button>
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={() => {
                setCsvText(buildSamplePhiBlockedCsv(defaultLotNumber));
                setResult(null);
                setErrorMessage(null);
              }}
            >
              Test PHI Blocker
            </button>
          </div>

          <label className="lv-btn lv-btn-sm lv-btn-soft" style={{ cursor: 'pointer' }}>
            <UploadIcon size={13} />
            <span>Choose .CSV File</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
          </label>
        </div>

        <div className="lv-field" style={{ marginBottom: '14px' }}>
          <div className="lv-label-row">
            <label className="lv-label" htmlFor="lv-csv-textarea">
              CSV Rows (paste or edit directly)
            </label>
            <span className="lv-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ShieldCheckIcon size={12} /> Zero-PHI Guard Active
            </span>
          </div>
          <textarea
            id="lv-csv-textarea"
            className="lv-textarea lv-mono"
            style={{ minHeight: '136px', fontSize: '12.5px' }}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
          />
        </div>

        {errorMessage && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '12px' }}>
            <div className="lv-alert-title">Import Rejected</div>
            <div>{errorMessage}</div>
          </div>
        )}

        {result && !result.imported && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '12px' }}>
            <div className="lv-alert-title">
              {result.errorCode === 'PHI_GUARD_BLOCKED'
                ? 'Blocked by Zero-PHI Safeguard — Patient Identifier Detected'
                : 'CSV Schema Validation Failed'}
            </div>
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              {result.errors.map((err, idx) => (
                <li key={`${err.rowNumber}-${err.code}-${idx}`} style={{ fontSize: '12px', marginBottom: '2px' }}>
                  <strong className="lv-mono">Row {err.rowNumber}:</strong> {err.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        {result && result.imported && (
          <div className="lv-alert lv-alert-ok" style={{ marginBottom: '12px' }}>
            <div className="lv-alert-title">
              Successfully Evaluated {result.results.length} QC Run{result.results.length === 1 ? '' : 's'}
            </div>
            <div className="lv-stack-sm" style={{ marginTop: '6px', gap: '4px' }}>
              {result.results.map((r) => (
                <div key={r.run.id} className="lv-actions-row" style={{ fontSize: '12px' }}>
                  <strong className="lv-mono">Run #{r.run.runSeq}</strong>
                  <StatusBadge status={r.verdict} compact />
                  <span className="lv-mono">
                    L1 Z={formatSigned(r.run.l1Z, 2, 's')} · L2 Z={formatSigned(r.run.l2Z, 2, 's')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="lv-actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="lv-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="lv-btn lv-btn-primary"
            disabled={busy || !csvText.trim()}
            onClick={handleSubmit}
          >
            <UploadIcon size={14} />
            <span>{busy ? 'Validating & Importing…' : `Validate & Import into ${assayCode}`}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
