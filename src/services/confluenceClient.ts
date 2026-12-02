import api, { route } from '@forge/api';
import { assertNoPhi } from '../engine/phiGuard';
import { appendAuditEntry, updateCapaWithOptimisticLock } from '../storage/repo';
import { buildCapaEvidencePack, BuildEvidencePackInput, CapaEvidencePack } from './evidencePack';

export type ConfluenceAuthMode = 'asUser' | 'asApp';

export interface ConfluenceSpaceSummary {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly status: string;
}

export interface PublishEvidenceOptions {
  readonly spaceId?: string;
  readonly spaceKey?: string;
  readonly authMode?: ConfluenceAuthMode;
  readonly userAccountId?: string;
  readonly titleSuffix?: string;
}

export interface PublishEvidenceResult {
  readonly published: boolean;
  readonly fallbackUsed: boolean;
  readonly reason: string | null;
  readonly pageId: string | null;
  readonly pageUrl: string | null;
  readonly spaceId: string | null;
  readonly spaceKey: string | null;
  readonly pack: CapaEvidencePack;
}

function getConfluenceRequester(authMode: ConfluenceAuthMode = 'asUser', userAccountId?: string) {
  if (authMode === 'asApp') {
    return api.asApp();
  }
  return userAccountId ? api.asUser(userAccountId) : api.asUser();
}

/**
 * Lists Confluence spaces via Confluence REST v2 (`GET /wiki/api/v2/spaces`),
 * returning empty list cleanly if Confluence is not installed or unavailable.
 */
export async function listConfluenceSpaces(
  options: { authMode?: ConfluenceAuthMode; userAccountId?: string } = {},
): Promise<{ available: boolean; spaces: ConfluenceSpaceSummary[]; error?: string }> {
  try {
    const client = getConfluenceRequester(options.authMode ?? 'asUser', options.userAccountId);
    const response = await client.requestConfluence(
      route`/wiki/api/v2/spaces?limit=25&status=current`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
    );

    if (!response.ok) {
      const details = await response.text().catch(() => response.statusText);
      return {
        available: false,
        spaces: [],
        error: `Confluence REST v2 returned HTTP ${response.status}: ${details.slice(0, 240)}`,
      };
    }

    const json = (await response.json()) as {
      results?: Array<{ id?: string; key?: string; name?: string; status?: string }>;
    };

    const spaces: ConfluenceSpaceSummary[] = (json.results ?? [])
      .filter((s) => Boolean(s?.id && s?.key))
      .map((s) => ({
        id: String(s.id),
        key: String(s.key),
        name: String(s.name ?? s.key),
        status: String(s.status ?? 'current'),
      }));

    return { available: true, spaces };
  } catch (error) {
    return {
      available: false,
      spaces: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Picks preferred Quality/Lab Confluence space if present, otherwise first space.
 */
export function selectPreferredConfluenceSpace(
  spaces: readonly ConfluenceSpaceSummary[],
  requestedSpaceIdOrKey?: string,
): ConfluenceSpaceSummary | null {
  if (spaces.length === 0) return null;
  if (requestedSpaceIdOrKey && requestedSpaceIdOrKey.trim()) {
    const target = requestedSpaceIdOrKey.trim().toLowerCase();
    const exact = spaces.find(
      (s) => s.id.toLowerCase() === target || s.key.toLowerCase() === target,
    );
    if (exact) return exact;
  }
  const preferredKeyPattern = /^(?:LAB|QMS|QC|QA|LABVIGIL|CLIN)/i;
  return spaces.find((s) => preferredKeyPattern.test(s.key)) ?? spaces[0]!;
}

/**
 * Opportunistically publishes a CAPA Quality Evidence Report to Confluence REST v2
 * (`POST /wiki/api/v2/pages`) inside a resilient `try/catch`.
 * On Jira-only sites or when Confluence scopes/license are absent, seamlessly
 * returns `fallbackUsed: true` with complete in-app Markdown, Storage XHTML, and JSON
 * bundles so zero workflows break.
 */
export async function publishCapaEvidencePage(
  input: BuildEvidencePackInput,
  options: PublishEvidenceOptions = {},
): Promise<PublishEvidenceResult> {
  const pack = buildCapaEvidencePack(input);
  assertNoPhi({ title: pack.title, titleSuffix: options.titleSuffix ?? '' }, 'confluencePublish');

  const authMode = options.authMode ?? 'asUser';
  const pageTitle = options.titleSuffix
    ? `${pack.title} — ${options.titleSuffix.trim()}`
    : `${pack.title} [${pack.generatedAt.slice(0, 16)}]`;

  try {
    const spacesRes = await listConfluenceSpaces({
      authMode,
      userAccountId: options.userAccountId,
    });

    if (!spacesRes.available) {
      return {
        published: false,
        fallbackUsed: true,
        reason: spacesRes.error ?? 'Confluence is unavailable on this Atlassian site.',
        pageId: null,
        pageUrl: null,
        spaceId: null,
        spaceKey: null,
        pack,
      };
    }

    const selectedSpace = selectPreferredConfluenceSpace(
      spacesRes.spaces,
      options.spaceId ?? options.spaceKey,
    );

    if (!selectedSpace) {
      return {
        published: false,
        fallbackUsed: true,
        reason: 'No accessible active Confluence spaces found; use Markdown/JSON download instead.',
        pageId: null,
        pageUrl: null,
        spaceId: null,
        spaceKey: null,
        pack,
      };
    }

    const client = getConfluenceRequester(authMode, options.userAccountId);
    const createRes = await client.requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        spaceId: selectedSpace.id,
        status: 'current',
        title: pageTitle.slice(0, 240),
        body: {
          representation: 'storage',
          value: pack.storageXhtml,
        },
      }),
    });

    if (!createRes.ok) {
      const details = await createRes.text().catch(() => createRes.statusText);
      return {
        published: false,
        fallbackUsed: true,
        reason: `Confluence POST /wiki/api/v2/pages returned HTTP ${createRes.status}: ${details.slice(0, 240)}`,
        pageId: null,
        pageUrl: null,
        spaceId: selectedSpace.id,
        spaceKey: selectedSpace.key,
        pack,
      };
    }

    const created = (await createRes.json()) as {
      id?: string;
      _links?: { webui?: string; base?: string };
    };
    const pageId = created.id ? String(created.id) : null;
    const base = created._links?.base ?? '';
    const webui = created._links?.webui ?? (pageId ? `/spaces/${selectedSpace.key}/pages/${pageId}` : '');
    const pageUrl = base && webui ? `${base}${webui}` : webui || null;

    if (pageUrl) {
      await updateCapaWithOptimisticLock(input.capa.id, input.capa.version, {
        confluencePageUrl: pageUrl,
      }).catch(() => undefined);
    }

    await appendAuditEntry({
      eventId: `ev-conf-${input.capa.id.slice(0, 8)}-${Date.now()}`,
      actorAccountId: options.userAccountId ?? 'labvigil-system',
      eventType: 'CONFLUENCE_EVIDENCE_PUBLISHED',
      entityRef: input.capa.jiraIssueKey,
      payload: {
        pageId,
        pageUrl,
        spaceKey: selectedSpace.key,
        retentionUntil: pack.retention.retainUntilDate,
        auditChainStatus: pack.auditChain.status,
      },
    }).catch(() => undefined);

    return {
      published: true,
      fallbackUsed: false,
      reason: null,
      pageId,
      pageUrl,
      spaceId: selectedSpace.id,
      spaceKey: selectedSpace.key,
      pack,
    };
  } catch (error) {
    return {
      published: false,
      fallbackUsed: true,
      reason: error instanceof Error ? error.message : String(error),
      pageId: null,
      pageUrl: null,
      spaceId: null,
      spaceKey: null,
      pack,
    };
  }
}
