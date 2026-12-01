import { useEffect, useState } from 'react';
import { invoke, view } from '@forge/bridge';

interface HealthResponse {
  status: string;
  schemaVersion: string;
  schemaReady: boolean;
}

interface ForgeContextSummary {
  moduleKey: string;
  issueKey?: string;
}

function unwrapInvokeResponse<T>(response: T | { body: T }): T {
  if (typeof response === 'object' && response !== null && 'body' in response) {
    return response.body;
  }
  return response;
}

export default function App(): JSX.Element {
  const [context, setContext] = useState<ForgeContextSummary>({ moduleKey: 'labvigil-console' });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function bootstrap(): Promise<void> {
      try {
        const ctx = await view.getContext();
        if (!active) return;

        const extension = ctx.extension as { issue?: { key?: string } } | undefined;
        setContext({
          moduleKey: ctx.moduleKey ?? 'labvigil-console',
          issueKey: extension?.issue?.key,
        });

        const res = await invoke<HealthResponse>('getHealth');
        if (active) {
          setHealth(unwrapInvokeResponse(res));
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to reach Forge resolver');
        }
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const isIssuePanel = context.moduleKey === 'labvigil-capa-panel';

  return (
    <main className="lv-shell">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h1 style={{ margin: '0 0 4px 0', fontSize: 20 }}>
            {isIssuePanel ? 'LabVigil CAPA Investigation & Release Gate' : 'LabVigil Quality Command'}
          </h1>
          <p style={{ margin: 0, color: 'var(--lv-text-secondary)' }}>
            Detect the deviation. Understand the cause. Document the correction. Prove the problem was resolved.
          </p>
        </div>
        <span className="lv-badge lv-mono">{health ? health.schemaVersion : 'SCAFFOLD'}</span>
      </div>

      <section style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--lv-border)' }}>
        <div className="lv-mono" style={{ fontSize: 13, color: 'var(--lv-text-secondary)' }}>
          Module: {context.moduleKey}
          {context.issueKey ? ` | Issue: ${context.issueKey}` : ''}
        </div>
        {health && (
          <div className="lv-mono" style={{ marginTop: 6, fontSize: 13, color: 'var(--lv-ok)' }}>
            Resolver: {health.status} | Schema Ready: {String(health.schemaReady)}
          </div>
        )}
        {error && (
          <div className="lv-mono" style={{ marginTop: 6, fontSize: 13, color: 'var(--lv-warn)' }}>
            Bridge status: {error}
          </div>
        )}
      </section>
    </main>
  );
}
