import { authApi, type LabInviteDto, type PendingApprovalDto } from '../authApi';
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
  canManagePersonnel?: boolean;
  canManageSettings?: boolean;
}

export function PeopleSettingsView({ labId, canManagePersonnel = false, canManageSettings = false }: PeopleSettingsViewProps) {
  const [lab, setLab] = useState<LabRecordDto | null>(null);
  const [members, setMembers] = useState<LabMembershipDto[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalDto[]>([]);
  const [invites, setInvites] = useState<LabInviteDto[]>([]);
  const [approvalRoles, setApprovalRoles] = useState<Record<string, PresetRole>>({});
  const [linkForm, setLinkForm] = useState({ email: '', displayName: '', role: 'scientist' as PresetRole, department: 'Chemical Pathology' });
  const [generatedLink, setGeneratedLink] = useState<{ label: string; token: string; expiresAt: string } | null>(null);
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
      const [profileRes, peopleRes, jobsRes, pendingRes, invitesRes] = await Promise.all([
        qmsApi.getLabProfile(labId),
        qmsApi.listPersonnel(labId),
        qmsApi.listRecentJobRuns(labId).catch(() => ({ ok: true as const, jobs: [] })),
        (canManagePersonnel ? authApi.listPendingApprovals() : Promise.resolve({ ok: true as const, pending: [] as PendingApprovalDto[] })).catch(() => ({ ok: true as const, pending: [] })),
        (canManagePersonnel ? authApi.listInvites() : Promise.resolve({ ok: true as const, invites: [] as LabInviteDto[] })).catch(() => ({ ok: true as const, invites: [] })),
      ]);
      setLab(profileRes.lab);
      setSettings(profileRes.lab?.settings ?? null);
      setMembers(peopleRes.members);
      setJobRuns(jobsRes.jobs);
      setPendingApprovals(pendingRes.pending);
      setInvites(invitesRes.invites);
      setApprovalRoles((prev) => {
        const next = { ...prev };
        for (const p of pendingRes.pending) {
          if (!next[p.membershipId]) next[p.membershipId] = 'scientist';
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [labId]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied to clipboard.`);
    } catch {
      setNotice(`${label}: ${value}`);
    }
  };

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

  const handleCreateInviteLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await authApi.createInviteLink(linkForm);
      setGeneratedLink({
        label: `Invite link for ${linkForm.displayName} (${linkForm.role.replace(/_/g, ' ')})`,
        token: res.inviteToken,
        expiresAt: res.expiresAt,
      });
      setLinkForm({ email: '', displayName: '', role: 'scientist', department: 'Chemical Pathology' });
      setNotice('Single-use 72-hour invite link generated. Copy and share it with the staff member.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApprovePending = async (item: PendingApprovalDto, issueActivationLink: boolean) => {
    setError(null);
    setNotice(null);
    try {
      const assignedRole = approvalRoles[item.membershipId] ?? 'scientist';
      const res = await authApi.approveStaff({
        membershipId: item.membershipId,
        assignedRole,
        department: item.department ?? undefined,
        issueActivationLink,
      });
      if (res.activationToken && res.expiresAt) {
        setGeneratedLink({
          label: `Login / activation token for ${item.displayName} (${assignedRole.replace(/_/g, ' ')})`,
          token: res.activationToken,
          expiresAt: res.expiresAt,
        });
      }
      setNotice(`Approved ${item.displayName} as ${assignedRole.replace(/_/g, ' ')}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRejectPending = async (membershipId: string, name: string) => {
    setError(null);
    setNotice(null);
    try {
      await authApi.rejectOrSuspendStaff(membershipId);
      setNotice(`Access suspended for ${name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleIssueLoginLink = async (userId: string, name: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await authApi.issueLoginLink(userId);
      setGeneratedLink({
        label: `Password-setup / login token for ${name}`,
        token: res.inviteToken,
        expiresAt: res.expiresAt,
      });
      setNotice(`Issued a single-use 72-hour login token for ${name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setError(null);
    try {
      await authApi.revokeInvite(inviteId);
      setNotice('Invite link revoked.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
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

      {!canManagePersonnel && (
        <div className="lv-banner lv-banner-warn" role="note">
          View-only access — only the Laboratory Director (and Deputy Director where permitted) can add personnel, approve requests, assign roles, issue login links or change laboratory settings.
        </div>
      )}

      <fieldset disabled={!canManagePersonnel} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }} className="lv-stack">
      {lab?.labCode && (
        <div className="lv-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h3 className="lv-card-title">Laboratory Join Code</h3>
            <p className="lv-muted" style={{ fontSize: 13 }}>
              Share this code with staff so they can request an account on the <strong>Join a Lab</strong> screen. Requests stay blocked until you approve them and assign a role.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="lv-meta-tag lv-mono" style={{ fontSize: 16, padding: '6px 14px', fontWeight: 700 }}>{lab.labCode}</span>
            <button type="button" className="lv-btn lv-touch-target" onClick={() => void copyText(lab.labCode!, 'Lab Join Code')}>
              Copy Code
            </button>
          </div>
        </div>
      )}

      {generatedLink && (
        <div className="lv-card" style={{ borderColor: 'var(--lv-accent-border)', background: 'var(--lv-accent-soft)' }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>{generatedLink.label}</div>
          <p className="lv-muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
            Single-use token (valid until {new Date(generatedLink.expiresAt).toLocaleString()}). Share securely — the recipient pastes it under <strong>Invite Link</strong> on the Sign In screen. Shown once only.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input type="text" readOnly className="lv-input lv-mono" style={{ flex: '1 1 280px' }} value={generatedLink.token} aria-label="Generated single-use invite token" />
            <button type="button" className="lv-btn lv-btn-primary lv-touch-target" onClick={() => void copyText(generatedLink.token, 'Invite token')}>
              Copy Token
            </button>
            <button type="button" className="lv-btn lv-touch-target" onClick={() => setGeneratedLink(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {pendingApprovals.length > 0 && (
        <div className="lv-card" style={{ borderColor: 'var(--lv-warn-border)' }}>
          <h3 className="lv-card-title">Pending Staff Approvals ({pendingApprovals.length})</h3>
          <p className="lv-muted" style={{ fontSize: 13 }}>
            Approve each staff request, assign their laboratory role, and optionally issue a fresh single-use login link.
          </p>
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Name / Email</th>
                  <th>Department</th>
                  <th>Assign Role</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingApprovals.map((p) => (
                  <tr key={p.membershipId}>
                    <td>
                      <strong>{p.displayName}</strong>
                      <div className="lv-muted lv-mono" style={{ fontSize: 11.5 }}>{p.email ?? p.userId}</div>
                    </td>
                    <td>{p.department ?? '—'}</td>
                    <td>
                      <select
                        className="lv-select"
                        aria-label={`Assign role for ${p.displayName}`}
                        value={approvalRoles[p.membershipId] ?? 'scientist'}
                        onChange={(e) => setApprovalRoles((prev) => ({ ...prev, [p.membershipId]: e.target.value as PresetRole }))}
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="lv-btn lv-btn-sm lv-btn-primary" onClick={() => void handleApprovePending(p, false)}>
                          Approve
                        </button>
                        <button type="button" className="lv-btn lv-btn-sm" onClick={() => void handleApprovePending(p, true)}>
                          Approve + Link
                        </button>
                        <button type="button" className="lv-btn lv-btn-sm lv-btn-danger" onClick={() => void handleRejectPending(p.membershipId, p.displayName)}>
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="lv-card">
        <h3 className="lv-card-title">Create Staff Invite / Login Link (72h Single-Use)</h3>
        <p className="lv-muted" style={{ fontSize: 13 }}>
          Generate a copyable one-time onboarding token and share it via email, Slack, or WhatsApp. Keeps LabVigil 100% zero-egress (Runs on Atlassian).
        </p>
        <form onSubmit={(e) => void handleCreateInviteLink(e)} className="lv-grid-2col" style={{ gap: 10, marginTop: 10 }}>
          <label className="lv-field">
            <span>Staff Full Name</span>
            <input className="lv-input" required value={linkForm.displayName} onChange={(e) => setLinkForm({ ...linkForm, displayName: e.target.value })} />
          </label>
          <label className="lv-field">
            <span>Work Email</span>
            <input className="lv-input" type="email" required value={linkForm.email} onChange={(e) => setLinkForm({ ...linkForm, email: e.target.value })} />
          </label>
          <label className="lv-field">
            <span>Assigned Role</span>
            <select className="lv-select" value={linkForm.role} onChange={(e) => setLinkForm({ ...linkForm, role: e.target.value as PresetRole })}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </label>
          <label className="lv-field">
            <span>Department</span>
            <input className="lv-input" value={linkForm.department} onChange={(e) => setLinkForm({ ...linkForm, department: e.target.value })} />
          </label>
          <div>
            <button type="submit" className="lv-btn lv-btn-primary lv-touch-target">Generate Invite Link</button>
          </div>
        </form>

        {invites.length > 0 && (
          <div style={{ overflowX: 'auto', marginTop: 14 }}>
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Invitee</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Expires</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {invites.slice(0, 10).map((inv) => (
                  <tr key={inv.id}>
                    <td>
                      <strong>{inv.displayName}</strong>
                      <div className="lv-muted lv-mono" style={{ fontSize: 11.5 }}>{inv.email}</div>
                    </td>
                    <td>{inv.intendedRole.replace(/_/g, ' ')}</td>
                    <td><span className="lv-badge">{inv.status}</span></td>
                    <td className="lv-mono" style={{ fontSize: 11.5 }}>{inv.expiresAt ? new Date(inv.expiresAt).toLocaleDateString() : '—'}</td>
                    <td>
                      {inv.status === 'pending' && (
                        <button type="button" className="lv-btn lv-btn-sm lv-btn-danger" onClick={() => void handleRevokeInvite(inv.id)}>
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="lv-card">
        <h2 className="lv-section-title">Personnel Directory & Roles ({members.length})</h2>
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
                <th>Login Link</th>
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
                  <td>
                    <button
                      type="button"
                      className="lv-btn lv-btn-sm"
                      onClick={() => void handleIssueLoginLink(m.userId, m.displayName)}
                    >
                      Issue Link
                    </button>
                  </td>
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

      </fieldset>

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
          <button type="button" className="lv-btn lv-touch-target" disabled={!canManageSettings} onClick={() => void handleToggleSupport()}>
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
