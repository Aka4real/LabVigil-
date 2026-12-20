import type {
  LabAssayRecord,
  QualityGoalPackId,
  SigmaEvaluationResult,
} from '../types';
import { formatGoalPack } from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

interface SigmaMatrixSvgProps {
  selectedAssay: LabAssayRecord;
  allAssays: LabAssayRecord[];
  comparisonsByAssay: Record<string, SigmaEvaluationResult[]>;
  switchingPack: boolean;
  onSwitchGoalPack: (assayCode: string, goalPack: QualityGoalPackId) => void;
  onSelectAssayCode?: (assayCode: string) => void;
}

function sigmaBarColor(sigma: number): string {
  if (sigma >= 6) return '#0F6A53';
  if (sigma >= 4) return '#1B8A68';
  if (sigma >= 3) return '#D4811C';
  return '#D6363F';
}

function qgiSummary(diagnosis: SigmaEvaluationResult['qgiDiagnosis']): string {
  if (diagnosis === 'IMPRECISION') {
    return 'Imprecision-driven (QGI < 0.80) — inspect pipetting, fluidics, mixing, and maintenance';
  }
  if (diagnosis === 'IMPRECISION_AND_INACCURACY') {
    return 'Mixed imprecision & bias (QGI 0.80–1.20) — review calibration and analyzer precision';
  }
  if (diagnosis === 'INACCURACY_BIAS') {
    return 'Bias-driven (QGI > 1.20) — check reagent lot drift, calibrator assignment, and stability';
  }
  return 'High capability (≥ 4.0σ) — QGI troubleshooting not required';
}

export function SigmaMatrixSvg({
  selectedAssay,
  allAssays,
  comparisonsByAssay,
  switchingPack,
  onSwitchGoalPack,
  onSelectAssayCode,
}: SigmaMatrixSvgProps) {
  const activeComparisons = comparisonsByAssay[selectedAssay.code] ?? [];
  const activeEval =
    activeComparisons.find((c) => c.goalPack === selectedAssay.goalPack) ??
    activeComparisons[0] ??
    null;

  const maxSigma = 8;
  const pctForSigma = (sigma: number) =>
    Math.max(3, Math.min(100, (Math.max(0, sigma) / maxSigma) * 100));

  return (
    <div className="lv-card">
      <div className="lv-card-header" style={{ marginBottom: '12px' }}>
        <div>
          <h3 className="lv-card-title">Six-Sigma &amp; Quality Goal Index</h3>
          <p className="lv-card-subtitle">
            Compare analytical capability across regulatory tolerances for{' '}
            <strong className="lv-mono">{selectedAssay.code}</strong>
          </p>
        </div>
      </div>

      {/* Segmented Goal Pack Switcher */}
      <div
        className="lv-subtabs"
        role="group"
        aria-label="Quality Goal Pack selector"
        style={{ width: '100%', marginBottom: '12px', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
      >
        {(['CLIA_2025', 'CAP_NGSP', 'CUSTOM_EFLM'] as const).map((pack) => {
          const isCurrent = selectedAssay.goalPack === pack;
          const preview = activeComparisons.find((c) => c.goalPack === pack);
          return (
            <button
              key={pack}
              type="button"
              disabled={switchingPack}
              className={`lv-subtab ${isCurrent ? 'is-active' : ''}`}
              style={{ justifyContent: 'center', flexDirection: 'column', gap: '1px', padding: '6px 6px' }}
              onClick={() => onSwitchGoalPack(selectedAssay.code, pack)}
            >
              <span style={{ fontSize: '11.5px' }}>{formatGoalPack(pack)}</span>
              {preview && (
                <span className="lv-mono" style={{ fontSize: '11px', opacity: 0.88 }}>
                  {preview.sigma.toFixed(2)}σ
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Selected Assay Sigma & QGI Diagnostic Summary */}
      {activeEval && (
        <div className="lv-well" style={{ marginBottom: '14px' }}>
          <div className="lv-actions-row" style={{ justifyContent: 'space-between', marginBottom: '6px' }}>
            <div className="lv-actions-row" style={{ gap: '8px' }}>
              <span className="lv-mono" style={{ fontWeight: 750, fontSize: '16px' }}>
                {activeEval.sigma.toFixed(2)}σ
              </span>
              <span className="lv-mono" style={{ fontSize: '11.5px', color: 'var(--lv-text-secondary)' }}>
                TEa {activeEval.teaPct.toFixed(2)}% · |Bias| {activeEval.biasPct.toFixed(2)}% · CV {activeEval.cvPct.toFixed(2)}%
              </span>
            </div>
            <StatusBadge status={activeEval.grade} compact />
          </div>

          <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)', lineHeight: 1.45 }}>
            <strong>QGI {activeEval.qgi !== null ? activeEval.qgi.toFixed(2) : 'N/A'}:</strong>{' '}
            {qgiSummary(activeEval.qgiDiagnosis)}
          </div>

          <div
            className="lv-mono"
            style={{ marginTop: '5px', fontSize: '11px', color: 'var(--lv-text-muted)' }}
          >
            Recommended Rules: {activeEval.recommendedRules2Level.map((r) => r.replace('_', '-')).join(', ')}
          </div>
        </div>
      )}

      {/* Zero-Clipping Multi-Assay Sigma Capability Matrix */}
      <div>
        <div className="lv-sigma-scale-head" aria-hidden="true">
          <span>Assay</span>
          <div className="lv-sigma-ticks">
            {[3, 4, 5, 6].map((tier) => (
              <span
                key={tier}
                className="lv-sigma-tick"
                style={{ left: `${(tier / maxSigma) * 100}%` }}
              >
                {tier}σ
              </span>
            ))}
          </div>
          <span style={{ textAlign: 'right' }}>Sigma (QGI)</span>
        </div>

        <div className="lv-sigma-list" role="list" aria-label="Laboratory Six-Sigma comparison">
          {allAssays.map((item) => {
            const sigmaVal = item.sigmaScore ?? 0;
            const isSelected = item.code === selectedAssay.code;
            const evalRec = (comparisonsByAssay[item.code] ?? []).find(
              (c) => c.goalPack === item.goalPack,
            );
            return (
              <button
                key={item.id}
                type="button"
                className={`lv-sigma-row ${isSelected ? 'is-selected' : ''}`}
                onClick={() => onSelectAssayCode?.(item.code)}
                title={`${item.code} (${item.name}): ${sigmaVal.toFixed(2)}σ`}
              >
                <span
                  className="lv-mono"
                  style={{
                    fontSize: '12px',
                    fontWeight: isSelected ? 750 : 600,
                    color: 'var(--lv-text-primary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.code}
                </span>

                <div className="lv-sigma-bar-track">
                  {[3, 4, 5, 6].map((tier) => (
                    <span
                      key={tier}
                      className="lv-sigma-bar-marker"
                      style={{ left: `${(tier / maxSigma) * 100}%` }}
                    />
                  ))}
                  <div
                    className="lv-sigma-bar-fill"
                    style={{
                      width: `${pctForSigma(sigmaVal)}%`,
                      backgroundColor: sigmaBarColor(sigmaVal),
                    }}
                  />
                </div>

                <span
                  className="lv-mono"
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 680,
                    textAlign: 'right',
                    color: sigmaVal < 3 ? 'var(--lv-danger)' : sigmaVal < 4 ? 'var(--lv-warn)' : 'var(--lv-text-primary)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {sigmaVal.toFixed(2)}σ
                  {evalRec?.qgi !== null && evalRec?.qgi !== undefined
                    ? ` (${evalRec.qgi.toFixed(1)})`
                    : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
