import { useCallback, useEffect, useState } from 'react';
import {
  LabMembershipDto,
  LabRecordDto,
  LabSettingsDto,
  PresetRole,
  qmsApi,
} from '../qmsApi';
import { EN_COPY } from '../i18n/en';

const ROLE_OPTIONS: PresetRole[] = [
  'director',
  'deputy_director',
  'quality_manager',
  'senior_scientist',
  'scientist',
  'new_scientist',
  'technician',
  'inventory_officer',
];

interface PeopleSettingsViewProps {
  labId: string;
}

export function PeopleSettingsView({ labId }: PeopleSettingsViewProps) {
  const [lab, setLab] = useState<LabRecordDto | null>(null);
  const [members, setMembers] = useState<LabMembershipDto[]>([]);
  const [settings, setSettings] = useState<LabSettingsDto | null>(null);
  const [invite, setInvite] = useState({ userId: '', displayName: '', role: 'scientist' as PresetRole, department: 'Chemical Pathology' });
  const [jiraQuery, setJiraQuery] = useState('');
  const [jiraResults, setJiraResults] = useState<Array<{ accountId: string; displayName: string }>>([]);
  const [pin, setPin] = useState('');
  const [jobRuns, setJobRuns] = useState<Array<{ id: string; jobName: string; windowKey: string; status: string; startedAt: string; finishedAt: string | null }>>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [profileRes, peopleRes, jobsRes] = await Promise.all([
        qmsApi.getLabProfile(labId),
        qmsApi.listPersonnel(labId),
        qmsApi.listRecentJobRuns(labId).catch(() => ({ ok: true as const, jobs: [] })),
      ]);
      setLab(profileRes.lab);
      setSettings(profileRes.lab?.settings ?? null);
      setMembers(peopleRes.members);
      setJobRuns(jobsRes.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [labId]);

  const refreshJobs = async () => {
    setLoadingJobs(true);
    try {
      const jobsRes = await qmsApi.listRecentJobRuns(labId).catch(() => ({ ok: true as const, jobs: [] }));
      setJobRuns(jobsRes.jobs);
    } finally {
      setLoadingJobs(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const handleSearchJira = async () => {
    const res = await qmsApi.searchJiraUsers(jiraQuery);
    setJiraResults(res.users);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await qmsApi.invitePersonnel({ labId, ...invite });
      setNotice(`Added ${invite.displayName} as ${invite.role}.`);
      setInvite({ userId: '', displayName: '', role: 'scientist', department: 'Chemical Pathology' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRoleChange = async (membershipId: string, role: PresetRole) => {
    setError(null);
    try {
      await qmsApi.updateMembership(labId, membershipId, { role });
      setNotice('Role updated and audited.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError(null);
    try {
      const res = await qmsApi.updateLabSettings(labId, settings);
      setLab(res.lab);
      setSettings(res.lab.settings);
      setNotice('Laboratory operational settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await qmsApi.setSignoffPin(labId, pin);
      setPin('');
      setNotice('Lab Sign-Off PIN configured (salted scrypt hash stored).');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleSupport = async () => {
    if (!lab) return;
    setError(null);
    try {
      const res = await qmsApi.toggleSupportAccess(labId, !lab.supportAccessEnabled, 24);
      setLab(res.lab);
      setNotice(
        res.lab.supportAccessEnabled
          ? 'Read-only Platform Support access enabled for 24 hours.'
          : 'Platform Support access revoked.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="lv-stack" aria-label="People and Laboratory Settings">
      {error && <div className="lv-banner lv-banner-danger" role="alert">{error}</div>}
      {notice && <div className="lv-banner lv-banner-ok" role="status">{notice}</div>}

      <div className="lv-card">
        <h2 className="lv-section-title">Personnel Directory & Roles</h2>
        <p className="lv-muted">
          Assign organizational positions and bench scopes. Every role change is checked server-side and recorded in the audit ledger.
        </p>

        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <input
            className="lv-input"
            style={{ flex: '1 1 220px' }}
            placeholder="Search Atlassian Jira users by name…"
            value={jiraQuery}
            onChange={(e) => setJiraQuery(e.target.value)}
          />
          <button type="button" className="lv-btn lv-touch-target" onClick={() => void handleSearchJira()}>
            Search Jira Users
          </button>
        </div>
        {jiraResults.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {jiraResults.map((u) => (
              <button
                key={u.accountId}
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() => setInvite({ ...invite, userId: u.accountId, displayName: u.displayName })}
              >
                Use {u.displayName}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={(e) => void handleInvite(e)} className="lv-grid-2col" style={{ gap: 10, marginTop: 12 }}>
          <label className="lv-field">
            <span>Atlassian Account ID</span>
            <input className="lv-input lv-mono" required value={invite.userId} onChange={(e) => setInvite({ ...invite, userId: e.target.value })} />
          </label>
          <label className="lv-field">
            <span>Display Name</span>
            <input className="lv-input" required value={invite.displayName} onChange={(e) => setInvite({ ...invite, displayName: e.target.value })} />
            <span className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</span>
          </label>
          <label className="lv-field">
            <span>Role</span>
            <select className="lv-select" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as PresetRole })}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </label>
          <label className="lv-field">
            <span>Department</span>
            <input className="lv-input" value={invite.department} onChange={(e) => setInvite({ ...invite, department: e.target.value })} />
          </label>
          <div>
            <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Add Personnel</button>
          </div>
        </form>

        <div style={{ overflowX: 'auto', marginTop: 14 }}>
          <table className="lv-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Account ID</th>
                <th>Department</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td><strong>{m.displayName}</strong></td>
                  <td className="lv-mono">{m.userId}</td>
                  <td>{m.department ?? '—'}</td>
                  <td>
                    <select
                      className="lv-select"
                      aria-label={`Role for ${m.displayName}`}
                      value={m.role}
                      onChange={(e) => void handleRoleChange(m.id, e.target.value as PresetRole)}
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
                      ))}
                    </select>
                  </td>
                  <td><span className="lv-badge">{m.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {settings && (
        <form onSubmit={(e) => void handleSaveSettings(e)} className="lv-card lv-stack">
          <h3 className="lv-card-title">Laboratory Operational Settings</h3>
          <div className="lv-grid-3col" style={{ gap: 10 }}>
            <label className="lv-field">
              <span>Default max retries</span>
              <input className="lv-input lv-tabular" type="number" min={0} max={5} value={settings.default_max_retries} onChange={(e) => setSettings({ ...settings, default_max_retries: Number(e.target.value) })} />
            </label>
            <label className="lv-field">
              <span>Ticket ack SLA (minutes)</span>
              <input className="lv-input lv-tabular" type="number" min={5} value={settings.ticket_ack_minutes} onChange={(e) => setSettings({ ...settings, ticket_ack_minutes: Number(e.target.value) })} />
            </label>
            <label className="lv-field">
              <span>Weekly review due (days)</span>
              <input className="lv-input lv-tabular" type="number" min={1} value={settings.review_due_days} onChange={(e) => setSettings({ ...settings, review_due_days: Number(e.target.value) })} />
            </label>
            <label className="lv-field">
              <span>Low-stock warning (%)</span>
              <input className="lv-input lv-tabular" type="number" min={1} max={90} value={settings.alert_pct_1} onChange={(e) => setSettings({ ...settings, alert_pct_1: Number(e.target.value) })} />
            </label>
            <label className="lv-field">
              <span>Critical-stock alert (%)</span>
              <input className="lv-input lv-tabular" type="number" min={1} max={80} value={settings.alert_pct_2} onChange={(e) => setSettings({ ...settings, alert_pct_2: Number(e.target.value) })} />
            </label>
            <label className="lv-field">
              <span>Back-date gate (hours)</span>
              <input className="lv-input lv-tabular" type="number" min={1} max={168} value={settings.backdate_gate_hours} onChange={(e) => setSettings({ ...settings, backdate_gate_hours: Number(e.target.value) })} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={settings.require_cal_countersign} onChange={(e) => setSettings({ ...settings, require_cal_countersign: e.target.checked })} />
              Require countersign for Tech/New Scientist calibrations
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={settings.block_qc_without_calibration} onChange={(e) => setSettings({ ...settings, block_qc_without_calibration: e.target.checked })} />
              Block QC without valid calibration
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={settings.require_signoff_pin} onChange={(e) => setSettings({ ...settings, require_signoff_pin: e.target.checked })} />
              Require Lab Sign-Off PIN on weekly sign-off
            </label>
          </div>
          <div>
            <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Save Settings</button>
          </div>
        </form>
      )}

      <div className="lv-grid-2col" style={{ gap: 14 }}>
        <form onSubmit={(e) => void handleSavePin(e)} className="lv-card lv-stack">
          <h3 className="lv-card-title">Personal Sign-Off PIN</h3>
          <p className="lv-muted" style={{ fontSize: 13 }}>Stored as a salted scrypt hash. Locks for 15 minutes after 5 failed attempts.</p>
          <input
            className="lv-input lv-mono"
            type="password"
            inputMode="numeric"
            pattern="\d{4,8}"
            placeholder="4–8 digits"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            required
          />
          <button type="submit" className="lv-btn lv-touch-target">Set Sign-Off PIN</button>
        </form>

        <div className="lv-card lv-stack">
          <h3 className="lv-card-title">Platform Support Access</h3>
          <p className="lv-muted" style={{ fontSize: 13 }}>
            Currently: <strong>{lab?.supportAccessEnabled ? 'Enabled (Read-Only)' : 'Disabled'}</strong>. Platform Admins never get write access.
          </p>
          <button type="button" className="lv-btn lv-touch-target" onClick={() => void handleToggleSupport()}>
            {lab?.supportAccessEnabled ? 'Revoke Support Access' : 'Grant 24h Read-Only Access'}
          </button>
        </div>
      </div>

      <div className="lv-card lv-stack">
        <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 className="lv-card-title">Scheduled Job Health</h3>
            <p className="lv-muted" style={{ fontSize: 13, margin: 0 }}>
              Tracks the 7 idempotent Forge scheduledTrigger jobs across <code>fiveMinute</code> (QC event generation, ticket escalation timers), <code>hour</code> (stock watch, calibration watch, weekly review builder, daily digest), and <code>day</code> (audit chain check) cadences.
            </p>
          </div>
          <button
            type="button"
            className="lv-btn lv-touch-target"
            disabled={loadingJobs}
            onClick={() => void refreshJobs()}
          >
            {loadingJobs ? 'Refreshing…' : 'Refresh Job Health'}
          </button>
        </div>

        {jobRuns.length === 0 ? (
          <div className="lv-well" style={{ fontSize: 13 }}>
            No scheduled job executions recorded yet for this laboratory. Once Forge triggers run (every 5 minutes, hourly, or daily), each idempotent window key and status appears here.
          </div>
        ) : (
          <div className="lv-table-wrap">
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Window Key</th>
                  <th>Status</th>
                  <th>Started</th>
                  <th>Finished</th>
                </tr>
              </thead>
              <tbody>
                {jobRuns.map((j) => (
                  <tr key={j.id}>
                    <td className="lv-mono"><strong>{j.jobName}</strong></td>
                    <td className="lv-mono">{j.windowKey}</td>
                    <td><span className="lv-badge">{j.status}</span></td>
                    <td className="lv-mono">{j.startedAt}</td>
                    <td className="lv-mono">{j.finishedAt ?? '—'}</td>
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
