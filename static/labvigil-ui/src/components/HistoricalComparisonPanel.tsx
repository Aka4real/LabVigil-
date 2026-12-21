import { useMemo, useState } from 'react';
import type { QcRunRecord } from '../types';

type CompareMode = 'reagent' | 'control' | 'calibration' | 'analyzer' | 'time';

interface HistoricalComparisonPanelProps {
  assayCode: string;
  runs: QcRunRecord[];
  analyzerLabel?: string;
}

function summarize(group: QcRunRecord[]) {
  if (group.length === 0) return { n: 0, meanL1: 0, sdL1: 0, meanZ: 0, rejectCount: 0 };
  const n = group.length;
  const meanL1 = group.reduce((s, r) => s + r.l1Value, 0) / n;
  const variance = n > 1 ? group.reduce((s, r) => s + (r.l1Value - meanL1) ** 2, 0) / (n - 1) : 0;
  const meanZ = group.reduce((s, r) => s + (r.l1Z + r.l2Z) / 2, 0) / n;
  const rejectCount = group.filter((r) => r.verdict === 'REJECT' || r.verdict === 'BLOCKED_REPEAT').length;
  return { n, meanL1, sdL1: Math.sqrt(variance), meanZ, rejectCount };
}

/**
 * 5-tab side-by-side historical QC comparison panel:
 * reagent lots, control lots, pre/post calibration, analyzers, and over time.
 */
export function HistoricalComparisonPanel({ assayCode, runs, analyzerLabel = 'Primary Analyzer' }: HistoricalComparisonPanelProps) {
  const [mode, setMode] = useState<CompareMode>('reagent');

  const groups = useMemo(() => {
    const map = new Map<string, QcRunRecord[]>();
    for (const r of runs) {
      let key = analyzerLabel;
      if (mode === 'reagent') key = r.reagentLotId || 'Unassigned lot';
      else if (mode === 'control') key = r.controlLotL1Id || 'Unassigned ctrl';
      else if (mode === 'calibration') key = r.correctiveActionCode === 'RECALIBRATED' ? 'Post-Calibration' : 'Routine / Pre-Cal';
      else if (mode === 'time') key = r.runTimestamp.slice(0, 7);
      const list = map.get(key) ?? [];
      list.push(r);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([label, list]) => ({ label, ...summarize(list) }));
  }, [runs, mode, analyzerLabel]);

  return (
    <div className="lv-card">
      <div className="lv-card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="lv-card-title">Historical Comparison — {assayCode}</h3>
          <p className="lv-card-subtitle">Compare precision, mean bias, and rejection rate side by side.</p>
        </div>
        <div className="lv-subtabs" role="tablist" aria-label="Comparison dimension">
          {([
            ['reagent', 'Reagent lots'],
            ['control', 'QC lots'],
            ['calibration', 'Pre / Post cal'],
            ['analyzer', 'Analyzers'],
            ['time', 'Over time'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" className={`lv-subtab ${mode === id ? 'is-active' : ''}`} onClick={() => setMode(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="lv-table-wrap">
        <table className="lv-table">
          <thead>
            <tr>
              <th>Group</th>
              <th>n</th>
              <th>L1 Mean</th>
              <th>L1 SD</th>
              <th>Mean Z</th>
              <th>Rejections</th>
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <tr><td colSpan={6} className="lv-muted" style={{ textAlign: 'center', padding: 14 }}>No QC runs to compare.</td></tr>
            ) : (
              groups.map((g) => (
                <tr key={g.label}>
                  <td className="lv-mono">{g.label}</td>
                  <td className="lv-mono">{g.n}</td>
                  <td className="lv-mono">{g.meanL1.toFixed(2)}</td>
                  <td className="lv-mono">{g.sdL1.toFixed(2)}</td>
                  <td className="lv-mono">{g.meanZ >= 0 ? '+' : ''}{g.meanZ.toFixed(2)} SD</td>
                  <td className="lv-mono" style={{ color: g.rejectCount > 0 ? '#B42318' : undefined }}>{g.rejectCount}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
