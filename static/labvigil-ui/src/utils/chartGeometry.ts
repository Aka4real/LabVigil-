import type { QcRunRecord } from '../types';

export interface ChartGeometryOptions {
  readonly width: number;
  readonly height: number;
  readonly padLeft: number;
  readonly padRight: number;
  readonly padTop: number;
  readonly padBottom: number;
  readonly innerXInset: number;
  readonly xMode: 'ORDER' | 'TIME';
  readonly yMode: 'Z' | 'VALUE';
  readonly levelMode: 'BOTH' | 'L1' | 'L2' | 'COMBINED_Z';
  readonly voidedRunIds?: ReadonlySet<string>;
  readonly maxInteractiveMarkers?: number;
}

export interface PlottedPoint {
  readonly run: QcRunRecord;
  readonly idx: number;
  readonly x: number;
  readonly y1: number;
  readonly y2: number;
  readonly isVoided: boolean;
}

export interface LeveyJenningsGeometry {
  readonly xPositions: number[];
  readonly points: PlottedPoint[];
  readonly l1Path: string;
  readonly l2Path: string;
  readonly valueScale: { min: number; max: number };
  readonly markerIndices: number[];
  readonly decimated: boolean;
}

function clampZ(z: number): number {
  return Math.max(-4.1, Math.min(4.1, z));
}

export function zToPlotY(z: number, padTop: number, plotH: number): number {
  const clamped = clampZ(z);
  const normalized = (4.1 - clamped) / 8.2;
  return padTop + normalized * plotH;
}

/**
 * Pure O(N) geometry calculator for Levey-Jennings charts.
 * Decimates interactive hover/click SVG marker nodes when N > maxInteractiveMarkers (default 250)
 * while always preserving warning, reject, blocked-repeat, voided, and boundary points.
 */
export function computeLeveyJenningsGeometry(
  runs: readonly QcRunRecord[],
  options: ChartGeometryOptions,
): LeveyJenningsGeometry {
  const n = runs.length;
  const plotW = options.width - options.padLeft - options.padRight;
  const plotH = options.height - options.padTop - options.padBottom;
  const usableW = plotW - options.innerXInset * 2;
  const maxMarkers = options.maxInteractiveMarkers ?? 250;

  if (n === 0) {
    return {
      xPositions: [],
      points: [],
      l1Path: '',
      l2Path: '',
      valueScale: { min: 0, max: 100 },
      markerIndices: [],
      decimated: false,
    };
  }

  let minTs = Infinity;
  let maxTs = -Infinity;
  let minVal = Infinity;
  let maxVal = -Infinity;

  const timestamps = options.xMode === 'TIME' ? new Array<number>(n) : null;
  for (let i = 0; i < n; i += 1) {
    const r = runs[i]!;
    if (timestamps) {
      const t = Date.parse(r.runTimestamp);
      timestamps[i] = t;
      if (t < minTs) minTs = t;
      if (t > maxTs) maxTs = t;
    }
    if (!options.voidedRunIds?.has(r.id)) {
      if (options.levelMode !== 'L2') {
        if (r.l1Value < minVal) minVal = r.l1Value;
        if (r.l1Value > maxVal) maxVal = r.l1Value;
      }
      if (options.levelMode !== 'L1') {
        if (r.l2Value < minVal) minVal = r.l2Value;
        if (r.l2Value > maxVal) maxVal = r.l2Value;
      }
    }
  }

  const timeSpan = Math.max(1, maxTs - minTs);
  const valueScale = Number.isFinite(minVal) && Number.isFinite(maxVal)
    ? (() => {
        const pad = Math.max(1, (maxVal - minVal) * 0.15);
        return { min: minVal - pad, max: maxVal + pad };
      })()
    : { min: 0, max: 100 };
  const valSpan = Math.max(0.0001, valueScale.max - valueScale.min);
  const useValueY = options.yMode === 'VALUE' && options.levelMode !== 'COMBINED_Z';

  const xPositions = new Array<number>(n);
  const points = new Array<PlottedPoint>(n);
  const p1: string[] = [];
  const p2: string[] = [];

  for (let i = 0; i < n; i += 1) {
    const r = runs[i]!;
    const x =
      n <= 1
        ? options.padLeft + plotW / 2
        : timestamps
          ? options.padLeft + options.innerXInset + ((timestamps[i]! - minTs) / timeSpan) * usableW
          : options.padLeft + options.innerXInset + (i / (n - 1)) * usableW;

    const y1 = useValueY
      ? options.padTop + (1 - (r.l1Value - valueScale.min) / valSpan) * plotH
      : zToPlotY(r.l1Z, options.padTop, plotH);
    const y2 = useValueY
      ? options.padTop + (1 - (r.l2Value - valueScale.min) / valSpan) * plotH
      : zToPlotY(r.l2Z, options.padTop, plotH);

    const isVoided = Boolean(options.voidedRunIds?.has(r.id));
    xPositions[i] = x;
    points[i] = { run: r, idx: i, x, y1, y2, isVoided };

    if (!isVoided) {
      const xs = x.toFixed(1);
      p1.push(`${p1.length === 0 ? 'M' : 'L'} ${xs} ${y1.toFixed(1)}`);
      p2.push(`${p2.length === 0 ? 'M' : 'L'} ${xs} ${y2.toFixed(1)}`);
    }
  }

  let markerIndices: number[];
  let decimated = false;
  if (n <= maxMarkers) {
    markerIndices = new Array<number>(n);
    for (let i = 0; i < n; i += 1) markerIndices[i] = i;
  } else {
    decimated = true;
    const stride = Math.ceil(n / maxMarkers);
    markerIndices = [];
    for (let i = 0; i < n; i += 1) {
      const pt = points[i]!;
      const critical =
        pt.isVoided ||
        pt.run.verdict === 'REJECT' ||
        pt.run.verdict === 'BLOCKED_REPEAT' ||
        pt.run.verdict === 'WARNING';
      if (critical || i === 0 || i === n - 1 || i % stride === 0) {
        markerIndices.push(i);
      }
    }
  }

  return {
    xPositions,
    points,
    l1Path: p1.join(' '),
    l2Path: p2.join(' '),
    valueScale,
    markerIndices,
    decimated,
  };
}
