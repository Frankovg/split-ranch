import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (state: { isConnected?: boolean }) => void;

let networkListener: Listener | null = null;
const remove = vi.fn();
const getNetworkStateAsync = vi.fn<() => Promise<{ isConnected?: boolean }>>();

vi.mock('expo-network', () => ({
  getNetworkStateAsync,
  addNetworkStateListener: (listener: Listener) => {
    networkListener = listener;
    return { remove };
  },
}));

const { isOnlineState, setupOnlineManager } = await import('./online');

beforeEach(() => {
  networkListener = null;
  vi.clearAllMocks();
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe('isOnlineState', () => {
  it('is offline only when the device reports no connection', () => {
    expect(isOnlineState({ isConnected: true })).toBe(true);
    expect(isOnlineState({ isConnected: false })).toBe(false);
    expect(isOnlineState({})).toBe(true);
  });
});

describe('setupOnlineManager', () => {
  it('reads the current state at startup and follows later changes', async () => {
    getNetworkStateAsync.mockResolvedValue({ isConnected: false });

    setupOnlineManager();
    // A subscriber makes onlineManager start its event listener.
    const unsubscribe = onlineManager.subscribe(() => {});
    await vi.waitFor(() => expect(onlineManager.isOnline()).toBe(false));

    networkListener?.({ isConnected: true });
    expect(onlineManager.isOnline()).toBe(true);

    unsubscribe();
  });
});
