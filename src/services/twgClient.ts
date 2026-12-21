import api, { getAppContext, route } from '@forge/api';

export const TWG_SPACE_TEAMS_OPERATION = 'labvigil_spaceTeams' as const;
export const TWG_SPACE_WORK_ITEMS_OPERATION = 'labvigil_spaceWorkItems' as const;

/**
 * Curated Teamwork Graph GraphQL query retrieving Atlassian Teams linked to
 * a Jira Space (`atlassianTeamsBySpace`), respecting the curated `first <= 25` cap.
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

/**
 * Curated Teamwork Graph GraphQL query retrieving Jira work items in a Jira Space
 * (`jiraSpaceWorkItems`), ordered most-recently-updated first (`first <= 25`).
 */
export const TWG_SPACE_WORK_ITEMS_QUERY = `
query ${TWG_SPACE_WORK_ITEMS_OPERATION}($spaceAri: ID!) {
  jiraSpaceWorkItems(spaceAri: $spaceAri, first: 25) {
    edges {
      node {
        __typename
        ... on JiraWorkItem {
          id
          title
          status {
            name
          }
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

export interface TeamworkGraphWorkItem {
  readonly id: string;
  readonly title: string;
  readonly statusName: string | null;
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
  readonly spaceWorkItems: TeamworkGraphWorkItem[];
  readonly graphQueriesExecuted: string[];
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

  // Try interactive api.asUser() first so private/team-managed projects owned by
  // the logged-in user resolve properly; fall back to api.asApp() otherwise.
  const clients: Array<ReturnType<typeof api.asApp>> = [];
  try {
    clients.push(api.asUser());
  } catch {
    // Non-interactive context without user identity
  }
  clients.push(api.asApp());

  for (const client of clients) {
    try {
      if (!projectId) {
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
      }

      if (activeCapaIssueKeys.length === 0) {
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
            if (issue.key && !activeCapaIssueKeys.includes(issue.key)) {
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
      }

      if (projectId && activeCapaIssueKeys.length > 0) {
        break;
      }
    } catch {
      // Try next auth mode cleanly if Jira REST is unavailable in context
    }
  }

  return {
    projectKey: resolvedKey,
    projectId,
    owners: Array.from(owners.values()),
    activeCapaIssueKeys,
  };
}

/**
 * Resolves Laboratory Quality team ownership and correlated Jira space work items via
 * Atlassian Teamwork Graph (`atlassianTeamsBySpace` + `jiraSpaceWorkItems`) with strict
 * HTTP-200 GraphQL error checks and automatic Jira REST + JQL fallback.
 */
export async function getSpaceTeamOwnership(
  options: SpaceOwnershipOptions = {},
): Promise<SpaceOwnershipResult> {
  const jiraContext = await fetchJiraProjectAndCapaOwners(options.projectKey);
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
      spaceWorkItems: [],
      graphQueriesExecuted: [],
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
      spaceWorkItems: [],
      graphQueriesExecuted: [],
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason: jiraContext.projectKey
        ? 'Could not resolve cloudId/projectId ARI for Teamwork Graph lookup.'
        : 'No active Jira project found on site; returning Jira fallback state.',
    };
  }

  const graphQueriesExecuted = [TWG_SPACE_TEAMS_OPERATION, TWG_SPACE_WORK_ITEMS_OPERATION];

  try {
    // Teamwork Graph API requires interactive user context (`api.asUser()`, no impersonation arg)
    const userClient = api.asUser();
    const [teamsRes, workItemsRes] = await Promise.all([
      userClient.requestTeamworkGraph(
        TWG_SPACE_TEAMS_QUERY,
        { spaceAri },
        TWG_SPACE_TEAMS_OPERATION,
      ),
      userClient.requestTeamworkGraph(
        TWG_SPACE_WORK_ITEMS_QUERY,
        { spaceAri },
        TWG_SPACE_WORK_ITEMS_OPERATION,
      ).catch(() => null),
    ]);

    let teams: TeamworkGraphTeam[] = [];
    let primaryError: string | null = null;

    if (!teamsRes.ok) {
      primaryError = `Teamwork Graph HTTP ${teamsRes.status}`;
    } else {
      const json = (await teamsRes.json()) as {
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

      const hasGraphqlErrors = Array.isArray(json.errors) && json.errors.length > 0;
      if (hasGraphqlErrors || !json.data) {
        primaryError = hasGraphqlErrors
          ? json.errors!.map((e) => e.message ?? 'GraphQL error').join('; ')
          : 'Teamwork Graph returned empty data payload';
      } else {
        const edges = json.data.atlassianTeamsBySpace?.edges ?? [];
        teams = edges
          .map((edge) => edge?.node)
          .filter((node): node is NonNullable<typeof node> => Boolean(node && node.id && node.displayName))
          .map((node) => ({
            id: String(node.id),
            displayName: String(node.displayName),
            description: node.description ?? null,
            profileUrl: node.profileUrl ?? null,
          }));
      }
    }

    let spaceWorkItems: TeamworkGraphWorkItem[] = [];
    if (workItemsRes && workItemsRes.ok) {
      const workJson = (await workItemsRes.json().catch(() => null)) as {
        data?: {
          jiraSpaceWorkItems?: {
            edges?: Array<{
              node?: {
                __typename?: string;
                id?: string;
                title?: string;
                status?: { name?: string | null } | null;
              };
            }>;
          };
        } | null;
        errors?: Array<{ message?: string }>;
      } | null;

      const hasWorkErrors = Array.isArray(workJson?.errors) && workJson.errors.length > 0;
      if (workJson && !hasWorkErrors && workJson.data?.jiraSpaceWorkItems?.edges) {
        spaceWorkItems = workJson.data.jiraSpaceWorkItems.edges
          .map((edge) => edge?.node)
          .filter((node): node is NonNullable<typeof node> => Boolean(node && node.id && node.title))
          .map((node) => ({
            id: String(node.id),
            title: String(node.title),
            statusName: node.status?.name ? String(node.status.name) : null,
          }));
      }
    }

    if (teams.length === 0 && spaceWorkItems.length === 0) {
      return {
        source: 'JIRA_REST_FALLBACK',
        projectKey: jiraContext.projectKey,
        spaceAri,
        teams: [],
        spaceWorkItems: [],
        graphQueriesExecuted,
        fallbackOwners: jiraContext.owners,
        activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
        fallbackReason:
          primaryError ?? 'Teamwork Graph returned 0 linked Atlassian teams for this Jira space.',
      };
    }

    return {
      source: 'TEAMWORK_GRAPH',
      projectKey: jiraContext.projectKey,
      spaceAri,
      teams,
      spaceWorkItems,
      graphQueriesExecuted,
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason:
        teams.length === 0
          ? 'No Atlassian Team linked to this space; correlated Jira space work items via Teamwork Graph.'
          : null,
    };
  } catch (error) {
    return {
      source: 'JIRA_REST_FALLBACK',
      projectKey: jiraContext.projectKey,
      spaceAri,
      teams: [],
      spaceWorkItems: [],
      graphQueriesExecuted,
      fallbackOwners: jiraContext.owners,
      activeCapaIssueKeys: jiraContext.activeCapaIssueKeys,
      fallbackReason: error instanceof Error ? error.message : String(error),
    };
  }
}
