import { useMemo, useRef, useState } from 'react';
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
import { GlossaryTooltip } from './GlossaryTooltip';
import { StatusBadge } from './StatusBadge';

type LevelViewMode = 'BOTH' | 'L1' | 'L2' | 'COMBINED_Z';
type AxisXMode = 'ORDER' | 'TIME';
type AxisYMode = 'Z' | 'VALUE';
type RangeMode = 'ALL' | '90D' | '30D' | '7D';

export interface ChartEventMarker {
  at: string;
  kind: 'reagent_lot' | 'control_lot' | 'calibration' | 'maintenance';
  label: string;
}

interface LeveyJenningsSvgProps {
  assayCode: string;
  assayName?: string;
  runs: QcRunRecord[];
  reagentLots: ReagentLotRecord[];
  limitVersions?: QcControlLimitVersionRecord[];
  activeLimitLabel?: string;
  chartEvents?: ChartEventMarker[];
  voidedRunIds?: ReadonlySet<string>;
  attemptByRunId?: Readonly<Record<string, number>>;
  parentRunIdByRunId?: Readonly<Record<string, string | null>>;
  tagsByRunId?: Readonly<Record<string, string[]>>;
}

const CHART_WIDTH = 780;
const CHART_HEIGHT = 310;
const PAD_LEFT = 62;
const PAD_RIGHT = 28;
const PAD_TOP = 38;
const PAD_BOTTOM = 44;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
const INNER_X_INSET = 24;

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

function calcStats(vals: number[]): { mean: number; sd: number; cv: number } {
  if (vals.length === 0) return { mean: 0, sd: 0, cv: 0 };
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  if (vals.length < 2) return { mean, sd: 0, cv: 0 };
  const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (vals.length - 1);
  const sd = Math.sqrt(variance);
  const cv = mean !== 0 ? (sd / Math.abs(mean)) * 100 : 0;
  return { mean, sd, cv };
}

export function LeveyJenningsSvg({
  assayCode,
  assayName,
  runs,
  reagentLots,
  limitVersions = [],
  activeLimitLabel,
  chartEvents = [],
  voidedRunIds,
  attemptByRunId,
  parentRunIdByRunId,
  tagsByRunId,
}: LeveyJenningsSvgProps) {
  const [levelMode, setLevelMode] = useState<LevelViewMode>('BOTH');
  const [xMode, setXMode] = useState<AxisXMode>('ORDER');
  const [yMode, setYMode] = useState<AxisYMode>('Z');
  const [rangeMode, setRangeMode] = useState<RangeMode>('ALL');
  const [showVoided, setShowVoided] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const filteredRuns = useMemo(() => {
    const sorted = runs.slice().sort((a, b) => a.runSeq - b.runSeq);
    const nonVoidFiltered = showVoided
      ? sorted
      : sorted.filter((r) => !voidedRunIds?.has(r.id));
    if (rangeMode === 'ALL' || nonVoidFiltered.length === 0) return nonVoidFiltered;
    const latestMs = Date.parse(nonVoidFiltered[nonVoidFiltered.length - 1]!.runTimestamp);
    const days = rangeMode === '7D' ? 7 : rangeMode === '30D' ? 30 : 90;
    const cutoff = latestMs - days * 86_400_000;
    return nonVoidFiltered.filter((r) => Date.parse(r.runTimestamp) >= cutoff);
  }, [runs, showVoided, voidedRunIds, rangeMode]);

  const lotById = useMemo(
    () => new Map(reagentLots.map((lot) => [lot.id, lot])),
    [reagentLots],
  );

  const limitById = useMemo(
    () => new Map(limitVersions.map((lv) => [lv.id, lv])),
    [limitVersions],
  );

  const selectedRun = useMemo(() => {
    if (filteredRuns.length === 0) return null;
    return filteredRuns.find((r) => r.id === selectedRunId) ?? filteredRuns[filteredRuns.length - 1]!;
  }, [filteredRuns, selectedRunId]);

  const timeBounds = useMemo(() => {
    if (filteredRuns.length < 2) return { min: 0, span: 1 };
    const ts = filteredRuns.map((r) => Date.parse(r.runTimestamp));
    const min = Math.min(...ts);
    const max = Math.max(...ts);
    return { min, span: Math.max(1, max - min) };
  }, [filteredRuns]);

  const xPositions = useMemo(() => {
    const usableW = PLOT_W - INNER_X_INSET * 2;
    return filteredRuns.map((run, idx) => {
      if (filteredRuns.length <= 1) return PAD_LEFT + PLOT_W / 2;
      if (xMode === 'TIME') {
        const t = Date.parse(run.runTimestamp);
        return PAD_LEFT + INNER_X_INSET + ((t - timeBounds.min) / timeBounds.span) * usableW;
      }
      return PAD_LEFT + INNER_X_INSET + (idx / (filteredRuns.length - 1)) * usableW;
    });
  }, [filteredRuns, xMode, timeBounds]);

  const indexByRunId = useMemo(
    () => new Map(filteredRuns.map((r, i) => [r.id, i])),
    [filteredRuns],
  );

  const valueScale = useMemo(() => {
    const activeVals = filteredRuns
      .filter((r) => !voidedRunIds?.has(r.id))
      .flatMap((r) =>
        levelMode === 'L1'
          ? [r.l1Value]
          : levelMode === 'L2'
            ? [r.l2Value]
            : [r.l1Value, r.l2Value],
      );
    if (activeVals.length === 0) return { min: 0, max: 100 };
    const min = Math.min(...activeVals);
    const max = Math.max(...activeVals);
    const pad = Math.max(1, (max - min) * 0.15);
    return { min: min - pad, max: max + pad };
  }, [filteredRuns, levelMode, voidedRunIds]);

  const yForRun = (run: QcRunRecord, level: 1 | 2): number => {
    if (yMode === 'VALUE' && levelMode !== 'COMBINED_Z') {
      const val = level === 1 ? run.l1Value : run.l2Value;
      const span = Math.max(0.0001, valueScale.max - valueScale.min);
      const frac = (val - valueScale.min) / span;
      return PAD_TOP + (1 - frac) * PLOT_H;
    }
    return zToY(level === 1 ? run.l1Z : run.l2Z);
  };

  const lotTransitions = useMemo(() => {
    const out: Array<{ x: number; label: string; kind: ChartEventMarker['kind'] }> = [];
    for (let i = 1; i < filteredRuns.length; i += 1) {
      if (filteredRuns[i]!.reagentLotId !== filteredRuns[i - 1]!.reagentLotId) {
        const lot = lotById.get(filteredRuns[i]!.reagentLotId);
        out.push({
          x: (xPositions[i - 1]! + xPositions[i]!) / 2,
          label: lot?.lotNumber ?? filteredRuns[i]!.reagentLotId.slice(0, 10),
          kind: 'reagent_lot',
        });
      }
    }
    for (const evt of chartEvents) {
      const ms = Date.parse(evt.at);
      if (Number.isNaN(ms) || filteredRuns.length === 0) continue;
      const idx = filteredRuns.findIndex((r) => Date.parse(r.runTimestamp) >= ms);
      if (idx >= 0) {
        out.push({
          x: xPositions[idx]!,
          label: evt.label,
          kind: evt.kind,
        });
      }
    }
    return out;
  }, [filteredRuns, lotById, xPositions, chartEvents]);

  const retryConnectors = useMemo(() => {
    if (!parentRunIdByRunId) return [];
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number; key: string }> = [];
    for (let i = 0; i < filteredRuns.length; i += 1) {
      const run = filteredRuns[i]!;
      const parentId = parentRunIdByRunId[run.id];
      if (!parentId) continue;
      const pIdx = indexByRunId.get(parentId);
      if (pIdx === undefined) continue;
      lines.push({
        key: `${parentId}-${run.id}`,
        x1: xPositions[pIdx]!,
        y1: yForRun(filteredRuns[pIdx]!, 1),
        x2: xPositions[i]!,
        y2: yForRun(run, 1),
      });
    }
    return lines;
  }, [filteredRuns, parentRunIdByRunId, indexByRunId, xPositions, yMode, levelMode, valueScale]);

  const { l1Path, l2Path } = useMemo(() => {
    if (filteredRuns.length === 0) return { l1Path: '', l2Path: '' };
    const p1: string[] = [];
    const p2: string[] = [];
    for (let i = 0; i < filteredRuns.length; i += 1) {
      const run = filteredRuns[i]!;
      if (voidedRunIds?.has(run.id)) continue;
      const x = xPositions[i]!.toFixed(1);
      p1.push(`${p1.length === 0 ? 'M' : 'L'} ${x} ${yForRun(run, 1).toFixed(1)}`);
      p2.push(`${p2.length === 0 ? 'M' : 'L'} ${x} ${yForRun(run, 2).toFixed(1)}`);
    }
    return { l1Path: p1.join(' '), l2Path: p2.join(' ') };
  }, [filteredRuns, xPositions, yMode, levelMode, valueScale, voidedRunIds]);

  const stats = useMemo(() => {
    const active = filteredRuns.filter((r) => !voidedRunIds?.has(r.id));
    const rejected = active.filter((r) => r.verdict === 'REJECT' || r.verdict === 'BLOCKED_REPEAT').length;
    const voided = runs.filter((r) => voidedRunIds?.has(r.id)).length;
    const l1 = calcStats(active.map((r) => r.l1Value));
    const l2 = calcStats(active.map((r) => r.l2Value));
    const meanZ =
      active.length > 0
        ? active.reduce((s, r) => s + (r.l1Z + r.l2Z) / 2, 0) / active.length
        : 0;
    return { n: active.length, rejected, voided, l1, l2, meanZ };
  }, [filteredRuns, runs, voidedRunIds]);

  const handleExportCsv = () => {
    const header = 'run_seq,run_timestamp,l1_value,l1_z,l2_value,l2_z,verdict,reagent_lot_id,voided';
    const body = filteredRuns.map((r) =>
      [
        r.runSeq,
        r.runTimestamp,
        r.l1Value,
        r.l1Z,
        r.l2Value,
        r.l2Z,
        r.verdict,
        r.reagentLotId,
        voidedRunIds?.has(r.id) ? 'true' : 'false',
      ].join(','),
    );
    const blob = new Blob([[header, ...body].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `labvigil-lj-${assayCode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const xml = new XMLSerializer().serializeToString(svgEl);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = CHART_WIDTH * 2;
      canvas.height = CHART_HEIGHT * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `labvigil-lj-${assayCode}.png`;
      a.click();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  };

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
      <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="lv-card-title-group">
            <h3 className="lv-card-title">
              Levey-Jennings Control Chart <GlossaryTooltip term="Levey-Jennings" />
            </h3>
            <span className="lv-meta-tag lv-mono">{assayCode}</span>
          </div>
          <p className="lv-card-subtitle">
            {activeLimitLabel ?? `${assayName ?? assayCode} • Version-locked targets • Click any marker to inspect`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="lv-subtabs" role="group" aria-label="Control level series toggle">
            {(['BOTH', 'L1', 'L2', 'COMBINED_Z'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`lv-subtab ${levelMode === mode ? 'is-active' : ''}`}
                onClick={() => {
                  setLevelMode(mode);
                  if (mode === 'COMBINED_Z') setYMode('Z');
                }}
              >
                {mode === 'BOTH' ? 'L1 + L2' : mode === 'COMBINED_Z' ? 'Combined Z' : mode}
              </button>
            ))}
          </div>
          <select aria-label="Date range" className="lv-input" value={rangeMode} onChange={(e) => setRangeMode(e.target.value as RangeMode)}>
            <option value="ALL">Lot / All</option>
            <option value="90D">90 days</option>
            <option value="30D">30 days</option>
            <option value="7D">7 days</option>
          </select>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={() => setXMode(xMode === 'ORDER' ? 'TIME' : 'ORDER')}>
            X: {xMode === 'ORDER' ? 'Order' : 'Time'}
          </button>
          <button
            type="button"
            className="lv-btn lv-btn-secondary"
            disabled={levelMode === 'COMBINED_Z'}
            onClick={() => setYMode(yMode === 'Z' ? 'VALUE' : 'Z')}
          >
            Y: {yMode === 'Z' ? 'Z-Score' : 'Value'}
          </button>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={() => setShowVoided((v) => !v)}>
            {showVoided ? 'Hide voided' : `Show voided (${stats.voided})`}
          </button>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={handleExportCsv}>CSV</button>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={handleExportPng}>PNG</button>
          <button type="button" className="lv-btn lv-btn-secondary" onClick={() => window.print()}>Print</button>
        </div>
      </div>

      {filteredRuns.length === 0 ? (
        <div className="lv-alert">No daily QC runs match this view for {assayCode}.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 190px', gap: 14, alignItems: 'start' }}>
          <div className="lv-svg-wrap">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              style={{ display: 'block', width: '100%', height: 'auto' }}
              role="img"
              aria-label={`${assayCode} Levey-Jennings control chart across ${filteredRuns.length} runs`}
            >
              {yMode === 'Z' && (
                <>
                  <rect x={PAD_LEFT} y={PAD_TOP} width={PLOT_W} height={zToY(3) - PAD_TOP} fill="#FEF1F2" opacity="0.65" />
                  <rect x={PAD_LEFT} y={zToY(-3)} width={PLOT_W} height={PAD_TOP + PLOT_H - zToY(-3)} fill="#FEF1F2" opacity="0.65" />
                  <rect x={PAD_LEFT} y={zToY(3)} width={PLOT_W} height={zToY(2) - zToY(3)} fill="#FFF8EB" opacity="0.82" />
                  <rect x={PAD_LEFT} y={zToY(-2)} width={PLOT_W} height={zToY(-3) - zToY(-2)} fill="#FFF8EB" opacity="0.82" />
                  <rect x={PAD_LEFT} y={zToY(1)} width={PLOT_W} height={zToY(-1) - zToY(1)} fill="#F2FAF6" opacity="0.7" />
                </>
              )}

              <rect x={PAD_LEFT} y={PAD_TOP} width={PLOT_W} height={PLOT_H} fill="none" stroke="#DCE5E0" strokeWidth="1" rx="4" />

              {yMode === 'Z'
                ? yBands.map((band) => {
                    const y = zToY(band.z);
                    return (
                      <g key={band.z}>
                        <line x1={PAD_LEFT} y1={y} x2={PAD_LEFT + PLOT_W} y2={y} stroke={band.color} strokeWidth={band.bold ? 1.5 : 1} strokeDasharray={band.dash} />
                        <text x={PAD_LEFT - 10} y={y + 3.5} textAnchor="end" fontSize="10.5" fontFamily="ui-monospace, monospace" fill={band.bold ? '#10201A' : '#667A71'} fontWeight={band.bold ? 700 : 500}>
                          {band.label}
                        </text>
                      </g>
                    );
                  })
                : [0, 0.25, 0.5, 0.75, 1].map((f) => {
                    const y = PAD_TOP + (1 - f) * PLOT_H;
                    const v = valueScale.min + f * (valueScale.max - valueScale.min);
                    return (
                      <g key={f}>
                        <line x1={PAD_LEFT} y1={y} x2={PAD_LEFT + PLOT_W} y2={y} stroke="#DCE5E0" strokeWidth="1" />
                        <text x={PAD_LEFT - 8} y={y + 3.5} textAnchor="end" fontSize="10" fontFamily="ui-monospace, monospace" fill="#586E65">
                          {v.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}

              {/* Event transition vertical markers */}
              {lotTransitions.map((t, ti) => {
                const pillW = Math.min(110, Math.max(54, t.label.length * 6 + 12));
                const pillX = Math.min(PAD_LEFT + PLOT_W - pillW - 4, t.x + 4);
                const stroke = t.kind === 'calibration' ? '#175CD3' : t.kind === 'maintenance' ? '#B54708' : '#667A71';
                return (
                  <g key={`${ti}-${t.label}`}>
                    <line x1={t.x} y1={PAD_TOP} x2={t.x} y2={PAD_TOP + PLOT_H} stroke={stroke} strokeWidth="1.2" strokeDasharray="4 4" />
                    <rect x={pillX} y={PAD_TOP + 4 + (ti % 2) * 18} width={pillW} height="15" rx="3" fill="#FFFFFF" stroke={stroke} strokeWidth="0.9" />
                    <text x={pillX + pillW / 2} y={PAD_TOP + 14.5 + (ti % 2) * 18} textAnchor="middle" fontSize="9" fontFamily="ui-monospace, monospace" fontWeight="600" fill={stroke}>
                      {t.label}
                    </text>
                  </g>
                );
              })}

              {/* Retry connectors */}
              {retryConnectors.map((ln) => (
                <line key={ln.key} x1={ln.x1} y1={ln.y1} x2={ln.x2} y2={ln.y2} stroke="#B54708" strokeWidth="1.4" strokeDasharray="2 2" />
              ))}

              {/* Series L1 */}
              {(levelMode === 'BOTH' || levelMode === 'L1' || levelMode === 'COMBINED_Z') && (
                <>
                  <path d={l1Path} fill="none" stroke="#0F6A53" strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round" />
                  {filteredRuns.map((run, idx) => {
                    const cx = xPositions[idx]!;
                    const cy = yForRun(run, 1);
                    const isVoided = Boolean(voidedRunIds?.has(run.id));
                    const isRejected = run.verdict === 'REJECT' || run.verdict === 'BLOCKED_REPEAT';
                    const isSelected = selectedRun?.id === run.id;
                    const strokeColor = isVoided ? '#667085' : pointStrokeForRun(run.verdict, '#0F6A53');
                    return (
                      <g key={`l1-${run.id}`} style={{ cursor: 'pointer' }} onClick={() => setSelectedRunId(run.id)}>
                        <circle cx={cx} cy={cy} r="12" fill="transparent" />
                        {isSelected && <circle cx={cx} cy={cy} r="9" fill="rgba(15,106,83,0.12)" stroke="#10201A" strokeWidth="1.2" />}
                        {isVoided ? (
                          <g stroke="#667085" strokeWidth="2">
                            <line x1={cx - 4} y1={cy - 4} x2={cx + 4} y2={cy + 4} />
                            <line x1={cx + 4} y1={cy - 4} x2={cx - 4} y2={cy + 4} />
                          </g>
                        ) : (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isRejected ? 5.6 : 4.2}
                            fill={isRejected || run.verdict === 'ACCEPT' ? '#FFFFFF' : strokeColor}
                            stroke={strokeColor}
                            strokeWidth={isRejected ? 2.4 : 2}
                          />
                        )}
                      </g>
                    );
                  })}
                </>
              )}

              {/* Series L2 */}
              {(levelMode === 'BOTH' || levelMode === 'L2' || levelMode === 'COMBINED_Z') && (
                <>
                  <path d={l2Path} fill="none" stroke="#1D5E75" strokeWidth="1.9" strokeDasharray={levelMode === 'BOTH' ? '5 3' : undefined} strokeLinejoin="round" strokeLinecap="round" />
                  {filteredRuns.map((run, idx) => {
                    const cx = xPositions[idx]!;
                    const cy = yForRun(run, 2);
                    const isVoided = Boolean(voidedRunIds?.has(run.id));
                    const isRejected = run.verdict === 'REJECT' || run.verdict === 'BLOCKED_REPEAT';
                    const strokeColor = isVoided ? '#667085' : pointStrokeForRun(run.verdict, '#1D5E75');
                    return (
                      <g key={`l2-${run.id}`} style={{ cursor: 'pointer' }} onClick={() => setSelectedRunId(run.id)}>
                        <circle cx={cx} cy={cy} r="12" fill="transparent" />
                        {isVoided ? (
                          <g stroke="#667085" strokeWidth="2">
                            <line x1={cx - 4} y1={cy - 4} x2={cx + 4} y2={cy + 4} />
                            <line x1={cx + 4} y1={cy - 4} x2={cx - 4} y2={cy + 4} />
                          </g>
                        ) : (
                          <rect
                            x={cx - 4.2}
                            y={cy - 4.2}
                            width="8.4"
                            height="8.4"
                            rx="1.6"
                            fill={isRejected || run.verdict === 'ACCEPT' ? '#FFFFFF' : strokeColor}
                            stroke={strokeColor}
                            strokeWidth={isRejected ? 2.4 : 1.9}
                          />
                        )}
                      </g>
                    );
                  })}
                </>
              )}

              {/* X-axis ticks */}
              {filteredRuns.map((run, idx) => {
                const showTick =
                  filteredRuns.length <= 15 ||
                  idx === 0 ||
                  idx === filteredRuns.length - 1 ||
                  idx % Math.ceil(filteredRuns.length / 8) === 0;
                if (!showTick) return null;
                const label = xMode === 'TIME' ? run.runTimestamp.slice(5, 10) : `R${run.runSeq}`;
                return (
                  <text key={`tick-${run.id}`} x={xPositions[idx]!} y={CHART_HEIGHT - 14} textAnchor="middle" fontSize="10" fontFamily="ui-monospace, monospace" fill="#586E65">
                    {label}
                  </text>
                );
              })}

              {/* Legend */}
              <g transform={`translate(${PAD_LEFT}, 18)`}>
                <circle cx="5" cy="0" r="4" fill="#FFFFFF" stroke="#0F6A53" strokeWidth="2" />
                <text x="14" y="3.5" fontSize="10" fontWeight="600" fill="#43574F">L1</text>
                <rect x="44" y="-4" width="8" height="8" rx="1.5" fill="#FFFFFF" stroke="#1D5E75" strokeWidth="1.9" />
                <text x="56" y="3.5" fontSize="10" fontWeight="600" fill="#43574F">L2</text>
                <circle cx="96" cy="0" r="4.5" fill="#FFFFFF" stroke="#D6363F" strokeWidth="2.3" />
                <text x="106" y="3.5" fontSize="10" fontWeight="600" fill="#AD242C">Rejected (hollow red)</text>
                <text x="240" y="3.5" fontSize="10" fontWeight="600" fill="#667085">✕ Voided (excluded)</text>
              </g>
            </svg>
          </div>

          {/* Side Statistics Summary Panel */}
          <aside aria-label="Chart summary statistics" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8, borderLeft: '1px solid var(--lv-border, #DCE5E0)', paddingLeft: 12 }}>
            <div><strong>Points included</strong><div className="lv-mono">{stats.n}</div></div>
            <div><strong>Rejected</strong><div className="lv-mono" style={{ color: stats.rejected > 0 ? '#B42318' : undefined }}>{stats.rejected}</div></div>
            <div><strong>Voided</strong><div className="lv-mono">{stats.voided}</div></div>
            <div><strong>L1 Mean / SD</strong><div className="lv-mono">{stats.l1.mean.toFixed(2)} ± {stats.l1.sd.toFixed(2)}</div></div>
            <div><strong>L1 CV%</strong><div className="lv-mono">{stats.l1.cv.toFixed(2)}%</div></div>
            <div><strong>L2 Mean / SD</strong><div className="lv-mono">{stats.l2.mean.toFixed(2)} ± {stats.l2.sd.toFixed(2)}</div></div>
            <div><strong>L2 CV%</strong><div className="lv-mono">{stats.l2.cv.toFixed(2)}%</div></div>
            <div><strong>Mean Z (bias)</strong><div className="lv-mono">{stats.meanZ >= 0 ? '+' : ''}{stats.meanZ.toFixed(2)} SD</div></div>
          </aside>
        </div>
      )}

      {selectedRun && (
        <div className="lv-run-inspector" style={{ marginTop: 12 }}>
          <div className="lv-stack-sm" style={{ gap: '5px', flex: '1 1 340px' }}>
            <div className="lv-actions-row">
              <strong className="lv-mono" style={{ fontSize: '13.5px' }}>
                Run #{selectedRun.runSeq}
                {attemptByRunId?.[selectedRun.id] ? ` (Attempt ${attemptByRunId[selectedRun.id]})` : ''}
              </strong>
              <StatusBadge status={selectedRun.verdict} />
              {(tagsByRunId?.[selectedRun.id] ?? []).map((tag) => (
                <span key={tag} className="lv-meta-tag">{tag}</span>
              ))}
              {selectedRun.linkedCapaKey && (
                <StatusBadge status="REJECT" label={`CAPA ${selectedRun.linkedCapaKey}`} />
              )}
              <span style={{ fontSize: '12px', color: 'var(--lv-text-muted)' }}>
                {formatTimestamp(selectedRun.runTimestamp)}
              </span>
            </div>

            <div className="lv-actions-row" style={{ gap: '14px', fontSize: '12.5px' }}>
              <span>
                <strong>Level 1:</strong>{' '}
                <span className="lv-mono">{formatValueWithUnit(selectedRun.l1Value, assayCode)} ({formatSigned(selectedRun.l1Z, 2, 's')})</span>
              </span>
              <span>
                <strong>Level 2:</strong>{' '}
                <span className="lv-mono">{formatValueWithUnit(selectedRun.l2Value, assayCode)} ({formatSigned(selectedRun.l2Z, 2, 's')})</span>
              </span>
            </div>

            {(selectedRun.warnings.length > 0 || selectedRun.rejections.length > 0) && (
              <div style={{ fontSize: '12px', color: 'var(--lv-text-secondary)' }}>
                {[...selectedRun.rejections, ...selectedRun.warnings].map((finding, fIdx) => {
                  const ruleInfo = WESTGARD_RULE_INFO[finding.rule];
                  return (
                    <div key={`${finding.rule}-${fIdx}`}>
                      <strong className="lv-mono">[{formatRuleBadge(finding.rule)}]</strong>{' '}
                      {ruleInfo ? `${ruleInfo.plain} — ` : ''}
                      <span>{finding.message}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div style={{ fontSize: '11.5px', color: 'var(--lv-text-muted)' }}>
            <div>Reagent Lot: <strong className="lv-mono">{selectedLot?.lotNumber ?? 'Active Lot'}</strong></div>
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
    </div>
  );
}
