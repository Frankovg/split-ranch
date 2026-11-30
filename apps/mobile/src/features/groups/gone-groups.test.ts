import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The query client module imports ApiError from the API client, which pulls in Supabase.
vi.mock('@/lib/api', () => ({ ApiError: class ApiError extends Error {} }));

const { queryKeys } = await import('@/lib/query/client');
const { pruneGoneGroups, watchGoneGroups } = await import('./gone-groups');

const KEPT = 'group-kept';
const GONE = 'group-gone';

let qc: QueryClient;
let unwatch: (() => void) | undefined;

beforeEach(() => {
  qc = new QueryClient();
  qc.setQueryData(queryKeys.group(KEPT), {});
  qc.setQueryData(queryKeys.balance(KEPT), {});
  qc.setQueryData(queryKeys.group(GONE), {});
  qc.setQueryData(queryKeys.balance(GONE), {});
  qc.setQueryData(queryKeys.expense(GONE, 'expense-1'), {});
});

afterEach(() => {
  unwatch?.();
  unwatch = undefined;
  qc.clear();
});

const cachedGroupIds = () =>
  [...new Set(qc.getQueryCache().findAll({ queryKey: ['group'] }).map((q) => q.queryKey[1]))].sort();

/** A mounted screen using the query (never fetches: the data is already cached). */
function observe(queryKey: readonly unknown[]) {
  const observer = new QueryObserver(qc, { queryKey, queryFn: () => ({}), staleTime: Infinity });
  return observer.subscribe(() => {});
}

describe('pruneGoneGroups', () => {
  it('removes every cached query of groups missing from the group list', () => {
    qc.setQueryData(queryKeys.groups(), [{ id: KEPT }]);
    pruneGoneGroups(qc);
    expect(cachedGroupIds()).toEqual([KEPT]);
  });

  it('does nothing until the group list is known', () => {
    pruneGoneGroups(qc);
    expect(cachedGroupIds()).toEqual([GONE, KEPT].sort());
  });

  it('keeps queries a screen still observes', () => {
    qc.setQueryData(queryKeys.groups(), [{ id: KEPT }]);
    const stop = observe(queryKeys.group(GONE));
    pruneGoneGroups(qc);
    expect(qc.getQueryData(queryKeys.group(GONE))).toBeDefined();
    expect(qc.getQueryData(queryKeys.balance(GONE))).toBeUndefined();
    stop();
  });
});

describe('watchGoneGroups', () => {
  it('prunes when the group list is fetched without the group', async () => {
    unwatch = watchGoneGroups(qc);
    await qc.fetchQuery({ queryKey: queryKeys.groups(), queryFn: () => [{ id: KEPT }] });
    await vi.waitFor(() => expect(cachedGroupIds()).toEqual([KEPT]));
  });

  it('prunes once the last screen of a gone group stops observing it', async () => {
    unwatch = watchGoneGroups(qc);
    const stop = observe(queryKeys.group(GONE));
    await qc.fetchQuery({ queryKey: queryKeys.groups(), queryFn: () => [{ id: KEPT }] });
    await vi.waitFor(() => expect(qc.getQueryData(queryKeys.balance(GONE))).toBeUndefined());
    expect(qc.getQueryData(queryKeys.group(GONE))).toBeDefined();

    stop();
    await vi.waitFor(() => expect(cachedGroupIds()).toEqual([KEPT]));
  });
});
