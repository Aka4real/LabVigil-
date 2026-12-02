import api, { APIResponse, route } from '@forge/api';
import { CapaSourceType } from '../engine/capaGate';
import { assertNoPhi } from '../engine/phiGuard';

export type JiraAuthMode = 'asApp' | 'asUser';

export interface JiraClientOptions {
  readonly authMode?: JiraAuthMode;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
}

export interface JiraCreatableIssueType {
  readonly id: string;
  readonly name: string;
  readonly untranslatedName?: string;
  readonly subtask: boolean;
  readonly hierarchyLevel?: number;
}

export interface CreateCapaIssueInput {
  readonly projectKey: string;
  readonly assayCode: string;
  readonly sourceType: CapaSourceType;
  readonly summary: string;
  readonly isoClause: string;
  readonly cliaCitation: string;
  readonly contributingClues?: readonly string[];
  readonly bracketSummary?: string;
  readonly labels?: readonly string[];
}

export interface CreatedJiraIssue {
  readonly issueId: string;
  readonly issueKey: string;
  readonly self?: string;
  readonly projectKey: string;
  readonly issueTypeId: string;
  readonly issueTypeName: string;
}

export interface JiraBulkIssueSummary {
  readonly id: string;
  readonly key: string;
  readonly summary: string;
  readonly statusName: string;
  readonly statusCategoryKey: string | null;
  readonly issueTypeName: string | null;
  readonly assigneeAccountId: string | null;
  readonly assigneeDisplayName: string | null;
  readonly labels: string[];
  readonly updated: string | null;
  readonly created: string | null;
}

export interface JiraBulkFetchError {
  readonly issueIdOrKey?: string;
  readonly errorMessage: string;
}

export interface JiraBulkFetchResult {
  readonly issues: JiraBulkIssueSummary[];
  readonly issueErrors: JiraBulkFetchError[];
  readonly batchCount: number;
}

export class JiraApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly isConflict: boolean;
  readonly retryable: boolean;
  readonly details: string;

  constructor(endpoint: string, status: number, details: string) {
    super(`Jira API request failed (${status}) on ${endpoint}: ${details}`);
    this.name = 'JiraApiError';
    this.endpoint = endpoint;
    this.status = status;
    this.isConflict = status === 409;
    this.retryable = status === 429 || status === 502 || status === 503 || status === 504;
    this.details = details;
  }
}

export const PREFERRED_CAPA_ISSUE_TYPES = ['task', 'incident', 'story'] as const;
const JIRA_BULKFETCH_BATCH_LIMIT = 100;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function getJiraRequester(authMode: JiraAuthMode = 'asApp') {
  return authMode === 'asUser' ? api.asUser() : api.asApp();
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readErrorDetails(response: APIResponse): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 500) || response.statusText || `HTTP ${response.status}`;
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

async function requestJiraWithRetry(
  endpointLabel: string,
  targetRoute: ReturnType<typeof route>,
  init: { method: 'GET' | 'POST' | 'PUT'; body?: string; headers?: Record<string, string> },
  options: JiraClientOptions = {},
): Promise<APIResponse> {
  const authMode = options.authMode ?? 'asApp';
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const baseDelayMs = Math.max(0, options.baseRetryDelayMs ?? 150);
  const client = getJiraRequester(authMode);

  let attempt = 0;
  while (true) {
    const response = await client.requestJira(targetRoute, {
      method: init.method,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      ...(init.body ? { body: init.body } : {}),
    });

    if (response.ok) {
      return response;
    }

    if (RETRYABLE_STATUSES.has(response.status) && attempt < maxRetries) {
      const retryAfterHeader = response.headers?.get?.('retry-after');
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const delayMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(2000, retryAfterSec * 1000)
          : baseDelayMs * Math.pow(2, attempt);
      attempt += 1;
      await sleep(delayMs);
      continue;
    }

    const details = await readErrorDetails(response);
    throw new JiraApiError(endpointLabel, response.status, details);
  }
}

/**
 * Pure selector implementing LabVigil's deterministic Jira issue-type priority:
 * `Task` -> `Incident` -> `Story` -> first non-subtask issue type.
 */
export function selectPreferredIssueType(
  issueTypes: readonly JiraCreatableIssueType[],
): JiraCreatableIssueType {
  const nonSubtasks = issueTypes.filter((it) => !it.subtask);
  if (nonSubtasks.length === 0) {
    throw new Error(
      'No creatable non-subtask Jira issue types were returned by createmeta for this project.',
    );
  }

  for (const preferred of PREFERRED_CAPA_ISSUE_TYPES) {
    const matched = nonSubtasks.find(
      (it) =>
        it.name.trim().toLowerCase() === preferred ||
        (it.untranslatedName && it.untranslatedName.trim().toLowerCase() === preferred),
    );
    if (matched) {
      return matched;
    }
  }

  return nonSubtasks[0]!;
}

/**
 * Dynamically queries `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes`
 * before creating a Jira CAPA issue so creation never breaks on custom project templates.
 */
export async function resolveCreatableIssueType(
  projectKey: string,
  options: JiraClientOptions = {},
): Promise<JiraCreatableIssueType> {
  const cleanKey = projectKey.trim();
  if (!cleanKey) {
    throw new RangeError('projectKey is required to resolve Jira createmeta issue types.');
  }

  const response = await requestJiraWithRetry(
    `GET /rest/api/3/issue/createmeta/${cleanKey}/issuetypes`,
    route`/rest/api/3/issue/createmeta/${cleanKey}/issuetypes?maxResults=50`,
    { method: 'GET' },
    options,
  );

  const payload = (await response.json()) as {
    issueTypes?: Array<{
      id?: string | number;
      name?: string;
      untranslatedName?: string;
      subtask?: boolean;
      hierarchyLevel?: number;
    }>;
    values?: Array<{
      id?: string | number;
      name?: string;
      untranslatedName?: string;
      subtask?: boolean;
      hierarchyLevel?: number;
    }>;
  };

  const rawList = payload.issueTypes ?? payload.values ?? [];
  const normalized: JiraCreatableIssueType[] = rawList
    .filter((item) => item && item.id !== undefined && typeof item.name === 'string')
    .map((item) => ({
      id: String(item.id),
      name: String(item.name),
      untranslatedName: item.untranslatedName ? String(item.untranslatedName) : undefined,
      subtask: Boolean(item.subtask) || item.hierarchyLevel === -1,
      hierarchyLevel: typeof item.hierarchyLevel === 'number' ? item.hierarchyLevel : undefined,
    }));

  return selectPreferredIssueType(normalized);
}

/**
 * Discovers an accessible non-archived Jira project key on the current site.
 * Prefers quality/lab-named keys (`LAB`, `QMS`, `QC`) when present, otherwise the first project.
 */
export async function findDefaultProjectKey(
  options: JiraClientOptions = {},
): Promise<string | null> {
  try {
    const response = await requestJiraWithRetry(
      'GET /rest/api/3/project/search',
      route`/rest/api/3/project/search?maxResults=25`,
      { method: 'GET' },
      options,
    );
    const data = (await response.json()) as {
      values?: Array<{ key?: string; archived?: boolean; deleted?: boolean }>;
    };
    const activeProjects = (data.values ?? []).filter(
      (p) => typeof p.key === 'string' && p.key.trim().length > 0 && !p.archived && !p.deleted,
    );
    if (activeProjects.length === 0) {
      return null;
    }
    const preferredKeyPattern = /^(?:LAB|QMS|QC|LABVIGIL|CLIN)/i;
    const preferred = activeProjects.find((p) => preferredKeyPattern.test(p.key!));
    return (preferred ?? activeProjects[0]!).key!.trim();
  } catch {
    return null;
  }
}

/**
 * Builds a structured Atlassian Document Format (ADF) body for de-identified CAPA tickets.
 */
export function buildCapaAdfDescription(input: CreateCapaIssueInput): Record<string, unknown> {
  const content: Record<string, unknown>[] = [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'LabVigil Quality Nonconformity Investigation (Zero-PHI Record)', marks: [{ type: 'strong' }] },
      ],
    },
    {
      type: 'bulletList',
      content: [
        adfListItem(`Assay / Platform: ${input.assayCode.trim().toUpperCase()}`),
        adfListItem(`Source Event: ${input.sourceType}`),
        adfListItem(`ISO 15189:2022 Clause: ${input.isoClause}`),
        adfListItem(`CLIA Citation: ${input.cliaCitation}`),
        ...(input.bracketSummary ? [adfListItem(`Patient-Impact Bracket: ${input.bracketSummary}`)] : []),
      ],
    },
  ];

  if (input.contributingClues && input.contributingClues.length > 0) {
    content.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'Contributing Investigation Clues (human root-cause verification required):',
          marks: [{ type: 'strong' }],
        },
      ],
    });
    content.push({
      type: 'bulletList',
      content: input.contributingClues.map((clue) => adfListItem(clue)),
    });
  }

  content.push({
    type: 'paragraph',
    content: [
      {
        type: 'text',
        text: 'Closure requires all 4 deterministic LabVigil Release Gate prerequisites: documented root cause & corrective action, post-action recovery QC verification, bracketed patient-impact lookback adjudication, and supervisory sign-off.',
      },
    ],
  });

  return {
    type: 'doc',
    version: 1,
    content,
  };
}

function adfListItem(text: string): Record<string, unknown> {
  return {
    type: 'listItem',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  };
}

function buildPlainTextAdf(text: string): Record<string, unknown> {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  };
}

/**
 * Creates a linked de-identified Jira CAPA issue after:
 * 1. Enforcing the Zero-PHI Safe Harbor guard on every text field,
 * 2. Resolving a creatable issue type via `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes`,
 * 3. Calling `POST /rest/api/3/issue` (automatically retrying once without `labels` if a custom screen hides the field).
 */
export async function createCapaIssue(
  input: CreateCapaIssueInput,
  options: JiraClientOptions = {},
): Promise<CreatedJiraIssue> {
  const projectKey = input.projectKey.trim();
  if (!projectKey) {
    throw new RangeError('projectKey is required to create a Jira CAPA issue.');
  }

  assertNoPhi(
    {
      summary: input.summary,
      assayCode: input.assayCode,
      isoClause: input.isoClause,
      cliaCitation: input.cliaCitation,
      bracketSummary: input.bracketSummary ?? '',
      contributingClues: input.contributingClues ?? [],
      labels: input.labels ?? [],
    },
    'jiraClient.createCapaIssue',
  );

  const issueType = await resolveCreatableIssueType(projectKey, options);
  const description = buildCapaAdfDescription(input);
  const labels = Array.from(
    new Set([
      'labvigil-capa',
      `assay-${input.assayCode.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`,
      ...(input.labels ?? []),
    ]),
  );

  const buildPayload = (includeLabels: boolean) =>
    JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { id: issueType.id },
        summary: input.summary.trim().slice(0, 250),
        description,
        ...(includeLabels ? { labels } : {}),
      },
    });

  let response: APIResponse;
  try {
    response = await requestJiraWithRetry(
      'POST /rest/api/3/issue',
      route`/rest/api/3/issue`,
      { method: 'POST', body: buildPayload(true) },
      options,
    );
  } catch (error) {
    if (
      error instanceof JiraApiError &&
      error.status === 400 &&
      /\blabels\b/i.test(error.details)
    ) {
      response = await requestJiraWithRetry(
        'POST /rest/api/3/issue',
        route`/rest/api/3/issue`,
        { method: 'POST', body: buildPayload(false) },
        options,
      );
    } else {
      throw error;
    }
  }

  const created = (await response.json()) as { id?: string; key?: string; self?: string };
  if (!created.id || !created.key) {
    throw new JiraApiError(
      'POST /rest/api/3/issue',
      502,
      'Jira create issue succeeded without returning both id and key.',
    );
  }

  return {
    issueId: String(created.id),
    issueKey: String(created.key),
    self: created.self ? String(created.self) : undefined,
    projectKey,
    issueTypeId: issueType.id,
    issueTypeName: issueType.name,
  };
}

/**
 * Batch-fetches Jira issue summaries using `POST /rest/api/3/issue/bulkfetch`,
 * automatically chunking into batches of at most 100 keys/IDs.
 */
export async function bulkFetchIssues(
  issueIdsOrKeys: readonly string[],
  options: JiraClientOptions & { readonly fields?: readonly string[] } = {},
): Promise<JiraBulkFetchResult> {
  const uniqueKeys = Array.from(
    new Set(issueIdsOrKeys.map((k) => k.trim()).filter((k) => k.length > 0)),
  );
  if (uniqueKeys.length === 0) {
    return { issues: [], issueErrors: [], batchCount: 0 };
  }

  const fields = options.fields ?? [
    'summary',
    'status',
    'issuetype',
    'assignee',
    'labels',
    'updated',
    'created',
  ];

  const issues: JiraBulkIssueSummary[] = [];
  const issueErrors: JiraBulkFetchError[] = [];
  let batchCount = 0;

  for (let offset = 0; offset < uniqueKeys.length; offset += JIRA_BULKFETCH_BATCH_LIMIT) {
    const chunk = uniqueKeys.slice(offset, offset + JIRA_BULKFETCH_BATCH_LIMIT);
    const response = await requestJiraWithRetry(
      'POST /rest/api/3/issue/bulkfetch',
      route`/rest/api/3/issue/bulkfetch`,
      {
        method: 'POST',
        body: JSON.stringify({
          issueIdsOrKeys: chunk,
          fields: [...fields],
        }),
      },
      options,
    );

    batchCount += 1;
    const payload = (await response.json()) as {
      issues?: Array<{
        id?: string;
        key?: string;
        fields?: {
          summary?: string;
          status?: { name?: string; statusCategory?: { key?: string } };
          issuetype?: { name?: string };
          assignee?: { accountId?: string; displayName?: string } | null;
          labels?: string[];
          updated?: string;
          created?: string;
        };
      }>;
      issueErrors?: Array<{
        issueIdOrKey?: string;
        errorMessage?: string;
        status?: number;
      }>;
    };

    for (const raw of payload.issues ?? []) {
      if (!raw.id || !raw.key) continue;
      issues.push({
        id: String(raw.id),
        key: String(raw.key),
        summary: String(raw.fields?.summary ?? ''),
        statusName: String(raw.fields?.status?.name ?? 'Unknown'),
        statusCategoryKey: raw.fields?.status?.statusCategory?.key ?? null,
        issueTypeName: raw.fields?.issuetype?.name ?? null,
        assigneeAccountId: raw.fields?.assignee?.accountId ?? null,
        assigneeDisplayName: raw.fields?.assignee?.displayName ?? null,
        labels: Array.isArray(raw.fields?.labels) ? raw.fields!.labels.map(String) : [],
        updated: raw.fields?.updated ?? null,
        created: raw.fields?.created ?? null,
      });
    }

    for (const err of payload.issueErrors ?? []) {
      issueErrors.push({
        issueIdOrKey: err.issueIdOrKey,
        errorMessage: err.errorMessage ?? `Failed to fetch issue (HTTP ${err.status ?? 'unknown'})`,
      });
    }
  }

  return {
    issues,
    issueErrors,
    batchCount,
  };
}

/**
 * Posts a Zero-PHI guarded comment onto an existing Jira CAPA issue.
 */
export async function addIssueComment(
  issueKey: string,
  commentText: string,
  options: JiraClientOptions = {},
): Promise<{ commentId: string }> {
  const cleanKey = issueKey.trim();
  if (!cleanKey) {
    throw new RangeError('issueKey is required to add a Jira comment.');
  }
  assertNoPhi(commentText, `jiraClient.addIssueComment[${cleanKey}]`);

  const response = await requestJiraWithRetry(
    `POST /rest/api/3/issue/${cleanKey}/comment`,
    route`/rest/api/3/issue/${cleanKey}/comment`,
    {
      method: 'POST',
      body: JSON.stringify({ body: buildPlainTextAdf(commentText.trim()) }),
    },
    options,
  );
  const data = (await response.json()) as { id?: string };
  return { commentId: String(data.id ?? '') };
}
