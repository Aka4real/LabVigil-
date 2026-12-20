import { useEffect, useMemo, useState } from 'react';
import {
  quarantineReagentLot,
  ResolverInvokeError,
  verifyCandidateLot,
} from '../api';
import { Ep26DriftSvg } from '../components/Ep26DriftSvg';
import {
  ChevronRightIcon,
  FlaskIcon,
  PlusIcon,
  ShieldCheckIcon,
  TrashIcon,
} from '../components/Icons';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  FullComplianceSnapshot,
  VerifyCandidateLotResponse,
} from '../types';
import {
  formatShortDate,
  formatSigned,
  getAssayFriendlyName,
  getAssayUnit,
} from '../utils/formatters';

interface ReagentLotsEp26ViewProps {
  snapshot: FullComplianceSnapshot;
  selectedAssayCode: string;
  onSelectAssayCode: (code: string) => void;
  onSnapshotChanged: () => Promise<void>;
  onNavigateToCapa?: (issueKey: string) => void;
}

interface PairDraft {
  accessionToken: string;
  oldValue: string;
  newValue: string;
}

export function ReagentLotsEp26View({
  snapshot,
  selectedAssayCode,
  onSelectAssayCode,
  onSnapshotChanged,
  onNavigateToCapa,
}: ReagentLotsEp26ViewProps) {
  const assay = useMemo(
    () =>
      snapshot.assays.find((a) => a.code === selectedAssayCode) ??
      snapshot.assays[0],
    [snapshot.assays, selectedAssayCode],
  );

  const assayLots = useMemo(
    () =>
      snapshot.reagentLots
        .filter((l) => l.assayId === assay.id)
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder),
    [snapshot.reagentLots, assay.id],
  );
  const studies = snapshot.ltlvStudiesByAssay[assay.code] ?? [];
  const limitVersions = snapshot.limitVersionsByAssay[assay.code] ?? [];
  const unit = getAssayUnit(assay.code);

  const cdPct = Number((0.5 * assay.teaPct).toFixed(2));
  const rlPct = Number((0.6 * cdPct).toFixed(2));
  const latestLot = assayLots[assayLots.length - 1] ?? null;
  const quarantinedAssayLots = assayLots.filter((l) => l.status.includes('QUARANTINED'));

  const [candidateLotNumber, setCandidateLotNumber] = useState(
    `LOT-${assay.code}-${String(assayLots.length + 1).padStart(2, '0')}-CAND`,
  );
  const [supplier, setSupplier] = useState(
    latestLot?.supplier ?? 'Reference Reagents',
  );
  const [pairs, setPairs] = useState<PairDraft[]>([
    { accessionToken: 'EP26-EVAL-01', oldValue: '6.00', newValue: '6.03' },
    { accessionToken: 'EP26-EVAL-02', oldValue: '7.50', newValue: '7.54' },
    { accessionToken: 'EP26-EVAL-03', oldValue: '9.20', newValue: '9.24' },
  ]);

  useEffect(() => {
    const nextLotNum = `LOT-${assay.code}-${String(assayLots.length + 1).padStart(2, '0')}-CAND`;
    const latest = assayLots[assayLots.length - 1];
    setCandidateLotNumber(nextLotNum);
    if (latest?.supplier) {
      setSupplier(latest.supplier);
    }
    const l1 =
      limitVersions.find((v) => v.levelNo === 1 && !v.effectiveTo) ??
      limitVersions[0];
    const l2 =
      limitVersions.find((v) => v.levelNo === 2 && !v.effectiveTo) ??
      limitVersions[1] ??
      l1;
    if (l1 && l2) {
      const low = l1.targetMean;
      const high = l2.targetMean;
      const mid = (low + high) / 2;
      setPairs([
        {
          accessionToken: `EP26-${assay.code}-01`,
          oldValue: low.toFixed(2),
          newValue: (low * 1.005).toFixed(2),
        },
        {
          accessionToken: `EP26-${assay.code}-02`,
          oldValue: mid.toFixed(2),
          newValue: (mid * 1.005).toFixed(2),
        },
        {
          accessionToken: `EP26-${assay.code}-03`,
          oldValue: high.toFixed(2),
          newValue: (high * 1.005).toFixed(2),
        },
      ]);
    }
    setEvalRes(null);
    setErrorMsg(null);
  }, [assay.code, assayLots.length]);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [evalRes, setEvalRes] = useState<VerifyCandidateLotResponse | null>(null);
  const [quarantineBanner, setQuarantineBanner] = useState<{
    lotNumber: string;
    capaKey: string;
  } | null>(null);

  const handleVerifyCandidate = async () => {
    setBusy(true);
    setErrorMsg(null);
    setEvalRes(null);
    try {
      const parsedPairs = pairs.map((p) => ({
        accessionToken: p.accessionToken.trim(),
        oldValue: Number(p.oldValue),
        newValue: Number(p.newValue),
      }));
      const res = await verifyCandidateLot({
        assayCode: assay.code,
        candidateLotNumber: candidateLotNumber.trim(),
        supplier: supplier.trim(),
        pairedSamples: parsedPairs,
      });
      setEvalRes(res);
      await onSnapshotChanged();
    } catch (error) {
      if (error instanceof ResolverInvokeError) {
        setErrorMsg(`${error.errorCode}: ${error.message}`);
      } else {
        setErrorMsg(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuarantineLot = async (lotId: string, lotNumber: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await quarantineReagentLot({
        lotId,
        reason: `CLSI EP26 cumulative drift quarantine triggered from Quality Console for ${assay.code} (${lotNumber}).`,
      });
      setQuarantineBanner({
        lotNumber: res.lot.lotNumber,
        capaKey: res.capa.jiraIssueKey,
      });
      await onSnapshotChanged();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lv-stack">
      {/* 1. Unified Assay Roster Bar */}
      <section className="lv-roster-bar" aria-label="Select assay for reagent lot review">
        <div className="lv-roster-header">
          <span className="lv-section-eyebrow">
            Reagent Lot Genealogy by Assay ({snapshot.assays.length})
          </span>
          <RovoLaunchButton
            compact
            label="Explain Lot Drift"
            prompt={`Inspect CLSI EP26-Ed2 pairwise vs cumulative reagent lot drift for ${assay.code}. Explain why Lot #4 (+1.85% pairwise, +5.86% cumulative vs Lot #1) violates Critical Difference CD (4.00%) while passing pairwise RL (2.40%).`}
          />
        </div>

        <div className="lv-assay-roster" role="tablist" aria-label="Assay lot selector">
          {snapshot.assays.map((item) => {
            const isSelected = item.code === assay.code;
            const itemLots = snapshot.reagentLots.filter((l) => l.assayId === item.id);
            const itemHolds = itemLots.filter((l) => l.status.includes('QUARANTINED')).length;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`lv-assay-card ${isSelected ? 'is-selected' : ''} ${
                  itemHolds > 0 ? 'is-locked' : ''
                }`}
                onClick={() => onSelectAssayCode(item.code)}
              >
                <div className="lv-assay-card-top">
                  <span className="lv-assay-code-wrap">
                    <span
                      className={`lv-status-orb ${
                        itemHolds > 0 ? 'is-warn' : ''
                      }`}
                    />
                    <span className="lv-assay-code">{item.code}</span>
                  </span>
                  <span className="lv-assay-sigma">
                    {item.ep26Exempt
                      ? 'Exempt'
                      : itemHolds > 0
                        ? `${itemHolds} Hold`
                        : `${itemLots.length} Lot${itemLots.length === 1 ? '' : 's'}`}
                  </span>
                </div>
                <div className="lv-assay-name">
                  {getAssayFriendlyName(item.code, item.name)}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Symmetric 4-Column Lot Health KPI Strip */}
      <section className="lv-kpi-grid" aria-label={`${assay.code} reagent lot summary`}>
        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Latest Reagent Lot</span>
            {latestLot && <StatusBadge status={latestLot.status} compact />}
          </div>
          <div className="lv-metric-value lv-mono" style={{ fontSize: '18px' }}>
            {latestLot?.lotNumber ?? 'None'}
          </div>
          <div className="lv-metric-note">
            {latestLot ? `${latestLot.supplier} · ${latestLot.storageUnitId}` : 'No lots logged'}
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Stepwise Pairwise Bias</span>
            <span className="lv-meta-tag lv-mono">RL ±{rlPct.toFixed(2)}%</span>
          </div>
          <div className="lv-metric-value lv-mono">
            {latestLot ? formatSigned(latestLot.pairwiseBiasPct, 2, '%') : '0.00%'}
          </div>
          <div className="lv-metric-note">
            Shift vs. immediately preceding reagent lot
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Compounded Multi-Lot Drift</span>
            <span className="lv-meta-tag lv-mono">CD ±{cdPct.toFixed(2)}%</span>
          </div>
          <div
            className="lv-metric-value lv-mono"
            style={{
              color:
                latestLot && !assay.ep26Exempt && Math.abs(latestLot.cumulativeDriftPct) > cdPct
                  ? 'var(--lv-danger)'
                  : undefined,
            }}
          >
            {latestLot ? formatSigned(latestLot.cumulativeDriftPct, 2, '%') : '0.00%'}
          </div>
          <div className="lv-metric-note">
            Total accumulated bias vs. Baseline Lot #1
          </div>
        </div>

        <div className="lv-metric-tile">
          <div className="lv-metric-top">
            <span className="lv-metric-label">Genealogy &amp; Holds</span>
            <span className="lv-meta-tag lv-mono">{studies.length} LTLV</span>
          </div>
          <div className="lv-metric-value lv-mono">
            {assayLots.length} Lots · {quarantinedAssayLots.length} Hold
          </div>
          <div className="lv-metric-note">
            {assay.ep26Exempt
              ? 'Coagulation ISI/MNPT exemption'
              : `TEa ±${assay.teaPct.toFixed(2)}% (${assay.goalPack.replace('_', ' ')})`}
          </div>
        </div>
      </section>

      {errorMsg && <div className="lv-alert lv-alert-danger">{errorMsg}</div>}
      {quarantineBanner && (
        <div className="lv-alert lv-alert-warn">
          <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
            <span>
              Reagent lot <strong className="lv-mono">{quarantineBanner.lotNumber}</strong> placed in quarantine. Linked Jira CAPA{' '}
              <strong className="lv-mono">{quarantineBanner.capaKey}</strong> created.
            </span>
            {onNavigateToCapa && (
              <button
                type="button"
                className="lv-btn lv-btn-sm lv-btn-danger"
                onClick={() => onNavigateToCapa(quarantineBanner.capaKey)}
              >
                <span>Open CAPA {quarantineBanner.capaKey}</span>
                <ChevronRightIcon size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3. EP26 Grouped Drift Visualization */}
      <Ep26DriftSvg
        assayCode={assay.code}
        ep26Exempt={assay.ep26Exempt}
        teaPct={assay.teaPct}
        lots={assayLots}
      />

      {/* 4. Two-Column Lot Genealogy & Candidate Verifier */}
      <div className="lv-workbench">
        <div className="lv-stack">
          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">{assay.code} Reagent Lot Genealogy</h3>
                <p className="lv-card-subtitle">
                  Sequential lot transitions anchored continuously to Baseline Lot #1
                </p>
              </div>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Seq</th>
                    <th>Lot Number</th>
                    <th>Storage &amp; Expiry</th>
                    <th>Stepwise</th>
                    <th>Cumulative</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {assayLots.map((lot) => {
                    const cumBreach =
                      !assay.ep26Exempt && Math.abs(lot.cumulativeDriftPct) > cdPct;
                    return (
                      <tr key={lot.id}>
                        <td className="lv-mono" style={{ fontWeight: 700 }}>
                          #{lot.sequenceOrder}
                        </td>
                        <td>
                          <div className="lv-mono" style={{ fontWeight: 700 }}>
                            {lot.lotNumber}
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--lv-text-muted)' }}>
                            {lot.supplier}
                          </div>
                        </td>
                        <td>
                          <div className="lv-mono" style={{ fontSize: '12px' }}>
                            {lot.storageUnitId}
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--lv-text-muted)' }}>
                            Exp {formatShortDate(lot.expiryDate)}
                          </div>
                        </td>
                        <td className="lv-mono">
                          {formatSigned(lot.pairwiseBiasPct, 2, '%')}
                        </td>
                        <td
                          className="lv-mono"
                          style={{
                            fontWeight: 750,
                            color: cumBreach ? 'var(--lv-danger)' : undefined,
                          }}
                        >
                          {formatSigned(lot.cumulativeDriftPct, 2, '%')}
                        </td>
                        <td>
                          <StatusBadge status={lot.status} compact />
                        </td>
                        <td>
                          {!lot.status.includes('QUARANTINED') && lot.status !== 'RETIRED' ? (
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm lv-btn-danger"
                              disabled={busy}
                              onClick={() => handleQuarantineLot(lot.id, lot.lotNumber)}
                            >
                              Quarantine
                            </button>
                          ) : (
                            <span style={{ color: 'var(--lv-text-muted)', fontSize: '12px' }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">Lot-to-Lot Verification (LTLV) Studies</h3>
                <p className="lv-card-subtitle">
                  Completed paired-sample split evaluations (CLSI EP26-Ed2, n ≥ 3)
                </p>
              </div>
            </div>
            {studies.length === 0 ? (
              <div className="lv-alert">
                No paired-sample verification studies recorded for {assay.code} yet. Run a candidate lot verification on the right to log a study.
              </div>
            ) : (
              <div className="lv-table-wrap">
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Evaluated</th>
                      <th>Pairs</th>
                      <th>Mean Pairwise (RL)</th>
                      <th>Cumulative (CD)</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studies.map((st) => (
                      <tr key={st.id}>
                        <td style={{ fontSize: '12.5px', whiteSpace: 'nowrap' }}>
                          {formatShortDate(st.evaluatedAt)}
                        </td>
                        <td className="lv-mono">n={st.sampleCount}</td>
                        <td className="lv-mono">
                          <strong>{formatSigned(st.meanBiasPct, 2, '%')}</strong>{' '}
                          <span style={{ color: 'var(--lv-text-muted)', fontSize: '11.5px' }}>
                            (±{st.rejectionLimitPct.toFixed(2)}%)
                          </span>
                        </td>
                        <td className="lv-mono">
                          <strong>{formatSigned(st.cumulativeDriftPct, 2, '%')}</strong>{' '}
                          <span style={{ color: 'var(--lv-text-muted)', fontSize: '11.5px' }}>
                            (±{st.criticalDiffPct.toFixed(2)}%)
                          </span>
                        </td>
                        <td>
                          <StatusBadge
                            status={st.pairwisePass && st.cumulativePass ? 'PASS' : 'REJECT'}
                            label={
                              assay.ep26Exempt
                                ? 'Coag Exempt'
                                : st.pairwisePass && st.cumulativePass
                                  ? 'Verified'
                                  : !st.cumulativePass
                                    ? 'Cumulative Drift'
                                    : 'Pairwise Fail'
                            }
                            compact
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right Bench Rail: Candidate Reagent Lot Verifier */}
        <div className="lv-card lv-workbench-rail">
          <div className="lv-card-header" style={{ marginBottom: '12px' }}>
            <div>
              <div className="lv-card-title-group">
                <FlaskIcon size={16} />
                <h3 className="lv-card-title">Verify Candidate Reagent Lot</h3>
              </div>
              <p className="lv-card-subtitle">
                Compare ≥ 3 opaque specimen splits ({unit}) between active lot and incoming candidate lot
              </p>
            </div>
          </div>

          <div className="lv-stack-sm">
            <div className="lv-field-grid">
              <div className="lv-field">
                <label className="lv-label" htmlFor="lv-cand-lot">
                  Candidate Lot Number
                </label>
                <input
                  id="lv-cand-lot"
                  className="lv-input lv-mono"
                  value={candidateLotNumber}
                  onChange={(e) => setCandidateLotNumber(e.target.value)}
                />
              </div>
              <div className="lv-field">
                <label className="lv-label" htmlFor="lv-cand-supplier">
                  Reagent Supplier
                </label>
                <input
                  id="lv-cand-supplier"
                  className="lv-input"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                />
              </div>
            </div>

            <div className="lv-label-row" style={{ marginTop: '4px' }}>
              <span className="lv-label">Paired Specimen Comparisons ({pairs.length})</span>
              <span className="lv-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <ShieldCheckIcon size={12} /> Opaque Tokens Only
              </span>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table" style={{ minWidth: '100%' }}>
                <thead>
                  <tr>
                    <th>Opaque Token</th>
                    <th>Current ({unit})</th>
                    <th>Candidate ({unit})</th>
                    <th>% Δ</th>
                    <th aria-label="Remove row" />
                  </tr>
                </thead>
                <tbody>
                  {pairs.map((p, idx) => {
                    const oldN = Number(p.oldValue);
                    const newN = Number(p.newValue);
                    const pctDiff =
                      Number.isFinite(oldN) && oldN !== 0 && Number.isFinite(newN)
                        ? ((newN - oldN) / oldN) * 100
                        : null;
                    return (
                      <tr key={idx}>
                        <td style={{ padding: '6px 8px' }}>
                          <input
                            aria-label={`Sample ${idx + 1} opaque token`}
                            className="lv-input lv-mono"
                            style={{ minHeight: '34px', padding: '5px 8px', fontSize: '12.5px' }}
                            value={p.accessionToken}
                            onChange={(e) =>
                              setPairs((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, accessionToken: e.target.value } : row,
                                ),
                              )
                            }
                          />
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <input
                            aria-label={`Sample ${idx + 1} current lot value`}
                            type="number"
                            step="0.01"
                            className="lv-input lv-mono"
                            style={{ minHeight: '34px', padding: '5px 8px', fontSize: '12.5px' }}
                            value={p.oldValue}
                            onChange={(e) =>
                              setPairs((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, oldValue: e.target.value } : row,
                                ),
                              )
                            }
                          />
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <input
                            aria-label={`Sample ${idx + 1} candidate lot value`}
                            type="number"
                            step="0.01"
                            className="lv-input lv-mono"
                            style={{ minHeight: '34px', padding: '5px 8px', fontSize: '12.5px' }}
                            value={p.newValue}
                            onChange={(e) =>
                              setPairs((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, newValue: e.target.value } : row,
                                ),
                              )
                            }
                          />
                        </td>
                        <td
                          className="lv-mono"
                          style={{
                            padding: '6px 8px',
                            fontSize: '12px',
                            fontWeight: 650,
                            color:
                              pctDiff !== null && Math.abs(pctDiff) > rlPct
                                ? 'var(--lv-warn)'
                                : 'var(--lv-text-secondary)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {pctDiff !== null ? formatSigned(pctDiff, 2, '%') : '—'}
                        </td>
                        <td style={{ padding: '6px 6px', width: '32px' }}>
                          {pairs.length > 3 && (
                            <button
                              type="button"
                              className="lv-btn lv-btn-sm"
                              style={{ padding: '4px 6px', minHeight: '28px' }}
                              aria-label={`Remove sample pair ${idx + 1}`}
                              onClick={() =>
                                setPairs((prev) => prev.filter((_, rIdx) => rIdx !== idx))
                              }
                            >
                              <TrashIcon size={12} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="lv-actions-row" style={{ justifyContent: 'space-between', marginTop: '4px' }}>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() =>
                  setPairs((prev) => [
                    ...prev,
                    {
                      accessionToken: `EP26-${assay.code}-0${prev.length + 1}`,
                      oldValue: '6.50',
                      newValue: '6.53',
                    },
                  ])
                }
              >
                <PlusIcon size={13} />
                <span>Add Sample Pair</span>
              </button>

              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={busy || pairs.length < 3}
                onClick={handleVerifyCandidate}
              >
                <span>{busy ? 'Evaluating EP26…' : 'Run EP26 Lot Verification'}</span>
              </button>
            </div>

            {evalRes && (
              <div
                className={`lv-alert ${
                  evalRes.evaluation.recommendedLotStatus === 'ACTIVE'
                    ? 'lv-alert-ok'
                    : 'lv-alert-danger'
                }`}
                style={{ marginTop: '6px' }}
              >
                <div className="lv-actions-row" style={{ justifyContent: 'space-between', marginBottom: '4px' }}>
                  <strong className="lv-mono">{evalRes.lot.lotNumber}</strong>
                  <StatusBadge status={evalRes.evaluation.verdict} compact />
                </div>
                <div className="lv-mono" style={{ fontSize: '12px' }}>
                  Stepwise: {formatSigned(evalRes.evaluation.meanPairwiseBiasPct, 2, '%')} (RL ±{evalRes.evaluation.limits.rejectionLimitPct}%) · Compounded:{' '}
                  {formatSigned(evalRes.evaluation.cumulativeDriftPct, 2, '%')} (CD ±{evalRes.evaluation.limits.criticalDiffPct}%)
                </div>
                <div style={{ marginTop: '5px', fontSize: '12.5px' }}>
                  {evalRes.evaluation.investigationClue}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
