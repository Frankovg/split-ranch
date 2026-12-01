import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query/client';

/**
 * Targeted invalidation after group mutations. Group screens below the current one stay
 * mounted on the stack, so their queries are active and every invalidated one is refetched at once: invalidate only what the
 * change can alter, not the whole `['group', id]` tree (members, categories, presets and
 * split rules do not change when an expense or a payment does).
 */

type InfiniteData = { pages: unknown[]; pageParams: unknown[] };

/** Keeps the first page of a paginated list (any other data is returned as is). */
function firstPageOnly(data: unknown): unknown {
  if (typeof data !== 'object' || data === null) return data;
  const { pages, pageParams } = data as Partial<InfiniteData>;
  if (!Array.isArray(pages) || !Array.isArray(pageParams) || pages.length <= 1) return data;
  return { pages: pages.slice(0, 1), pageParams: pageParams.slice(0, 1) };
}

/**
 * An expense was created, edited or deleted: balance, lists, totals and details change.
 * Lists are cut back to their first page before the refetch: an infinite query refetches
 * every loaded page one after another, so a list scrolled 4 pages down would cost 4
 * sequential requests. The rest loads again as the user scrolls.
 */
export function invalidateExpenseChange(qc: QueryClient, groupId: string) {
  qc.setQueriesData({ queryKey: queryKeys.expenseLists(groupId) }, firstPageOnly);
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.balance(groupId) }),
    qc.invalidateQueries({ queryKey: queryKeys.expenseLists(groupId) }),
    qc.invalidateQueries({ queryKey: queryKeys.summaries(groupId) }),
    qc.invalidateQueries({ queryKey: queryKeys.expenseDetails(groupId) }),
  ]);
}

/** A payment was recorded, confirmed, disputed or cancelled: only balance and payments change. */
export function invalidatePaymentChange(qc: QueryClient, groupId: string) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.balance(groupId) }),
    qc.invalidateQueries({ queryKey: queryKeys.payments(groupId) }),
  ]);
}
