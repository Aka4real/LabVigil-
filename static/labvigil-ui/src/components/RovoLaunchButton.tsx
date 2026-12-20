import { useState } from 'react';
import { launchRovoDirector } from '../api';
import { copyTextToClipboard } from '../browserActions';

interface RovoLaunchButtonProps {
  label?: string;
  prompt: string;
  compact?: boolean;
}

export function RovoLaunchButton({
  label = 'Ask LabVigil QA Director',
  prompt,
  compact = false,
}: RovoLaunchButtonProps) {
  const [busy, setBusy] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleClick = async () => {
    setBusy(true);
    setCopied(false);
    const res = await launchRovoDirector(prompt);
    setBusy(false);
    if (!res.opened) {
      setFallbackReason(res.reason ?? 'Copy this Zero-PHI clinical prompt into Rovo Chat.');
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
        className={`lv-btn ${compact ? 'lv-btn-sm' : ''}`}
        disabled={busy}
        onClick={handleClick}
        title="Launch LabVigil QA Director Rovo Agent with contextual zero-PHI clinical prompt"
      >
        <span>{busy ? 'Opening Rovo…' : label}</span>
      </button>

      {fallbackReason !== null && (
        <div
          className="lv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rovo-fallback-title"
        >
          <div className="lv-modal">
            <div className="lv-card-header">
              <div>
                <h3 id="rovo-fallback-title" className="lv-card-title">
                  LabVigil QA Director — Rovo Prompt
                </h3>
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
            <div className="lv-actions-row" style={{ justifyContent: 'flex-end', marginTop: '12px' }}>
              <button type="button" className="lv-btn lv-btn-primary" onClick={handleCopy}>
                {copied ? 'Prompt Copied' : 'Copy Zero-PHI Prompt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
