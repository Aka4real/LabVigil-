import { useEffect, useState } from 'react';
import { authApi, type AuthSessionDto, type InvitePreviewDto } from '../authApi';
import { LabVigilMarkIcon, ShieldCheckIcon } from '../components/Icons';

type AuthMode = 'signin' | 'register_lab' | 'join_lab' | 'accept_invite';

interface AuthPortalViewProps {
  onAuthenticated: (session: AuthSessionDto, options?: { isNewLab?: boolean; labCode?: string }) => void;
  initialNotice?: string | null;
}

const DEFAULT_DEPARTMENTS = ['Chemical Pathology', 'Haematology', 'Immunoassay', 'Microbiology', 'POCT'];

function detectInviteFromUrl(): string {
  try {
    const search = new URLSearchParams(window.location.search).get('invite');
    if (search) return search;
    const hashMatch = window.location.hash.match(/invite=([A-Za-z0-9_-]+)/);
    if (hashMatch?.[1]) return hashMatch[1];
  } catch {
    // ignore restricted URL access
  }
  return '';
}

export function AuthPortalView({ onAuthenticated, initialNotice }: AuthPortalViewProps) {
  const detectedInvite = detectInviteFromUrl();
  const [mode, setMode] = useState<AuthMode>(detectedInvite ? 'accept_invite' : 'signin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);

  // Sign In state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Register New Lab state
  const [labName, setLabName] = useState('');
  const [country, setCountry] = useState('NG');
  const [timezone, setTimezone] = useState('Africa/Lagos');
  const [accreditationNo, setAccreditationNo] = useState('');
  const [labType, setLabType] = useState('Clinical Diagnostic');
  const [selectedDepts, setSelectedDepts] = useState<string[]>(['Chemical Pathology']);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  // Join Existing Lab state
  const [joinLabCode, setJoinLabCode] = useState('');
  const [joinFullName, setJoinFullName] = useState('');
  const [joinEmail, setJoinEmail] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinDepartment, setJoinDepartment] = useState('Chemical Pathology');
  const [joinDesignation, setJoinDesignation] = useState('');

  // Accept Invite state
  const [inviteInput, setInviteInput] = useState(detectedInvite);
  const [invitePreview, setInvitePreview] = useState<InvitePreviewDto | null>(null);
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  useEffect(() => {
    if (!detectedInvite) return;
    authApi
      .previewInvite(detectedInvite)
      .then((res) => {
        setInvitePreview(res.invite);
        setInviteDisplayName(res.invite.displayName);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to preview invite link.');
      });
  }, [detectedInvite]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await authApi.signIn(email, password);
      onAuthenticated(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterLab = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await authApi.registerLab({
        labName,
        country,
        timezone,
        accreditationNo: accreditationNo.trim() || undefined,
        labType,
        departments: selectedDepts.length > 0 ? selectedDepts : ['Chemical Pathology'],
        adminName,
        adminEmail,
        adminPassword,
      });
      onAuthenticated(res.session, { isNewLab: true, labCode: res.labCode });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create laboratory account.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinLab = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await authApi.requestStaffJoin({
        labCode: joinLabCode,
        fullName: joinFullName,
        email: joinEmail,
        password: joinPassword,
        department: joinDepartment,
        designation: joinDesignation.trim() || undefined,
      });
      setNotice(res.message);
      setJoinPassword('');
      setMode('signin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit join request.');
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewInvite = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await authApi.previewInvite(inviteInput);
      setInvitePreview(res.invite);
      setInviteDisplayName(res.invite.displayName);
    } catch (err) {
      setInvitePreview(null);
      setError(err instanceof Error ? err.message : 'Invalid invite link or token.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await authApi.acceptInvite({
        tokenOrUrl: inviteInput,
        displayName: inviteDisplayName.trim() || undefined,
        password: invitePassword,
      });
      onAuthenticated(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invite link.');
    } finally {
      setBusy(false);
    }
  };

  const toggleDept = (dept: string) => {
    setSelectedDepts((prev) =>
      prev.includes(dept) ? prev.filter((d) => d !== dept) : [...prev, dept],
    );
  };

  return (
    <div className="lv-app" style={{ minHeight: '100vh', justifyContent: 'center', alignItems: 'center', padding: '24px 14px' }}>
      <div className="lv-card" style={{ width: '100%', maxWidth: mode === 'register_lab' ? 680 : 480, padding: '26px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <span className="lv-brand-mark">
            <LabVigilMarkIcon size={38} />
          </span>
          <div>
            <h1 className="lv-brand-title" style={{ fontSize: 22 }}>LabVigil</h1>
            <p className="lv-brand-sub">
              Laboratory Quality Management System · Zero-PHI · Runs on Atlassian
            </p>
          </div>
        </div>

        <div className="lv-subtabs" role="tablist" aria-label="Account access mode" style={{ marginBottom: 16 }}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            className={`lv-subtab lv-touch-target ${mode === 'signin' ? 'is-active' : ''}`}
            onClick={() => switchMode('signin')}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register_lab'}
            className={`lv-subtab lv-touch-target ${mode === 'register_lab' ? 'is-active' : ''}`}
            onClick={() => switchMode('register_lab')}
          >
            Register New Lab
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'join_lab'}
            className={`lv-subtab lv-touch-target ${mode === 'join_lab' ? 'is-active' : ''}`}
            onClick={() => switchMode('join_lab')}
          >
            Join a Lab
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'accept_invite'}
            className={`lv-subtab lv-touch-target ${mode === 'accept_invite' ? 'is-active' : ''}`}
            onClick={() => switchMode('accept_invite')}
          >
            Invite Link
          </button>
        </div>

        {error && (
          <div className="lv-alert lv-alert-danger" role="alert" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}
        {notice && (
          <div className="lv-alert lv-alert-ok" role="status" style={{ marginBottom: 14 }}>
            {notice}
          </div>
        )}

        {mode === 'signin' && (
          <form className="lv-stack" onSubmit={(e) => void handleSignIn(e)} style={{ gap: 12 }}>
            <div>
              <h2 className="lv-card-title" style={{ fontSize: 18 }}>Sign in to your laboratory</h2>
              <p className="lv-card-subtitle">
                Every QC run, review, and approval is recorded immutably under your signed-in profile.
              </p>
            </div>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Work Email</span>
              <input
                type="email"
                className="lv-input"
                autoComplete="email"
                required
                placeholder="name@yourlab.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Password</span>
              <input
                type="password"
                className="lv-input"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="lv-btn lv-btn-primary lv-btn-block lv-touch-target"
              disabled={busy}
            >
              {busy ? 'Signing in…' : 'Sign In'}
            </button>
            <div className="lv-muted" style={{ fontSize: 12.5, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
              <span>New laboratory? <button type="button" className="lv-btn lv-btn-sm" onClick={() => switchMode('register_lab')}>Create lab account</button></span>
              <span>Have an invite? <button type="button" className="lv-btn lv-btn-sm" onClick={() => switchMode('accept_invite')}>Use invite link</button></span>
            </div>
          </form>
        )}

        {mode === 'register_lab' && (
          <form className="lv-stack" onSubmit={(e) => void handleRegisterLab(e)} style={{ gap: 14 }}>
            <div>
              <h2 className="lv-card-title" style={{ fontSize: 18 }}>Onboard a new laboratory</h2>
              <p className="lv-card-subtitle">
                Creates a fresh, completely isolated laboratory workspace. You will be registered as the Laboratory Administrator (`director`) and guided into the 10-step setup wizard.
              </p>
            </div>

            <div className="lv-grid-2col" style={{ gap: 10 }}>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Laboratory Name</span>
                <input
                  type="text"
                  className="lv-input"
                  required
                  placeholder="e.g. Crestview Medical Diagnostics"
                  value={labName}
                  onChange={(e) => setLabName(e.target.value)}
                />
              </label>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Facility Type</span>
                <select className="lv-input" value={labType} onChange={(e) => setLabType(e.target.value)}>
                  <option value="Clinical Diagnostic">Clinical Diagnostic</option>
                  <option value="Hospital Laboratory">Hospital Laboratory</option>
                  <option value="Reference Laboratory">Reference Laboratory</option>
                  <option value="Point-of-Care Network">Point-of-Care Network</option>
                </select>
              </label>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Country Code</span>
                <input
                  type="text"
                  className="lv-input"
                  required
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                />
              </label>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Timezone</span>
                <input
                  type="text"
                  className="lv-input"
                  required
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                />
              </label>
            </div>

            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Licence / Accreditation No. (optional)</span>
              <input
                type="text"
                className="lv-input"
                placeholder="e.g. ISO-15189-XXXX"
                value={accreditationNo}
                onChange={(e) => setAccreditationNo(e.target.value)}
              />
            </label>

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Departments</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {DEFAULT_DEPARTMENTS.map((dept) => {
                  const active = selectedDepts.includes(dept);
                  return (
                    <button
                      key={dept}
                      type="button"
                      className={`lv-btn lv-btn-sm ${active ? 'lv-btn-primary' : ''}`}
                      onClick={() => toggleDept(dept)}
                    >
                      {active ? '✓ ' : ''}{dept}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lv-well lv-stack" style={{ gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Laboratory Administrator Account</div>
              <div className="lv-grid-2col" style={{ gap: 10 }}>
                <label className="lv-stack" style={{ gap: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Full Name</span>
                  <input
                    type="text"
                    className="lv-input"
                    required
                    placeholder="Dr. Full Name"
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                  />
                </label>
                <label className="lv-stack" style={{ gap: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Administrator Email</span>
                  <input
                    type="email"
                    className="lv-input"
                    required
                    autoComplete="email"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                  />
                </label>
              </div>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Password (min. 8 chars, letters &amp; numbers)</span>
                <input
                  type="password"
                  className="lv-input"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                />
              </label>
            </div>

            <button
              type="submit"
              className="lv-btn lv-btn-primary lv-btn-block lv-touch-target"
              disabled={busy}
            >
              {busy ? 'Creating laboratory…' : 'Create Laboratory & Start Onboarding'}
            </button>
          </form>
        )}

        {mode === 'join_lab' && (
          <form className="lv-stack" onSubmit={(e) => void handleJoinLab(e)} style={{ gap: 12 }}>
            <div>
              <h2 className="lv-card-title" style={{ fontSize: 18 }}>Request to join your laboratory</h2>
              <p className="lv-card-subtitle">
                Enter the Lab Join Code provided by your Laboratory Administrator. After submitting, your admin will approve you and assign your role before you can sign in.
              </p>
            </div>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Lab Join Code</span>
              <input
                type="text"
                className="lv-input lv-mono"
                required
                placeholder="LV-XXXXXX"
                value={joinLabCode}
                onChange={(e) => setJoinLabCode(e.target.value.toUpperCase())}
              />
            </label>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Full Name</span>
              <input
                type="text"
                className="lv-input"
                required
                value={joinFullName}
                onChange={(e) => setJoinFullName(e.target.value)}
              />
            </label>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Work Email</span>
              <input
                type="email"
                className="lv-input"
                required
                value={joinEmail}
                onChange={(e) => setJoinEmail(e.target.value)}
              />
            </label>
            <div className="lv-grid-2col" style={{ gap: 10 }}>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Department</span>
                <select className="lv-input" value={joinDepartment} onChange={(e) => setJoinDepartment(e.target.value)}>
                  {DEFAULT_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </label>
              <label className="lv-stack" style={{ gap: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Job Title (optional)</span>
                <input
                  type="text"
                  className="lv-input"
                  placeholder="e.g. Medical Lab Scientist"
                  value={joinDesignation}
                  onChange={(e) => setJoinDesignation(e.target.value)}
                />
              </label>
            </div>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Create Password (min. 8 chars, letters &amp; numbers)</span>
              <input
                type="password"
                className="lv-input"
                required
                minLength={8}
                autoComplete="new-password"
                value={joinPassword}
                onChange={(e) => setJoinPassword(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="lv-btn lv-btn-primary lv-btn-block lv-touch-target"
              disabled={busy}
            >
              {busy ? 'Submitting request…' : 'Submit Access Request'}
            </button>
          </form>
        )}

        {mode === 'accept_invite' && (
          <form className="lv-stack" onSubmit={(e) => void handleAcceptInvite(e)} style={{ gap: 12 }}>
            <div>
              <h2 className="lv-card-title" style={{ fontSize: 18 }}>Accept your staff invite link</h2>
              <p className="lv-card-subtitle">
                Paste the invite link or token shared by your Laboratory Administrator to activate your account and assigned role.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="lv-input lv-mono"
                style={{ flex: 1 }}
                required
                placeholder="Paste invite link or token…"
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
              />
              <button
                type="button"
                className="lv-btn lv-touch-target"
                disabled={busy || !inviteInput.trim()}
                onClick={() => void handlePreviewInvite()}
              >
                Verify
              </button>
            </div>

            {invitePreview && (
              <div className="lv-well" style={{ fontSize: 13 }}>
                <div><strong>Laboratory:</strong> {invitePreview.labName}</div>
                <div><strong>Account:</strong> {invitePreview.email}</div>
                <div><strong>Assigned Role:</strong> {invitePreview.roleLabel}</div>
                <div><strong>Department:</strong> {invitePreview.department}</div>
              </div>
            )}

            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Your Full Name</span>
              <input
                type="text"
                className="lv-input"
                value={inviteDisplayName}
                onChange={(e) => setInviteDisplayName(e.target.value)}
                placeholder="Confirm full name"
              />
            </label>
            <label className="lv-stack" style={{ gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Set Password (min. 8 chars, letters &amp; numbers)</span>
              <input
                type="password"
                className="lv-input"
                required
                minLength={8}
                autoComplete="new-password"
                value={invitePassword}
                onChange={(e) => setInvitePassword(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="lv-btn lv-btn-primary lv-btn-block lv-touch-target"
              disabled={busy || !inviteInput.trim()}
            >
              {busy ? 'Activating account…' : 'Activate Account & Sign In'}
            </button>
          </form>
        )}

        <div className="lv-muted" style={{ marginTop: 18, paddingTop: 12, borderTop: '1px solid var(--lv-border-subtle)', fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheckIcon size={14} />
          <span>Designed to support ISO 15189-style record keeping and review. Zero patient PHI.</span>
        </div>
      </div>
    </div>
  );
}
