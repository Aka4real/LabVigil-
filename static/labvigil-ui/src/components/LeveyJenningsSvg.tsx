import { useMemo, useState } from 'react';
import type {
  QcControlLimitVersionRecord,
  QcRunRecord,
  ReagentLotRecord,
} from '../types';
import {
  formatRuleBadge,
  formatSigned,
  formatTimestamp,
  formatValueWithUnit,
  WESTGARD_RULE_INFO,
} from '../utils/formatters';
import { StatusBadge } from './StatusBadge';

type LevelViewMode = 'BOTH' | 'L1' | 'L2';

interface LeveyJenningsSvgProps {
  assayCode: string;
  assayName?: string;
  runs: QcRunRecord[];
  reagentLots: ReagentLotRecord[];
  limitVersions?: QcControlLimitVersionRecord[];
  activeLimitLabel?: string;
}

const CHART_WIDTH = 780;
const CHART_HEIGHT = 310;
const PAD_LEFT = 58;
const PAD_RIGHT = 28;
const PAD_TOP = 38;
const PAD_BOTTOM = 42;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
const INNER_X_INSET = 28;

function clampZ(z: number): number {
  return Math.max(-4.1, Math.min(4.1, z));
}

function zToY(z: number): number {
  const clamped = clampZ(z);
  const normalized = (4.1 - clamped) / 8.2;
  return PAD_TOP + normalized * PLOT_H;
}

function pointStrokeForRun(verdict: QcRunRecord['verdict'], baseColor: string): string {
  if (verdict === 'REJECT' || verdict === 'BLOCKED_REPEAT') return '#D6363F';
  if (verdict === 'WARNING') return '#D4811C';
  return baseColor;
}

export function LeveyJenningsSvg({
  assayCode,
  assayName,
  runs,
  reagentLots,
  limitVersions = [],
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

  const limitById = useMemo(
    () => new Map(limitVersions.map((lv) => [lv.id, lv])),
    [limitVersions],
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
    const usableW = PLOT_W - INNER_X_INSET * 2;
    return PAD_LEFT + INNER_X_INSET + (idx / (orderedRuns.length - 1)) * usableW;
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
      .map(
        (run, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${zToY(run.l1Z).toFixed(1)}`,
      )
      .join(' ');
  }, [orderedRuns]);

  const l2Path = useMemo(() => {
    if (orderedRuns.length === 0) return '';
    return orderedRuns
      .map(
        (run, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${zToY(run.l2Z).toFixed(1)}`,
      )
      .join(' ');
  }, [orderedRuns]);

  const yBands: Array<{ z: number; label: string; color: string; dash?: string; bold?: boolean }> = [
    { z: 3, label: '+3 SD', color: '#ECA8AD', dash: '4 3' },
    { z: 2, label: '+2 SD', color: '#E8C284', dash: '5 3' },
    { z: 1, label: '+1 SD', color: '#DCE5E0' },
    { z: 0, label: 'Mean', color: '#586E65', bold: true },
    { z: -1, label: '-1 SD', color: '#DCE5E0' },
    { z: -2, label: '-2 SD', color: '#E8C284', dash: '5 3' },
    { z: -3, label: '-3 SD', color: '#ECA8AD', dash: '4 3' },
  ];

  const selectedLimitL1 = selectedRun ? limitById.get(selectedRun.limitVersionL1Id) : undefined;
  const selectedLimitL2 = selectedRun ? limitById.get(selectedRun.limitVersionL2Id) : undefined;
  const selectedLot = selectedRun ? lotById.get(selectedRun.reagentLotId) : undefined;

  return (
    <div className="lv-card">
      <div className="lv-card-header">
        <div>
          <div className="lv-card-title-group">
            <h3 className="lv-card-title">
              Levey-Jennings Z-Score Control Chart
            </h3>
            <span className="lv-meta-tag lv-mono">{assayCode}</span>
          </div>
          <p className="lv-card-subtitle">
            {activeLimitLabel ??
              `${assayName ?? assayCode} • Version-locked control targets • Click any run marker to inspect details`}
          </p>
        </div>

        <div className="lv-subtabs" role="group" aria-label="Control level series toggle">
          {(['BOTH', 'L1', 'L2'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`lv-subtab ${levelMode === mode ? 'is-active' : ''}`}
              onClick={() => setLevelMode(mode)}
            >
              {mode === 'BOTH' ? 'L1 + L2 Overlay' : mode === 'L1' ? 'Level 1 Only' : 'Level 2 Only'}
            </button>
          ))}
        </div>
      </div>

      {orderedRuns.length === 0 ? (
        <div className="lv-alert">No daily QC runs have been recorded for {assayCode} yet.</div>
      ) : (
        <>
          <div className="lv-svg-wrap">
            <svg
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              style={{ display: 'block', width: '100%', height: 'auto' }}
              role="img"
              aria-label={`${assayCode} Levey-Jennings control chart across ${orderedRuns.length} runs`}
            >
              {/* Subtle clinical zone bands */}
              {/* > +3s and < -3s rejection zones */}
              <rect
                x={PAD_LEFT}
                y={PAD_TOP}
                width={PLOT_W}
                height={zToY(3) - PAD_TOP}
                fill="#FEF1F2"
                opacity="0.65"
              />
              <rect
                x={PAD_LEFT}
                y={zToY(-3)}
                width={PLOT_W}
                height={PAD_TOP + PLOT_H - zToY(-3)}
                fill="#FEF1F2"
                opacity="0.65"
              />

              {/* ±2s..±3s warning bands */}
              <rect
                x={PAD_LEFT}
                y={zToY(3)}
                width={PLOT_W}
                height={zToY(2) - zToY(3)}
                fill="#FFF8EB"
                opacity="0.82"
              />
              <rect
                x={PAD_LEFT}
                y={zToY(-2)}
                width={PLOT_W}
                height={zToY(-3) - zToY(-2)}
                fill="#FFF8EB"
                opacity="0.82"
              />

              {/* ±1s target comfort band */}
              <rect
                x={PAD_LEFT}
                y={zToY(1)}
                width={PLOT_W}
                height={zToY(-1) - zToY(1)}
                fill="#F2FAF6"
                opacity="0.7"
              />

              {/* Plot frame border */}
              <rect
                x={PAD_LEFT}
                y={PAD_TOP}
                width={PLOT_W}
                height={PLOT_H}
                fill="none"
                stroke="#DCE5E0"
                strokeWidth="1"
                rx="4"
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
                      strokeWidth={band.bold ? 1.5 : 1}
                      strokeDasharray={band.dash}
                    />
                    <text
                      x={PAD_LEFT - 10}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10.5"
                      fontFamily="ui-monospace, monospace"
                      fill={band.bold ? '#10201A' : '#667A71'}
                      fontWeight={band.bold ? 700 : 500}
                    >
                      {band.label}
                    </text>
                  </g>
                );
              })}

              {/* Selected run vertical guide line */}
              {selectedRun && (() => {
                const selIdx = orderedRuns.findIndex((r) => r.id === selectedRun.id);
                if (selIdx < 0) return null;
                const sx = xForIndex(selIdx);
                return (
                  <line
                    x1={sx}
                    y1={PAD_TOP}
                    x2={sx}
                    y2={PAD_TOP + PLOT_H}
                    stroke="#0F6A53"
                    strokeOpacity="0.22"
                    strokeWidth="1.5"
                  />
                );
              })()}

              {/* Reagent lot transition vertical dividers with clean pill tags */}
              {lotTransitions.map((t) => {
                const x = (xForIndex(t.idx - 1) + xForIndex(t.idx)) / 2;
                const pillW = Math.min(126, Math.max(76, t.lotNumber.length * 6.4 + 14));
                const pillX = Math.min(PAD_LEFT + PLOT_W - pillW - 4, x + 5);
                return (
                  <g key={`${t.idx}-${t.lotNumber}`}>
                    <line
                      x1={x}
                      y1={PAD_TOP}
                      x2={x}
                      y2={PAD_TOP + PLOT_H}
                      stroke="#667A71"
                      strokeWidth="1.2"
                      strokeDasharray="4 4"
                    />
                    <rect
                      x={pillX}
                      y={PAD_TOP + 5}
                      width={pillW}
                      height="17"
                      rx="4"
                      fill="#FFFFFF"
                      stroke="#C3D2CA"
                      strokeWidth="1"
                    />
                    <text
                      x={pillX + pillW / 2}
                      y={PAD_TOP + 16.5}
                      textAnchor="middle"
                      fontSize="9.5"
                      fontFamily="ui-monospace, monospace"
                      fontWeight="600"
                      fill="#43574F"
                    >
                      {t.lotNumber}
                    </text>
                  </g>
                );
              })}

              {/* Level 1 series */}
              {(levelMode === 'BOTH' || levelMode === 'L1') && (
                <>
                  <path
                    d={l1Path}
                    fill="none"
                    stroke="#0F6A53"
                    strokeWidth="2.25"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {orderedRuns.map((run, idx) => {
                    const cx = xForIndex(idx);
                    const cy = zToY(run.l1Z);
                    const isSelected = selectedRun?.id === run.id;
                    const strokeColor = pointStrokeForRun(run.verdict, '#0F6A53');
                    const isBlocked = run.verdict === 'BLOCKED_REPEAT';
                    return (
                      <g
                        key={`l1-${run.id}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        {/* Generous invisible hit circle for mobile touch ergonomics */}
                        <circle cx={cx} cy={cy} r="14" fill="transparent" />
                        {isSelected && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r="9.5"
                            fill="rgba(15, 106, 83, 0.1)"
                            stroke="#10201A"
                            strokeWidth="1.3"
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={run.verdict === 'ACCEPT' ? 4.5 : 5.8}
                          fill={run.verdict === 'ACCEPT' ? '#FFFFFF' : strokeColor}
                          stroke={strokeColor}
                          strokeWidth="2.1"
                          strokeDasharray={isBlocked ? '2 2' : undefined}
                        />
                      </g>
                    );
                  })}
                </>
              )}

              {/* Level 2 series */}
              {(levelMode === 'BOTH' || levelMode === 'L2') && (
                <>
                  <path
                    d={l2Path}
                    fill="none"
                    stroke="#1D5E75"
                    strokeWidth="2"
                    strokeDasharray={levelMode === 'BOTH' ? '5 3' : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {orderedRuns.map((run, idx) => {
                    const cx = xForIndex(idx);
                    const cy = zToY(run.l2Z);
                    const isSelected = selectedRun?.id === run.id;
                    const strokeColor = pointStrokeForRun(run.verdict, '#1D5E75');
                    const isBlocked = run.verdict === 'BLOCKED_REPEAT';
                    return (
                      <g
                        key={`l2-${run.id}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        <circle cx={cx} cy={cy} r="14" fill="transparent" />
                        {isSelected && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r="9.5"
                            fill="rgba(29, 94, 117, 0.1)"
                            stroke="#10201A"
                            strokeWidth="1.3"
                          />
                        )}
                        <rect
                          x={cx - 4.4}
                          y={cy - 4.4}
                          width="8.8"
                          height="8.8"
                          rx="1.8"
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
                  orderedRuns.length <= 15 ||
                  idx === 0 ||
                  idx === orderedRuns.length - 1 ||
                  idx % Math.ceil(orderedRuns.length / 10) === 0;
                if (!showTick) return null;
                const isSelected = selectedRun?.id === run.id;
                return (
                  <text
                    key={`tick-${run.id}`}
                    x={xForIndex(idx)}
                    y={CHART_HEIGHT - 14}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontFamily="ui-monospace, monospace"
                    fontWeight={isSelected ? 700 : 500}
                    fill={isSelected ? '#10201A' : '#586E65'}
                  >
                    R{run.runSeq}
                  </text>
                );
              })}

              {/* Legend row */}
              <g transform={`translate(${PAD_LEFT}, 18)`}>
                <circle cx="5" cy="0" r="4" fill="#FFFFFF" stroke="#0F6A53" strokeWidth="2" />
                <text x="14" y="3.5" fontSize="10.5" fontWeight="600" fill="#43574F">
                  Level 1 (Normal)
                </text>

                <rect
                  x="116"
                  y="-4"
                  width="8"
                  height="8"
                  rx="1.5"
                  fill="#FFFFFF"
                  stroke="#1D5E75"
                  strokeWidth="1.9"
                />
                <text x="129" y="3.5" fontSize="10.5" fontWeight="600" fill="#43574F">
                  Level 2 (High)
                </text>

                <circle cx="222" cy="0" r="4.5" fill="#D4811C" />
                <text x="232" y="3.5" fontSize="10.5" fontWeight="600" fill="#8F5310">
                  Early Warning (2–3 SD)
                </text>

                <circle cx="366" cy="0" r="4.5" fill="#D6363F" />
                <text x="376" y="3.5" fontSize="10.5" fontWeight="600" fill="#AD242C">
                  Rejection / Hold (&gt;3 SD or Multirule)
                </text>
              </g>
            </svg>
          </div>

          {/* Selected Run Clinical Inspector */}
          {selectedRun && (
            <div className="lv-run-inspector">
              <div className="lv-stack-sm" style={{ gap: '5px', flex: '1 1 340px' }}>
                <div className="lv-actions-row">
                  <strong className="lv-mono" style={{ fontSize: '13.5px' }}>
                    Run #{selectedRun.runSeq}
                  </strong>
                  <StatusBadge status={selectedRun.verdict} />
                  {selectedRun.linkedCapaKey && (
                    <StatusBadge
                      status="REJECT"
                      label={`CAPA ${selectedRun.linkedCapaKey}`}
                    />
                  )}
                  <span style={{ fontSize: '12px', color: 'var(--lv-text-muted)' }}>
                    {formatTimestamp(selectedRun.runTimestamp)}
                  </span>
                </div>

                <div className="lv-actions-row" style={{ gap: '14px', fontSize: '12.5px' }}>
                  <span>
                    <strong style={{ color: 'var(--lv-text-secondary)' }}>Level 1:</strong>{' '}
                    <span className="lv-mono" style={{ fontWeight: 650 }}>
                      {formatValueWithUnit(selectedRun.l1Value, assayCode)} (
                      {formatSigned(selectedRun.l1Z, 2, 's')})
                    </span>
                  </span>
                  <span>
                    <strong style={{ color: 'var(--lv-text-secondary)' }}>Level 2:</strong>{' '}
                    <span className="lv-mono" style={{ fontWeight: 650 }}>
                      {formatValueWithUnit(selectedRun.l2Value, assayCode)} (
                      {formatSigned(selectedRun.l2Z, 2, 's')})
                    </span>
                  </span>
                </div>

                {(selectedRun.warnings.length > 0 || selectedRun.rejections.length > 0) && (
                  <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)', marginTop: '2px' }}>
                    {[...selectedRun.rejections, ...selectedRun.warnings].map((finding, fIdx) => {
                      const ruleInfo = WESTGARD_RULE_INFO[finding.rule];
                      return (
                        <div key={`${finding.rule}-${fIdx}`} style={{ marginTop: fIdx > 0 ? '3px' : 0 }}>
                          <strong className="lv-mono">[{formatRuleBadge(finding.rule)}]</strong>{' '}
                          {ruleInfo ? `${ruleInfo.plain} — ` : ''}
                          <span>{finding.message}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div
                style={{
                  fontSize: '11.5px',
                  color: 'var(--lv-text-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                }}
              >
                <div>
                  Reagent Lot:{' '}
                  <strong className="lv-mono" style={{ color: 'var(--lv-text-primary)' }}>
                    {selectedLot?.lotNumber ?? 'Active Lot'}
                  </strong>
                </div>
                <div>
                  Limits:{' '}
                  <span className="lv-mono">
                    {selectedLimitL1 && selectedLimitL2
                      ? `L1 μ=${selectedLimitL1.targetMean} (1s=${selectedLimitL1.targetSd}) · L2 μ=${selectedLimitL2.targetMean} (1s=${selectedLimitL2.targetSd})`
                      : `Policy ${selectedRun.policyVersion}`}
                  </span>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
