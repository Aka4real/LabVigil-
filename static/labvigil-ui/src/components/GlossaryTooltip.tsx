import { useEffect, useId, useRef, useState } from 'react';
import { EN_COPY } from '../i18n/en';

interface GlossaryTooltipProps {
  term: string;
  definition?: string;
  label?: string;
}

/**
 * Accessible tap/click "What does this mean?" helper explaining technical
 * laboratory terms in one everyday sentence (never hover-only).
 */
export function GlossaryTooltip({ term, definition, label }: GlossaryTooltipProps) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const text = definition ?? EN_COPY.glossary[term] ?? '';

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!text) return null;

  return (
    <span className="lv-glossary-wrap" ref={wrapperRef}>
      <button
        type="button"
        className="lv-glossary-trigger"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={`${EN_COPY.whatDoesThisMean}: ${term}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        {label ?? '?'}
      </button>
      {open && (
        <span
          id={popoverId}
          role="dialog"
          aria-label={term}
          className="lv-glossary-popover"
        >
          <strong className="lv-glossary-title">{term}</strong>
          <span className="lv-glossary-body">{text}</span>
          <button
            type="button"
            className="lv-glossary-close"
            onClick={() => setOpen(false)}
          >
            {EN_COPY.closeLabel}
          </button>
        </span>
      )}
    </span>
  );
}
