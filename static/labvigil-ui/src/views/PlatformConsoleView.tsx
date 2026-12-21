import { useCallback, useEffect, useState } from 'react';
import { LabLifecycleStatus, LabRecordDto, qmsApi } from '../qmsApi';
import { EN_COPY } from '../i18n/en';

export function PlatformConsoleView() {
  const [labs, setLabs] = useState<LabRecordDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    slug: '',
    country: 'Nigeria',
    timezone: 'Africa/Lagos',
    directorAccountId: '',
    directorDisplayName: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await qmsApi.listLabs();
      setLabs(res.labs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await qmsApi.createLab({
        ...form,
        departments: ['Chemical Pathology'],
      });
      setNotice(`Created laboratory "${res.lab.name}" (${res.lab.slug}).`);
      setForm({ name: '', slug: '', country: 'Nigeria', timezone: 'Africa/Lagos', directorAccountId: '', directorDisplayName: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStatus = async (labId: string, status: LabLifecycleStatus) => {
    setError(null);
    try {
      await qmsApi.updateLabStatus(labId, status);
      setNotice(`Updated lab status to ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="lv-stack" aria-label="Platform Console">
      <div className="lv-card">
        <h2 className="lv-section-title">Platform Console</h2>
        <p className="lv-muted">
          Register and manage laboratory tenants. Platform Admins cannot modify clinical QC records; read-only support access requires explicit Director opt-in.
        </p>
        {error && <div className="lv-banner lv-banner-danger" role="alert">{error}</div>}
        {notice && <div className="lv-banner lv-banner-ok" role="status">{notice}</div>}

        <form onSubmit={(e) => void handleCreate(e)} className="lv-grid-2col" style={{ gap: 12, marginTop: 12 }}>
          <label className="lv-field">
            <span>Laboratory name</span>
            <input className="lv-input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Demo Diagnostics Lab" />
          </label>
          <label className="lv-field">
            <span>Tenant slug</span>
            <input className="lv-input lv-mono" required value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="demo-diagnostics" />
          </label>
          <label className="lv-field">
            <span>Country</span>
            <input className="lv-input" required value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
          </label>
          <label className="lv-field">
            <span>IANA Timezone</span>
            <input className="lv-input lv-mono" required value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} placeholder="Africa/Lagos" />
          </label>
          <label className="lv-field">
            <span>Initial Director Account ID</span>
            <input className="lv-input lv-mono" required value={form.directorAccountId} onChange={(e) => setForm({ ...form, directorAccountId: e.target.value })} placeholder="Atlassian accountId" />
          </label>
          <label className="lv-field">
            <span>Director Display Name</span>
            <input className="lv-input" required value={form.directorDisplayName} onChange={(e) => setForm({ ...form, directorDisplayName: e.target.value })} placeholder="Lab Director" />
            <span className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</span>
          </label>
          <div>
            <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Create Laboratory Tenant</button>
          </div>
        </form>
      </div>

      <div className="lv-card">
        <h3 className="lv-card-title">Registered Laboratories ({labs.length})</h3>
        {loading ? (
          <p className="lv-muted">Loading laboratories…</p>
        ) : labs.length === 0 ? (
          <p className="lv-muted">No laboratories registered yet. Use the form above to onboard the first tenant.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Slug</th>
                  <th>Timezone</th>
                  <th>Status</th>
                  <th>Onboarding</th>
                  <th>Support Access</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {labs.map((lab) => (
                  <tr key={lab.id}>
                    <td><strong>{lab.name}</strong></td>
                    <td className="lv-mono">{lab.slug}</td>
                    <td className="lv-mono">{lab.timezone}</td>
                    <td><span className="lv-badge">{lab.status}</span></td>
                    <td className="lv-tabular">{lab.onboardingState.completedSteps.length} / 10 steps</td>
                    <td>{lab.supportAccessEnabled ? 'Opt-in Read-Only' : 'Off'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {lab.status !== 'live' && (
                          <button type="button" className="lv-btn lv-btn-sm" onClick={() => void handleStatus(lab.id, 'live')}>
                            Activate
                          </button>
                        )}
                        {lab.status !== 'suspended' && (
                          <button type="button" className="lv-btn lv-btn-sm" onClick={() => void handleStatus(lab.id, 'suspended')}>
                            Suspend
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
