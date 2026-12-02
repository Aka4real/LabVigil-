import api, { getAppContext, route } from '@forge/api';

export const TWG_SPACE_TEAMS_OPERATION = 'labvigil_spaceTeams' as const;

/**
 * Curated Teamwork Graph GraphQL query retrieving Atlassian Teams linked to
 * a Jira Space (`atlassianTeamsBySpace`), avoiding deprecated/buggy queries and
 * respecting the curated `first <= 25` cap.
 */
export const TWG_SPACE_TEAMS_QUERY = `
query ${TWG_SPACE_TEAMS_OPERATION}($spaceAri: ID!) {
  atlassianTeamsBySpace(spaceAri: $spaceAri, first: 25) {
    edges {
      node {
        __typename
        ... on AtlassianTeam {
          id
          displayName
          description
          profileUrl
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
`.trim();

export interface TeamworkGraphTeam {
  readonly id: string;
  readonly displayName: string;
  readonly description: string | null;
  readonly profileUrl: string | null;
}

export interface FallbackOwnerSummary {
  readonly accountId: string;
  readonly displayName: string;
  readonly role: 'PROJECT_LEAD' | 'CAPA_ASSIGNEE';
}

export interface SpaceOwnershipResult {
  readonly source: 'TEAMWORK_GRAPH' | 'JIRA_REST_FALLBACK';
  readonly projectKey: string | null;
  readonly spaceAri: string | null;
  readonly teams: TeamworkGraphTeam[];
  readonly fallbackOwners: FallbackOwnerSummary[];
  readonly activeCapaIssueKeys: string[];
  readonly fallbackReason: string | null;
}

export interface SpaceOwnershipOptions {
  readonly projectKey?: string;
  readonly cloudId?: string;
  readonly accountId?: string;
  readonly forceFallback?: boolean;
}

function extractCloudIdFromContext(): string | null {
  try {
    const ctx = getAppContext();
    const firstContext = ctx.installation?.contexts?.[0];
    if (firstContext?.cloudId) {
      return firstContext.cloudId;
    }
    const rawStr = firstContext?.toString?.() ?? '';
    const match = rawStr.match(/site\/([^/\s]+)/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

async function fetchJiraProjectAndCapaOwners(
  projectKey?: string,
  accountId?: string,
): Promise<{
  projectKey: string | null;
  projectId: string | null;
  owners: FallbackOwnerSummary[];
  activeCapaIssueKeys: string[];
}> {
  const owners = new Map<string, FallbackOwnerSummary>();
  let resolvedKey: string | null = projectKey?.trim() || null;
  let projectId: string | null = null;
  const activeCapaIssueKeys: string[] = [];

  try {
    const client = accountId ? api.asUser(accountId) : api.asApp();

    if (resolvedKey) {
      const projRes = await client.requestJira(
        route`/rest/api/3/project/${resolvedKey}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
      );
      if (projRes.ok) {
        const proj = (await projRes.json()) as {
          id?: string;
          key?: string;
          lead?: { accountId?: string; displayName?: string };
        };
        projectId = proj.id ? String(proj.id) : null;
        resolvedKey = proj.key ? String(proj.key) : resolvedKey;
        if (proj.lead?.accountId) {
          owners.set(proj.lead.accountId, {
            accountId: proj.lead.accountId,
            displayName: proj.lead.displayName ?? proj.lead.accountId,
            role: 'PROJECT_LEAD',
          });
        }
      }
    } else {
      const searchProj = await client.requestJira(
        route`/rest/api/3/project/search?maxResults=10`,
        { method: 'GET', headers: { Accept: 'application/json' } },
      );
      if (searchProj.ok) {
        const list = (await searchProj.json()) as {
          values?: Array<{
            id?: string;
            key?: string;
            archived?: boolean;
            lead?: { accountId?: string; displayName?: string };
          }>;
        };
        const active = (list.values ?? []).filter((p) => !p.archived && p.key);
        const preferred =
          active.find((p) => /^(?:LAB|QMS|QC|CLIN)/i.test(p.key!)) ?? active[0];
        if (preferred) {
          resolvedKey = preferred.key!;
          projectId = preferred.id ? String(preferred.id) : null;
          if (preferred.lead?.accountId) {
            owners.set(preferred.lead.accountId, {
              accountId: preferred.lead.accountId,
              displayName: preferred.lead.displayName ?? preferred.lead.accountId,
              role: 'PROJECT_LEAD',
            });
          }
        }
      }
    }

    const jql = resolvedKey
      ? `project = "${resolvedKey.replace(/"/g, '')}" AND labels = "labvigil-capa" AND statusCategory != Done ORDER BY updated DESC`
      : 'labels = "labvigil-capa" AND statusCategory != Done ORDER BY updated DESC';

    const jqlRes = await client.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jql,
        maxResults: 15,
        fields: ['summary', 'assignee', 'status'],
      }),
    });

    if (jqlRes.ok) {
      const jqlJson = (await jqlRes.json()) as {
        issues?: Array<{
          key?: string;
          fields?: {
            assignee?: { accountId?: string; displayName?: string } | null;
          };
        }>;
      };
      for (const issue of jqlJson.issues ?? []) {
        if (issue.key) {
          activeCapaIssueKeys.push(issue.key);
        }
        const assignee = issue.fields?.assignee;
        if (assignee?.accountId && !owners.has(assignee.accountId)) {
          owners.set(assignee.accountId, {
            accountId: assignee.accountId,
            displayName: assignee.displayName ?? assignee.accountId,
            role: 'CAPA_ASSIGNEE',
          });
        }
      }
    }
  } catch {
    // Clean degradation if Jira REST is unavailable in context
  }

  return {
    projectKey: resolvedKey,
    projectId,
    owners: Array.from(owners.values()),
    activeCapaIssueKeys,
  };
}

/**
 * Resolves Laboratory Quality team ownership via Atlassian Teamwork Graph (`atlassianTeamsBySpace`)
 * with strict GraphQL HTTP-200 error verification (`res.ok && (!json.errors || json.errors.length === 0) && json.data`)
 * and automatic Jira REST + JQL fallback when Teamwork Graph is disabled, errors, or lacks `accountId` user context.
 */
export async function getSpaceTeamOwnership(
  options: SpaceOwnershipOptions = {},
): Promise<SpaceOwnershipResult> {
  const jiraContext = await fetchJiraProjectAndCapaOwners(options.projectKey, options.accountId);
  const cloudId = options.cloudId ?? extractCloudIdFromContext();
  const spaceAri =
    cloudId && jiraContext.projectId
      ? `ari:cloud:jira:${cloudId}:project/${jiraContext.projectId}`
      : null;

  if (options.forceFallback) {
    return {
      source: 'JIRA_REST_FALLBACK',
      projectKey: jiraContext.projectKey,
      spaceAri,
      teams: [],
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason: 'Forced Jira REST fallback requested for resilience verification.',
    };
  }

  if (!spaceAri) {
    return {
      source: 'JIRA_REST_FALLBACK',
      projectKey: jiraContext.projectKey,
      spaceAri: null,
      teams: [],
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason: jiraContext.projectKey
        ? 'Could not resolve cloudId/projectId ARI for Teamwork Graph lookup.'
        : 'No active Jira project found on site; returning Jira fallback state.',
    };
  }

  try {
    // Teamwork Graph API requires user context (`api.asUser()`)
    const userClient = options.accountId ? api.asUser(options.accountId) : api.asUser();
    const res = await userClient.requestTeamworkGraph(
      TWG_SPACE_TEAMS_QUERY,
      { spaceAri },
      TWG_SPACE_TEAMS_OPERATION,
    );

    if (!res.ok) {
      return {
        source: 'JIRA_REST_FALLBACK',
        projectKey: jiraContext.projectKey,
        spaceAri,
        teams: [],
        fallbackOwners: jiraContext.owners,
        activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
        fallbackReason: `Teamwork Graph HTTP ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      data?: {
        atlassianTeamsBySpace?: {
          edges?: Array<{
            node?: {
              __typename?: string;
              id?: string;
              displayName?: string;
              description?: string | null;
              profileUrl?: string | null;
            };
          }>;
        };
      } | null;
      errors?: Array<{ message?: string }>;
    };

    // Mandatory HTTP-200 GraphQL error guard
    const hasGraphqlErrors = Array.isArray(json.errors) && json.errors.length > 0;
    if (hasGraphqlErrors || !json.data) {
      const errorMsg = hasGraphqlErrors
        ? json.errors!.map((e) => e.message ?? 'GraphQL error').join('; ')
        : 'Teamwork Graph returned empty data payload';
      return {
        source: 'JIRA_REST_FALLBACK',
        projectKey: jiraContext.projectKey,
        spaceAri,
        teams: [],
        fallbackOwners: jiraContext.owners,
        activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
        fallbackReason: errorMsg,
      };
    }

    const edges = json.data.atlassianTeamsBySpace?.edges ?? [];
    const teams: TeamworkGraphTeam[] = edges
      .map((edge) => edge?.node)
      .filter((node): node is NonNullable<typeof node> => Boolean(node && node.id && node.displayName))
      .map((node) => ({
        id: String(node.id),
        displayName: String(node.displayName),
        description: node.description ?? null,
        profileUrl: node.profileUrl ?? null,
      }));

    if (teams.length === 0) {
      return {
        source: 'JIRA_REST_FALLBACK',
        projectKey: jiraContext.projectKey,
        spaceAri,
        teams: [],
        fallbackOwners: jiraContext.owners,
        activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
        fallbackReason: 'Teamwork Graph returned 0 linked Atlassian teams for this Jira space.',
      };
    }

    return {
      source: 'TEAMWORK_GRAPH',
      projectKey: jiraContext.projectKey,
      spaceAri,
      teams,
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason: null,
    };
  } catch (error) {
    return {
      source: 'JIRA_REST_FALLBACK',
      projectKey: jiraContext.projectKey,
      spaceAri,
      teams: [],
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason: error instanceof Error ? error.message : String(error),
    };
  }
}
