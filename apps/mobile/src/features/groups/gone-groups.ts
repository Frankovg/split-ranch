import { hashKey, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query/client';

/**
 * Drops the cached data of groups the user is no longer in (left, removed or deleted), so it
 * does not stay in the persisted cache until it expires. Only queries no screen is using are
 * removed: dropping one still observed (e.g. while the group screens are being dismissed
 * after "Leave") would make it refetch and hit the API's 404.
 */
export function pruneGoneGroups(qc: QueryClient): void {
  const groups = qc.getQueryData<unknown>(queryKeys.groups());
  if (!Array.isArray(groups)) return;
  const current = new Set(groups.map((g: { id: string }) => g.id));
  const cache = qc.getQueryCache();
  for (const query of cache.findAll({ queryKey: ['group'] })) {
    const groupId = query.queryKey[1];
    if (typeof groupId === 'string' && !current.has(groupId) && query.getObserversCount() === 0) {
      cache.remove(query);
    }
  }
}

const GROUPS_HASH = hashKey(queryKeys.groups());

/**
 * Prunes whenever either side changes: the group list is fetched again (after leaving or
 * deleting, or on any refresh) or a group screen stops observing its data. Call once.
 */
export function watchGoneGroups(qc: QueryClient): () => void {
  return qc.getQueryCache().subscribe((event) => {
    const groupQueryReleased = event.type === 'observerRemoved' && event.query.queryKey[0] === 'group';
    const groupsFetched =
      event.type === 'updated' && event.action.type === 'success' && event.query.queryHash === GROUPS_HASH;
    if (groupQueryReleased || groupsFetched) pruneGoneGroups(qc);
  });
}
