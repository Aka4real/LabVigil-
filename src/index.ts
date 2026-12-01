import Resolver from '@forge/resolver';
import { AsyncEvent, InvocationError, InvocationErrorCode, Queue } from '@forge/events';
import {
  applySchemaMigrations,
  ensureSchemaReady,
  isSchemaReady,
  SCHEMA_VERSION,
} from './storage/migrations';

export const ASYNC_QUEUE_KEY = 'labvigil-async-queue';

export interface LabVigilAsyncJobBody extends Record<string, unknown> {
  type: 'RUN_MIGRATIONS' | 'SEED_DEMO_DATA';
  triggerSource?: string;
  force?: boolean;
}

const asyncQueue = new Queue<LabVigilAsyncJobBody>({ key: ASYNC_QUEUE_KEY });

/**
 * Custom UI resolver entrypoint (`ui-resolver`).
 */
const resolver = new Resolver();

resolver.define('getHealth', async () => {
  const schemaReady = await ensureSchemaReady();
  return {
    status: 'OK',
    schemaVersion: SCHEMA_VERSION,
    schemaReady,
  };
});

export const uiResolver = resolver.getDefinitions();

/**
 * Shared Rovo / MCP action router (`rovo-action-router`).
 * Branches on `payload.context?.moduleKey` / `context?.moduleKey`.
 */
export async function rovoActionRouter(
  payload: Record<string, unknown>,
  context?: { moduleKey?: string; accountId?: string },
): Promise<Record<string, unknown>> {
  const payloadContext =
    typeof payload.context === 'object' && payload.context !== null
      ? (payload.context as { moduleKey?: string })
      : undefined;
  const moduleKey = payloadContext?.moduleKey ?? context?.moduleKey ?? 'unknown-action';

  await ensureSchemaReady();

  return {
    ok: true,
    action: moduleKey,
    schemaVersion: SCHEMA_VERSION,
    status: 'SCAFFOLD_READY',
  };
}

/**
 * Native Jira Workflow Validator release gate (`workflow-gate-fn`).
 * Enforces 4-prerequisite deterministic CAPA gate once capa_records service is wired.
 */
export async function workflowGateHandler(
  event: { issue?: { key?: string; id?: string } },
): Promise<{ result: boolean; errorMessage?: string }> {
  const issueKey = event?.issue?.key;
  if (!issueKey) {
    return { result: true };
  }
  return { result: true };
}

/**
 * Lifecycle & hourly schema watchdog handler (`lifecycle-fn`).
 * - On `avi:forge:installed:app` / `avi:forge:upgraded:app`: pushes `{ type: 'RUN_MIGRATIONS' }` to `labvigil-async-queue`.
 * - On hourly `scheduledTrigger` watchdog: short-circuits immediately when `kvs.get('schema:v012')` is set.
 * - On `avi:jira:updated:issue`: reserved for CAPA synchronization.
 */
export async function lifecycleHandler(
  event: { eventType?: string; triggerKey?: string; context?: { moduleKey?: string } },
  context?: { moduleKey?: string },
): Promise<{ status: string; queuedJobId?: string }> {
  const eventType = event?.eventType ?? '';
  const moduleKey = event?.context?.moduleKey ?? context?.moduleKey ?? '';

  if (eventType === 'avi:jira:updated:issue') {
    return { status: 'ISSUE_EVENT_IGNORED_IN_SCAFFOLD' };
  }

  const isInstallOrUpgrade =
    eventType === 'avi:forge:installed:app' || eventType === 'avi:forge:upgraded:app';

  // Hourly watchdog short-circuits immediately once schema:v012 is present in KVS
  if (!isInstallOrUpgrade && (await isSchemaReady())) {
    return { status: 'SCHEMA_ALREADY_READY' };
  }

  const { jobId } = await asyncQueue.push({
    body: {
      type: 'RUN_MIGRATIONS',
      triggerSource: eventType || moduleKey || 'labvigil-schema-watchdog',
      force: false,
    },
  });

  return {
    status: 'MIGRATION_QUEUED',
    queuedJobId: jobId,
  };
}

/**
 * Long-running `@forge/events` v2+ async consumer (`async-worker-fn`, `timeoutSeconds: 900`).
 * Reads pushed data strictly from `event.body` (not legacy v1 `event.payload`).
 */
export async function asyncWorkerHandler(
  event: AsyncEvent<LabVigilAsyncJobBody>,
): Promise<InvocationError | { status: string; version?: string; appliedCount?: number }> {
  const body = event.body;

  if (!body || typeof body !== 'object') {
    console.warn('[LabVigil][AsyncWorker] Received event with empty body', {
      jobId: event.jobId,
      eventId: event.eventId,
    });
    return { status: 'IGNORED_EMPTY_BODY' };
  }

  if (body.type === 'RUN_MIGRATIONS') {
    try {
      const result = await applySchemaMigrations(Boolean(body.force));
      return {
        status: result.skipped ? 'SCHEMA_ALREADY_READY' : 'MIGRATIONS_APPLIED',
        version: result.version,
        appliedCount: result.appliedCount,
      };
    } catch (error) {
      const retryCount = event.retryContext?.retryCount ?? 0;
      const retryAfter = Math.min(900, 60 * Math.pow(2, retryCount));
      console.error('[LabVigil][AsyncWorker] Schema migration failed; scheduling retry', {
        jobId: event.jobId,
        retryCount,
        retryAfter,
        message: error instanceof Error ? error.message : String(error),
      });
      return new InvocationError({
        retryAfter,
        retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
        retryData: { type: 'RUN_MIGRATIONS' },
      });
    }
  }

  return { status: `UNHANDLED_JOB_TYPE:${String(body.type)}` };
}
