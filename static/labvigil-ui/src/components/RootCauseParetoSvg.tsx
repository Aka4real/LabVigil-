import { useMemo } from 'react';

export interface ParetoBucket {
  category: string;
  count: number;
}

interface RootCauseParetoSvgProps {
  data: ParetoBucket[];
}

const W = 620;
const H = 240;
const PL = 44;
const PR = 44;
const PT = 22;
const PB = 54;
const PW = W - PL - PR;
const PH = H - PT - PB;

/**
 * Pure local inline SVG Root-Cause Pareto Chart (ordered bar + cumulative % line)
 * derived strictly from confirmed ticket root causes.
 */
export function RootCauseParetoSvg({ data }: RootCauseParetoSvgProps) {
  const prepared = useMemo(() => {
    const sorted = data.slice().sort((a, b) => b.count - a.count);
    const total = sorted.reduce((s, d) => s + d.count, 0);
    let running = 0;
    const items = sorted.map((d) => {
      running += d.count;
      return { ...d, cumPct: total > 0 ? (running / total) * 100 : 0 };
    });
    const maxCount = Math.max(1, ...items.map((i) => i.count));
    return { items, total, maxCount };
  }, [data]);

  if (prepared.items.length === 0 || prepared.total === 0) {
    return (
      <div className="lv-card">
        <h3 className="lv-card-title">Confirmed Root-Cause Pareto</h3>
        <p className="lv-muted" style={{ fontSize: 13 }}>No confirmed root causes recorded yet.</p>
      </div>
    );
  }

  const slotW = PW / prepared.items.length;
  const barW = Math.min(48, slotW * 0.6);
  const linePts = prepared.items
    .map((item, idx) => {
      const x = PL + slotW * idx + slotW / 2;
      const y = PT + PH * (1 - item.cumPct / 100);
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="lv-card">
      <h3 className="lv-card-title" style={{ marginBottom: 4 }}>Confirmed Root-Cause Pareto</h3>
      <p className="lv-card-subtitle" style={{ marginBottom: 10 }}>
        Ordered frequency bars and cumulative % across {prepared.total} closed investigation(s).
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }} role="img" aria-label="Root-cause Pareto chart">
        <rect x={PL} y={PT} width={PW} height={PH} fill="none" stroke="#DCE5E0" />
        {[0, 50, 100].map((pct) => {
          const y = PT + PH * (1 - pct / 100);
          return (
            <g key={pct}>
              <line x1={PL} y1={y} x2={PL + PW} y2={y} stroke="#EEF2F0" />
              <text x={PL + PW + 6} y={y + 3} fontSize="10" fill="#586E65">{pct}%</text>
            </g>
          );
        })}
        {prepared.items.map((item, idx) => {
          const barH = (item.count / prepared.maxCount) * PH;
          const x = PL + slotW * idx + (slotW - barW) / 2;
          const y = PT + PH - barH;
          return (
            <g key={item.category}>
              <rect x={x} y={y} width={barW} height={barH} rx="3" fill="#0F6A53" />
              <text x={x + barW / 2} y={y - 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#10201A">{item.count}</text>
              <text x={x + barW / 2} y={PT + PH + 16} textAnchor="middle" fontSize="9.5" fill="#43574F">
                {item.category.replace(/_/g, ' ').slice(0, 14)}
              </text>
            </g>
          );
        })}
        <path d={linePts} fill="none" stroke="#B54708" strokeWidth="2" />
        {prepared.items.map((item, idx) => {
          const cx = PL + slotW * idx + slotW / 2;
          const cy = PT + PH * (1 - item.cumPct / 100);
          return <circle key={`pt-${item.category}`} cx={cx} cy={cy} r="3.5" fill="#FFFFFF" stroke="#B54708" strokeWidth="1.8" />;
        })}
      </svg>
    </div>
  );
}
