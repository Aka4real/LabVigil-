import { vi } from 'vitest';

export const invoke = vi.fn();
export const rovo = {
  isEnabled: vi.fn(),
  open: vi.fn(),
};
export const view = {
  getContext: vi.fn(),
};
