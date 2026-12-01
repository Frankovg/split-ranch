import { dehydrate, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

// The query client module imports ApiError from the API client, which pulls in Supabase.
vi.mock('@/lib/api', () => ({ ApiError: class ApiError extends Error {} }));

const { PERSIST_DEHYDRATE_OPTIONS, queryKeys } = await import('./client');

const GROUP = '00000000-0000-0000-0000-000000000001';

function persistedKeys(qc: QueryClient): unknown[] {
  return dehydrate(qc, PERSIST_DEHYDRATE_OPTIONS).queries.map((q) => q.queryKey);
}

/** What reaches the disk copy of the cache (docs/05 "Offline"): small, and still readable offline. */
describe('persisted query cache', () => {
  it('keeps what screens show offline and drops expense searches', () => {
    const qc = new QueryClient();
    const home = queryKeys.expenses(GROUP, { infinite: true });
    const search = queryKeys.expenses(GROUP, { q: 'pizza', infinite: true });
    qc.setQueryData(queryKeys.groups(), []);
    qc.setQueryData(queryKeys.balance(GROUP), { balances: [] });
    qc.setQueryData(queryKeys.summary(GROUP, { from: '2026-11-01', to: '2026-11-30' }), {
      total_cents: 0,
    });
    qc.setQueryData(home, { pages: [], pageParams: [] });
    qc.setQueryData(search, { pages: [], pageParams: [] });

    const keys = persistedKeys(qc);

    expect(keys).toContainEqual(queryKeys.groups());
    expect(keys).toContainEqual(queryKeys.balance(GROUP));
    expect(keys).toContainEqual(home);
    expect(keys).toHaveLength(4);
    expect(keys).not.toContainEqual(search);
  });

  it('saves only the first page of a paginated list', () => {
    const qc = new QueryClient();
    const home = queryKeys.expenses(GROUP, { infinite: true });
    qc.setQueryData(home, {
      pages: [
        { items: [1], next_cursor: 'a' },
        { items: [2], next_cursor: 'b' },
      ],
      pageParams: [null, 'a'],
    });

    const [saved] = dehydrate(qc, PERSIST_DEHYDRATE_OPTIONS).queries;

    expect(saved?.state.data).toEqual({
      pages: [{ items: [1], next_cursor: 'a' }],
      pageParams: [null],
    });
    // The live cache keeps every page.
    expect(qc.getQueryData<{ pages: unknown[] }>(home)?.pages).toHaveLength(2);
  });
});
