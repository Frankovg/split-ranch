import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The persisted stores rehydrated from old versions, end to end through zustand `persist`
 * (version check -> migrate -> merge), as the app does on start. MMKV is replaced by an
 * in-memory backend.
 */
const memory = new Map<string, string>();

vi.mock('@/lib/storage', async () => {
  const { createJSONStorage } = await import('zustand/middleware');
  const backend = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  };
  return {
    zustandStorage: backend,
    createDebouncedMMKVStorage: () => createJSONStorage(() => backend),
  };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-id' }));

const { usePreferencesStore } = await import('./preferences');
const { useQuickSplitsStore } = await import('./quick-splits');

const persisted = (state: unknown, version: number) => JSON.stringify({ state, version });

beforeEach(() => {
  memory.clear();
});

describe('preferences persist', () => {
  it('v2 -> v3 drops the persisted active group and keeps the preferences', async () => {
    memory.set(
      'preferences',
      persisted({ theme: 'dark', language: 'en', activeGroupId: 'g-1' }, 2),
    );
    await usePreferencesStore.persist.rehydrate();
    const state = usePreferencesStore.getState();
    expect(state).toMatchObject({ theme: 'dark', language: 'en' });
    expect(state).not.toHaveProperty('activeGroupId');
  });

  it('keeps a current-version state as is', async () => {
    memory.set('preferences', persisted({ theme: 'light', language: 'es' }, 3));
    await usePreferencesStore.persist.rehydrate();
    expect(usePreferencesStore.getState()).toMatchObject({ theme: 'light', language: 'es' });
  });
});

/** A Quick split event as version 1 stored it: payment handles, no me/paid, single payer. */
const v1Event = {
  id: 'e-1',
  title: 'Cena',
  mode: 'total',
  participants: [
    { id: 'ana', name: 'Ana', paypalMe: 'ana', revolut: '@ana' },
    { id: 'bea', name: 'Bea' },
  ],
  total: { amountCents: 3000, payerId: 'ana', excludedIds: [], weights: {} },
  expenses: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('quick-splits persist', () => {
  it('v1 -> v4 runs every migration on every event', async () => {
    memory.set('quick-splits', persisted({ events: { 'e-1': v1Event } }, 1));
    await useQuickSplitsStore.persist.rehydrate();
    const event = useQuickSplitsStore.getState().events['e-1'];
    expect(event?.participants).toEqual([
      { id: 'ana', name: 'Ana' },
      { id: 'bea', name: 'Bea' },
    ]);
    expect(event).toMatchObject({ paidIds: [], title: 'Cena' });
    expect(event).not.toHaveProperty('meId');
    expect(event?.total).toEqual({ paidCents: { ana: 3000 } });
  });

  it('v3 -> v4 keeps several payers as what each one paid and drops "this is me"', async () => {
    const v3Event = {
      ...v1Event,
      participants: [
        { id: 'ana', name: 'Ana' },
        { id: 'bea', name: 'Bea' },
      ],
      meId: 'ana',
      paidIds: ['bea'],
      total: { ...v1Event.total, payerId: null, payerAmounts: { ana: 1000, bea: 2000 } },
    };
    memory.set('quick-splits', persisted({ events: { 'e-1': v3Event } }, 3));
    await useQuickSplitsStore.persist.rehydrate();
    const event = useQuickSplitsStore.getState().events['e-1'];
    expect(event).toMatchObject({ paidIds: ['bea'] });
    expect(event).not.toHaveProperty('meId');
    expect(event?.total).toEqual({ paidCents: { ana: 1000, bea: 2000 } });
  });

  it('an old store with no events rehydrates empty', async () => {
    memory.set('quick-splits', persisted({}, 1));
    await useQuickSplitsStore.persist.rehydrate();
    expect(useQuickSplitsStore.getState().events).toEqual({});
  });
});
