import { useEffect, useMemo, useState } from 'react';
import {
  quarantineReagentLot,
  ResolverInvokeError,
  verifyCandidateLot,
} from '../api';
import { Ep26DriftSvg } from '../components/Ep26DriftSvg';
import { RovoLaunchButton } from '../components/RovoLaunchButton';
import { StatusBadge } from '../components/StatusBadge';
import type {
  FullComplianceSnapshot,
  VerifyCandidateLotResponse,
} from '../types';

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

  const [candidateLotNumber, setCandidateLotNumber] = useState(
    `LOT-${assay.code}-${String(assayLots.length + 1).padStart(2, '0')}-CAND`,
  );
  const [supplier, setSupplier] = useState(
    assayLots[assayLots.length - 1]?.supplier ?? 'Reference Reagents',
  );
  const [pairs, setPairs] = useState<PairDraft[]>([
    { accessionToken: 'EP26-EVAL-01', oldValue: '6.00', newValue: '6.03' },
    { accessionToken: 'EP26-EVAL-02', oldValue: '7.50', newValue: '7.54' },
    { accessionToken: 'EP26-EVAL-03', oldValue: '9.20', newValue: '9.24' },
  ]);

  useEffect(() => {
    const nextLotNum = `LOT-${assay.code}-${String(assayLots.length + 1).padStart(2, '0')}-CAND`;
    const latestLot = assayLots[assayLots.length - 1];
    setCandidateLotNumber(nextLotNum);
    if (latestLot?.supplier) {
      setSupplier(latestLot.supplier);
    }
    const l1 = limitVersions.find((v) => v.levelNo === 1 && !v.effectiveTo) ?? limitVersions[0];
    const l2 = limitVersions.find((v) => v.levelNo === 2 && !v.effectiveTo) ?? limitVersions[1] ?? l1;
    if (l1 && l2) {
      const low = l1.targetMean;
      const high = l2.targetMean;
      const mid = (low + high) / 2;
      setPairs([
        { accessionToken: `EP26-${assay.code}-01`, oldValue: low.toFixed(2), newValue: (low * 1.005).toFixed(2) },
        { accessionToken: `EP26-${assay.code}-02`, oldValue: mid.toFixed(2), newValue: (mid * 1.005).toFixed(2) },
        { accessionToken: `EP26-${assay.code}-03`, oldValue: high.toFixed(2), newValue: (high * 1.005).toFixed(2) },
      ]);
    }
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
      {/* Assay Pills */}
      <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
        <div className="lv-assay-strip" style={{ marginBottom: 0 }}>
          {snapshot.assays.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`lv-assay-pill ${item.code === assay.code ? 'is-selected' : ''}`}
              onClick={() => onSelectAssayCode(item.code)}
            >
              <strong className="lv-mono">{item.code}</strong>
              {item.ep26Exempt && <span className="lv-badge lv-badge-warn">Exempt</span>}
            </button>
          ))}
        </div>
        <RovoLaunchButton
          compact
          prompt={`Inspect CLSI EP26-Ed2 pairwise vs cumulative reagent lot drift for ${assay.code}. Explain why Lot #4 (+1.85% pairwise, +5.86% cumulative vs Lot #1) violates Critical Difference CD (4.00%) while passing pairwise RL (2.40%).`}
        />
      </div>

      {errorMsg && <div className="lv-alert lv-alert-danger">{errorMsg}</div>}
      {quarantineBanner && (
        <div className="lv-alert lv-alert-warn">
          Lot <strong className="lv-mono">{quarantineBanner.lotNumber}</strong> quarantined. Linked Jira CAPA{' '}
          <strong className="lv-mono">{quarantineBanner.capaKey}</strong> created.
          {onNavigateToCapa && (
            <button
              type="button"
              className="lv-btn lv-btn-sm"
              style={{ marginLeft: '10px' }}
              onClick={() => onNavigateToCapa(quarantineBanner.capaKey)}
            >
              Inspect {quarantineBanner.capaKey}
            </button>
          )}
        </div>
      )}

      {/* EP26 Grouped Bar Chart */}
      <Ep26DriftSvg
        assayCode={assay.code}
        ep26Exempt={assay.ep26Exempt}
        teaPct={assay.teaPct}
        lots={assayLots}
      />

      <div className="lv-grid-2col">
        {/* Genealogy & LTLV Studies */}
        <div className="lv-stack">
          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">{assay.code} Reagent Lot Genealogy</h3>
                <p className="lv-card-subtitle">
                  Cumulative multi-lot drift tracked continuously against Lot #1 baseline
                </p>
              </div>
            </div>
            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Seq</th>
                    <th>Lot Number</th>
                    <th>Storage</th>
                    <th>Pairwise %</th>
                    <th>Cumulative %</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {assayLots.map((lot) => (
                    <tr key={lot.id}>
                      <td className="lv-mono">#{lot.sequenceOrder}</td>
                      <td className="lv-mono" style={{ fontWeight: 600 }}>
                        {lot.lotNumber}
                      </td>
                      <td className="lv-mono" style={{ fontSize: '11px' }}>
                        {lot.storageUnitId}
                      </td>
                      <td className="lv-mono">
                        {lot.pairwiseBiasPct >= 0 ? `+${lot.pairwiseBiasPct.toFixed(2)}%` : `${lot.pairwiseBiasPct.toFixed(2)}%`}
                      </td>
                      <td
                        className="lv-mono"
                        style={{
                          fontWeight: 700,
                          color:
                            !assay.ep26Exempt && Math.abs(lot.cumulativeDriftPct) > 0.5 * assay.teaPct
                              ? 'var(--lv-danger)'
                              : 'inherit',
                        }}
                      >
                        {lot.cumulativeDriftPct >= 0
                          ? `+${lot.cumulativeDriftPct.toFixed(2)}%`
                          : `${lot.cumulativeDriftPct.toFixed(2)}%`}
                      </td>
                      <td>
                        <StatusBadge status={lot.status} />
                      </td>
                      <td>
                        {!lot.status.includes('QUARANTINED') && lot.status !== 'RETIRED' && (
                          <button
                            type="button"
                            className="lv-btn lv-btn-sm lv-btn-danger"
                            disabled={busy}
                            onClick={() => handleQuarantineLot(lot.id, lot.lotNumber)}
                          >
                            Quarantine
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lv-card">
            <div className="lv-card-header">
              <div>
                <h3 className="lv-card-title">LTLV Paired-Sample Studies</h3>
                <p className="lv-card-subtitle">
                  De-identified patient/material split evaluations (n ≥ 3)
                </p>
              </div>
            </div>
            {studies.length === 0 ? (
              <div className="lv-alert">No LTLV studies recorded for {assay.code} yet.</div>
            ) : (
              <div className="lv-table-wrap">
                <table className="lv-table">
                  <thead>
                    <tr>
                      <th>Evaluated</th>
                      <th>n</th>
                      <th>Mean Pairwise</th>
                      <th>RL Limit</th>
                      <th>Cumulative</th>
                      <th>CD Limit</th>
                      <th>Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studies.map((st) => (
                      <tr key={st.id}>
                        <td className="lv-mono" style={{ fontSize: '11px' }}>
                          {st.evaluatedAt.slice(0, 10)}
                        </td>
                        <td className="lv-mono">{st.sampleCount}</td>
                        <td className="lv-mono">
                          {st.meanBiasPct >= 0 ? `+${st.meanBiasPct.toFixed(2)}%` : `${st.meanBiasPct.toFixed(2)}%`}
                        </td>
                        <td className="lv-mono">±{st.rejectionLimitPct.toFixed(2)}%</td>
                        <td className="lv-mono">
                          {st.cumulativeDriftPct >= 0 ? `+${st.cumulativeDriftPct.toFixed(2)}%` : `${st.cumulativeDriftPct.toFixed(2)}%`}
                        </td>
                        <td className="lv-mono">±{st.criticalDiffPct.toFixed(2)}%</td>
                        <td>
                          <StatusBadge
                            status={st.pairwisePass && st.cumulativePass ? 'PASS' : 'REJECT'}
                            label={
                              assay.ep26Exempt
                                ? 'EXEMPT'
                                : st.pairwisePass && st.cumulativePass
                                  ? 'PASS'
                                  : !st.cumulativePass
                                    ? 'CUMULATIVE DRIFT'
                                    : 'PAIRWISE FAIL'
                            }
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

        {/* Evaluate Candidate Reagent Lot Form */}
        <div className="lv-card">
          <div className="lv-card-header">
            <div>
              <h3 className="lv-card-title">Evaluate Candidate Lot (CLSI EP26-Ed2)</h3>
              <p className="lv-card-subtitle">
                Enter at least 3 opaque paired accession comparisons (Zero-PHI enforced)
              </p>
            </div>
          </div>

          <div className="lv-stack" style={{ gap: '10px' }}>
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
                  Supplier
                </label>
                <input
                  id="lv-cand-supplier"
                  className="lv-input"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                />
              </div>
            </div>

            <div className="lv-table-wrap">
              <table className="lv-table">
                <thead>
                  <tr>
                    <th>Opaque Token</th>
                    <th>Old Lot Val</th>
                    <th>New Lot Val</th>
                  </tr>
                </thead>
                <tbody>
                  {pairs.map((p, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          className="lv-input lv-mono"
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
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          className="lv-input lv-mono"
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
                      <td>
                        <input
                          type="number"
                          step="0.01"
                          className="lv-input lv-mono"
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() =>
                  setPairs((prev) => [
                    ...prev,
                    {
                      accessionToken: `EP26-EVAL-0${prev.length + 1}`,
                      oldValue: '6.50',
                      newValue: '6.54',
                    },
                  ])
                }
              >
                + Add Paired Sample
              </button>
              <button
                type="button"
                className="lv-btn lv-btn-primary"
                disabled={busy}
                onClick={handleVerifyCandidate}
              >
                {busy ? 'Evaluating EP26…' : 'Run EP26 Verification'}
              </button>
            </div>

            {evalRes && (
              <div
                className={`lv-alert ${
                  evalRes.evaluation.recommendedLotStatus === 'ACTIVE'
                    ? 'lv-alert-ok'
                    : 'lv-alert-danger'
                }`}
              >
                <div className="lv-alert-title">
                  {evalRes.lot.lotNumber} → {evalRes.evaluation.verdict}
                </div>
                <div className="lv-mono" style={{ fontSize: '11.5px', marginTop: '4px' }}>
                  Pairwise: {evalRes.evaluation.meanPairwiseBiasPct}% (RL ±{evalRes.evaluation.limits.rejectionLimitPct}%) • Cumulative:{' '}
                  {evalRes.evaluation.cumulativeDriftPct}% (CD ±{evalRes.evaluation.limits.criticalDiffPct}%)
                </div>
                <div style={{ marginTop: '4px', fontSize: '12px' }}>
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
