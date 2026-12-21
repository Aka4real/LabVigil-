import { useEffect, useState } from 'react';
import { FailureInvestigatorPanel, type InvestigatorPanelData } from '../components/FailureInvestigatorPanel';
import { GlossaryTooltip } from '../components/GlossaryTooltip';
import { EN_COPY } from '../i18n/en';
import { qmsApi } from '../qmsApi';

interface TicketsWorkbenchViewProps {
  labId: string;
}

const ROOT_CAUSE_OPTIONS = [
  { value: '', label: 'Select confirmed root cause…' },
  { value: 'reagent', label: 'Reagent' },
  { value: 'control_material', label: 'Control material' },
  { value: 'calibration', label: 'Calibration' },
  { value: 'instrument', label: 'Instrument / Equipment' },
  { value: 'technique', label: 'Technique / Procedural' },
  { value: 'environment', label: 'Environment / Cold chain' },
  { value: 'other', label: 'Other (documented)' },
];

export function TicketsWorkbenchView({ labId }: TicketsWorkbenchViewProps) {
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof qmsApi.getTicketDetail>> | null>(null);
  const [commentText, setCommentText] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [correctiveAction, setCorrectiveAction] = useState('');
  const [preventiveAction, setPreventiveAction] = useState('');
  const [needsReview, setNeedsReview] = useState<'yes' | 'no'>('no');
  const [impactNotes, setImpactNotes] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadList = async () => {
    if (!labId) return;
    try {
      const res = await qmsApi.listTickets(labId, statusFilter || undefined);
      setTickets(res.tickets);
      if (!selectedId && res.tickets[0]) {
        setSelectedId(String(res.tickets[0].id));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load tickets.');
    }
  };

  const loadDetail = async (id: string) => {
    try {
      const res = await qmsApi.getTicketDetail(labId, id);
      setDetail(res);
      setRootCause(String(res.ticket.rootCause ?? ''));
      setCorrectiveAction(String(res.ticket.correctiveAction ?? ''));
      setPreventiveAction(String(res.ticket.preventiveAction ?? ''));
      const pi = res.ticket.patientImpact as { needsReview?: 'yes' | 'no'; notes?: string } | null;
      setNeedsReview(pi?.needsReview ?? 'no');
      setImpactNotes(pi?.notes ?? '');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load ticket detail.');
    }
  };

  useEffect(() => {
    void loadList();
  }, [labId, statusFilter]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId]);

  const active = detail?.ticket;

  const handleAck = async () => {
    if (!selectedId) return;
    setErr(null);
    setMsg(null);
    try {
      await qmsApi.acknowledgeTicket(labId, selectedId);
      setMsg('Ticket acknowledged.');
      await loadDetail(selectedId);
      await loadList();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Acknowledge failed.');
    }
  };

  const handleToggleChecklist = async (key: string) => {
    if (!selectedId || !active) return;
    const prev = (active.checklist as Record<string, boolean>) ?? {};
    const next = { ...prev, [key]: !prev[key] };
    try {
      await qmsApi.updateTicketInvestigation({ labId, ticketId: selectedId, checklist: next });
      await loadDetail(selectedId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Checklist save failed.');
    }
  };

  const handleSaveCapa = async () => {
    if (!selectedId) return;
    setErr(null);
    setMsg(null);
    try {
      await qmsApi.updateTicketInvestigation({
        labId,
        ticketId: selectedId,
        rootCause: rootCause || null,
        correctiveAction,
        preventiveAction,
        patientImpact: { needsReview, notes: impactNotes, countReviewed: 0, countRepeated: 0 },
      });
      setMsg('Investigation & CAPA saved.');
      await loadDetail(selectedId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed.');
    }
  };

  const handleAddComment = async () => {
    if (!selectedId || !commentText.trim()) return;
    setErr(null);
    try {
      await qmsApi.addTicketComment(labId, selectedId, commentText.trim());
      setCommentText('');
      await loadDetail(selectedId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Comment failed.');
    }
  };

  const handleClose = async () => {
    if (!selectedId) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await qmsApi.resolveAndCloseTicket(labId, selectedId);
      setMsg(
        res.selfClosureWarning
          ? 'Ticket closed with self-closure audit flag recorded.'
          : res.assayClearedForRoutineUse
            ? 'Ticket closed. Investigation Resolved · QC Acceptable · Assay Cleared for Routine Use.'
            : 'Ticket closed.',
      );
      await loadDetail(selectedId);
      await loadList();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Close blocked.');
    }
  };

  return (
    <section aria-label="Investigations and Tickets">
      <div className="lv-card" style={{ marginBottom: 14 }}>
        <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 className="lv-card-title">
              Investigations &amp; <GlossaryTooltip term="CAPA" />
            </h2>
            <p className="lv-card-subtitle">
              Track QC escalations, 60-minute SLA timers, 6-category troubleshooting checklists, patient-impact reviews, and assay unlocks.
            </p>
          </div>
          <select aria-label="Filter ticket status" className="lv-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="investigating">Investigating</option>
            <option value="closed">Closed</option>
          </select>
        </div>
        {msg && <div className="lv-alert lv-alert-success" style={{ marginBottom: 8 }}>{msg}</div>}
        {err && <div className="lv-alert lv-alert-error" style={{ marginBottom: 8 }}>{err}</div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) minmax(0, 1fr)', gap: 14 }}>
        <div className="lv-card">
          <h3 className="lv-card-title" style={{ marginBottom: 8 }}>Queue ({tickets.length})</h3>
          {tickets.length === 0 ? (
            <div className="lv-muted" style={{ fontSize: 13 }}>No tickets found.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {tickets.map((t) => {
                const id = String(t.id);
                const selected = id === selectedId;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSelectedId(id)}
                    style={{
                      textAlign: 'left',
                      padding: 10,
                      borderRadius: 8,
                      border: selected ? '2px solid #0F6A53' : '1px solid var(--lv-border, #DCE5E0)',
                      background: selected ? 'rgba(15,106,83,0.06)' : 'transparent',
                      cursor: 'pointer',
                      minHeight: 44,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <strong className="lv-mono">{String(t.number)}</strong>
                      <span className="lv-badge">{String(t.severity)}</span>
                    </div>
                    <div style={{ fontSize: 13, marginTop: 2 }}>{String(t.title)}</div>
                    <div className="lv-muted" style={{ fontSize: 11 }}>Status: {String(t.status)} · Esc L{String(t.escalationLevel ?? 0)}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!active ? (
            <div className="lv-card lv-muted">Select a ticket to view investigation details.</div>
          ) : (
            <>
              <div className="lv-card">
                <div className="lv-card-header">
                  <div>
                    <h3 className="lv-card-title">{String(active.number)} — {String(active.title)}</h3>
                    <p className="lv-card-subtitle">
                      Severity: {String(active.severity)} · Status: {String(active.status)} · Escalation level: {String(active.escalationLevel ?? 0)}
                      {active.jiraIssueKey ? ` · Jira: ${String(active.jiraIssueKey)}` : ''}
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {active.status === 'open' && (
                      <button type="button" className="lv-btn lv-btn-secondary" onClick={() => void handleAck()}>Acknowledge</button>
                    )}
                    {active.status !== 'closed' && (
                      <button type="button" className="lv-btn lv-btn-primary" onClick={() => void handleClose()}>Resolve &amp; Close</button>
                    )}
                  </div>
                </div>
              </div>

              {Boolean(active.suspects) && (
                <FailureInvestigatorPanel data={active.suspects as InvestigatorPanelData} />
              )}

              <div className="lv-card">
                <h3 className="lv-card-title" style={{ marginBottom: 8 }}>6-Category Troubleshooting Checklist</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                  {detail?.checklistCatalog.map((cat) => (
                    <div key={cat.code} style={{ border: '1px solid var(--lv-border, #DCE5E0)', borderRadius: 6, padding: 10 }}>
                      <strong style={{ fontSize: 12 }}>{cat.code}. {cat.category}</strong>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                        {cat.items.map((item) => {
                          const key = `${cat.code}:${item}`;
                          const checked = Boolean(((active.checklist as Record<string, boolean>) ?? {})[key]);
                          return (
                            <label key={key} style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}>
                              <input type="checkbox" checked={checked} onChange={() => void handleToggleChecklist(key)} />
                              {item}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lv-card">
                <h3 className="lv-card-title" style={{ marginBottom: 8 }}>Confirmed Root Cause, CAPA &amp; Patient-Impact Review</h3>
                <div style={{ display: 'grid', gap: 10 }}>
                  <select aria-label="Confirmed root cause" className="lv-input" value={rootCause} onChange={(e) => setRootCause(e.target.value)}>
                    {ROOT_CAUSE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <textarea aria-label="Corrective action" className="lv-input" rows={2} placeholder="Immediate corrective action taken" value={correctiveAction} onChange={(e) => setCorrectiveAction(e.target.value)} />
                  <textarea aria-label="Preventive action" className="lv-input" rows={2} placeholder="Preventive action to stop recurrence" value={preventiveAction} onChange={(e) => setPreventiveAction(e.target.value)} />
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 600 }}>Do patient results since the last accepted QC need review or repeat?</label>
                    <select aria-label="Patient impact review needed" className="lv-input" style={{ marginLeft: 8 }} value={needsReview} onChange={(e) => setNeedsReview(e.target.value as 'yes' | 'no')}>
                      <option value="no">No</option>
                      <option value="yes">Yes — review / repeat required</option>
                    </select>
                  </div>
                  <textarea aria-label="Patient impact notes" className="lv-input" rows={2} placeholder="Patient-impact review notes (use opaque accession codes only)" value={impactNotes} onChange={(e) => setImpactNotes(e.target.value)} />
                  <p className="lv-safety-hint">{EN_COPY.freeTextSafetyHint}</p>
                  <button type="button" className="lv-btn lv-btn-primary" style={{ justifySelf: 'start' }} onClick={() => void handleSaveCapa()}>
                    Save Investigation
                  </button>
                </div>
              </div>

              <div className="lv-card">
                <h3 className="lv-card-title" style={{ marginBottom: 8 }}>Comments &amp; Timeline</h3>
                <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                  <input className="lv-input" style={{ flex: 1 }} placeholder="Add de-identified comment" value={commentText} onChange={(e) => setCommentText(e.target.value)} />
                  <button type="button" className="lv-btn lv-btn-secondary" onClick={() => void handleAddComment()}>Post</button>
                </div>
                <p className="lv-safety-hint" style={{ marginBottom: 10 }}>{EN_COPY.freeTextSafetyHint}</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                  {detail?.comments.map((c) => (
                    <div key={c.id} style={{ borderBottom: '1px solid var(--lv-border, #DCE5E0)', paddingBottom: 4 }}>
                      <strong>{c.authorAccountId}</strong> <span className="lv-muted">({c.createdAt.slice(0, 16)})</span>: {c.body}
                    </div>
                  ))}
                  {detail?.events.map((ev) => (
                    <div key={ev.id} className="lv-muted">
                      [{ev.createdAt.slice(0, 16)}] {ev.eventType} by {ev.actorAccountId}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
