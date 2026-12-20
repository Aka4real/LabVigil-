import { useEffect, useState, type ChangeEvent } from 'react';
import {
  downloadCsvTemplate,
  importCsvIqc,
  ResolverInvokeError,
} from '../api';
import { triggerBrowserDownload } from '../browserActions';
import type { ImportCsvIqcResponse } from '../types';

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
    `2026-12-01T14:00:00Z,6.01,9.50,,${lot},Routine daily IQC verification`,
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
              Enforces strict headers (run_timestamp, l1_value, l2_value, l3_value, reagent_lot_number, operator_note) and Zero-PHI Safe Harbor blocking.
            </p>
          </div>
          <button type="button" className="lv-btn lv-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="lv-actions-row" style={{ marginBottom: '10px', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
          <div className="lv-actions-row" style={{ gap: '6px', flexWrap: 'wrap' }}>
            <button type="button" className="lv-btn lv-btn-sm" onClick={handleDownloadTemplate}>
              Download CSV Template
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
              Load Safe Sample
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
              Load PHI-Blocked Test
            </button>
          </div>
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
