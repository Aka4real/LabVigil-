import { useMemo, useState } from 'react';
import type { QcRunRecord, ReagentLotRecord } from '../types';
import { StatusBadge } from './StatusBadge';

type LevelViewMode = 'BOTH' | 'L1' | 'L2';

interface LeveyJenningsSvgProps {
  assayCode: string;
  runs: QcRunRecord[];
  reagentLots: ReagentLotRecord[];
  activeLimitLabel?: string;
}

const CHART_WIDTH = 760;
const CHART_HEIGHT = 290;
const PAD_LEFT = 48;
const PAD_RIGHT = 24;
const PAD_TOP = 26;
const PAD_BOTTOM = 44;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

function clampZ(z: number): number {
  return Math.max(-4.2, Math.min(4.2, z));
}

function zToY(z: number): number {
  const clamped = clampZ(z);
  const normalized = (4.2 - clamped) / 8.4;
  return PAD_TOP + normalized * PLOT_H;
}

function pointStrokeForRun(verdict: QcRunRecord['verdict'], baseColor: string): string {
  if (verdict === 'REJECT' || verdict === 'BLOCKED_REPEAT') return '#C04242';
  if (verdict === 'WARNING') return '#C7821A';
  return baseColor;
}

export function LeveyJenningsSvg({
  assayCode,
  runs,
  reagentLots,
  activeLimitLabel,
}: LeveyJenningsSvgProps) {
  const [levelMode, setLevelMode] = useState<LevelViewMode>('BOTH');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const orderedRuns = useMemo(
    () => runs.slice().sort((a, b) => a.runSeq - b.runSeq),
    [runs],
  );

  const lotById = useMemo(
    () => new Map(reagentLots.map((lot) => [lot.id, lot])),
    [reagentLots],
  );

  const selectedRun = useMemo(() => {
    if (orderedRuns.length === 0) return null;
    return (
      orderedRuns.find((r) => r.id === selectedRunId) ??
      orderedRuns[orderedRuns.length - 1]
    );
  }, [orderedRuns, selectedRunId]);

  const xForIndex = (idx: number): number => {
    if (orderedRuns.length <= 1) {
      return PAD_LEFT + PLOT_W / 2;
    }
    return PAD_LEFT + (idx / (orderedRuns.length - 1)) * PLOT_W;
  };

  const lotTransitions = useMemo(() => {
    const out: Array<{ idx: number; lotNumber: string }> = [];
    for (let i = 1; i < orderedRuns.length; i += 1) {
      if (orderedRuns[i].reagentLotId !== orderedRuns[i - 1].reagentLotId) {
        const lot = lotById.get(orderedRuns[i].reagentLotId);
        out.push({
          idx: i,
          lotNumber: lot?.lotNumber ?? orderedRuns[i].reagentLotId.slice(0, 10),
        });
      }
    }
    return out;
  }, [orderedRuns, lotById]);

  const l1Path = useMemo(() => {
    if (orderedRuns.length === 0) return '';
    return orderedRuns
      .map((run, idx) => `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${zToY(run.l1Z).toFixed(1)}`)
      .join(' ');
  }, [orderedRuns]);

  const l2Path = useMemo(() => {
    if (orderedRuns.length === 0) return '';
    return orderedRuns
      .map((run, idx) => `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${zToY(run.l2Z).toFixed(1)}`)
      .join(' ');
  }, [orderedRuns]);

  const yBands: Array<{ z: number; label: string; color: string; dash?: string }> = [
    { z: 3, label: '+3s', color: '#E8B4AE', dash: '3 3' },
    { z: 2, label: '+2s', color: '#EBC88B', dash: '4 3' },
    { z: 1, label: '+1s', color: '#DFE7E3' },
    { z: 0, label: 'Mean', color: '#687A72' },
    { z: -1, label: '-1s', color: '#DFE7E3' },
    { z: -2, label: '-2s', color: '#EBC88B', dash: '4 3' },
    { z: -3, label: '-3s', color: '#E8B4AE', dash: '3 3' },
  ];

  return (
    <div className="lv-card">
      <div className="lv-card-header">
        <div>
          <h3 className="lv-card-title">
            {assayCode} Levey-Jennings Chart (Z-Score Control Plot)
          </h3>
          <p className="lv-card-subtitle">
            {activeLimitLabel ?? 'Version-locked control limits • strict > Westgard thresholds'}
          </p>
        </div>
        <div className="lv-subtabs" role="group" aria-label="Control level toggle">
          {(['BOTH', 'L1', 'L2'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`lv-subtab ${levelMode === mode ? 'is-active' : ''}`}
              onClick={() => setLevelMode(mode)}
            >
              {mode === 'BOTH' ? 'L1 + L2 Overlay' : `Level ${mode.slice(1)}`}
            </button>
          ))}
        </div>
      </div>

      {orderedRuns.length === 0 ? (
        <div className="lv-alert">No QC runs recorded for {assayCode} yet.</div>
      ) : (
        <>
          <div className="lv-svg-wrap">
            <svg
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              width="100%"
              height="auto"
              role="img"
              aria-label={`${assayCode} Levey-Jennings chart across ${orderedRuns.length} QC runs`}
            >
              {/* ±2s..±3s warning band subtle tint */}
              <rect
                x={PAD_LEFT}
                y={zToY(3)}
                width={PLOT_W}
                height={zToY(2) - zToY(3)}
                fill="#FFF7E9"
                opacity="0.78"
              />
              <rect
                x={PAD_LEFT}
                y={zToY(-2)}
                width={PLOT_W}
                height={zToY(-3) - zToY(-2)}
                fill="#FFF7E9"
                opacity="0.78"
              />

              {/* Horizontal Z-score reference lines */}
              {yBands.map((band) => {
                const y = zToY(band.z);
                return (
                  <g key={band.z}>
                    <line
                      x1={PAD_LEFT}
                      y1={y}
                      x2={PAD_LEFT + PLOT_W}
                      y2={y}
                      stroke={band.color}
                      strokeWidth={band.z === 0 ? 1.4 : 1}
                      strokeDasharray={band.dash}
                    />
                    <text
                      x={PAD_LEFT - 6}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10"
                      fontFamily="ui-monospace, monospace"
                      fill={band.z === 0 ? '#172923' : '#687A72'}
                      fontWeight={band.z === 0 ? 700 : 500}
                    >
                      {band.label}
                    </text>
                  </g>
                );
              })}

              {/* Reagent lot change vertical dividers */}
              {lotTransitions.map((t) => {
                const x = (xForIndex(t.idx - 1) + xForIndex(t.idx)) / 2;
                return (
                  <g key={`${t.idx}-${t.lotNumber}`}>
                    <line
                      x1={x}
                      y1={PAD_TOP}
                      x2={x}
                      y2={PAD_TOP + PLOT_H}
                      stroke="#7C9086"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={x + 4}
                      y={PAD_TOP + 10}
                      fontSize="9.5"
                      fontFamily="ui-monospace, monospace"
                      fill="#52645C"
                    >
                      {t.lotNumber}
                    </text>
                  </g>
                );
              })}

              {/* L1 series */}
              {(levelMode === 'BOTH' || levelMode === 'L1') && (
                <>
                  <path
                    d={l1Path}
                    fill="none"
                    stroke="#176B52"
                    strokeWidth="2.1"
                  />
                  {orderedRuns.map((run, idx) => {
                    const cx = xForIndex(idx);
                    const cy = zToY(run.l1Z);
                    const isSelected = selectedRun?.id === run.id;
                    const strokeColor = pointStrokeForRun(run.verdict, '#176B52');
                    const isBlocked = run.verdict === 'BLOCKED_REPEAT';
                    return (
                      <g
                        key={`l1-${run.id}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        {isSelected && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r="9"
                            fill="none"
                            stroke="#172923"
                            strokeWidth="1.2"
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={run.verdict === 'ACCEPT' ? 4.2 : 5.5}
                          fill={run.verdict === 'ACCEPT' ? '#FFFFFF' : strokeColor}
                          stroke={strokeColor}
                          strokeWidth="2"
                          strokeDasharray={isBlocked ? '2 2' : undefined}
                        />
                      </g>
                    );
                  })}
                </>
              )}

              {/* L2 series */}
              {(levelMode === 'BOTH' || levelMode === 'L2') && (
                <>
                  <path
                    d={l2Path}
                    fill="none"
                    stroke="#2C434E"
                    strokeWidth="1.8"
                    strokeDasharray={levelMode === 'BOTH' ? '5 3' : undefined}
                  />
                  {orderedRuns.map((run, idx) => {
                    const cx = xForIndex(idx);
                    const cy = zToY(run.l2Z);
                    const isSelected = selectedRun?.id === run.id;
                    const strokeColor = pointStrokeForRun(run.verdict, '#2C434E');
                    const isBlocked = run.verdict === 'BLOCKED_REPEAT';
                    return (
                      <g
                        key={`l2-${run.id}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        {isSelected && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r="9"
                            fill="none"
                            stroke="#172923"
                            strokeWidth="1.2"
                          />
                        )}
                        <rect
                          x={cx - 4.2}
                          y={cy - 4.2}
                          width="8.4"
                          height="8.4"
                          rx="1.5"
                          fill={run.verdict === 'ACCEPT' ? '#FFFFFF' : strokeColor}
                          stroke={strokeColor}
                          strokeWidth="2"
                          strokeDasharray={isBlocked ? '2 2' : undefined}
                        />
                      </g>
                    );
                  })}
                </>
              )}

              {/* X-axis Run Sequence ticks */}
              {orderedRuns.map((run, idx) => {
                const showTick =
                  orderedRuns.length <= 14 ||
                  idx === 0 ||
                  idx === orderedRuns.length - 1 ||
                  idx % Math.ceil(orderedRuns.length / 10) === 0;
                if (!showTick) return null;
                return (
                  <text
                    key={`tick-${run.id}`}
                    x={xForIndex(idx)}
                    y={CHART_HEIGHT - 16}
                    textAnchor="middle"
                    fontSize="10"
                    fontFamily="ui-monospace, monospace"
                    fill="#52645C"
                  >
                    R{run.runSeq}
                  </text>
                );
              })}

              {/* Legend row */}
              <g transform={`translate(${PAD_LEFT}, 12)`}>
                <circle cx="5" cy="0" r="3.5" fill="#FFFFFF" stroke="#176B52" strokeWidth="2" />
                <text x="13" y="3.5" fontSize="10" fill="#52645C">
                  L1 Normal Z
                </text>
                <rect x="88" y="-3.5" width="7" height="7" rx="1" fill="#FFFFFF" stroke="#2C434E" strokeWidth="1.8" />
                <text x="100" y="3.5" fontSize="10" fill="#52645C">
                  L2 High Z
                </text>
                <circle cx="170" cy="0" r="4" fill="#C7821A" />
                <text x="179" y="3.5" fontSize="10" fill="#986018">
                  Warning (1_2s)
                </text>
                <circle cx="272" cy="0" r="4" fill="#C04242" />
                <text x="281" y="3.5" fontSize="10" fill="#A63838">
                  Reject / Blocked
                </text>
              </g>
            </svg>
          </div>

          {selectedRun && (
            <div
              className="lv-alert"
              style={{
                marginTop: '10px',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <div>
                <div className="lv-actions-row" style={{ gap: '8px' }}>
                  <strong className="lv-mono">Run #{selectedRun.runSeq}</strong>
                  <StatusBadge status={selectedRun.verdict} />
                  {selectedRun.linkedCapaKey && (
                    <span className="lv-badge lv-badge-danger lv-mono">
                      CAPA {selectedRun.linkedCapaKey}
                    </span>
                  )}
                  <span className="lv-mono" style={{ fontSize: '11px', color: 'var(--lv-text-muted)' }}>
                    {selectedRun.runTimestamp}
                  </span>
                </div>
                <div className="lv-mono" style={{ marginTop: '4px', fontSize: '12px' }}>
                  L1: {selectedRun.l1Value} (Z={selectedRun.l1Z >= 0 ? `+${selectedRun.l1Z.toFixed(3)}` : selectedRun.l1Z.toFixed(3)})
                  {' • '}
                  L2: {selectedRun.l2Value} (Z={selectedRun.l2Z >= 0 ? `+${selectedRun.l2Z.toFixed(3)}` : selectedRun.l2Z.toFixed(3)})
                  {selectedRun.errorClass ? ` • Error: ${selectedRun.errorClass}` : ''}
                </div>
                {(selectedRun.warnings.length > 0 || selectedRun.rejections.length > 0) && (
                  <div style={{ marginTop: '4px', fontSize: '11px', color: 'var(--lv-text-secondary)' }}>
                    Rules:{' '}
                    {[...selectedRun.rejections, ...selectedRun.warnings]
                      .map((f) => `${f.rule} (${f.message})`)
                      .join(' | ')}
                  </div>
                )}
              </div>
              <div className="lv-mono" style={{ fontSize: '10.5px', color: 'var(--lv-text-muted)' }}>
                Lot: {lotById.get(selectedRun.reagentLotId)?.lotNumber ?? selectedRun.reagentLotId}
                <br />
                Limit L1: {selectedRun.limitVersionL1Id.slice(0, 14)}…
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
