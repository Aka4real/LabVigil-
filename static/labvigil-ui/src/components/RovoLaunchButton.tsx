import { useEffect, useState } from 'react';
import { launchRovoDirector } from '../api';
import { copyTextToClipboard } from '../browserActions';
import { CopyIcon, SparklesIcon } from './Icons';

interface RovoLaunchButtonProps {
  label?: string;
  prompt: string;
  compact?: boolean;
  variant?: 'default' | 'soft';
}

export function RovoLaunchButton({
  label = 'Ask QA Director',
  prompt,
  compact = false,
  variant = 'soft',
}: RovoLaunchButtonProps) {
  const [busy, setBusy] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (fallbackReason === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFallbackReason(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fallbackReason]);

  const handleClick = async () => {
    setBusy(true);
    setCopied(false);
    const res = await launchRovoDirector(prompt);
    setBusy(false);
    if (!res.opened) {
      setFallbackReason(
        res.reason ?? 'Copy this Zero-PHI clinical prompt into Atlassian Rovo Chat.',
      );
    }
  };

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(prompt);
    setCopied(ok);
  };

  return (
    <>
      <button
        type="button"
        className={`lv-btn ${variant === 'soft' ? 'lv-btn-soft' : ''} ${compact ? 'lv-btn-sm' : ''}`}
        disabled={busy}
        onClick={handleClick}
        title="Open LabVigil QA Director in Atlassian Rovo with contextual Zero-PHI prompt"
      >
        <SparklesIcon size={compact ? 13 : 15} />
        <span>{busy ? 'Opening Rovo…' : label}</span>
      </button>

      {fallbackReason !== null && (
        <div
          className="lv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rovo-fallback-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFallbackReason(null);
          }}
        >
          <div className="lv-modal">
            <div className="lv-card-header">
              <div>
                <div className="lv-card-title-group">
                  <SparklesIcon size={17} />
                  <h3 id="rovo-fallback-title" className="lv-card-title">
                    LabVigil QA Director — Contextual Rovo Prompt
                  </h3>
                </div>
                <p className="lv-card-subtitle">{fallbackReason}</p>
              </div>
              <button
                type="button"
                className="lv-btn lv-btn-sm"
                onClick={() => setFallbackReason(null)}
              >
                Close
              </button>
            </div>

            <pre className="lv-code-preview">{prompt}</pre>

            <div className="lv-actions-row" style={{ justifyContent: 'flex-end', marginTop: '14px' }}>
              <button type="button" className="lv-btn lv-btn-primary" onClick={handleCopy}>
                <CopyIcon size={14} />
                <span>{copied ? 'Prompt Copied to Clipboard' : 'Copy Zero-PHI Prompt'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
