interface StatusBadgeProps {
  status: string;
  label?: string;
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const upper = status.toUpperCase();
  let cls = 'lv-badge';

  if (
    upper === 'IN_CONTROL' ||
    upper === 'ACCEPT' ||
    upper === 'ACTIVE' ||
    upper === 'AUTHORIZED' ||
    upper === 'SATISFACTORY' ||
    upper === 'CHAIN_INTACT' ||
    upper === 'WORLD_CLASS' ||
    upper === 'EXCELLENT' ||
    upper === 'GOOD' ||
    upper === 'PASS' ||
    upper === 'NO_IMPACT' ||
    upper === 'CORRECTED_REPORT_ISSUED' ||
    upper === 'COMPARABLE'
  ) {
    cls = 'lv-badge lv-badge-ok';
  } else if (
    upper === 'WARNING' ||
    upper === 'DUE_SOON' ||
    upper === 'MARGINAL' ||
    upper === 'PENDING_VERIFICATION' ||
    upper === 'PENDING_RETEST' ||
    upper === 'EXEMPT_COAGULATION'
  ) {
    cls = 'lv-badge lv-badge-warn';
  } else if (
    upper === 'OUT_OF_CONTROL' ||
    upper === 'REJECT' ||
    upper === 'BLOCKED_REPEAT' ||
    upper === 'LOT_DRIFT_HOLD' ||
    upper === 'QUARANTINED_DRIFT' ||
    upper === 'QUARANTINED_TEMP' ||
    upper === 'OVERDUE_HOLD' ||
    upper === 'UNSATISFACTORY' ||
    upper === 'LATE' ||
    upper === 'UNACCEPTABLE' ||
    upper === 'CHAIN_TAMPERED' ||
    upper === 'CORRECTED_REPORT_REQUIRED' ||
    upper === 'EXCURSION'
  ) {
    cls = 'lv-badge lv-badge-danger';
  } else if (upper === 'TEAMWORK_GRAPH' || upper === 'PUBLISHED') {
    cls = 'lv-badge lv-badge-accent';
  }

  return (
    <span className={cls}>
      <span className="lv-dot" aria-hidden="true" />
      <span>{label ?? status.replace(/_/g, ' ')}</span>
    </span>
  );
}
