import { useMemo } from 'react';
import type { QcRunRecord } from '../types';

interface YoudenPlotSvgProps {
  assayCode: string;
  runs: QcRunRecord[];
}

const SIZE = 320;
const PAD = 42;
const PLOT = SIZE - PAD * 2;

function toCoord(z: number): number {
  const c = Math.max(-4, Math.min(4, z));
  return PAD + ((c + 4) / 8) * PLOT;
}

/**
 * Pure local inline SVG Youden Plot (Level 1 Z-score vs Level 2 Z-score).
 * Highlights the ±2 SD box and 45° systematic-shift diagonal.
 */
export function YoudenPlotSvg({ assayCode, runs }: YoudenPlotSvgProps) {
  const pts = useMemo(
    () =>
      runs.map((r) => ({
        id: r.id,
        seq: r.runSeq,
        x: toCoord(r.l1Z),
        y: SIZE - toCoord(r.l2Z),
        verdict: r.verdict,
      })),
    [runs],
  );

  const boxMin = toCoord(-2);
  const boxMax = toCoord(2);
  const boxSize = boxMax - boxMin;

  return (
    <div className="lv-card">
      <div className="lv-card-header">
        <div>
          <h3 className="lv-card-title">Youden Plot — {assayCode}</h3>
          <p className="lv-card-subtitle">
            Points near the 45° diagonal show systematic shift; scattered points show random error.
          </p>
        </div>
      </div>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} style={{ width: '100%', maxWidth: 340, display: 'block' }} role="img" aria-label={`${assayCode} Youden plot`}>
        <rect x={PAD} y={PAD} width={PLOT} height={PLOT} fill="#F9FAFB" stroke="#DCE5E0" />
        {/* ±2 SD target box */}
        <rect x={boxMin} y={SIZE - boxMax} width={boxSize} height={boxSize} fill="#ECFDF3" stroke="#0F6A53" strokeDasharray="4 3" opacity="0.8" />
        {/* 0 axes */}
        <line x1={toCoord(0)} y1={PAD} x2={toCoord(0)} y2={SIZE - PAD} stroke="#98A2B3" strokeWidth="1" />
        <line x1={PAD} y1={toCoord(0)} x2={SIZE - PAD} y2={toCoord(0)} stroke="#98A2B3" strokeWidth="1" />
        {/* 45° systematic diagonal */}
        <line x1={PAD} y1={SIZE - PAD} x2={SIZE - PAD} y2={PAD} stroke="#175CD3" strokeWidth="1.2" strokeDasharray="5 4" opacity="0.7" />
        {pts.map((p) => {
          const isRej = p.verdict === 'REJECT' || p.verdict === 'BLOCKED_REPEAT';
          const stroke = isRej ? '#D6363F' : p.verdict === 'WARNING' ? '#D4811C' : '#0F6A53';
          return (
            <circle key={p.id} cx={p.x} cy={p.y} r={isRej ? 4.8 : 3.6} fill={isRej ? '#FFFFFF' : stroke} stroke={stroke} strokeWidth={isRej ? 2.1 : 1.2}>
              <title>{`Run #${p.seq}`}</title>
            </circle>
          );
        })}
        <text x={SIZE / 2} y={SIZE - 10} textAnchor="middle" fontSize="11" fill="#43574F">Level 1 Z-Score (SD)</text>
        <text x={14} y={SIZE / 2} textAnchor="middle" fontSize="11" fill="#43574F" transform={`rotate(-90 14 ${SIZE / 2})`}>Level 2 Z-Score (SD)</text>
      </svg>
    </div>
  );
}
