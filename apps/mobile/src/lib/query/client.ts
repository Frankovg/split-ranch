import { defaultShouldDehydrateQuery, type Query, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';

/** A persisted cache older than this is discarded on restore (docs/05 "State and data"). */
export const CACHE_MAX_AGE = 24 * 60 * 60 * 1000;

/** Bump when response shapes or query keys change, to discard every persisted cache. */
export const CACHE_BUSTER = '2';

/**
 * Shared QueryClient, persisted to MMKV by PersistQueryClientProvider (app/_layout.tsx).
 * `gcTime` must be >= `CACHE_MAX_AGE`, or restored queries are garbage-collected early.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: CACHE_MAX_AGE,
      staleTime: 30_000,
      retry: (failureCount, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2,
    },
    mutations: {
      // Run even when `onlineManager` reports offline, so a save fails at once (authFetch
      // refuses writes offline: OfflineError -> "you need a connection") instead of waiting
      // silently for the network. The app is read-only offline; nothing is queued.
      networkMode: 'always',
    },
  },
});

/** A text search of a group's expenses: `['group', id, 'expenses', { q, ... }]` with a `q`. */
function isExpenseSearch(queryKey: readonly unknown[]): boolean {
  const filters = queryKey[3];
  return (
    queryKey[0] === 'group' &&
    queryKey[2] === 'expenses' &&
    typeof filters === 'object' &&
    filters !== null &&
    'q' in filters &&
    Boolean(filters.q)
  );
}

function isInfiniteData(data: unknown): data is { pages: unknown[]; pageParams: unknown[] } {
  return (
    typeof data === 'object' &&
    data !== null &&
    Array.isArray((data as { pages?: unknown }).pages) &&
    Array.isArray((data as { pageParams?: unknown }).pageParams)
  );
}

/**
 * What the persister saves to disk. The whole cache is serialized on every change (throttled)
 * and parsed back while the splash is up, so it is kept small:
 * - Successful queries only (TanStack's default), minus expense searches: every debounced
 *   search term is its own query, and results are transient (the list itself is kept).
 * - Paginated lists keep their first page; further pages load again when scrolled online.
 * - Mutations are never saved, so none can be resumed after a restart or on reconnect
 *   (TanStack v5 saves paused mutations by default). The app is read-only offline
 *   (docs/05 "Offline"): every write happens online, now or never.
 */
export const PERSIST_DEHYDRATE_OPTIONS = {
  shouldDehydrateQuery: (query: Query) =>
    defaultShouldDehydrateQuery(query) && !isExpenseSearch(query.queryKey),
  serializeData: (data: unknown) =>
    isInfiniteData(data)
      ? { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) }
      : data,
  shouldDehydrateMutation: () => false,
} as const;

/** Query key factory (docs/05). Everything of a group lives under ['group', id]. */
export const queryKeys = {
  /** Public server config (`GET /v1/config`): feature flags. */
  config: () => ['config'] as const,
  me: () => ['me'] as const,
  groups: () => ['groups'] as const,
  group: (groupId: string) => ['group', groupId] as const,
  categories: (groupId: string) => ['group', groupId, 'categories'] as const,
  categoryPresets: (groupId: string) => ['group', groupId, 'category-presets'] as const,
  splitRules: (groupId: string) => ['group', groupId, 'split-rules'] as const,
  balance: (groupId: string) => ['group', groupId, 'balance'] as const,
  /** Prefix of every payment list of the group (open ones, history). */
  payments: (groupId: string) => ['group', groupId, 'payments'] as const,
  openPayments: (groupId: string) => ['group', groupId, 'payments', 'open'] as const,
  paymentHistory: (groupId: string) => ['group', groupId, 'payments', 'history'] as const,
  /** Prefix of every summary of the group, whatever its filters. */
  summaries: (groupId: string) => ['group', groupId, 'summary'] as const,
  summary: (groupId: string, filters: Record<string, unknown> = {}) =>
    ['group', groupId, 'summary', filters] as const,
  /** Prefix of every expense list of the group (home, search), whatever its filters. */
  expenseLists: (groupId: string) => ['group', groupId, 'expenses'] as const,
  expenses: (groupId: string, filters: Record<string, unknown> = {}) =>
    ['group', groupId, 'expenses', filters] as const,
  /** Prefix of every single-expense query of the group. */
  expenseDetails: (groupId: string) => ['group', groupId, 'expense'] as const,
  expense: (groupId: string, expenseId: string) => ['group', groupId, 'expense', expenseId] as const,
  /** Under `expenseDetails`, so every expense change refreshes it too. */
  expenseRevisions: (groupId: string, expenseId: string) =>
    ['group', groupId, 'expense', expenseId, 'revisions'] as const,
};
