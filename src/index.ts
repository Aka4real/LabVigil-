import Resolver from '@forge/resolver';
import { AsyncEvent, InvocationError, InvocationErrorCode, Queue } from '@forge/events';
import { evaluateCapaGate } from './engine/capaGate';
import {
  applySchemaMigrations,
  ensureSchemaReady,
  isSchemaReady,
  SCHEMA_VERSION,
} from './storage/migrations';
import {
  getCapaByJiraKey,
  listLookbackSpecimensByCapaId,
} from './storage/repo';
import {
  getSeedStatus,
  resetDemoData,
  seedDemoData,
} from './services/seeder';

export const ASYNC_QUEUE_KEY = 'labvigil-async-queue';

export interface LabVigilAsyncJobBody extends Record<string, unknown> {
  type: 'RUN_MIGRATIONS' | 'SEED_DEMO_DATA' | 'RESET_DEMO_DATA';
  triggerSource?: string;
  force?: boolean;
  projectKey?: string;
  actorAccountId?: string;
  createJiraIssue?: boolean;
}

const asyncQueue = new Queue<LabVigilAsyncJobBody>({ key: ASYNC_QUEUE_KEY });

/**
 * Custom UI resolver entrypoint (`ui-resolver`).
 */
const resolver = new Resolver();

resolver.define('getHealth', async () => {
  const schemaReady = await ensureSchemaReady();
  const seedStatus = await getSeedStatus();
  return {
    status: 'OK',
    schemaVersion: SCHEMA_VERSION,
    schemaReady,
    seeded: Boolean(seedStatus?.seeded),
    seedStatus,
  };
});

resolver.define('getSeedStatus', async () => {
  await ensureSchemaReady();
  const seedStatus = await getSeedStatus();
  return {
    seeded: Boolean(seedStatus?.seeded),
    seedStatus,
  };
});

resolver.define('triggerSeedDemo', async (req) => {
  await ensureSchemaReady();
  const payload = (req?.payload ?? {}) as {
    force?: boolean;
    projectKey?: string;
    createJiraIssue?: boolean;
  };
  const accountId =
    typeof req?.context?.accountId === 'string' ? req.context.accountId : 'labvigil-ui-user';

  const { jobId } = await asyncQueue.push({
    body: {
      type: 'SEED_DEMO_DATA',
      triggerSource: 'ui-resolver',
      force: Boolean(payload.force),
      projectKey: typeof payload.projectKey === 'string' ? payload.projectKey : undefined,
      actorAccountId: accountId,
      createJiraIssue: payload.createJiraIssue !== false,
    },
  });

  return {
    status: 'SEED_QUEUED',
    queuedJobId: jobId,
  };
});

resolver.define('triggerResetDemo', async (req) => {
  await ensureSchemaReady();
  const accountId =
    typeof req?.context?.accountId === 'string' ? req.context.accountId : 'labvigil-ui-user';

  const { jobId } = await asyncQueue.push({
    body: {
      type: 'RESET_DEMO_DATA',
      triggerSource: 'ui-resolver',
      actorAccountId: accountId,
    },
  });

  return {
    status: 'RESET_QUEUED',
    queuedJobId: jobId,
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
 * Enforces the 4-prerequisite deterministic CAPA gate for LabVigil CAPA tickets
 * while passing non-LabVigil Jira issues transparently.
 */
export async function workflowGateHandler(
  event: { issue?: { key?: string; id?: string } },
): Promise<{ result: boolean; errorMessage?: string }> {
  const issueKey = event?.issue?.key?.trim();
  if (!issueKey) {
    return { result: true };
  }

  if (!(await isSchemaReady())) {
    return { result: true };
  }

  const capa = await getCapaByJiraKey(issueKey);
  if (!capa) {
    // Non-LabVigil Jira ticket: never interfere with unrelated Jira workflows
    return { result: true };
  }

  const lookbackSpecimens = await listLookbackSpecimensByCapaId(capa.id);
  const gate = evaluateCapaGate({
    jiraIssueKey: capa.jiraIssueKey,
    sourceType: capa.sourceType,
    rootCause: capa.rootCause,
    correctiveAction: capa.correctiveAction,
    repeatQcVerified: capa.repeatQcVerified,
    repeatQcRunId: capa.repeatQcRunId,
    lookbackCompleted: capa.lookbackCompleted,
    aggregateSpecimenCount: capa.aggregateSpecimenCount,
    lookbackAccessions: lookbackSpecimens.map((s) => ({
      accessionToken: s.accessionToken,
      exceedsRcv: s.exceedsRcv,
      disposition: s.disposition,
      clinicianNotifiedAt: s.clinicianNotifiedAt,
    })),
    reviewerAccountId: capa.reviewerAccountId,
    reviewerSignedAt: capa.reviewerSignedAt,
  });

  return gate.allowed
    ? { result: true }
    : { result: false, errorMessage: gate.errorMessage };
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
): Promise<InvocationError | Record<string, unknown>> {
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

  if (body.type === 'SEED_DEMO_DATA') {
    try {
      const result = await seedDemoData({
        force: Boolean(body.force),
        projectKey: typeof body.projectKey === 'string' ? body.projectKey : undefined,
        actorAccountId: typeof body.actorAccountId === 'string' ? body.actorAccountId : undefined,
        createJiraIssue: body.createJiraIssue !== false,
      });
      return { ...result };
    } catch (error) {
      const retryCount = event.retryContext?.retryCount ?? 0;
      const retryAfter = Math.min(300, 30 * Math.pow(2, retryCount));
      console.error('[LabVigil][AsyncWorker] Demo seeding failed; scheduling retry', {
        jobId: event.jobId,
        retryCount,
        retryAfter,
        message: error instanceof Error ? error.message : String(error),
      });
      return new InvocationError({
        retryAfter,
        retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
        retryData: { type: 'SEED_DEMO_DATA' },
      });
    }
  }

  if (body.type === 'RESET_DEMO_DATA') {
    try {
      const result = await resetDemoData();
      return { ...result };
    } catch (error) {
      const retryCount = event.retryContext?.retryCount ?? 0;
      const retryAfter = Math.min(300, 30 * Math.pow(2, retryCount));
      console.error('[LabVigil][AsyncWorker] Demo reset failed; scheduling retry', {
        jobId: event.jobId,
        retryCount,
        retryAfter,
        message: error instanceof Error ? error.message : String(error),
      });
      return new InvocationError({
        retryAfter,
        retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
        retryData: { type: 'RESET_DEMO_DATA' },
      });
    }
  }

  return { status: `UNHANDLED_JOB_TYPE:${String(body.type)}` };
}
