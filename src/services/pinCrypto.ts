import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PIN_MAX_FAILED_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 15 * 60 * 1000;

export interface HashedSignoffPin {
  readonly pinHash: string;
  readonly pinSalt: string;
}

export interface PinVerificationState {
  readonly pinHash: string;
  readonly pinSalt: string;
  readonly failedAttempts: number;
  readonly lockedUntil: string | null;
}

export interface PinVerifyResult {
  readonly verified: boolean;
  readonly locked: boolean;
  readonly failedAttempts: number;
  readonly lockedUntil: string | null;
  readonly message: string;
}

export function validatePinFormat(pin: string): void {
  if (!/^\d{4,8}$/.test(pin)) {
    throw new Error('Sign-off PIN must be 4 to 8 numeric digits.');
  }
}

export function hashSignoffPin(pin: string): HashedSignoffPin {
  validatePinFormat(pin);
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(pin, salt, 32).toString('hex');
  return { pinHash: derived, pinSalt: salt };
}

export function verifySignoffPinState(
  pin: string,
  state: PinVerificationState,
  nowMs: number = Date.now(),
): PinVerifyResult {
  if (state.lockedUntil) {
    const lockUntilMs = Date.parse(state.lockedUntil);
    if (!Number.isNaN(lockUntilMs) && lockUntilMs > nowMs) {
      return {
        verified: false,
        locked: true,
        failedAttempts: state.failedAttempts,
        lockedUntil: state.lockedUntil,
        message: 'PIN entry is temporarily locked due to repeated failed attempts. Try again later.',
      };
    }
  }

  let match = false;
  try {
    const expected = Buffer.from(state.pinHash, 'hex');
    const actual = scryptSync(pin, state.pinSalt, 32);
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
      message: 'Sign-off PIN verified.',
    };
  }

  const nextAttempts = state.failedAttempts + 1;
  const shouldLock = nextAttempts >= PIN_MAX_FAILED_ATTEMPTS;
  const lockedUntil = shouldLock ? new Date(nowMs + PIN_LOCKOUT_MS).toISOString() : null;
  return {
    verified: false,
    locked: shouldLock,
    failedAttempts: nextAttempts,
    lockedUntil,
    message: shouldLock
      ? 'Too many incorrect PIN attempts. Locked for 15 minutes.'
      : `Incorrect Sign-Off PIN (${nextAttempts}/${PIN_MAX_FAILED_ATTEMPTS} attempts used).`,
  };
}
