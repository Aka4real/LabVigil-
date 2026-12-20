import { useCallback, useEffect, useState } from 'react';
import {
  adjudicateLookback,
  getCapaPanelData,
  publishCapaToConfluence,
  ResolverInvokeError,
  updateCapaInvestigation,
} from '../api';
import { triggerBrowserDownload } from '../browserActions';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  CapaPanelDataResponse,
  PublishCapaToConfluenceResponse,
  RcvMethod,
} from '../types';

interface CapaPanelViewProps {
  issueKey?: string | null;
  compactPanel?: boolean;
  onDataChanged?: () => Promise<void>;
}

export function CapaPanelView({
  issueKey,
  compactPanel = false,
  onDataChanged,
}: CapaPanelViewProps) {
  const [data, setData] = useState<CapaPanelDataResponse | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | undefined>(issueKey ?? undefined);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  const [rootCauseDraft, setRootCauseDraft] = useState('');
  const [correctiveDraft, setCorrectiveDraft] = useState('');
  const [aggCountDraft, setAggCountDraft] = useState('0');
  const [rcvMethod, setRcvMethod] = useState<RcvMethod>('SYMMETRIC');
  const [retestDrafts, setRetestDrafts] = useState<Record<string, string>>({});
  const [newAccToken, setNewAccToken] = useState('ACC-2026-0412');
  const [newAccOrig, setNewAccOrig] = useState('6.8');
  const [newAccRetest, setNewAccRetest] = useState('7.4');
  const [newAccNotify, setNewAccNotify] = useState(false);
  const [publishResult, setPublishResult] = useState<PublishCapaToConfluenceResponse | null>(null);

  useEffect(() => {
    if (issueKey) {
      setSelectedKey(issueKey);
    }
  }, [issueKey]);

  const loadPanel = useCallback(async (targetKey?: string) => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const res = await getCapaPanelData({ issueKey: targetKey });
      setData(res);
      if (res.capa) {
        setRootCauseDraft(res.capa.rootCause ?? '');
        setCorrectiveDraft(res.capa.correctiveAction ?? '');
        setAggCountDraft(String(res.capa.aggregateSpecimenCount ?? 0));
        const nextDrafts: Record<string, string> = {};
        for (const spec of res.specimens) {
          nextDrafts[spec.accessionToken] =
            spec.retestValue !== null ? String(spec.retestValue) : String(spec.originalValue);
        }
        setRetestDrafts(nextDrafts);
      }
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPanel(selectedKey);
  }, [loadPanel, selectedKey]);

  const refreshAfterMutation = async (targetKey: string) => {
    await loadPanel(targetKey);
    if (onDataChanged) {
      await onDataChanged();
    }
  };

  if (loading && !data) {
    return (
      <div className="lv-card">
        <p className="lv-card-subtitle">Loading CAPA governance panel…</p>
      </div>
    );
  }

  if (!data || !data.found || !data.capa || !data.gate) {
    return (
      <div className="lv-card">
        <h3 className="lv-card-title">LabVigil CAPA Release Gate</h3>
        <p className="lv-card-subtitle" style={{ marginTop: '6px' }}>
          No LabVigil CAPA record is currently linked{selectedKey ? ` to ${selectedKey}` : ''}. Seed demo data in the LabVigil Global Console or trigger a Westgard rejection / EP26 quarantine to link a CAPA.
        </p>
      </div>
    );
  }

  const { capa, assay, specimens, gate, allCapas } = data;

  const handleSaveRca = async () => {
    setBusyAction('saveRca');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await updateCapaInvestigation({
        jiraIssueKey: capa.jiraIssueKey,
        rootCause: rootCauseDraft,
        correctiveAction: correctiveDraft,
        aggregateSpecimenCount: Number(aggCountDraft) || 0,
      });
      await refreshAfterMutation(res.capa.jiraIssueKey);
      setInfoBanner('Investigation documentation saved and Release Gate re-evaluated.');
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorBanner(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorBanner(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdjudicate = async (
    accessionToken: string,
    originalValue: number,
    markClinicianNotified: boolean,
  ) => {
    const rawVal = Number(retestDrafts[accessionToken]);
    if (!Number.isFinite(rawVal) || rawVal <= 0) {
      setErrorBanner(`Enter a valid positive numeric retest value for ${accessionToken}.`);
      return;
    }
    setBusyAction(`rcv-${accessionToken}`);
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await adjudicateLookback({
        jiraIssueKey: capa.jiraIssueKey,
        accessionToken,
        originalValue,
        retestValue: rawVal,
        method: rcvMethod,
        markClinicianNotified,
      });
      await refreshAfterMutation(capa.jiraIssueKey);
      setInfoBanner(
        markClinicianNotified
          ? `Corrected report issued and clinician notification logged for ${accessionToken}.`
          : `RCV lookback evaluated for ${accessionToken}: ${res.specimen.disposition.replace(/_/g, ' ')}.`,
      );
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddOpaqueAccession = async () => {
    const token = newAccToken.trim();
    const orig = Number(newAccOrig);
    const retest = Number(newAccRetest);
    if (!token || !Number.isFinite(orig) || orig <= 0 || !Number.isFinite(retest) || retest <= 0) {
      setErrorBanner('Enter a valid opaque accession token (zero PHI) and positive numeric original/retest values.');
      return;
    }
    setBusyAction('add-accession');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await adjudicateLookback({
        jiraIssueKey: capa.jiraIssueKey,
        accessionToken: token,
        originalValue: orig,
        retestValue: retest,
        method: rcvMethod,
        markClinicianNotified: newAccNotify,
      });
      await refreshAfterMutation(capa.jiraIssueKey);
      const pctText = res.specimen.pctShift !== null ? `${res.specimen.pctShift.toFixed(2)}%` : 'N/A';
      const rcvText = res.specimen.rcvThresholdPct !== null ? `${res.specimen.rcvThresholdPct.toFixed(2)}%` : 'N/A';
      setInfoBanner(
        `Evaluated opaque accession ${token}: Δ=${pctText} vs RCV ${rcvText} → ${res.specimen.disposition.replace(/_/g, ' ')}.`,
      );
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorBanner(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorBanner(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteLookback = async () => {
    setBusyAction('lookbackComplete');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      await updateCapaInvestigation({
        jiraIssueKey: capa.jiraIssueKey,
        lookbackCompleted: true,
      });
      await refreshAfterMutation(capa.jiraIssueKey);
      setInfoBanner('Patient-impact lookback flagged completed.');
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSignOff = async () => {
    setBusyAction('signOff');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await updateCapaInvestigation({
        jiraIssueKey: capa.jiraIssueKey,
        signOff: true,
      });
      await refreshAfterMutation(res.capa.jiraIssueKey);
      setInfoBanner(
        res.gate.allowed
          ? `Supervisory sign-off recorded. ${capa.jiraIssueKey} now satisfies all CAPA Release Gate criteria.`
          : `Supervisory sign-off recorded, but Release Gate still requires: ${res.gate.missingRequirements.join(', ')}.`,
      );
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreFlightCheck = () => {
    setInfoBanner(null);
    if (gate.allowed) {
      setErrorBanner(null);
      setInfoBanner(
        `PRE-FLIGHT PASSED: Jira workflow validator will allow ${capa.jiraIssueKey} transition to Done.`,
      );
    } else {
      setErrorBanner(
        `CAPA_GATE_BLOCKED (Jira Workflow Transition Denied): ${gate.errorMessage ?? gate.missingRequirements.join(' | ')}`,
      );
    }
  };

  const handlePublishConfluence = async () => {
    setBusyAction('confluence');
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      const res = await publishCapaToConfluence({ jiraIssueKey: capa.jiraIssueKey });
      setPublishResult(res);
      await refreshAfterMutation(capa.jiraIssueKey);
      setInfoBanner(
        res.published
          ? `Published closed-loop CAPA Evidence Pack to Confluence (${res.spaceKey ?? 'Space'}).`
          : `Confluence unavailable on this host (${res.reason ?? 'fallback'}). Evidence Pack is ready below for Markdown/JSON export.`,
      );
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  };

  const rovoPrompt = `Investigate LabVigil CAPA ${capa.jiraIssueKey} (${assay?.code ?? 'LAB_WIDE'}, source ${capa.sourceType}). Summarize Westgard rules, EP26 cumulative reagent lot contributing clues, RCV lookback status, and remaining deterministic CAPA Release Gate prerequisites without PHI.`;

  return (
    <div className={compactPanel ? 'lv-panel-shell lv-stack' : 'lv-stack'}>
      {/* Header card */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <div className="lv-actions-row">
              <h3 className="lv-card-title lv-mono">{capa.jiraIssueKey}</h3>
              <StatusBadge status={capa.sourceType} />
              <StatusBadge
                status={gate.allowed ? 'IN_CONTROL' : 'OUT_OF_CONTROL'}
                label={gate.allowed ? 'GATE READY FOR DONE' : 'CAPA GATE BLOCKED'}
              />
            </div>
            <p className="lv-card-subtitle">
              {assay ? `${assay.code} (${assay.name})` : 'Laboratory-wide'} • {capa.isoClause} • {capa.cliaCitation}
            </p>
          </div>

          <div className="lv-actions-row">
            {allCapas.length > 1 && !issueKey && (
              <select
                aria-label="Select CAPA issue"
                className="lv-select"
                style={{ width: 'auto' }}
                value={capa.jiraIssueKey}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                {allCapas.map((c) => (
                  <option key={c.id} value={c.jiraIssueKey}>
                    {c.jiraIssueKey} ({c.sourceType})
                  </option>
                ))}
              </select>
            )}
            <RovoLaunchButton compact prompt={rovoPrompt} label="Ask QA Director" />
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              onClick={handlePreFlightCheck}
            >
              Test Workflow Gate
            </button>
          </div>
        </div>

        {errorBanner && (
          <div className="lv-alert lv-alert-danger" style={{ marginBottom: '10px' }}>
            {errorBanner}
          </div>
        )}
        {infoBanner && (
          <div className="lv-alert lv-alert-ok" style={{ marginBottom: '10px' }}>
            {infoBanner}
          </div>
        )}

        {/* Deterministic Checklist */}
        <div className="lv-stack" style={{ gap: '8px' }}>
          {gate.checklist.map((item) => (
            <div
              key={item.id}
              className={`lv-checklist-item ${item.passed ? 'is-pass' : 'is-fail'}`}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: '12.5px' }}>{item.label}</div>
                <div style={{ fontSize: '11.5px', color: 'var(--lv-text-secondary)' }}>
                  {item.detail}
                </div>
                <div className="lv-mono" style={{ fontSize: '10.5px', color: 'var(--lv-text-muted)' }}>
                  {item.citation}
                </div>
              </div>
              <StatusBadge
                status={item.passed ? 'PASS' : 'REJECT'}
                label={item.passed ? 'Satisfied' : 'Required'}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Contributing Investigation Clues */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h4 className="lv-card-title">Contributing Investigation Factors</h4>
            <p className="lv-card-subtitle">
              Deterministic clues surfaced for review (human QA sign-off determines final root cause)
            </p>
          </div>
        </div>
        {capa.suspectedFactors.length === 0 ? (
          <div className="lv-alert">No upstream EP26 drift or cold-chain clues flagged for this CAPA.</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '18px' }}>
            {capa.suspectedFactors.map((clue, idx) => (
              <li key={idx} style={{ marginBottom: '4px', fontSize: '12px' }}>
                {clue}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Root Cause & Corrective Action Form */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h4 className="lv-card-title">Root Cause &amp; Corrective Action (ISO 15189 Clause 8.7)</h4>
            <p className="lv-card-subtitle">
              Substantive explanation required — bare "clerical error" and HIPAA PHI identifiers are rejected.
            </p>
          </div>
        </div>
        <div className="lv-stack">
          <div className="lv-field">
            <label className="lv-label" htmlFor="lv-rca-input">
              Investigated Root Cause (Zero-PHI)
            </label>
            <textarea
              id="lv-rca-input"
              className="lv-textarea"
              placeholder="e.g., Cumulative reagent lot drift across LOT-HBA1C-04 (+5.86% vs Lot #1) exceeded CD (4.00%) following Lot-3->Lot-4 carryover."
              value={rootCauseDraft}
              onChange={(e) => setRootCauseDraft(e.target.value)}
            />
          </div>
          <div className="lv-field">
            <label className="lv-label" htmlFor="lv-ca-input">
              Corrective &amp; Preventive Action (Zero-PHI)
            </label>
            <textarea
              id="lv-ca-input"
              className="lv-textarea"
              placeholder="e.g., Quarantined LOT-HBA1C-04, recalibrated analyzer to reference lot, completed RCV patient lookback, updated EP26 cumulative limit gate."
              value={correctiveDraft}
              onChange={(e) => setCorrectiveDraft(e.target.value)}
            />
          </div>
          <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
            <div className="lv-field" style={{ width: '210px' }}>
              <label className="lv-label" htmlFor="lv-agg-count">
                Bracketed Specimen Count (LIS Total)
              </label>
              <input
                id="lv-agg-count"
                type="number"
                min={0}
                className="lv-input lv-mono"
                value={aggCountDraft}
                onChange={(e) => setAggCountDraft(e.target.value)}
              />
            </div>
            <div className="lv-actions-row">
              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={busyAction !== null}
                onClick={handleSaveRca}
              >
                {busyAction === 'saveRca' ? 'Validating & Saving…' : 'Save RCA & Action'}
              </button>
              <button
                type="button"
                className="lv-btn"
                disabled={busyAction !== null}
                onClick={handleSignOff}
              >
                {busyAction === 'signOff'
                  ? 'Signing…'
                  : capa.reviewerSignedAt
                    ? 'Refresh Supervisor Sign-Off'
                    : 'Supervisor Sign-Off'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Zero-PHI RCV Patient-Impact Lookback Table */}
      <div className="lv-card">
        <div className="lv-card-header">
          <div>
            <h4 className="lv-card-title">Zero-PHI Patient-Impact Lookback (42 CFR 493.1291(k))</h4>
            <p className="lv-card-subtitle">
              Bracket: {capa.bracketStartTs ?? 'N/A'} → {capa.bracketEndTs ?? 'N/A'} • Opaque accessions only
            </p>
          </div>
          <div className="lv-actions-row">
            <select
              aria-label="RCV calculation method"
              className="lv-select"
              style={{ width: 'auto' }}
              value={rcvMethod}
              onChange={(e) => setRcvMethod(e.target.value as RcvMethod)}
            >
              <option value="SYMMETRIC">Symmetric 95% RCV</option>
              <option value="LOG_NORMAL">Asymmetric Log-Normal RCV</option>
            </select>
            {!capa.lookbackCompleted && (
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                disabled={busyAction !== null}
                onClick={handleCompleteLookback}
              >
                Mark Lookback Complete
              </button>
            )}
          </div>
        </div>

        <div className="lv-alert" style={{ marginBottom: '10px' }}>
          <div className="lv-alert-title">Evaluate / Add Opaque Patient Accession (Zero-PHI RCV Lookback)</div>
          <div
            className="lv-actions-row"
            style={{ marginTop: '6px', flexWrap: 'wrap', gap: '8px', alignItems: 'flex-end' }}
          >
            <div className="lv-field" style={{ minWidth: '150px' }}>
              <label className="lv-label" htmlFor="lv-new-acc-token">
                Opaque Accession Token
              </label>
              <input
                id="lv-new-acc-token"
                className="lv-input lv-mono"
                placeholder="ACC-2026-0412"
                value={newAccToken}
                onChange={(e) => setNewAccToken(e.target.value)}
              />
            </div>
            <div className="lv-field" style={{ width: '110px' }}>
              <label className="lv-label" htmlFor="lv-new-acc-orig">
                Original Value
              </label>
              <input
                id="lv-new-acc-orig"
                type="number"
                step="0.01"
                className="lv-input lv-mono"
                value={newAccOrig}
                onChange={(e) => setNewAccOrig(e.target.value)}
              />
            </div>
            <div className="lv-field" style={{ width: '110px' }}>
              <label className="lv-label" htmlFor="lv-new-acc-retest">
                Retest Value
              </label>
              <input
                id="lv-new-acc-retest"
                type="number"
                step="0.01"
                className="lv-input lv-mono"
                value={newAccRetest}
                onChange={(e) => setNewAccRetest(e.target.value)}
              />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', paddingBottom: '6px' }}>
              <input
                type="checkbox"
                checked={newAccNotify}
                onChange={(e) => setNewAccNotify(e.target.checked)}
              />
              Clinician Notified
            </label>
            <button
              type="button"
              className="lv-btn lv-btn-sm lv-btn-primary"
              disabled={busyAction !== null}
              onClick={handleAddOpaqueAccession}
            >
              {busyAction === 'add-accession' ? 'Evaluating RCV…' : 'Evaluate & Save Accession'}
            </button>
          </div>
        </div>

        {specimens.length === 0 ? (
          <div className="lv-alert">
            No individual opaque lookback accession tokens attached to {capa.jiraIssueKey} (aggregate count: {capa.aggregateSpecimenCount}).
          </div>
        ) : (
          <div className="lv-table-wrap">
            <table className="lv-table">
              <thead>
                <tr>
                  <th>Accession Token</th>
                  <th>Original</th>
                  <th>Retest</th>
                  <th>% Shift</th>
                  <th>95% RCV</th>
                  <th>Disposition</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {specimens.map((s) => {
                  const needsNotification =
                    s.disposition === 'CORRECTED_REPORT_REQUIRED' ||
                    (s.exceedsRcv && !s.clinicianNotifiedAt);
                  return (
                    <tr key={s.id}>
                      <td className="lv-mono" style={{ fontWeight: 600 }}>
                        {s.accessionToken}
                      </td>
                      <td className="lv-mono">{s.originalValue.toFixed(2)}</td>
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          aria-label={`Retest value for ${s.accessionToken}`}
                          className="lv-input lv-mono"
                          style={{ width: '82px', padding: '4px 6px' }}
                          value={retestDrafts[s.accessionToken] ?? ''}
                          onChange={(e) =>
                            setRetestDrafts((prev) => ({
                              ...prev,
                              [s.accessionToken]: e.target.value,
                            }))
                          }
                        />
                      </td>
                      <td className="lv-mono">
                        {s.pctShift !== null
                          ? `${s.pctShift > 0 ? '+' : ''}${s.pctShift.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="lv-mono">±{s.rcvThresholdPct.toFixed(2)}%</td>
                      <td>
                        <StatusBadge status={s.disposition} />
                        {s.clinicianNotifiedAt && (
                          <div className="lv-mono" style={{ fontSize: '10px', color: 'var(--lv-text-muted)', marginTop: '2px' }}>
                            Notified {s.clinicianNotifiedAt.slice(0, 10)}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="lv-actions-row">
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => handleAdjudicate(s.accessionToken, s.originalValue, false)}
                          >
                            Eval RCV
                          </button>
                          {needsNotification && (
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm lv-btn-danger"
                              disabled={busyAction !== null}
                              onClick={() => handleAdjudicate(s.accessionToken, s.originalValue, true)}
                            >
                              Issue Corrected Report
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confluence / Inspection Export Footer */}
      <div className="lv-card lv-card-compact">
        <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
          <div>
            <strong style={{ fontSize: '12.5px' }}>Closed-Loop Evidence Record</strong>
            <div className="lv-mono" style={{ fontSize: '11px', color: 'var(--lv-text-muted)' }}>
              Statutory Retain Until: {capa.retentionUntil}
              {capa.confluencePageUrl ? ` • Confluence: ${capa.confluencePageUrl}` : ''}
            </div>
          </div>
          <div className="lv-actions-row">
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              disabled={busyAction !== null}
              onClick={handlePublishConfluence}
            >
              {busyAction === 'confluence' ? 'Publishing…' : 'Publish to Confluence'}
            </button>
            {publishResult && (
              <>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${capa.jiraIssueKey}-evidence.md`,
                      publishResult.pack.markdown,
                      'text/markdown;charset=utf-8',
                    )
                  }
                >
                  Download .md
                </button>
                <button
                  type="button"
                  className="lv-btn lv-btn-sm"
                  onClick={() =>
                    triggerBrowserDownload(
                      `${capa.jiraIssueKey}-evidence.json`,
                      JSON.stringify(publishResult.pack.jsonPayload, null, 2),
                      'application/json;charset=utf-8',
                    )
                  }
                >
                  Download .json
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
