import {
  formatStatusLabel,
  getStatusTone,
  type SemanticTone,
} from '../utils/formatters';

interface StatusBadgeProps {
  status: string;
  label?: string;
  toneOverride?: SemanticTone;
  compact?: boolean;
}

export function StatusBadge({
  status,
  label,
  toneOverride,
  compact = false,
}: StatusBadgeProps) {
  const tone = toneOverride ?? getStatusTone(status);
  const displayLabel = label ?? formatStatusLabel(status);

  return (
    <span
      className={`lv-badge lv-badge-${tone} ${compact ? 'lv-badge-compact' : ''}`}
      title={status}
    >
      <span className="lv-dot" aria-hidden="true" />
      <span>{displayLabel}</span>
    </span>
  );
}
