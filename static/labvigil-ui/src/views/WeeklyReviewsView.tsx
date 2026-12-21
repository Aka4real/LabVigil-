import { useEffect, useState } from 'react';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

interface WeeklyReviewsViewProps {
  labId: string;
}

const ATTESTATION_TEXT = "I have reviewed this week's QC and approve";

export function WeeklyReviewsView({ labId }: WeeklyReviewsViewProps) {
  const [reviews, setReviews] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [attestChecked, setAttestChecked] = useState(false);
  const [pin, setPin] = useState('');
  const [comment, setComment] = useState('');
  const [amendReason, setAmendReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    if (!labId) return;
    try {
      const res = await qmsApi.listWeeklyReviews(labId);
      setReviews(res.reviews);
      if (!selectedId && res.reviews[0]) setSelectedId(String(res.reviews[0].id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load weekly reviews.');
    }
  };

  useEffect(() => {
    void load();
  }, [labId]);

  const active = reviews.find((r) => String(r.id) === selectedId) ?? null;
  const instrumentIds = (active?.instrumentIds as string[]) ?? [];
  const openedIds = new Set((active?.openedInstrumentIds as string[]) ?? []);
  const allOpened = instrumentIds.length > 0 && instrumentIds.every((id) => openedIds.has(id));
  const isLocked = active?.status === 'signed' || active?.status === 'signed_with_exceptions';

  const handleGenerate = async () => {
    setErr(null);
    setMsg(null);
    try {
      const res = await qmsApi.generateWeeklyReview(labId);
      setMsg(`Weekly review packet ready (${String(res.review.weekStart)}).`);
      await load();
      setSelectedId(String(res.review.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to generate packet.');
    }
  };

  const handleOpenSection = async (instId: string) => {
    if (!active) return;
    try {
      await qmsApi.recordSectionOpened(labId, String(active.id), instId);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not record section view.');
    }
  };

  const handleSign = async (withExceptions: boolean) => {
    if (!active) return;
    setErr(null);
    setMsg(null);
    try {
      await qmsApi.signWeeklyReview({
        labId,
        reviewId: String(active.id),
        attestation: ATTESTATION_TEXT,
        withExceptions,
        comment: comment.trim() || undefined,
        pin: pin.trim() || undefined,
      });
      setMsg('Weekly review signed and permanently locked with SHA-256 snapshot hash.');
      setPin('');
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sign-off failed.');
    }
  };

  const handleAmend = async () => {
    if (!active || !amendReason.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      await qmsApi.amendWeeklyReview(labId, String(active.id), amendReason.trim(), { note: comment.trim() });
      setAmendReason('');
      setMsg('Linked amendment recorded without altering signed snapshot.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Amendment failed.');
    }
  };

  const snap = (active?.snapshot as Record<string, unknown>) ?? null;
  const kpis = (snap?.partA_kpis as Record<string, unknown>) ?? null;

  return (
    <section aria-label="Weekly Director Reviews">
      <div className="lv-card" style={{ marginBottom: 14 }}>
        <div className="lv-card-header">
          <div>
            <h2 className="lv-card-title">Weekly Director Reviews</h2>
            <p className="lv-card-subtitle">Open every instrument section before cryptographic sign-off. Signed weeks are permanently locked.</p>
          </div>
          <button type="button" className="lv-btn lv-btn-primary" onClick={() => void handleGenerate()}>Build Current Week Packet</button>
        </div>
        {msg && <div className="lv-alert lv-alert-success" style={{ marginBottom: 8 }}>{msg}</div>}
        {err && <div className="lv-alert lv-alert-error" style={{ marginBottom: 8 }}>{err}</div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) minmax(0, 1fr)', gap: 14 }}>
        <div className="lv-card">
          <h3 className="lv-card-title" style={{ marginBottom: 8 }}>Packets ({reviews.length})</h3>
          {reviews.length === 0 ? (
            <div className="lv-muted" style={{ fontSize: 13 }}>No weekly reviews generated yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {reviews.map((r) => (
                <button
                  key={String(r.id)}
                  type="button"
                  onClick={() => { setSelectedId(String(r.id)); setAttestChecked(false); }}
                  style={{
                    textAlign: 'left', padding: 10, borderRadius: 8, minHeight: 44, cursor: 'pointer',
                    border: String(r.id) === selectedId ? '2px solid #0F6A53' : '1px solid var(--lv-border, #DCE5E0)',
                    background: String(r.id) === selectedId ? 'rgba(15,106,83,0.06)' : 'transparent',
                  }}
                >
                  <div className="lv-mono" style={{ fontSize: 12, fontWeight: 700 }}>{String(r.weekStart)} → {String(r.weekEnd)}</div>
                  <div className="lv-muted" style={{ fontSize: 11 }}>{String(r.status)}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lv-card">
          {!active ? (
            <div className="lv-muted">Select a review packet to inspect all 6 sections.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <h3 className="lv-card-title">Week {String(active.weekStart)} — {String(active.status)}</h3>
                {Boolean(active.snapshotHash) && (
                  <div className="lv-mono lv-muted" style={{ fontSize: 11 }}>SHA-256: {String(active.snapshotHash)}</div>
                )}
              </div>

              {kpis && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                  <div style={{ padding: 10, border: '1px solid var(--lv-border, #DCE5E0)', borderRadius: 6 }}>
                    <div className="lv-muted" style={{ fontSize: 11 }}>1st-attempt pass</div>
                    <strong className="lv-mono">{String(kpis.firstAttemptPassPct)}%</strong>
                  </div>
                  <div style={{ padding: 10, border: '1px solid var(--lv-border, #DCE5E0)', borderRadius: 6 }}>
                    <div className="lv-muted" style={{ fontSize: 11 }}>Passed after retry</div>
                    <strong className="lv-mono">{String(kpis.passedAfterRetryCount)}</strong>
                  </div>
                  <div style={{ padding: 10, border: '1px solid var(--lv-border, #DCE5E0)', borderRadius: 6 }}>
                    <div className="lv-muted" style={{ fontSize: 11 }}>Missed / Late</div>
                    <strong className="lv-mono">{String(kpis.missedCount)}</strong>
                  </div>
                  <div style={{ padding: 10, border: '1px solid var(--lv-border, #DCE5E0)', borderRadius: 6 }}>
                    <div className="lv-muted" style={{ fontSize: 11 }}>Stock alerts</div>
                    <strong className="lv-mono">{String(kpis.stockAlertsCount)}</strong>
                  </div>
                </div>
              )}

              <div>
                <strong style={{ fontSize: 13 }}>Part B — Instrument Sections (open every section to unlock Sign)</strong>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                  {instrumentIds.map((instId) => {
                    const opened = openedIds.has(instId);
                    return (
                      <button
                        key={instId}
                        type="button"
                        className={`lv-btn ${opened ? 'lv-btn-secondary' : 'lv-btn-primary'}`}
                        onClick={() => void handleOpenSection(instId)}
                      >
                        {opened ? '✓ ' : 'Open '}
                        {instId}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!isLocked ? (
                <div style={{ borderTop: '1px solid var(--lv-border, #DCE5E0)', paddingTop: 12, display: 'grid', gap: 8 }}>
                  <textarea className="lv-input" rows={2} placeholder="Reviewer comments" value={comment} onChange={(e) => setComment(e.target.value)} />
                  <p className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</p>
                  <input className="lv-input lv-mono" type="password" placeholder="Sign-Off PIN (if enabled)" value={pin} onChange={(e) => setPin(e.target.value)} style={{ maxWidth: 240 }} />
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <input type="checkbox" checked={attestChecked} onChange={(e) => setAttestChecked(e.target.checked)} />
                    {ATTESTATION_TEXT}
                  </label>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="lv-btn lv-btn-primary" disabled={!allOpened || !attestChecked} onClick={() => void handleSign(false)}>
                      Sign Off Week
                    </button>
                    <button type="button" className="lv-btn lv-btn-secondary" disabled={!allOpened || !attestChecked} onClick={() => void handleSign(true)}>
                      Sign with Exceptions
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ borderTop: '1px solid var(--lv-border, #DCE5E0)', paddingTop: 12, display: 'grid', gap: 8 }}>
                  <div className="lv-alert lv-alert-success">Permanently signed &amp; locked. Record post-sign corrections as a linked amendment.</div>
                  <input className="lv-input" placeholder="Amendment reason (min 5 chars)" value={amendReason} onChange={(e) => setAmendReason(e.target.value)} />
                  <p className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</p>
                  <button type="button" className="lv-btn lv-btn-secondary" style={{ justifySelf: 'start' }} onClick={() => void handleAmend()}>
                    Add Amendment
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
