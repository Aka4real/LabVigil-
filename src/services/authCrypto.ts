import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_FAILED_ATTEMPTS = 5;
export const PASSWORD_LOCKOUT_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

const LAB_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface HashedPassword {
  readonly passwordHash: string;
  readonly passwordSalt: string;
}

export interface PasswordVerificationState {
  readonly passwordHash: string;
  readonly passwordSalt: string;
  readonly failedAttempts: number;
  readonly lockedUntil: string | null;
}

export interface PasswordVerifyResult {
  readonly verified: boolean;
  readonly locked: boolean;
  readonly failedAttempts: number;
  readonly lockedUntil: string | null;
  readonly message: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateEmailFormat(email: string): string {
  const normalized = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 160) {
    throw new Error('Please enter a valid email address.');
  }
  return normalized;
}

export function validatePasswordPolicy(password: string): void {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`);
  }
  if (password.length > 128) {
    throw new Error('Password must be 128 characters or fewer.');
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error('Password must include at least one letter and one number.');
  }
}

export function hashPassword(password: string): HashedPassword {
  validatePasswordPolicy(password);
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 32).toString('hex');
  return { passwordHash: derived, passwordSalt: salt };
}

export function verifyPasswordState(
  password: string,
  state: PasswordVerificationState,
  nowMs: number = Date.now(),
): PasswordVerifyResult {
  if (state.lockedUntil) {
    const lockUntilMs = Date.parse(state.lockedUntil);
    if (!Number.isNaN(lockUntilMs) && lockUntilMs > nowMs) {
      return {
        verified: false,
        locked: true,
        failedAttempts: state.failedAttempts,
        lockedUntil: state.lockedUntil,
        message: 'Account temporarily locked after repeated failed sign-in attempts. Try again in 15 minutes.',
      };
    }
  }

  let match = false;
  try {
    const expected = Buffer.from(state.passwordHash, 'hex');
    const actual = scryptSync(password, state.passwordSalt, 32);
    match = expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    match = false;
  }

  if (match) {
    return {
      verified: true,
      locked: false,
      failedAttempts: 0,
      lockedUntil: null,
      message: 'Signed in.',
    };
  }

  const nextAttempts = state.failedAttempts + 1;
  const shouldLock = nextAttempts >= PASSWORD_MAX_FAILED_ATTEMPTS;
  const lockedUntil = shouldLock ? new Date(nowMs + PASSWORD_LOCKOUT_MS).toISOString() : null;
  return {
    verified: false,
    locked: shouldLock,
    failedAttempts: nextAttempts,
    lockedUntil,
    message: shouldLock
      ? 'Too many incorrect sign-in attempts. Account locked for 15 minutes.'
      : 'Invalid email or password.',
  };
}

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex');
}

export function generateLabCode(): string {
  const bytes = randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += LAB_CODE_ALPHABET[bytes[i]! % LAB_CODE_ALPHABET.length];
  }
  return `LV-${suffix}`;
}

export function extractInviteToken(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/[?&#]invite=([A-Za-z0-9_-]+)/);
  if (match?.[1]) return match[1];
  return trimmed;
}
