import { useCallback, useEffect, useState } from 'react';
import { BulkCsvImportModal } from '../components/BulkCsvImportModal';
import { qmsApi } from '../qmsApi';
import { EN_COPY } from '../i18n/en';

interface SetupCatalogViewProps {
  labId: string;
}

export function SetupCatalogView({ labId }: SetupCatalogViewProps) {
  const [presets, setPresets] = useState<Array<{ key: string; name: string; manufacturer: string; model: string; type: string; department: string; note: string; panels: Array<{ code: string; name: string }>; analytes: Array<{ code: string; name: string; unit: string; isCalculated: boolean }> }>>([]);
  const [instruments, setInstruments] = useState<Record<string, unknown>[]>([]);
  const [panels, setPanels] = useState<Record<string, unknown>[]>([]);
  const [analytes, setAnalytes] = useState<Record<string, unknown>[]>([]);
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);
  const [instForm, setInstForm] = useState({ name: '', equipmentCode: '', manufacturer: '', model: '', type: 'chemistry', department: 'Chemical Pathology' });
  const [csvOpen, setCsvOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [presetRes, overview] = await Promise.all([
        qmsApi.listStarterPresets(),
        qmsApi.listCatalogOverview(labId),
      ]);
      setPresets(presetRes.presets);
      setInstruments(overview.instruments);
      setPanels(overview.panels);
      setAnalytes(overview.analytes);
      setEvents(overview.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [labId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleClonePreset = async (presetKey: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await qmsApi.cloneStarterPreset(labId, presetKey);
      setNotice(
        `Cloned preset: ${res.panelsCreated} panel(s), ${res.qcAssaysCreated} QC assay(s). Calculated parameters skipped from QC: ${res.calculatedSkippedFromQc.join(', ') || 'none'}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await qmsApi.registerInstrument({ labId, ...instForm });
      setNotice(`Registered instrument "${instForm.name}". Default Morning Run slot (07:30, 90 min grace) created.`);
      setInstForm({ name: '', equipmentCode: '', manufacturer: '', model: '', type: 'chemistry', department: 'Chemical Pathology' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="lv-stack" aria-label="Setup and Catalog">
      <div className="lv-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="lv-section-title">Setup & Starter Catalog</h2>
          <p className="lv-muted">
            Register instruments, configure test panels and assays (calculated parameters are automatically excluded from QC), or bulk-import via CSV.
          </p>
        </div>
        <button type="button" className="lv-btn lv-btn-primary lv-touch-target" onClick={() => setCsvOpen(true)}>
          Bulk CSV Import
        </button>
      </div>

      {error && <div className="lv-banner lv-banner-danger" role="alert">{error}</div>}
      {notice && <div className="lv-banner lv-banner-ok" role="status">{notice}</div>}

      <div className="lv-card lv-stack">
        <h3 className="lv-card-title">One-Click Starter Catalog Presets</h3>
        <div className="lv-grid-3col" style={{ gap: 12 }}>
          {presets.map((p) => (
            <div key={p.key} className="lv-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <strong>{p.name}</strong>
              <span className="lv-muted" style={{ fontSize: 12.5 }}>{p.manufacturer} · {p.department}</span>
              <span style={{ fontSize: 12.5 }}>
                {p.panels.length} panel(s), {p.analytes.filter((a) => !a.isCalculated).length} QC analytes,{' '}
                {p.analytes.filter((a) => a.isCalculated).length} calculated
              </span>
              <span className="lv-muted" style={{ fontSize: 12 }}>{p.note}</span>
              <button type="button" className="lv-btn lv-btn-sm lv-touch-target" style={{ marginTop: 'auto' }} onClick={() => void handleClonePreset(p.key)}>
                Clone Preset
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="lv-card lv-stack">
        <h3 className="lv-card-title">Register Custom Instrument</h3>
        <form onSubmit={(e) => void handleRegister(e)} className="lv-grid-3col" style={{ gap: 10 }}>
          <label className="lv-field">
            <span>Display Name</span>
            <input className="lv-input" required value={instForm.name} onChange={(e) => setInstForm({ ...instForm, name: e.target.value })} placeholder="Selectra ProM — Bench 2" />
            <span className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</span>
          </label>
          <label className="lv-field">
            <span>Equipment Code</span>
            <input className="lv-input lv-mono" required value={instForm.equipmentCode} onChange={(e) => setInstForm({ ...instForm, equipmentCode: e.target.value })} placeholder="SEL-02" />
          </label>
          <label className="lv-field">
            <span>Type</span>
            <select className="lv-select" value={instForm.type} onChange={(e) => setInstForm({ ...instForm, type: e.target.value })}>
              <option value="chemistry">Chemistry</option>
              <option value="immunoassay">Immunoassay</option>
              <option value="hematology">Haematology</option>
              <option value="coagulation">Coagulation</option>
              <option value="electrolyte">Electrolyte</option>
              <option value="poct">POCT</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="lv-field">
            <span>Manufacturer</span>
            <input className="lv-input" value={instForm.manufacturer} onChange={(e) => setInstForm({ ...instForm, manufacturer: e.target.value })} />
          </label>
          <label className="lv-field">
            <span>Model</span>
            <input className="lv-input" value={instForm.model} onChange={(e) => setInstForm({ ...instForm, model: e.target.value })} />
          </label>
          <label className="lv-field">
            <span>Department</span>
            <input className="lv-input" value={instForm.department} onChange={(e) => setInstForm({ ...instForm, department: e.target.value })} />
          </label>
          <div>
            <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Register Instrument</button>
          </div>
        </form>
      </div>

      <div className="lv-grid-2col" style={{ gap: 14 }}>
        <div className="lv-card">
          <h3 className="lv-card-title">Registered Equipment ({instruments.length})</h3>
          {instruments.length === 0 ? (
            <p className="lv-muted">No instruments registered yet. Clone a preset or add one above.</p>
          ) : (
            <ul className="lv-stack" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', gap: 6 }}>
              {instruments.map((inst, i) => (
                <li key={String(inst.id ?? i)} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--lv-border)', borderRadius: 8 }}>
                  <div>
                    <strong>{String(inst.name)}</strong>
                    <div className="lv-muted" style={{ fontSize: 12 }}>{String(inst.equipmentCode)} · {String(inst.department)}</div>
                  </div>
                  <span className="lv-badge">{String(inst.status)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="lv-card">
          <h3 className="lv-card-title">Panels ({panels.length}) & Analytes ({analytes.length})</h3>
          <p className="lv-muted" style={{ fontSize: 13 }}>
            Maintenance/service events recorded: <strong className="lv-tabular">{events.length}</strong>. Calculated analytes are automatically excluded from daily QC queues.
          </p>
        </div>
      </div>

      <BulkCsvImportModal
        labId={labId}
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        onImported={() => void load()}
      />
    </section>
  );
}
