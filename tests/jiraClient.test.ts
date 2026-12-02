import { beforeEach, describe, expect, it, vi } from 'vitest';

interface MockJiraRequest {
  authMode: 'asApp' | 'asUser';
  path: string;
  method: string;
  body?: string;
}

const capturedRequests: MockJiraRequest[] = [];
let mockHandler: (req: MockJiraRequest) => {
  status: number;
  ok?: boolean;
  body: unknown;
  headers?: Record<string, string>;
};

function makeResponse(res: {
  status: number;
  ok?: boolean;
  body: unknown;
  headers?: Record<string, string>;
}) {
  const ok = res.ok ?? (res.status >= 200 && res.status < 300);
  const textBody = typeof res.body === 'string' ? res.body : JSON.stringify(res.body);
  return {
    ok,
    status: res.status,
    statusText: ok ? 'OK' : `HTTP ${res.status}`,
    headers: {
      get: (name: string) => res.headers?.[name.toLowerCase()] ?? null,
    },
    json: async () => (typeof res.body === 'string' ? JSON.parse(res.body) : res.body),
    text: async () => textBody,
  };
}

vi.mock('@forge/api', () => {
  const makeClient = (authMode: 'asApp' | 'asUser') => ({
    requestJira: vi.fn(async (routeObj: { value: string }, init?: { method?: string; body?: string }) => {
      const req: MockJiraRequest = {
        authMode,
        path: routeObj.value,
        method: init?.method ?? 'GET',
        body: init?.body,
      };
      capturedRequests.push(req);
      return makeResponse(mockHandler(req));
    }),
  });

  const api = {
    asApp: () => makeClient('asApp'),
    asUser: () => makeClient('asUser'),
  };

  const route = (strings: TemplateStringsArray, ...values: unknown[]) => {
    let out = '';
    strings.forEach((part, idx) => {
      out += part;
      if (idx < values.length) {
        out += encodeURIComponent(String(values[idx]));
      }
    });
    return { value: out };
  };

  return {
    default: api,
    asApp: api.asApp,
    asUser: api.asUser,
    route,
  };
});

import { PhiGuardBlockedError } from '../src/engine/phiGuard';
import {
  addIssueComment,
  bulkFetchIssues,
  createCapaIssue,
  findDefaultProjectKey,
  JiraApiError,
  resolveCreatableIssueType,
  selectPreferredIssueType,
} from '../src/services/jiraClient';

describe('Jira REST v3 Client (src/services/jiraClient.ts)', () => {
  beforeEach(() => {
    capturedRequests.length = 0;
    mockHandler = () => ({ status: 200, body: {} });
  });

  describe('Dynamic createmeta issue-type priority (Task -> Incident -> Story -> first non-subtask)', () => {
    it('selects Task first, then Incident, then Story, then first non-subtask while skipping subtasks', () => {
      expect(
        selectPreferredIssueType([
          { id: '1', name: 'Sub-task', subtask: true },
          { id: '2', name: 'Story', subtask: false },
          { id: '3', name: 'Incident', subtask: false },
          { id: '4', name: 'Task', subtask: false },
        ]).name,
      ).toBe('Task');

      expect(
        selectPreferredIssueType([
          { id: '1', name: 'Sub-task', subtask: true },
          { id: '2', name: 'Story', subtask: false },
          { id: '3', name: 'Incident', subtask: false },
        ]).name,
      ).toBe('Incident');

      expect(
        selectPreferredIssueType([
          { id: '1', name: 'Sub-task', subtask: true },
          { id: '2', name: 'Bug', subtask: false },
          { id: '3', name: 'Story', subtask: false },
        ]).name,
      ).toBe('Story');

      expect(
        selectPreferredIssueType([
          { id: '1', name: 'Sub-task', subtask: true },
          { id: '2', name: 'Quality Deviation', subtask: false },
          { id: '3', name: 'Epic', subtask: false },
        ]).name,
      ).toBe('Quality Deviation');

      expect(() =>
        selectPreferredIssueType([{ id: '1', name: 'Sub-task', subtask: true }]),
      ).toThrow(/No creatable non-subtask/i);
    });

    it('queries GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes dynamically', async () => {
      mockHandler = () => ({
        status: 200,
        body: {
          issueTypes: [
            { id: '10005', name: 'Subtask', subtask: true },
            { id: '10008', name: 'Incident', subtask: false },
          ],
        },
      });

      const resolved = await resolveCreatableIssueType('QMS');
      expect(resolved).toMatchObject({ id: '10008', name: 'Incident', subtask: false });
      expect(capturedRequests).toHaveLength(1);
      expect(capturedRequests[0]!.path).toBe('/rest/api/3/issue/createmeta/QMS/issuetypes?maxResults=50');
    });
  });

  describe('createCapaIssue', () => {
    it('discovers issue type via createmeta before calling POST /rest/api/3/issue with ADF description', async () => {
      mockHandler = (req) => {
        if (req.path.includes('/createmeta/')) {
          return {
            status: 200,
            body: {
              values: [
                { id: '101', name: 'Story', subtask: false },
                { id: '102', name: 'Task', subtask: false },
              ],
            },
          };
        }
        return {
          status: 201,
          body: { id: '20042', key: 'LAB-42', self: 'https://demo.atlassian.net/rest/api/3/issue/20042' },
        };
      };

      const created = await createCapaIssue({
        projectKey: 'LAB',
        assayCode: 'HBA1C',
        sourceType: 'WESTGARD_REJECT',
        summary: 'HbA1c Run 10 2_2s / 4_1s / 8_x Rejection',
        isoClause: 'ISO 15189:2022 Clause 8.7',
        cliaCitation: '42 CFR 493.1282',
        contributingClues: ['LOT-HBA1C-04 cumulative drift +5.86%'],
      });

      expect(created).toMatchObject({
        issueId: '20042',
        issueKey: 'LAB-42',
        issueTypeId: '102',
        issueTypeName: 'Task',
      });
      expect(capturedRequests.map((r) => `${r.method} ${r.path}`)).toEqual([
        'GET /rest/api/3/issue/createmeta/LAB/issuetypes?maxResults=50',
        'POST /rest/api/3/issue',
      ]);

      const postBody = JSON.parse(capturedRequests[1]!.body!) as {
        fields: { issuetype: { id: string }; description: { type: string; version: number }; labels: string[] };
      };
      expect(postBody.fields.issuetype.id).toBe('102');
      expect(postBody.fields.description.type).toBe('doc');
      expect(postBody.fields.description.version).toBe(1);
      expect(postBody.fields.labels).toContain('labvigil-capa');
    });

    it('blocks PHI before making any Jira REST call', async () => {
      await expect(
        createCapaIssue({
          projectKey: 'LAB',
          assayCode: 'HBA1C',
          sourceType: 'WESTGARD_REJECT',
          summary: 'CAPA for MRN: 8829103 patient retest',
          isoClause: 'ISO 15189:2022 Clause 8.7',
          cliaCitation: '42 CFR 493.1282',
        }),
      ).rejects.toThrow(PhiGuardBlockedError);

      expect(capturedRequests).toHaveLength(0);
    });

    it('retries once without labels when custom Jira screen rejects the labels field', async () => {
      let postAttempts = 0;
      mockHandler = (req) => {
        if (req.path.includes('/createmeta/')) {
          return { status: 200, body: { issueTypes: [{ id: '10', name: 'Task', subtask: false }] } };
        }
        postAttempts += 1;
        if (postAttempts === 1) {
          return {
            status: 400,
            body: { errors: { labels: "Field 'labels' cannot be set. It is not on the appropriate screen." } },
          };
        }
        return { status: 201, body: { id: '30001', key: 'CUSTOM-1' } };
      };

      const created = await createCapaIssue({
        projectKey: 'CUSTOM',
        assayCode: 'HGB',
        sourceType: 'PT_FAIL',
        summary: 'Hemoglobin 2-of-3 CLIA 2025 PT escalation',
        isoClause: 'ISO 15189:2022 Clause 7.3.7.3',
        cliaCitation: '42 CFR Part 493 Subpart H',
      });

      expect(created.issueKey).toBe('CUSTOM-1');
      expect(postAttempts).toBe(2);
      const retryBody = JSON.parse(capturedRequests[2]!.body!) as { fields: Record<string, unknown> };
      expect(retryBody.fields.labels).toBeUndefined();
    });

    it('retries transient 503 responses and surfaces typed JiraApiError on 409 conflicts', async () => {
      let calls = 0;
      mockHandler = (req) => {
        if (req.path.includes('/createmeta/')) {
          return { status: 200, body: { issueTypes: [{ id: '10', name: 'Task', subtask: false }] } };
        }
        calls += 1;
        if (calls === 1) {
          return { status: 503, body: 'Service Unavailable' };
        }
        return { status: 409, body: 'Issue creation conflict' };
      };

      await expect(
        createCapaIssue(
          {
            projectKey: 'LAB',
            assayCode: 'HBA1C',
            sourceType: 'LOT_DRIFT',
            summary: 'Cumulative drift alert on LOT-HBA1C-04',
            isoClause: 'ISO 15189:2022 Clause 6.6',
            cliaCitation: '42 CFR 493.1282',
          },
          { baseRetryDelayMs: 0, maxRetries: 2 },
        ),
      ).rejects.toSatisfy((err: unknown) => {
        return err instanceof JiraApiError && err.status === 409 && err.isConflict === true;
      });
      expect(calls).toBe(2);
    });
  });

  describe('bulkFetchIssues (POST /rest/api/3/issue/bulkfetch)', () => {
    it('deduplicates keys and chunks >100 issue keys into batches of 100', async () => {
      mockHandler = (req) => {
        const parsed = JSON.parse(req.body!) as { issueIdsOrKeys: string[] };
        return {
          status: 200,
          body: {
            issues: parsed.issueIdsOrKeys.map((key, i) => ({
              id: `id-${key}-${i}`,
              key,
              fields: {
                summary: `CAPA ${key}`,
                status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
                issuetype: { name: 'Task' },
                labels: ['labvigil-capa'],
              },
            })),
            issueErrors: [],
          },
        };
      };

      const keys = Array.from({ length: 205 }, (_, i) => `LAB-${i + 1}`);
      keys.push('LAB-1', 'LAB-2'); // duplicates

      const result = await bulkFetchIssues(keys);
      expect(result.batchCount).toBe(3);
      expect(result.issues).toHaveLength(205);
      expect(capturedRequests).toHaveLength(3);
      expect(capturedRequests.every((r) => r.method === 'POST' && r.path === '/rest/api/3/issue/bulkfetch')).toBe(true);

      const batchSizes = capturedRequests.map(
        (r) => (JSON.parse(r.body!) as { issueIdsOrKeys: string[] }).issueIdsOrKeys.length,
      );
      expect(batchSizes).toEqual([100, 100, 5]);
    });
  });

  describe('findDefaultProjectKey & addIssueComment', () => {
    it('prefers LAB/QMS/QC active projects and ignores archived ones', async () => {
      mockHandler = () => ({
        status: 200,
        body: {
          values: [
            { key: 'LAB', archived: true },
            { key: 'ENG', archived: false },
            { key: 'QMS', archived: false },
          ],
        },
      });
      expect(await findDefaultProjectKey()).toBe('QMS');
    });

    it('blocks PHI in addIssueComment and posts valid ADF for clean notes', async () => {
      await expect(
        addIssueComment('LAB-1', 'Patient email john.smith@hospital.org notified'),
      ).rejects.toThrow(PhiGuardBlockedError);
      expect(capturedRequests).toHaveLength(0);

      mockHandler = () => ({ status: 201, body: { id: 'cmt-99' } });
      const res = await addIssueComment('LAB-1', 'Verified recovery QC Run 12 passed within ±0.3 SD.', {
        authMode: 'asUser',
      });
      expect(res.commentId).toBe('cmt-99');
      expect(capturedRequests[0]!.authMode).toBe('asUser');
    });
  });
});
