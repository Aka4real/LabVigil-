import type { ReagentLotRecord } from '../types';
import { StatusBadge } from './StatusBadge';

interface Ep26DriftSvgProps {
  assayCode: string;
  ep26Exempt: boolean;
  teaPct: number;
  lots: ReagentLotRecord[];
}

export function Ep26DriftSvg({ assayCode, ep26Exempt, teaPct, lots }: Ep26DriftSvgProps) {
  const sortedLots = lots.slice().sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  const cdPct = Number((0.5 * teaPct).toFixed(2));
  const rlPct = Number((0.6 * cdPct).toFixed(2));

  const maxObserved = Math.max(
    cdPct + 1.2,
    ...sortedLots.map((l) => Math.max(Math.abs(l.pairwiseBiasPct), Math.abs(l.cumulativeDriftPct))),
  );
  const scaleMax = Math.ceil(maxObserved * 10) / 10;

  const width = 680;
  const height = 240;
  const padL = 48;
  const padR = 24;
  const padT = 30;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const valToY = (pct: number): number => {
    const clamped = Math.max(0, Math.min(scaleMax, pct));
    return padT + plotH - (clamped / scaleMax) * plotH;
  };

  const baselineY = valToY(0);
  const rlY = valToY(rlPct);
  const cdY = valToY(cdPct);

  return (
    <div className="lv-card">
      <div className="lv-card-header">
        <div>
          <h3 className="lv-card-title">
            {assayCode} CLSI EP26-Ed2 Pairwise vs. Cumulative Lot Drift
          </h3>
          <p className="lv-card-subtitle">
            Pairwise RL = 0.6 × CD (±{rlPct.toFixed(2)}%) • Cumulative CD = 0.5 × TEa (±{cdPct.toFixed(2)}%)
          </p>
        </div>
        {ep26Exempt && (
          <StatusBadge status="EXEMPT_COAGULATION" label="Coagulation EP26 Exempt (ISI/MNPT)" />
        )}
      </div>

      {ep26Exempt && (
        <div className="lv-alert lv-alert-warn" style={{ marginBottom: '10px' }}>
          Biological coagulation reagents ({assayCode}) undergo ISI/MNPT calibration upon lot transitions and are exempt from fixed EP26 cumulative drift quarantine.
        </div>
      )}

      <div className="lv-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height="auto"
          role="img"
          aria-label={`${assayCode} EP26 reagent lot drift chart`}
        >
          {/* Baseline */}
          <line x1={padL} y1={baselineY} x2={padL + plotW} y2={baselineY} stroke="#D1D5DB" strokeWidth="1" />

          {/* Rejection Limit (RL) */}
          <line x1={padL} y1={rlY} x2={padL + plotW} y2={rlY} stroke="#D97706" strokeWidth="1.2" strokeDasharray="4 4" />
          <text x={padL - 6} y={rlY + 3.5} textAnchor="end" fontSize="9.5" fontFamily="ui-monospace, monospace" fill="#B45309">
            RL {rlPct.toFixed(2)}%
          </text>

          {/* Critical Difference (CD) */}
          <line x1={padL} y1={cdY} x2={padL + plotW} y2={cdY} stroke="#DC2626" strokeWidth="1.3" strokeDasharray="5 3" />
          <text x={padL - 6} y={cdY + 3.5} textAnchor="end" fontSize="9.5" fontFamily="ui-monospace, monospace" fill="#B91C1C" fontWeight="700">
            CD {cdPct.toFixed(2)}%
          </text>

          <text x={padL - 6} y={baselineY + 3.5} textAnchor="end" fontSize="9.5" fontFamily="ui-monospace, monospace" fill="#71717A">
            0.0%
          </text>

          {sortedLots.map((lot, idx) => {
            const groupW = plotW / Math.max(1, sortedLots.length);
            const centerX = padL + idx * groupW + groupW / 2;
            const pairAbs = Math.abs(lot.pairwiseBiasPct);
            const cumAbs = Math.abs(lot.cumulativeDriftPct);

            const pairY = valToY(pairAbs);
            const cumY = valToY(cumAbs);
            const pairH = Math.max(2, baselineY - pairY);
            const cumH = Math.max(2, baselineY - cumY);

            const pairFail = !ep26Exempt && pairAbs > rlPct;
            const cumFail = !ep26Exempt && cumAbs > cdPct;

            return (
              <g key={lot.id}>
                {/* Pairwise Bar */}
                <rect
                  x={centerX - 24}
                  y={pairY}
                  width="20"
                  height={pairH}
                  rx="2"
                  fill={pairFail ? '#DC2626' : '#0D9488'}
                />
                <text
                  x={centerX - 14}
                  y={pairY - 5}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                  fill={pairFail ? '#B91C1C' : '#0F766E'}
                  fontWeight="600"
                >
                  {lot.pairwiseBiasPct >= 0 ? `+${lot.pairwiseBiasPct.toFixed(2)}%` : `${lot.pairwiseBiasPct.toFixed(2)}%`}
                </text>

                {/* Cumulative Bar */}
                <rect
                  x={centerX + 4}
                  y={cumY}
                  width="20"
                  height={cumH}
                  rx="2"
                  fill={cumFail ? '#B91C1C' : '#334155'}
                />
                <text
                  x={centerX + 14}
                  y={cumY - 5}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                  fill={cumFail ? '#B91C1C' : '#334155'}
                  fontWeight={cumFail ? '700' : '600'}
                >
                  {lot.cumulativeDriftPct >= 0 ? `+${lot.cumulativeDriftPct.toFixed(2)}%` : `${lot.cumulativeDriftPct.toFixed(2)}%`}
                </text>

                <text
                  x={centerX}
                  y={height - 20}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="ui-monospace, monospace"
                  fill="#18181B"
                  fontWeight="600"
                >
                  {lot.lotNumber}
                </text>
                <text
                  x={centerX}
                  y={height - 7}
                  textAnchor="middle"
                  fontSize="9"
                  fill={lot.status.includes('QUARANTINED') ? '#B91C1C' : '#71717A'}
                >
                  {lot.status.replace(/_/g, ' ')}
                </text>
              </g>
            );
          })}

          {/* Legend */}
          <g transform={`translate(${padL}, 12)`}>
            <rect x="0" y="-4" width="10" height="8" rx="1.5" fill="#0D9488" />
            <text x="14" y="3.5" fontSize="10" fill="#52525B">
              Pairwise Bias vs Prev Lot
            </text>
            <rect x="155" y="-4" width="10" height="8" rx="1.5" fill="#334155" />
            <text x="169" y="3.5" fontSize="10" fill="#52525B">
              Cumulative Drift vs Lot #1 (Red if &gt; CD)
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}
