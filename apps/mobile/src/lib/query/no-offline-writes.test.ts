import { dehydrate, onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The query client module imports ApiError from the API client, which pulls in Supabase.
vi.mock('@/lib/api', () => ({ ApiError: class ApiError extends Error {} }));

const { PERSIST_DEHYDRATE_OPTIONS, queryClient } = await import('./client');

/**
 * The app is read-only offline (docs/05 "Offline"): no write may wait for the network and
 * go out later, neither in memory nor from the persisted cache.
 */
afterEach(() => {
  onlineManager.setOnline(true);
  queryClient.clear();
});

describe('no deferred writes', () => {
  it('runs a mutation at once while offline instead of pausing it', async () => {
    onlineManager.setOnline(false);
    const mutationFn = vi.fn(async () => {
      throw new Error('offline');
    });
    const mutation = queryClient.getMutationCache().build(queryClient, { mutationFn });

    await expect(mutation.execute(undefined)).rejects.toThrow('offline');

    expect(mutationFn).toHaveBeenCalledTimes(1);
    expect(mutation.state.isPaused).toBe(false);
    expect(mutation.state.status).toBe('error');
  });

  it('never saves a mutation to disk, even a paused one', () => {
    // A client that pauses mutations offline (TanStack's default), to prove the persister
    // options drop them anyway.
    onlineManager.setOnline(false);
    const pausing = new QueryClient();
    void pausing
      .getMutationCache()
      .build(pausing, { mutationFn: async () => 'sent later' })
      .execute(undefined)
      .catch(() => {});
    expect(pausing.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);

    expect(dehydrate(pausing).mutations).toHaveLength(1); // TanStack's default would keep it
    expect(dehydrate(pausing, PERSIST_DEHYDRATE_OPTIONS).mutations).toHaveLength(0);
    pausing.clear();
  });
});
