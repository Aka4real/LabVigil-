import { invoke } from '@forge/bridge';
import { ResolverInvokeError, unwrapInvokeResponse } from './api';
import { withSessionToken } from './session';

export type PresetRole =
  | 'platform_admin'
  | 'director'
  | 'deputy_director'
  | 'quality_manager'
  | 'senior_scientist'
  | 'scientist'
  | 'new_scientist'
  | 'technician'
  | 'inventory_officer';

export type LabLifecycleStatus = 'invited' | 'onboarding' | 'live' | 'suspended' | 'archived';

export interface LabSettingsDto {
  week_start_day: 'monday' | 'sunday' | 'saturday';
  qc_cutoff_time: string;
  default_max_retries: number;
  early_escalation_enabled: boolean;
  ticket_ack_minutes: number;
  review_due_days: number;
  alert_pct_1: number;
  alert_pct_2: number;
  alert_days: number;
  block_qc_without_calibration: boolean;
  require_recal_on_new_lot: boolean;
  require_cal_countersign: boolean;
  require_signoff_pin: boolean;
  require_dual_weekly_signoff: boolean;
  limit_est_min_points: number;
  limit_est_min_days: number;
  backdate_gate_hours: number;
}

export interface LabRecordDto {
  id: string;
  name: string;
  slug: string;
  labCode?: string | null;
  facilityCode: string | null;
  accreditationNo: string | null;
  accreditationStandard: string;
  address: string | null;
  country: string;
  timezone: string;
  contactEmail: string | null;
  contactPhone: string | null;
  labType: string;
  departments: string[];
  settings: LabSettingsDto;
  onboardingState: { completedSteps: number[]; lastStep: number };
  status: LabLifecycleStatus;
  plan: string;
  supportAccessEnabled: boolean;
  supportAccessExpiresAt: string | null;
  registeredAt: string;
  version: number;
}

export interface LabMembershipDto {
  id: string;
  labId: string;
  userId: string;
  displayName: string;
  designation: string | null;
  department: string | null;
  role: PresetRole;
  status: 'pending_approval' | 'invited' | 'active' | 'suspended';
  assignedBenches: string[];
  assignedInstrumentIds: string[];
  capabilityOverrides: Record<string, boolean>;
  lastActivityAt: string | null;
  version: number;
}

async function callQms<T extends object>(
  fn: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const raw = await invoke<T>(fn, withSessionToken(payload));
  const unwrapped = unwrapInvokeResponse<T>(raw);
  const rec = unwrapped as Record<string, unknown>;
  if (rec.ok === false && typeof rec.message === 'string') {
    throw new ResolverInvokeError(
      typeof rec.errorCode === 'string' ? rec.errorCode : 'RESOLVER_ERROR',
      rec.message,
    );
  }
  return unwrapped;
}

export const qmsApi = {
  // M1
  listLabs: () => callQms<{ ok: true; labs: LabRecordDto[] }>('listLabs'),
  createLab: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; lab: LabRecordDto; directorMembership: LabMembershipDto }>('createLab', payload),
  updateLabStatus: (labId: string, status: LabLifecycleStatus, reason?: string) =>
    callQms<{ ok: true; lab: LabRecordDto }>('updateLabStatus', { labId, status, reason }),
  toggleSupportAccess: (labId: string, enabled: boolean, durationHours = 24) =>
    callQms<{ ok: true; lab: LabRecordDto }>('toggleSupportAccess', { labId, enabled, durationHours }),
  getLabProfile: (labId: string) =>
    callQms<{ ok: true; lab: LabRecordDto | null }>('getLabProfile', { labId }),
  updateLabProfile: (labId: string, patch: Record<string, unknown>) =>
    callQms<{ ok: true; lab: LabRecordDto }>('updateLabProfile', { labId, patch }),
  updateLabSettings: (labId: string, settings: Partial<LabSettingsDto>) =>
    callQms<{ ok: true; lab: LabRecordDto }>('updateLabSettings', { labId, settings }),
  saveOnboardingStep: (labId: string, step: number, completed: boolean) =>
    callQms<{ ok: true; lab: LabRecordDto }>('saveOnboardingStep', { labId, step, completed }),
  goLiveLab: (labId: string) => callQms<{ ok: true; lab: LabRecordDto }>('goLiveLab', { labId }),
  listPersonnel: (labId: string) =>
    callQms<{ ok: true; members: LabMembershipDto[] }>('listPersonnel', { labId }),
  invitePersonnel: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; member: LabMembershipDto }>('invitePersonnel', payload),
  updateMembership: (labId: string, membershipId: string, patch: Record<string, unknown>) =>
    callQms<{ ok: true; member: LabMembershipDto }>('updateMembership', { labId, membershipId, patch }),
  createDelegation: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; delegation: Record<string, unknown> }>('createDelegation', payload),
  revokeDelegation: (labId: string, delegationId: string) =>
    callQms<{ ok: true }>('revokeDelegation', { labId, delegationId }),
  setSignoffPin: (labId: string, pin: string) =>
    callQms<{ ok: true; configured: true }>('setSignoffPin', { labId, pin }),
  searchJiraUsers: (query: string) =>
    callQms<{ ok: true; users: Array<{ accountId: string; displayName: string }> }>('searchJiraUsers', { query }),
  // M2
  listStarterPresets: () => callQms<{ ok: true; presets: Array<{ key: string; name: string; manufacturer: string; model: string; type: string; department: string; note: string; panels: Array<{ code: string; name: string }>; analytes: Array<{ code: string; name: string; unit: string; isCalculated: boolean }> }> }>('listStarterPresets'),
  listCatalogOverview: (labId: string) => callQms<{ ok: true; departments: Record<string, unknown>[]; instruments: Record<string, unknown>[]; panels: Record<string, unknown>[]; analytes: Record<string, unknown>[]; events: Record<string, unknown>[] }>('listCatalogOverview', { labId }),
  registerInstrument: (payload: Record<string, unknown>) => callQms<{ ok: true; instrument: Record<string, unknown> }>('registerInstrument', payload),
  updateInstrumentStatus: (labId: string, instrumentId: string, status: string, reason: string) => callQms<{ ok: true; instrument: Record<string, unknown>; triggeredReturnToService: boolean }>('updateInstrumentStatus', { labId, instrumentId, status, reason }),
  logInstrumentEvent: (payload: Record<string, unknown>) => callQms<{ ok: true; event: Record<string, unknown> }>('logInstrumentEvent', payload),
  cloneStarterPreset: (labId: string, presetKey: string) => callQms<{ ok: true; instrument: Record<string, unknown>; panelsCreated: number; qcAssaysCreated: number; calculatedSkippedFromQc: string[] }>('cloneStarterPreset', { labId, presetKey }),
  getBulkCsvTemplate: (entity: string) => callQms<{ ok: true; filename: string; content: string }>('getBulkCsvTemplate', { entity }),
  previewBulkCsvImport: (entity: string, csvText: string) => callQms<{ ok: true; preview: { totalRows: number; validRows: Record<string, string>[]; errors: Array<{ line: number; column: string; reason: string }>; phiBlocked: boolean } }>('previewBulkCsvImport', { entity, csvText }),
  confirmBulkCsvImport: (labId: string, entity: string, csvText: string) => callQms<{ ok: true; importedCount: number; rejectedCount: number; phiBlocked: boolean }>('confirmBulkCsvImport', { labId, entity, csvText }),
  // M3
  listInventoryOverview: (labId: string) => callQms<{ ok: true; products: Record<string, unknown>[]; lots: Array<{ id: string; productId: string; lotType: string; lotNumber: string; totalUnits: number; remainingUnits: number; expiryDate: string; openExpiry: string | null; status: string; qcRunsRemaining: number; dailyBurnRate: number; estimatedDaysRemaining: number | null; isEstimate: true; alerts: Array<{ alertType: string; severity: string; message: string }> }> }>('listInventoryOverview', { labId }),
  createInventoryProduct: (payload: Record<string, unknown>) => callQms<{ ok: true; product: Record<string, unknown> }>('createInventoryProduct', payload),
  receiveInventoryLot: (payload: Record<string, unknown>) => callQms<{ ok: true; lot: { id: string; totalUnits: number; status: string } }>('receiveInventoryLot', payload),
  releaseInventoryLot: (labId: string, lotId: string) => callQms<{ ok: true; status: string }>('releaseInventoryLot', { labId, lotId }),
  quarantineInventoryLot: (labId: string, lotId: string, reason: string) => callQms<{ ok: true }>('quarantineInventoryLot', { labId, lotId, reason }),
  logPatientTestTally: (labId: string, lotId: string, patientTestCount: number, note?: string) => callQms<{ ok: true; remainingUnits: number }>('logPatientTestTally', { labId, lotId, patientTestCount, note }),
  previewEstablishedLimits: (payload: Record<string, unknown>) => callQms<{ ok: true; result: { ready: boolean; reason: string | null; nIncluded: number; nExcluded: number; establishedMean: number | null; establishedSd: number | null; cvPct: number | null } }>('previewEstablishedLimits', payload),
  approveEstablishedLimit: (payload: Record<string, unknown>) => callQms<{ ok: true; id: string }>('approveEstablishedLimit', payload),
  // M4
  listTodayBenchBoard: (labId: string, filters?: { department?: string; instrumentId?: string; eventDate?: string }) =>
    callQms<{
      ok: true;
      items: Array<{
        assayId: string;
        code: string;
        name: string;
        department: string;
        instrumentId: string | null;
        analyzerId: string;
        lockStatus: string;
        reportingStatus: string;
        clearedForTesting: boolean;
        lastRunAt: string | null;
        lastVerdict: string | null;
        lastAttemptNo: number;
        maxRetries: number;
        statusChip: 'cleared' | 'warning' | 'passed_after_retry' | 'due' | 'overdue' | 'retrying' | 'not_cleared';
        tags: string[];
        hasValidCalibration: boolean;
        qcEvent: { id: string; status: string; triggerKind: string; attemptsCount: number; dueAt: string } | null;
      }>;
      summary: {
        dueToday: number;
        failingCount: number;
        retryingCount: number;
        clearedCount: number;
        overdueCount: number;
        noCalibrationCount: number;
      };
    }>('listTodayBenchBoard', { labId, ...filters }),
  submitDailyQcRun: (payload: Record<string, unknown>) =>
    callQms<{
      ok: boolean;
      deduplicated: boolean;
      status: string;
      errorCode: string | null;
      message: string;
      runId: string | null;
      qcEventId: string | null;
      attemptNo: number;
      retriesUsed: number;
      retriesRemaining: number;
      escalationRequired: boolean;
      tags: string[];
      firedRules: Array<{ rule: string; severity: string; plainMessage: string }>;
      lotWarnings: string[];
      duplicateSlotWarning: boolean;
      maxAbsZ: number;
    }>('submitDailyQcRun', payload),
  voidQcValue: (labId: string, qcValueId: string, voidReason: string) =>
    callQms<{ ok: true; id: string; runId: string; voidedAt: string }>('voidQcValue', { labId, qcValueId, voidReason }),
  listQcHistoryForChart: (labId: string, assayId: string, limit?: number) =>
    callQms<{
      ok: true;
      runs: Array<{
        runId: string;
        runSeq: number;
        runTimestamp: string;
        operatorAccountId: string;
        attemptNo: number;
        parentRunId: string | null;
        triggerKind: string;
        reagentLotId: string;
        calibrationId: string | null;
        verdict: string;
        correctiveActionCode: string | null;
        firedRules: Array<{ rule: string; severity: string; plainMessage: string }>;
        tags: string[];
        values: Array<{
          id: string;
          levelNo: 1 | 2 | 3;
          controlLotId: string;
          measuredValue: number;
          zScore: number;
          voided: boolean;
          voidReason: string | null;
          voidedBy: string | null;
          voidedAt: string | null;
        }>;
      }>;
      events: Array<{ at: string; kind: string; label: string }>;
    }>('listQcHistoryForChart', { labId, assayId, limit }),
  // M5
  listCalibrations: (labId: string, assayId?: string) =>
    callQms<{
      ok: true;
      calibrations: Array<{
        id: string;
        assayId: string;
        instrumentId: string | null;
        calibratorLotId: string | null;
        reagentLotId: string | null;
        performedAt: string;
        performedBy: string;
        reason: string;
        calibrationType: string;
        factorOrSlope: number | null;
        rSquared: number | null;
        outcome: string;
        status: string;
        expiresAt: string | null;
        reviewedBy: string | null;
        remarks: string | null;
      }>;
    }>('listCalibrations', { labId, assayId }),
  recordCalibration: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; calibration: Record<string, unknown>; triggeredQcEventId: string | null; autoTicketRecommended: boolean }>('recordCalibration', payload),
  countersignCalibration: (labId: string, calibrationId: string, decision: 'approve' | 'reject', remarks?: string) =>
    callQms<{ ok: true; calibration: Record<string, unknown>; triggeredQcEventId: string | null }>('countersignCalibration', { labId, calibrationId, decision, remarks }),
  runFailureInvestigation: (labId: string, assayId: string, runId?: string | null) =>
    callQms<{
      ok: true;
      investigation: {
        disclaimer: string;
        suspects: Array<{ category: string; points: number; confidence: string; evidence: string[]; firstAction: string }>;
        whatChanged: string[];
        crossChecks7d: {
          sameInstrumentRejectRatioPct: number | null;
          sameReagentLotOtherAssaysAffected: number;
          sameControlLotOtherAnalytesAffected: number;
          calibrationStatus: string;
          ep26DriftAlert: boolean;
          coldChainExcursion: boolean;
        };
        errorPatternSummary: {
          direction: string;
          maxAbsZ: number;
          errorClass: string;
          levelsAffected: number[];
          qgiHint: string | null;
        };
      };
    }>('runFailureInvestigation', { labId, assayId, runId }),
  // M6
  listTickets: (labId: string, status?: string) =>
    callQms<{ ok: true; tickets: Array<Record<string, unknown>> }>('listTickets', { labId, status }),
  getTicketDetail: (labId: string, ticketId: string) =>
    callQms<{
      ok: true;
      ticket: Record<string, unknown>;
      comments: Array<{ id: string; authorAccountId: string; body: string; createdAt: string }>;
      events: Array<{ id: string; eventType: string; actorAccountId: string; detail: Record<string, unknown>; createdAt: string }>;
      checklistCatalog: Array<{ code: string; category: string; items: string[] }>;
    }>('getTicketDetail', { labId, ticketId }),
  createTicket: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; ticket: Record<string, unknown> }>('createTicket', payload),
  acknowledgeTicket: (labId: string, ticketId: string) =>
    callQms<{ ok: true; ticket: Record<string, unknown> }>('acknowledgeTicket', { labId, ticketId }),
  addTicketComment: (labId: string, ticketId: string, body: string) =>
    callQms<{ ok: true; comment: Record<string, unknown> }>('addTicketComment', { labId, ticketId, body }),
  updateTicketInvestigation: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; ticket: Record<string, unknown> }>('updateTicketInvestigation', payload),
  submitPostEscalationQc: (payload: Record<string, unknown>) =>
    callQms<{ ok: boolean; status: string; message: string }>('submitPostEscalationQc', payload),
  resolveAndCloseTicket: (labId: string, ticketId: string, secondReviewerId?: string | null) =>
    callQms<{ ok: true; investigationResolved: true; qcAcceptable: boolean; assayClearedForRoutineUse: boolean; selfClosureWarning: boolean }>('resolveAndCloseTicket', { labId, ticketId, secondReviewerId }),
  // M7
  listWeeklyReviews: (labId: string) =>
    callQms<{ ok: true; reviews: Array<Record<string, unknown>> }>('listWeeklyReviews', { labId }),
  generateWeeklyReview: (labId: string, refDateIso?: string) =>
    callQms<{ ok: true; review: Record<string, unknown> }>('generateWeeklyReview', { labId, refDateIso }),
  recordSectionOpened: (labId: string, reviewId: string, instrumentId: string) =>
    callQms<{ ok: true; openedInstrumentIds: string[] }>('recordSectionOpened', { labId, reviewId, instrumentId }),
  signWeeklyReview: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; review: Record<string, unknown> }>('signWeeklyReview', payload),
  returnWeeklyReview: (labId: string, reviewId: string, returnedTo: string, comment: string) =>
    callQms<{ ok: true; review: Record<string, unknown> }>('returnWeeklyReview', { labId, reviewId, returnedTo, comment }),
  amendWeeklyReview: (labId: string, reviewId: string, reason: string, payload: Record<string, unknown>) =>
    callQms<{ ok: true; amendment: Record<string, unknown> }>('amendWeeklyReview', { labId, reviewId, reason, payload }),
  getDirectorDashboard: (labId: string) =>
    callQms<{
      ok: true;
      metrics: {
        totalAssays: number;
        totalRuns: number;
        firstAttemptPassPct: number;
        failureRatePct: number;
        openTickets: number;
        unackStockAlerts: number;
        calibrationCompliancePct: number;
        pendingWeeklyReviews: number;
        signedWeeklyReviews: number;
        rootCausePareto: Array<{ category: string; count: number }>;
        atRiskAssays: Array<{ assayId: string; code: string; analyzerId: string; sigmaScore: number | null; lockStatus: string }>;
      };
    }>('getDirectorDashboard', { labId }),
  getReportDataset: (labId: string, reportType: string, periodStart: string, periodEnd: string) =>
    callQms<{
      ok: true;
      report: {
        reportType: string;
        title: string;
        header: {
          labName: string;
          accreditationNo: string | null;
          timezone: string;
          periodStart: string;
          periodEnd: string;
          generatedAt: string;
          signoffStatus: string;
        };
        rows: Array<Record<string, unknown>>;
      };
    }>('getReportDataset', { labId, reportType, periodStart, periodEnd }),
  // M8
  listRequisitions: (labId: string) =>
    callQms<{ ok: true; requisitions: Array<Record<string, unknown>> }>('listRequisitions', { labId }),
  escalateForReorder: (labId: string, lotId: string, note?: string) =>
    callQms<{ ok: true; ticket: Record<string, unknown> }>('escalateForReorder', { labId, lotId, note }),
  createRequisition: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; requisition: Record<string, unknown> }>('createRequisition', payload),
  transitionRequisitionStatus: (labId: string, requisitionId: string, nextStatus: string) =>
    callQms<{ ok: true; id: string; status: string; version: number }>('transitionRequisitionStatus', { labId, requisitionId, nextStatus }),
  receiveFromRequisition: (payload: Record<string, unknown>) =>
    callQms<{ ok: true; lotId: string; requisitionStatus: string; closedTicketId: string | null }>('receiveFromRequisition', payload),
  listNotifications: (labId: string) =>
    callQms<{
      ok: true;
      items: Array<{ id: string; type: string; priority: string; title: string; body: string; entityType: string | null; entityId: string | null; readAt: string | null; createdAt: string }>;
      unreadCount: number;
      unmutableEvents: string[];
    }>('listNotifications', { labId }),
  markNotificationRead: (labId: string, notificationId: string) =>
    callQms<{ ok: true }>('markNotificationRead', { labId, notificationId }),
  updateNotificationPreference: (labId: string, eventType: string, muted: boolean) =>
    callQms<{ ok: true; eventType: string; muted: boolean }>('updateNotificationPreference', { labId, eventType, muted }),
  listRecentJobRuns: (labId: string) =>
    callQms<{ ok: true; jobs: Array<{ id: string; jobName: string; windowKey: string; status: string; startedAt: string; finishedAt: string | null }> }>('listRecentJobRuns', { labId }),
  // M9
  getCurrentLabContext: () =>
    callQms<{
      ok: true;
      activeLabId: string;
      labs: Array<{ id: string; name: string; status: string; timezone: string }>;
      role: PresetRole;
      isPlatformAdmin: boolean;
      capabilities: string[];
    }>('getCurrentLabContext'),
};
