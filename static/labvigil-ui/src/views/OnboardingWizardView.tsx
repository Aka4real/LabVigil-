import { useCallback, useEffect, useState } from 'react';
import { LabRecordDto, qmsApi } from '../qmsApi';
import { EN_COPY } from '../i18n/en';

const STEPS = [
  { step: 1, title: 'Create laboratory profile', detail: 'Name, address, accreditation/licence number, country, timezone, week start day.' },
  { step: 2, title: 'Invite personnel', detail: 'Add staff via Atlassian Jira User Picker or bulk CSV upload.' },
  { step: 3, title: 'Assign roles & bench scopes', detail: 'Configure 9 positions, granular capabilities, and analyzer assignments.' },
  { step: 4, title: 'Configure departments', detail: 'Chemical Pathology enabled by default; enable Haematology and additional units.' },
  { step: 5, title: 'Register equipment & slots', detail: 'Add Selectra ProM / AutoBio / custom analyzers, QC schedule slots, and duty staff.' },
  { step: 6, title: 'Configure panels & assays', detail: 'Clone starter catalog presets (LFT, FLP) or create custom measurable assays.' },
  { step: 7, title: 'Register QC materials & targets', detail: 'Enter control lots, levels, and provisional Mean/SD or range limits.' },
  { step: 8, title: 'Register reagents & calibrators', detail: 'Log opening batches, shelf expiry dates, opened dates, and onboard stability.' },
  { step: 9, title: 'Configure rules & alerts', detail: 'Select Westgard mode, retry limits, SLA hop timers, and stock alert levels.' },
  { step: 10, title: 'Verify & Go Live', detail: 'Confirm steps 1–6 are complete to activate scheduled QC and notifications.' },
];

interface OnboardingWizardViewProps {
  labId: string;
  canManage?: boolean;
  onNavigate?: (tab: string) => void;
}

export function OnboardingWizardView({ labId, canManage = false, onNavigate }: OnboardingWizardViewProps) {
  const [lab, setLab] = useState<LabRecordDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await qmsApi.getLabProfile(labId);
      setLab(res.lab);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [labId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleStep = async (step: number, completed: boolean) => {
    setError(null);
    try {
      const res = await qmsApi.saveOnboardingStep(labId, step, completed);
      setLab(res.lab);
      setNotice(`Saved onboarding step ${step}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleGoLive = async () => {
    setError(null);
    try {
      const res = await qmsApi.goLiveLab(labId);
      setLab(res.lab);
      setNotice('Laboratory is now live. Scheduled QC checks and alerts are enabled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const completed = lab?.onboardingState.completedSteps ?? [];
  const pct = Math.round((completed.length / 10) * 100);
  const readyForLive = [1, 2, 3, 4, 5, 6].every((s) => completed.includes(s));

  return (
    <section className="lv-stack" aria-label="Laboratory Onboarding Wizard">
      <div className="lv-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="lv-section-title">10-Step Laboratory Onboarding Wizard</h2>
            <p className="lv-muted">
              Progress saves after each step so you can pause and resume later. Complete steps 1–6 to go live.
            </p>
          </div>
          <span className="lv-badge lv-tabular">{pct}% complete ({completed.length}/10)</span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{ height: 10, borderRadius: 999, background: 'var(--lv-surface-well)', overflow: 'hidden', margin: '12px 0' }}
        >
          <div style={{ width: `${pct}%`, height: '100%', background: 'var(--lv-accent)' }} />
        </div>

        {!canManage && (
          <div className="lv-banner lv-banner-warn" role="note">
            View-only — only the Laboratory Director can mark onboarding steps complete or take the laboratory live.
          </div>
        )}
        {error && <div className="lv-banner lv-banner-danger" role="alert">{error}</div>}
        {notice && <div className="lv-banner lv-banner-ok" role="status">{notice}</div>}

        <ol className="lv-stack" style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', gap: 8 }}>
          {STEPS.map((item) => {
            const done = completed.includes(item.step);
            return (
              <li
                key={item.step}
                className="lv-card"
                style={{
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  borderColor: done ? 'var(--lv-ok-border)' : 'var(--lv-border)',
                  background: done ? 'var(--lv-ok-bg)' : 'var(--lv-surface)',
                }}
              >
                <div style={{ flex: 1, minWidth: 220 }}>
                  <strong>{item.step}. {item.title}</strong>
                  <div className="lv-muted" style={{ fontSize: 13 }}>{item.detail}</div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {item.step === 2 && onNavigate && (
                    <button type="button" className="lv-btn lv-btn-sm" onClick={() => onNavigate('people')}>Open People</button>
                  )}
                  {(item.step === 5 || item.step === 6) && onNavigate && (
                    <button type="button" className="lv-btn lv-btn-sm" onClick={() => onNavigate('setup')}>Open Setup</button>
                  )}
                  {(item.step === 7 || item.step === 8) && onNavigate && (
                    <button type="button" className="lv-btn lv-btn-sm" onClick={() => onNavigate('stock')}>Open Stock</button>
                  )}
                  <button
                    type="button"
                    className={`lv-btn lv-btn-sm lv-touch-target ${done ? '' : 'lv-btn-primary'}`}
                    disabled={!canManage}
                    onClick={() => void toggleStep(item.step, !done)}
                  >
                    {done ? 'Completed (Undo)' : 'Mark Complete'}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        <div style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <span className="lv-muted" style={{ fontSize: 13 }}>
            {EN_COPY.compliancePosture}
          </span>
          <button
            type="button"
            className="lv-btn lv-btn-primary lv-touch-target"
            disabled={!canManage || !readyForLive || lab?.status === 'live'}
            onClick={() => void handleGoLive()}
          >
            {lab?.status === 'live' ? 'Laboratory Is Live' : 'Verify & Go Live'}
          </button>
        </div>
      </div>
    </section>
  );
}
