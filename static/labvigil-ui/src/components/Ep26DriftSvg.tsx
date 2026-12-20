import type { ReagentLotRecord } from '../types';
import { formatSigned, formatStatusLabel } from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

interface Ep26DriftSvgProps {
  assayCode: string;
  ep26Exempt: boolean;
  teaPct: number;
  lots: ReagentLotRecord[];
}

export function Ep26DriftSvg({
  assayCode,
  ep26Exempt,
  teaPct,
  lots,
}: Ep26DriftSvgProps) {
  const sortedLots = lots.slice().sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  const cdPct = Number((0.5 * teaPct).toFixed(2));
  const rlPct = Number((0.6 * cdPct).toFixed(2));

  const maxObserved = Math.max(
    cdPct + 1.4,
    ...sortedLots.map((l) =>
      Math.max(Math.abs(l.pairwiseBiasPct), Math.abs(l.cumulativeDriftPct)),
    ),
  );
  const scaleMax = Math.ceil(maxObserved * 10) / 10;

  const width = 760;
  const height = 270;
  const padL = 74;
  const padR = 28;
  const padT = 38;
  const padB = 54;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const valToY = (pct: number): number => {
    const clamped = Math.max(0, Math.min(scaleMax, pct));
    return padT + plotH - (clamped / scaleMax) * plotH;
  };

  const baselineY = valToY(0);
  const rlY = valToY(rlPct);
  const cdY = valToY(cdPct);

  const breachedLots = sortedLots.filter(
    (l) => !ep26Exempt && Math.abs(l.cumulativeDriftPct) > cdPct,
  );

  return (
    <div className="lv-card">
      <div className="lv-card-header">
        <div>
          <div className="lv-card-title-group">
            <h3 className="lv-card-title">
              Reagent Lot Comparison — Pairwise vs. Cumulative Drift
            </h3>
            <span className="lv-meta-tag lv-mono">CLSI EP26-Ed2</span>
          </div>
          <p className="lv-card-subtitle">
            Pairwise Rejection Limit (RL): ±{rlPct.toFixed(2)}% • Cumulative Critical Difference (CD): ±{cdPct.toFixed(2)}% vs. Baseline Lot #1
          </p>
        </div>
        {ep26Exempt ? (
          <StatusBadge status="EXEMPT_COAGULATION" label="Coagulation Exempt (ISI / MNPT)" />
        ) : breachedLots.length > 0 ? (
          <StatusBadge
            status="QUARANTINED_DRIFT"
            label={`${breachedLots.length} Lot${breachedLots.length === 1 ? '' : 's'} Exceed CD`}
          />
        ) : (
          <StatusBadge status="IN_CONTROL" label="Within Drift Limits" />
        )}
      </div>

      {ep26Exempt && (
        <div className="lv-alert lv-alert-warn" style={{ marginBottom: '12px' }}>
          Biological coagulation reagents (<strong>{assayCode}</strong>) undergo lot-specific ISI/MNPT calibration upon lot transitions and are exempt from fixed EP26 cumulative drift quarantine.
        </div>
      )}

      <div className="lv-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ display: 'block', width: '100%', height: 'auto' }}
          role="img"
          aria-label={`${assayCode} CLSI EP26 reagent lot drift comparison chart`}
        >
          {/* Danger region above CD */}
          {!ep26Exempt && (
            <rect
              x={padL}
              y={padT}
              width={plotW}
              height={Math.max(0, cdY - padT)}
              fill="#FEF1F2"
              opacity="0.6"
            />
          )}

          {/* Caution region between RL and CD */}
          {!ep26Exempt && (
            <rect
              x={padL}
              y={cdY}
              width={plotW}
              height={Math.max(0, rlY - cdY)}
              fill="#FFF8EB"
              opacity="0.6"
            />
          )}

          {/* Baseline */}
          <line
            x1={padL}
            y1={baselineY}
            x2={padL + plotW}
            y2={baselineY}
            stroke="#B9CAC1"
            strokeWidth="1.4"
          />
          <text
            x={padL - 10}
            y={baselineY + 3.5}
            textAnchor="end"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
            fill="#667A71"
          >
            0.00%
          </text>

          {/* Pairwise Rejection Limit (RL) */}
          <line
            x1={padL}
            y1={rlY}
            x2={padL + plotW}
            y2={rlY}
            stroke="#D4811C"
            strokeWidth="1.3"
            strokeDasharray="5 4"
          />
          <text
            x={padL - 10}
            y={rlY + 3.5}
            textAnchor="end"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
            fontWeight="600"
            fill="#8F5310"
          >
            RL {rlPct.toFixed(2)}%
          </text>

          {/* Cumulative Critical Difference (CD) */}
          <line
            x1={padL}
            y1={cdY}
            x2={padL + plotW}
            y2={cdY}
            stroke="#D6363F"
            strokeWidth="1.5"
            strokeDasharray="6 3"
          />
          <text
            x={padL - 10}
            y={cdY + 3.5}
            textAnchor="end"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
            fontWeight="700"
            fill="#AD242C"
          >
            CD {cdPct.toFixed(2)}%
          </text>

          {sortedLots.map((lot, idx) => {
            const groupW = plotW / Math.max(1, sortedLots.length);
            const centerX = padL + idx * groupW + groupW / 2;
            const pairAbs = Math.abs(lot.pairwiseBiasPct);
            const cumAbs = Math.abs(lot.cumulativeDriftPct);

            const pairY = valToY(pairAbs);
            const cumY = valToY(cumAbs);
            const pairH = Math.max(3, baselineY - pairY);
            const cumH = Math.max(3, baselineY - cumY);

            const pairFail = !ep26Exempt && pairAbs > rlPct;
            const cumFail = !ep26Exempt && cumAbs > cdPct;

            return (
              <g key={lot.id}>
                {/* Pairwise Bar */}
                <rect
                  x={centerX - 33}
                  y={pairY}
                  width="24"
                  height={pairH}
                  rx="4"
                  fill={pairFail ? '#D6363F' : '#0F6A53'}
                />
                <text
                  x={centerX - 21}
                  y={pairY - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                  fill={pairFail ? '#AD242C' : '#0F6A53'}
                  fontWeight="650"
                >
                  {formatSigned(lot.pairwiseBiasPct, 2, '%')}
                </text>

                {/* Cumulative Bar */}
                <rect
                  x={centerX + 9}
                  y={cumY}
                  width="24"
                  height={cumH}
                  rx="4"
                  fill={cumFail ? '#D6363F' : '#1D5E75'}
                />
                <text
                  x={centerX + 21}
                  y={cumY - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                  fill={cumFail ? '#AD242C' : '#1D5E75'}
                  fontWeight={cumFail ? '750' : '650'}
                >
                  {formatSigned(lot.cumulativeDriftPct, 2, '%')}
                </text>

                {/* Lot Label & Human Status */}
                <text
                  x={centerX}
                  y={height - 24}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontFamily="ui-monospace, monospace"
                  fill="#10201A"
                  fontWeight="700"
                >
                  {lot.lotNumber}
                </text>
                <text
                  x={centerX}
                  y={height - 9}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="600"
                  fill={lot.status.includes('QUARANTINED') ? '#AD242C' : '#667A71'}
                >
                  #{lot.sequenceOrder} · {formatStatusLabel(lot.status)}
                </text>
              </g>
            );
          })}

          {/* Legend */}
          <g transform={`translate(${padL}, 18)`}>
            <rect x="0" y="-5" width="11" height="9" rx="2.5" fill="#0F6A53" />
            <text x="16" y="3.5" fontSize="10.5" fontWeight="600" fill="#43574F">
              Stepwise Bias (vs. Previous Lot)
            </text>
            <rect x="208" y="-5" width="11" height="9" rx="2.5" fill="#1D5E75" />
            <text x="224" y="3.5" fontSize="10.5" fontWeight="600" fill="#43574F">
              Compounded Drift (vs. Baseline Lot #1)
            </text>
            <rect x="454" y="-5" width="11" height="9" rx="2.5" fill="#D6363F" />
            <text x="470" y="3.5" fontSize="10.5" fontWeight="600" fill="#AD242C">
              Exceeds Limit (Quarantine)
            </text>
          </g>
        </svg>
      </div>

      {!ep26Exempt && breachedLots.length > 0 && (
        <div className="lv-well" style={{ marginTop: '12px', fontSize: '12.5px', color: 'var(--lv-text-secondary)' }}>
          <strong style={{ color: 'var(--lv-danger)' }}>Why multi-lot tracking matters:</strong>{' '}
          Individual lot transitions can each pass the pairwise limit (±{rlPct.toFixed(2)}%) while quietly compounding in the same direction.{' '}
          <strong className="lv-mono">{breachedLots[breachedLots.length - 1].lotNumber}</strong> reached{' '}
          <strong className="lv-mono">{formatSigned(breachedLots[breachedLots.length - 1].cumulativeDriftPct, 2, '%')}</strong>{' '}
          total shift from Baseline Lot #1, exceeding Critical Difference (±{cdPct.toFixed(2)}%).
        </div>
      )}
    </div>
  );
}
