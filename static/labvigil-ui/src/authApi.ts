import { invoke } from '@forge/bridge';
import { ResolverInvokeError, unwrapInvokeResponse } from './api';
import type { PresetRole } from './qmsApi';
import { setSessionToken, withSessionToken } from './session';

export interface AuthSessionDto {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  labId: string;
  labName: string;
  labCode: string | null;
  labStatus: string;
  role: PresetRole;
  roleLabel: string;
  capabilities: string[];
  isLabAdmin: boolean;
  isPlatformAdmin: boolean;
  expiresAt: string;
}

export interface PendingApprovalDto {
  membershipId: string;
  userId: string;
  displayName: string;
  email: string | null;
  department: string | null;
  designation: string | null;
  role: PresetRole;
  status: string;
  createdAt: string;
}

export interface LabInviteDto {
  id: string;
  email: string;
  displayName: string;
  intendedRole: PresetRole;
  department: string;
  status: string;
  isPasswordReset: boolean;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export interface InvitePreviewDto {
  labName: string;
  email: string;
  displayName: string;
  intendedRole: PresetRole;
  roleLabel: string;
  department: string;
  isPasswordReset: boolean;
  expiresAt: string;
}

export interface QcTelemetryRecordDto {
  runId: string;
  assayId: string;
  assayCode: string;
  assayName: string;
  analyzerId: string;
  runSeq: number;
  runTimestamp: string;
  attemptNo: number;
  operatorId: string;
  operatorName: string;
  operatorRole: string;
  operatorRoleLabel: string;
  l1Value: number | null;
  l1Z: number | null;
  l2Value: number | null;
  l2Z: number | null;
  verdict: string;
  warnings: Array<{ rule?: string; message?: string }>;
  rejections: Array<{ rule?: string; message?: string }>;
}

async function callAuth<T extends object>(
  fn: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const raw = await invoke<T>(fn, withSessionToken(payload));
  const unwrapped = unwrapInvokeResponse<T>(raw);
  const rec = unwrapped as Record<string, unknown>;
  if (rec.ok === false && typeof rec.message === 'string') {
    throw new ResolverInvokeError(
      typeof rec.errorCode === 'string' ? rec.errorCode : 'AUTH_ERROR',
      rec.message,
    );
  }
  return unwrapped;
}

export const authApi = {
  async getSession(): Promise<{ ok: true; authenticated: boolean; session: AuthSessionDto | null }> {
    return callAuth('authGetSession');
  },
  async signIn(email: string, password: string): Promise<{ ok: true; sessionToken: string; session: AuthSessionDto }> {
    const res = await callAuth<{ ok: true; sessionToken: string; session: AuthSessionDto }>('authSignIn', {
      email,
      password,
    });
    setSessionToken(res.sessionToken);
    return res;
  },
  async signOut(): Promise<void> {
    try {
      await callAuth('authSignOut');
    } catch {
      // Clear local session even if server call fails
    } finally {
      setSessionToken(null);
    }
  },
  async registerLab(payload: {
    labName: string;
    country: string;
    timezone: string;
    accreditationNo?: string;
    accreditationStandard?: string;
    labType?: string;
    departments?: string[];
    adminName: string;
    adminEmail: string;
    adminPassword: string;
  }): Promise<{ ok: true; sessionToken: string; session: AuthSessionDto; labCode: string }> {
    const res = await callAuth<{ ok: true; sessionToken: string; session: AuthSessionDto; labCode: string }>(
      'authRegisterLab',
      payload,
    );
    setSessionToken(res.sessionToken);
    return res;
  },
  async requestStaffJoin(payload: {
    labCode: string;
    fullName: string;
    email: string;
    password: string;
    department?: string;
    designation?: string;
  }): Promise<{ ok: true; status: 'pending_approval'; labName: string; message: string }> {
    return callAuth('authRequestStaffJoin', payload);
  },
  async previewInvite(tokenOrUrl: string): Promise<{ ok: true; invite: InvitePreviewDto }> {
    return callAuth('authPreviewInvite', { tokenOrUrl });
  },
  async acceptInvite(payload: {
    tokenOrUrl: string;
    displayName?: string;
    password: string;
  }): Promise<{ ok: true; sessionToken: string; session: AuthSessionDto }> {
    const res = await callAuth<{ ok: true; sessionToken: string; session: AuthSessionDto }>(
      'authAcceptInvite',
      payload,
    );
    setSessionToken(res.sessionToken);
    return res;
  },
  async listPendingApprovals(): Promise<{ ok: true; pending: PendingApprovalDto[] }> {
    return callAuth('authListPendingApprovals');
  },
  async approveStaff(payload: {
    membershipId: string;
    assignedRole: PresetRole;
    department?: string;
    issueActivationLink?: boolean;
  }): Promise<{ ok: true; membershipId: string; role: PresetRole; activationToken?: string; expiresAt?: string }> {
    return callAuth('authApproveStaff', payload);
  },
  async rejectOrSuspendStaff(membershipId: string): Promise<{ ok: true }> {
    return callAuth('authRejectOrSuspendStaff', { membershipId });
  },
  async createInviteLink(payload: {
    email: string;
    displayName: string;
    role: PresetRole;
    department?: string;
  }): Promise<{ ok: true; inviteId: string; inviteToken: string; expiresAt: string }> {
    return callAuth('authCreateInviteLink', payload);
  },
  async issueLoginLink(targetUserId: string): Promise<{ ok: true; inviteId: string; inviteToken: string; expiresAt: string }> {
    return callAuth('authIssueLoginLink', { targetUserId });
  },
  async listInvites(): Promise<{ ok: true; invites: LabInviteDto[] }> {
    return callAuth('authListInvites');
  },
  async revokeInvite(inviteId: string): Promise<{ ok: true }> {
    return callAuth('authRevokeInvite', { inviteId });
  },
  async listQcTelemetryHistory(limit = 80): Promise<{ ok: true; records: QcTelemetryRecordDto[] }> {
    return callAuth('listQcTelemetryHistory', { limit });
  },
};
