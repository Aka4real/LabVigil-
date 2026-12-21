import { EN_COPY } from '../i18n/en';

export interface InvestigatorPanelData {
  disclaimer: string;
  suspects: Array<{
    category: string;
    points: number;
    confidence: string;
    evidence: string[];
    firstAction: string;
  }>;
  whatChanged: string[];
  crossChecks7d: {
    sameInstrumentRejectRatioPct: number | null;
    sameReagentLotOtherAssaysAffected: number;
    sameControlLotOtherAnalytesAffected: number;
    calibrationStatus: string;
    ep26DriftAlert: boolean;
    coldChainExcursion: boolean;
  };
  errorPatternSummary: {
    direction: string;
    maxAbsZ: number;
    errorClass: string;
    levelsAffected: number[];
    qgiHint: string | null;
  };
}

interface FailureInvestigatorPanelProps {
  data: InvestigatorPanelData | null;
  loading?: boolean;
  onRefresh?: () => void;
}

const CONFIDENCE_STYLE: Record<string, { bg: string; color: string; border: string }> = {
  High: { bg: '#FEF3F2', color: '#B42318', border: '#FECDCA' },
  Medium: { bg: '#FFFAEB', color: '#B54708', border: '#FEDF89' },
  Low: { bg: '#F2F4F7', color: '#344054', border: '#D0D5DD' },
};

export function FailureInvestigatorPanel({ data, loading, onRefresh }: FailureInvestigatorPanelProps) {
  const suspects = Array.isArray(data)
    ? (data as InvestigatorPanelData['suspects'])
    : Array.isArray(data?.suspects)
      ? data.suspects
      : [];
  const disclaimer = !Array.isArray(data) && data?.disclaimer ? data.disclaimer : EN_COPY.status.suspectedNotConfirmed;
  const errorPatternSummary = !Array.isArray(data) ? data?.errorPatternSummary : undefined;
  const crossChecks7d = !Array.isArray(data) ? data?.crossChecks7d : undefined;
  const whatChanged = !Array.isArray(data) && Array.isArray(data?.whatChanged) ? data.whatChanged : [];

  return (
    <div className="lv-card" aria-label="Why Did It Fail Investigator">
      <div className="lv-card-header">
        <div>
          <h3 className="lv-card-title">Why Did It Fail? — Root-Cause Leads</h3>
          <p className="lv-card-subtitle">{disclaimer}</p>
        </div>
        {onRefresh && (
          <button type="button" className="lv-btn lv-btn-secondary" onClick={onRefresh} disabled={loading}>
            {loading ? 'Analyzing…' : 'Refresh leads'}
          </button>
        )}
      </div>

      {suspects.length === 0 ? (
        <div className="lv-muted" style={{ fontSize: 13 }}>Run the investigator on a failed QC run to inspect ranked 7-day clues.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            {suspects.map((s, i) => {
              const st = CONFIDENCE_STYLE[s.confidence] ?? CONFIDENCE_STYLE.Low!;
              const evidence = Array.isArray(s.evidence) ? s.evidence : [];
              return (
                <div key={`${s.category}-${i}`} style={{ border: `1px solid ${st.border}`, borderRadius: 8, padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong>#{i + 1} {s.category}</strong>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: st.bg, color: st.color }}>
                      {s.confidence} ({s.points} pt)
                    </span>
                  </div>
                  <ul style={{ margin: '0 0 8px 16px', fontSize: 12, padding: 0 }}>
                    {evidence.map((ev, j) => <li key={j}>{ev}</li>)}
                  </ul>
                  <div style={{ fontSize: 12 }}><strong>First check:</strong> {s.firstAction}</div>
                </div>
              );
            })}
          </div>

          {(errorPatternSummary || crossChecks7d || whatChanged.length > 0) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, fontSize: 12 }}>
              {errorPatternSummary && (
                <div>
                  <strong>Error pattern</strong>
                  <div>Class: {errorPatternSummary.errorClass} · Direction: {errorPatternSummary.direction}</div>
                  <div>Max |Z|: {errorPatternSummary.maxAbsZ} SD</div>
                  {errorPatternSummary.qgiHint && <div>{errorPatternSummary.qgiHint}</div>}
                </div>
              )}
              {crossChecks7d && (
                <div>
                  <strong>7-day 4-FK cross-checks</strong>
                  <div>Same reagent lot affected: {crossChecks7d.sameReagentLotOtherAssaysAffected}</div>
                  <div>Same control lot affected: {crossChecks7d.sameControlLotOtherAnalytesAffected}</div>
                  <div>Calibration: {crossChecks7d.calibrationStatus} · EP26: {crossChecks7d.ep26DriftAlert ? 'Alert' : 'OK'}</div>
                </div>
              )}
              {whatChanged.length > 0 && (
                <div>
                  <strong>What changed</strong>
                  <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                    {whatChanged.map((c, idx) => <li key={idx}>{c}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
