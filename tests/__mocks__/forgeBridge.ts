import { vi } from 'vitest';

export const invoke = vi.fn();
export const NavigationTarget = {
  Issue: 'issue',
} as const;
export const router = {
  open: vi.fn(),
  navigate: vi.fn(),
  getUrl: vi.fn(),
  reload: vi.fn(),
};
export const rovo = {
  isEnabled: vi.fn(),
  open: vi.fn(),
};
export const view = {
  getContext: vi.fn(),
};
