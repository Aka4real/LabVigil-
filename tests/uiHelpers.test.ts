import { beforeEach, describe, expect, it } from 'vitest';
import {
  invoke as invokeMock,
  NavigationTarget,
  router,
  rovo,
  view,
} from './__mocks__/forgeBridge';

const routerOpenMock = router.open;
const rovoIsEnabledMock = rovo.isEnabled;
const rovoOpenMock = rovo.open;
const viewGetContextMock = view.getContext;

import {
  createControlLimitVersion,
  getForgeContext,
  getSeedStatus,
  importCsvIqc,
  isSyntheticCapaIssue,
  launchRovoDirector,
  openJiraIssue,
  recordStaffCompetency,
  ResolverInvokeError,
  submitQcRun,
  switchRuleMode,
  unwrapInvokeResponse,
  waitForSeedOrReset,
} from '../static/labvigil-ui/src/api';

describe('Custom UI Bridge & Helper Utilities (static/labvigil-ui/src/api.ts)', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    routerOpenMock.mockReset();
    rovoIsEnabledMock.mockReset();
    rovoOpenMock.mockReset();
    viewGetContextMock.mockReset();
  });

  describe('unwrapInvokeResponse', () => {
    it('unwraps Forge Custom UI { body } envelopes transparently', () => {
      const unwrapped = unwrapInvokeResponse<{ ok: boolean; count: number }>({
        body: { ok: true, count: 7 },
      });
      expect(unwrapped).toEqual({ ok: true, count: 7 });
    });

    it('returns non-envelope payloads directly as-is', () => {
      expect(unwrapInvokeResponse({ seeded: true })).toEqual({ seeded: true });
      expect(unwrapInvokeResponse(null)).toBeNull();
      expect(unwrapInvokeResponse('plain')).toBe('plain');
    });
  });

  describe('ResolverInvokeError & domain invocation semantics', () => {
    it('throws ResolverInvokeError when a standard resolver returns ok=false with errorCode', async () => {
      invokeMock.mockResolvedValueOnce({
        body: {
          ok: false,
          errorCode: 'PHI_GUARD_BLOCKED',
          message: 'Safe Harbor identifier detected.',
        },
      });

      await expect(
        switchRuleMode({ assayCode: 'HBA1C', ruleMode: 'WESTGARD_SIGMA' }),
      ).rejects.toMatchObject({
        name: 'ResolverInvokeError',
        errorCode: 'PHI_GUARD_BLOCKED',
        message: 'Safe Harbor identifier detected.',
      });
    });

    it('preserves structured BLOCKED_REPEAT verdicts from submitQcRun without throwing', async () => {
      invokeMock.mockResolvedValueOnce({
        body: {
          ok: false,
          errorCode: 'REPEAT_QC_BLOCKED',
          verdict: 'BLOCKED_REPEAT',
          run: { id: 'run-blocked', runSeq: 11 },
          unlockedByCorrectiveAction: false,
          explanation: 'Log corrective action first.',
          createdCapa: null,
          jiraIssueCreated: false,
          contributingClues: [],
        },
      });

      const res = await submitQcRun({
        assayCode: 'HBA1C',
        l1Value: 6.02,
        l2Value: 9.51,
      });

      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('REPEAT_QC_BLOCKED');
      expect(res.verdict).toBe('BLOCKED_REPEAT');
    });

    it('throws ResolverInvokeError when submitQcRun or importCsvIqc fails before producing domain output', async () => {
      invokeMock.mockResolvedValueOnce({
        ok: false,
        errorCode: 'OPTIMISTIC_LOCK_CONFLICT',
        message: 'Stale row version.',
      });

      await expect(
        submitQcRun({ assayCode: 'HBA1C', l1Value: 6.0, l2Value: 9.5 }),
      ).rejects.toBeInstanceOf(ResolverInvokeError);

      invokeMock.mockResolvedValueOnce({
        body: {
          ok: false,
          errorCode: 'INTERNAL_FAILURE',
          message: 'Unexpected parser abort.',
        },
      });

      await expect(
        importCsvIqc({ assayCode: 'HBA1C', csvText: 'run_timestamp\n' }),
      ).rejects.toMatchObject({ errorCode: 'INTERNAL_FAILURE' });
    });

    it('preserves CSV row validation & PHI_GUARD_BLOCKED arrays from importCsvIqc', async () => {
      invokeMock.mockResolvedValueOnce({
        body: {
          ok: false,
          imported: false,
          errorCode: 'PHI_GUARD_BLOCKED',
          errors: [{ rowNumber: 2, code: 'PHI_GUARD_BLOCKED', message: 'MRN detected' }],
          results: [],
        },
      });

      const res = await importCsvIqc({
        assayCode: 'HBA1C',
        csvText: 'run_timestamp,l1_value,l2_value,reagent_lot_number,operator_note\n2026-12-01T10:00:00Z,6.0,9.5,LOT-HBA1C-04,MRN-12345',
      });

      expect(res.imported).toBe(false);
      expect(res.errorCode).toBe('PHI_GUARD_BLOCKED');
      expect(res.errors).toHaveLength(1);
    });

    it('forwards typed payloads for control limit versioning and staff competency resolvers', async () => {
      invokeMock.mockResolvedValueOnce({
        body: {
          ok: true,
          limitVersion: { id: 'lv-new', levelNo: 1, targetMean: 102, targetSd: 3.1, statsSource: 'MFR_UNVERIFIED' },
          controlLot: { id: 'cl-new', lotNumber: 'QC-GLU-2027' },
        },
      });

      const lvRes = await createControlLimitVersion({
        assayCode: 'GLU',
        levelNo: 1,
        targetMean: 102,
        targetSd: 3.1,
        statsSource: 'MFR_UNVERIFIED',
        baselineN: 10,
        newControlLotNumber: 'QC-GLU-2027',
      });
      expect(lvRes.ok).toBe(true);
      expect(invokeMock).toHaveBeenCalledWith('createControlLimitVersion', expect.objectContaining({ assayCode: 'GLU', levelNo: 1 }));

      invokeMock.mockResolvedValueOnce({
        body: {
          ok: true,
          record: { staffCode: 'STF-MLS-02', authStatus: 'AUTHORIZED' },
          evaluation: { authStatus: 'AUTHORIZED', completedElementCount: 6, requiredElementCount: 6 },
        },
      });

      const compRes = await recordStaffCompetency({
        staffCode: 'STF-MLS-02',
        roleType: 'MLS',
        assayOrPlatform: 'Cobas',
        isPoct: false,
        firstTestingDate: '2026-06-01',
        initialTrainingDate: '2026-05-25',
        cycleType: 'YEAR1_6MO',
        el1DirectObs: true,
        el2Reporting: true,
        el3RecordsReview: true,
        el4MaintObs: true,
        el5BlindPt: true,
        el6ProblemSolving: true,
        virtualObsUsed: false,
        assessorQualified: true,
        completedDate: '2026-12-20',
      });
      expect(compRes.evaluation.authStatus).toBe('AUTHORIZED');
    });
  });

  describe('waitForSeedOrReset & Forge context helpers', () => {
    it('completes when targetSeeded=true sees a newly seeded timestamp', async () => {
      invokeMock
        .mockResolvedValueOnce({
          body: { ok: true, seeded: true, seedStatus: { seeded: true, seededAt: '2026-12-20T00:00:00Z' } },
        })
        .mockResolvedValueOnce({
          body: { ok: true, seeded: true, seedStatus: { seeded: true, seededAt: '2026-12-20T00:00:05Z' } },
        });

      const out = await waitForSeedOrReset({
        targetSeeded: true,
        previousSeededAt: '2026-12-20T00:00:00Z',
        timeoutMs: 200,
        intervalMs: 5,
      });

      expect(out.completed).toBe(true);
      expect(out.seedStatus?.seededAt).toBe('2026-12-20T00:00:05Z');
    });

    it('returns completed=false cleanly on timeout when reset never clears', async () => {
      invokeMock.mockResolvedValue({
        body: { ok: true, seeded: true, seedStatus: { seeded: true, seededAt: '2026-12-20T00:00:00Z' } },
      });

      const statusPre = await getSeedStatus();
      expect(statusPre.seeded).toBe(true);

      const out = await waitForSeedOrReset({
        targetSeeded: false,
        timeoutMs: 20,
        intervalMs: 5,
      });

      expect(out.completed).toBe(false);
    });

    it('extracts Jira project/issue extension metadata and launches Rovo safely', async () => {
      viewGetContextMock.mockResolvedValueOnce({
        moduleKey: 'labvigil-capa-panel',
        accountId: 'acc-1',
        siteUrl: 'https://demo.atlassian.net',
        extension: { project: { key: 'LAB' }, issue: { key: 'LAB-12' } },
      });

      const ctx = await getForgeContext();
      expect(ctx).toEqual({
        moduleKey: 'labvigil-capa-panel',
        accountId: 'acc-1',
        projectKey: 'LAB',
        issueKey: 'LAB-12',
        siteUrl: 'https://demo.atlassian.net',
      });

      rovoIsEnabledMock.mockResolvedValueOnce(true);
      rovoOpenMock.mockResolvedValueOnce(undefined);
      const rovoRes = await launchRovoDirector('Inspect HBA1C lock');
      expect(rovoRes).toEqual({ opened: true });
    });

    it('opens Jira issues with NavigationTarget.Issue, falls back to /browse route, and flags synthetic IDs', async () => {
      routerOpenMock.mockResolvedValueOnce(undefined);
      const opened = await openJiraIssue('LAB-42', 'https://demo.atlassian.net');
      expect(opened).toBe(true);
      expect(routerOpenMock).toHaveBeenCalledWith({
        target: NavigationTarget.Issue,
        issueKey: 'LAB-42',
      });

      routerOpenMock
        .mockRejectedValueOnce(new Error('Target unsupported'))
        .mockResolvedValueOnce(undefined);
      const fallbackOpened = await openJiraIssue('LAB-43', 'https://demo.atlassian.net');
      expect(fallbackOpened).toBe(true);
      expect(routerOpenMock).toHaveBeenLastCalledWith('/browse/LAB-43');

      expect(isSyntheticCapaIssue(undefined)).toBe(true);
      expect(isSyntheticCapaIssue('synthetic-LAB-1')).toBe(true);
      expect(isSyntheticCapaIssue('10042')).toBe(false);
    });
  });
});
