import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_MATRIX } from '../src/engine/rbac';

describe('admin gating matrix', () => {
  it('non-admin roles cannot manage personnel or settings by default', () => {
    for (const role of ['scientist', 'new_scientist', 'technician', 'inventory_officer'] as const) {
      expect(DEFAULT_ROLE_MATRIX[role]['personnel.manage']).toBe('deny');
      expect(DEFAULT_ROLE_MATRIX[role]['settings.manage']).toBe('deny');
    }
    expect(DEFAULT_ROLE_MATRIX.director['personnel.manage']).toBe('allow');
    expect(DEFAULT_ROLE_MATRIX.director['settings.manage']).toBe('allow');
  });
});
