import type {
  LabAssayRecord,
  QualityGoalPackId,
  SigmaEvaluationResult,
} from '../types';
import { StatusBadge } from './StatusBadge';

interface SigmaMatrixSvgProps {
  selectedAssay: LabAssayRecord;
  allAssays: LabAssayRecord[];
  comparisonsByAssay: Record<string, SigmaEvaluationResult[]>;
  switchingPack: boolean;
  onSwitchGoalPack: (assayCode: string, goalPack: QualityGoalPackId) => void;
}

const PACK_LABELS: Record<QualityGoalPackId, string> = {
  CLIA_2025: 'CLIA 2025',
  CAP_NGSP: 'CAP / NGSP',
  CUSTOM_EFLM: 'EFLM Biological',
};

function sigmaBarColor(sigma: number): string {
  if (sigma >= 6) return '#0F766E';
  if (sigma >= 4) return '#0D9488';
  if (sigma >= 3) return '#D97706';
  return '#DC2626';
}

function qgiLabel(diagnosis: SigmaEvaluationResult['qgiDiagnosis']): string {
  if (diagnosis === 'IMPRECISION') return 'Imprecision (QGI < 0.80)';
  if (diagnosis === 'IMPRECISION_AND_INACCURACY') return 'Both (QGI 0.80–1.20)';
  if (diagnosis === 'INACCURACY_BIAS') return 'Inaccuracy / Bias (QGI > 1.20)';
  return 'Not Applicable (>= 4σ)';
}

export function SigmaMatrixSvg({
  selectedAssay,
  allAssays,
  comparisonsByAssay,
  switchingPack,
  onSwitchGoalPack,
}: SigmaMatrixSvgProps) {
  const activeComparisons = comparisonsByAssay[selectedAssay.code] ?? [];
  const activeEval =
    activeComparisons.find((c) => c.goalPack === selectedAssay.goalPack) ?? activeComparisons[0] ?? null;

  const width = 520;
  const rowH = 26;
  const padL = 94;
  const padR = 54;
  const padT = 22;
  const padB = 22;
  const plotW = width - padL - padR;
  const height = padT + allAssays.length * rowH + padB;
  const maxSigma = 8;

  const xForSigma = (sigma: number) =>
    padL + (Math.max(0, Math.min(maxSigma, sigma)) / maxSigma) * plotW;

  return (
    <div className="lv-card">
      <div className="lv-card-header">
        <div>
          <h3 className="lv-card-title">Six-Sigma &amp; Quality Goal Index (QGI)</h3>
          <p className="lv-card-subtitle">
            Switch quality goal pack dynamically for {selectedAssay.code} to evaluate Westgard Sigma rules
          </p>
        </div>
      </div>

      {/* Pack Switcher */}
      <div className="lv-actions-row" style={{ marginBottom: '10px' }}>
        {(['CLIA_2025', 'CAP_NGSP', 'CUSTOM_EFLM'] as const).map((pack) => {
          const isCurrent = selectedAssay.goalPack === pack;
          const preview = activeComparisons.find((c) => c.goalPack === pack);
          return (
            <button
              key={pack}
              type="button"
              disabled={switchingPack}
              className={`lv-btn lv-btn-sm ${isCurrent ? 'lv-btn-primary' : ''}`}
              onClick={() => onSwitchGoalPack(selectedAssay.code, pack)}
            >
              <span>{PACK_LABELS[pack]}</span>
              {preview && (
                <span className="lv-mono" style={{ opacity: 0.9 }}>
                  {preview.sigma.toFixed(2)}σ
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Selected assay detailed Sigma + QGI summary */}
      {activeEval && (
        <div className="lv-alert" style={{ marginBottom: '12px' }}>
          <div className="lv-actions-row" style={{ justifyContent: 'space-between' }}>
            <div>
              <span className="lv-mono" style={{ fontWeight: 700, fontSize: '14px' }}>
                σ = {activeEval.sigma.toFixed(2)}
              </span>{' '}
              <span className="lv-mono" style={{ fontSize: '11.5px', color: 'var(--lv-text-secondary)' }}>
                (TEa {activeEval.teaPct.toFixed(2)}% • |Bias| {activeEval.biasPct.toFixed(2)}% • CV {activeEval.cvPct.toFixed(2)}%)
              </span>
            </div>
            <StatusBadge status={activeEval.grade} />
          </div>
          <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
            <strong>QGI:</strong>{' '}
            <span className="lv-mono">
              {activeEval.qgi !== null ? activeEval.qgi.toFixed(2) : 'N/A'}
            </span>{' '}
            — {qgiLabel(activeEval.qgiDiagnosis)}
            {activeEval.qgiGuidance ? ` • ${activeEval.qgiGuidance}` : ''}
          </div>
          <div className="lv-mono" style={{ marginTop: '4px', fontSize: '11px', color: 'var(--lv-text-muted)' }}>
            2-Level Rules: {activeEval.recommendedRules2Level.join(', ')} • {activeEval.citation}
          </div>
        </div>
      )}

      {/* Multi-Assay Inline SVG Sigma Matrix */}
      <div className="lv-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height="auto"
          role="img"
          aria-label="Six-Sigma matrix across assays"
        >
          {/* Tier thresholds at 3, 4, 5, 6 */}
          {[3, 4, 5, 6].map((tier) => {
            const x = xForSigma(tier);
            return (
              <g key={tier}>
                <line
                  x1={x}
                  y1={padT - 4}
                  x2={x}
                  y2={height - padB}
                  stroke={tier === 3 ? '#FECACA' : '#E5E7EB'}
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <text
                  x={x}
                  y={14}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                  fill="#71717A"
                >
                  {tier}σ
                </text>
              </g>
            );
          })}

          {allAssays.map((assay, idx) => {
            const y = padT + idx * rowH;
            const sigmaVal = assay.sigmaScore ?? 0;
            const barW = Math.max(4, xForSigma(sigmaVal) - padL);
            const isSelected = assay.code === selectedAssay.code;
            const evalRec = (comparisonsByAssay[assay.code] ?? []).find(
              (c) => c.goalPack === assay.goalPack,
            );
            return (
              <g key={assay.id}>
                {isSelected && (
                  <rect
                    x={2}
                    y={y + 1}
                    width={width - 4}
                    height={rowH - 2}
                    rx="4"
                    fill="#F0FDFA"
                  />
                )}
                <text
                  x={padL - 8}
                  y={y + rowH / 2 + 3.5}
                  textAnchor="end"
                  fontSize="10.5"
                  fontFamily="ui-monospace, monospace"
                  fontWeight={isSelected ? 700 : 500}
                  fill="#18181B"
                >
                  {assay.code}
                </text>
                <rect
                  x={padL}
                  y={y + 6}
                  width={plotW}
                  height={12}
                  rx="3"
                  fill="#F4F3EF"
                />
                <rect
                  x={padL}
                  y={y + 6}
                  width={barW}
                  height={12}
                  rx="3"
                  fill={sigmaBarColor(sigmaVal)}
                />
                <text
                  x={padL + plotW + 6}
                  y={y + rowH / 2 + 3.5}
                  fontSize="10.5"
                  fontFamily="ui-monospace, monospace"
                  fontWeight={600}
                  fill="#18181B"
                >
                  {sigmaVal.toFixed(2)}σ{evalRec?.qgi !== null && evalRec?.qgi !== undefined ? ` (${evalRec.qgi.toFixed(1)})` : ''}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
