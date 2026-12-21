import { invoke } from '@forge/bridge';
import { ResolverInvokeError, unwrapInvokeResponse } from './api';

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
  status: 'invited' | 'active' | 'suspended';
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
  const raw = await invoke<T>(fn, payload);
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
};
