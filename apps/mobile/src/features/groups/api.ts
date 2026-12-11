import {
  keepPreviousData,
  type QueryKey,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api, unwrap } from '@/lib/api';
import { queryKeys } from '@/lib/query/client';
import { invalidateExpenseChange, invalidatePaymentChange } from './invalidation';
import type {
  AppConfig,
  CategoryCreateInput,
  CategoryUpdateInput,
  CategoryPresetCreateInput,
  ExpenseListFilters,
  Expense,
  ExpenseCreateInput,
  ExpenseUpdateInput,
  Group,
  Payment,
  PaymentCreateInput,
  PaymentStatus,
  SplitRule,
  SummaryFilters,
} from './types';

/** Optimistic-concurrency header: the API rejects the change if the row changed meanwhile. */
const ifMatch = (version: number) => ({ 'if-match': `"${version}"` });

const fetchMe = () => unwrap(api.GET('/v1/me'));

export function useMe() {
  return useQuery({ queryKey: queryKeys.me(), queryFn: fetchMe });
}

/**
 * Feature flags from the server (`GET /v1/config`). They change only with a deploy, so the
 * cached value is kept for an hour; while unknown, features default to off.
 */
export function useAppConfig() {
  return useQuery({
    queryKey: queryKeys.config(),
    queryFn: (): Promise<AppConfig> => unwrap(api.GET('/v1/config')),
    staleTime: 60 * 60 * 1000,
  });
}

export function useGroups() {
  return useQuery({ queryKey: queryKeys.groups(), queryFn: () => unwrap(api.GET('/v1/groups')) });
}

/**
 * A query of one group's data, idle until the group id is known (route params can be
 * missing for a moment). `enabled` rather than `skipToken`, so `refetch()` keeps working.
 */
function useGroupQuery<T>(
  groupId: string | undefined,
  queryKey: (groupId: string) => QueryKey,
  fetch: (groupId: string) => Promise<T>,
) {
  return useQuery({
    queryKey: queryKey(groupId ?? ''),
    queryFn: () => fetch(groupId ?? ''),
    enabled: !!groupId,
  });
}

export function useGroup(groupId: string | undefined) {
  return useGroupQuery(groupId, queryKeys.group, (id) =>
    unwrap(api.GET('/v1/groups/{group_id}', { params: { path: { group_id: id } } })),
  );
}

/**
 * Every category of the group, archived ones included so old expenses still show theirs;
 * pickers offer only `selectableCategories`.
 */
export function useCategories(groupId: string | undefined) {
  return useGroupQuery(groupId, queryKeys.categories, (id) =>
    unwrap(
      api.GET('/v1/groups/{group_id}/categories', {
        params: { path: { group_id: id }, query: { include_archived: true } },
      }),
    ),
  );
}

/** The group's category presets (keyword → category), empty until members add some. */
export function useCategoryPresets(groupId: string | undefined) {
  return useGroupQuery(groupId, queryKeys.categoryPresets, (id) =>
    unwrap(
      api.GET('/v1/groups/{group_id}/category-presets', { params: { path: { group_id: id } } }),
    ),
  );
}

/** The group's default split rule and its category rules. */
export function useSplitRules(groupId: string | undefined) {
  return useGroupQuery(groupId, queryKeys.splitRules, (id) =>
    unwrap(api.GET('/v1/groups/{group_id}/split-rules', { params: { path: { group_id: id } } })),
  );
}

export function useBalance(groupId: string | undefined) {
  return useGroupQuery(groupId, queryKeys.balance, (id) =>
    unwrap(api.GET('/v1/groups/{group_id}/balance', { params: { path: { group_id: id } } })),
  );
}

const EXPENSES_PAGE_SIZE = 50;

/**
 * Expenses matching the filters (date range, text), newest first, page by page (cursor
 * pagination). Its own key: infinite data ({ pages, pageParams }) cannot share a cache
 * entry with a plain useQuery.
 */
export function useExpensesInfinite(groupId: string | undefined, filters: ExpenseListFilters) {
  return useInfiniteQuery({
    queryKey: queryKeys.expenses(groupId ?? '', { ...filters, infinite: true }),
    queryFn: ({ pageParam }) =>
      // Unset range ends and the first page's null cursor are left out of the query string.
      unwrap(
        api.GET('/v1/groups/{group_id}/expenses', {
          params: {
            path: { group_id: groupId ?? '' },
            query: {
              from: filters.from,
              to: filters.to,
              q: filters.q,
              limit: EXPENSES_PAGE_SIZE,
              cursor: pageParam,
            },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled: !!groupId,
  });
}

/**
 * Total spent and totals per category / payer for the filters (insights). With
 * `keepPrevious`, a change of filters keeps showing the last result (`isPlaceholderData`)
 * until the new one arrives, instead of going back to the loading state.
 */
export function useSummary(
  groupId: string | undefined,
  filters: SummaryFilters,
  { keepPrevious = false }: { keepPrevious?: boolean } = {},
) {
  return useQuery({
    queryKey: queryKeys.summary(groupId ?? '', { ...filters }),
    queryFn: () =>
      unwrap(
        api.GET('/v1/groups/{group_id}/summary', {
          params: {
            path: { group_id: groupId ?? '' },
            query: {
              from: filters.from,
              to: filters.to,
              category_id: filters.category_id,
              payer_member_id: filters.payer_member_id,
              mine: filters.mine,
            },
          },
        }),
      ),
    enabled: !!groupId,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
}

/** One expense; shared by `useExpense` and `queryClient.fetchQuery` (e.g. QA-1 recovery). */
export function expenseQuery(groupId: string, expenseId: string) {
  return queryOptions({
    queryKey: queryKeys.expense(groupId, expenseId),
    queryFn: () =>
      unwrap(
        api.GET('/v1/groups/{group_id}/expenses/{expense_id}', {
          params: { path: { group_id: groupId, expense_id: expenseId } },
        }),
      ),
  });
}

export function useExpense(groupId: string | undefined, expenseId: string | undefined) {
  return useQuery({
    ...expenseQuery(groupId ?? '', expenseId ?? ''),
    enabled: !!groupId && !!expenseId,
  });
}

/** Every recorded change of an expense, oldest first; idle until `enabled` (lazy card). */
export function useExpenseRevisions(groupId: string, expenseId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.expenseRevisions(groupId, expenseId),
    queryFn: () =>
      unwrap(
        api.GET('/v1/groups/{group_id}/expenses/{expense_id}/revisions', {
          params: { path: { group_id: groupId, expense_id: expenseId } },
        }),
      ),
    enabled,
  });
}

/** Payments still waiting for the receiver: sent, or disputed and not yet resolved. */
export const OPEN_PAYMENT_STATUSES = [
  'sent',
  'disputed',
] as const satisfies readonly PaymentStatus[];
/** The history below the open payments; cancelled ones are not shown. */
const PAST_PAYMENT_STATUSES = ['confirmed'] as const satisfies readonly PaymentStatus[];
const OPEN_PAYMENTS_PAGE_SIZE = 200; // the API's maximum
const PAYMENTS_PAGE_SIZE = 50;

/**
 * Every open payment of the group, newest first. All pages are fetched, never just the
 * latest ones: an open payment hidden behind newer ones could not be confirmed, yet it
 * still counts as pending in the balance. They are few (each one is settled or cancelled).
 */
async function fetchOpenPayments(groupId: string): Promise<Payment[]> {
  const items: Payment[] = [];
  let cursor: string | undefined;
  do {
    const page = await unwrap(
      api.GET('/v1/groups/{group_id}/payments', {
        params: {
          path: { group_id: groupId },
          query: { status: [...OPEN_PAYMENT_STATUSES], limit: OPEN_PAYMENTS_PAGE_SIZE, cursor },
        },
      }),
    );
    items.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined);
  return items;
}

export function useOpenPayments(groupId: string | undefined) {
  return useGroupQuery(groupId, queryKeys.openPayments, fetchOpenPayments);
}

/** Confirmed payments, newest first, page by page (cursor pagination) as the list scrolls. */
export function usePaymentHistory(groupId: string | undefined) {
  return useInfiniteQuery({
    queryKey: queryKeys.paymentHistory(groupId ?? ''),
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/v1/groups/{group_id}/payments', {
          params: {
            path: { group_id: groupId ?? '' },
            query: {
              status: [...PAST_PAYMENT_STATUSES],
              limit: PAYMENTS_PAGE_SIZE,
              cursor: pageParam,
            },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled: !!groupId,
  });
}

function useInvalidateExpenseChange(groupId: string) {
  const qc = useQueryClient();
  return () => invalidateExpenseChange(qc, groupId);
}

function useInvalidatePaymentChange(groupId: string) {
  const qc = useQueryClient();
  return () => invalidatePaymentChange(qc, groupId);
}

/** Membership changes also change `/me` and the group list. */
function useInvalidateMembership() {
  const qc = useQueryClient();
  return async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.me() }),
      qc.invalidateQueries({ queryKey: queryKeys.groups() }),
    ]);
  };
}

export function useCreateGroup() {
  const invalidate = useInvalidateMembership();
  return useMutation({
    mutationFn: (name: string) => unwrap(api.POST('/v1/groups', { body: { name } })),
    onSuccess: invalidate,
  });
}

export function useAcceptInvitation() {
  const invalidate = useInvalidateMembership();
  return useMutation({
    // Path params are URL-encoded by the client.
    mutationFn: (code: string) =>
      unwrap(api.POST('/v1/invitations/{code}/accept', { params: { path: { code } } })),
    onSuccess: invalidate,
  });
}

export function useCreateInvitation(groupId: string) {
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/groups/{group_id}/invitations', { params: { path: { group_id: groupId } } }),
      ),
  });
}

export function useRenameGroup(groupId: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidateMembership();
  return useMutation({
    mutationFn: (name: string) =>
      unwrap(
        api.PATCH('/v1/groups/{group_id}', {
          params: { path: { group_id: groupId } },
          body: { name },
        }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.group(groupId) });
      await invalidate();
    },
  });
}

/** The group options set by switches: one changes per request. */
export type GroupOptions = { require_payment_confirmation?: boolean; locked?: boolean };

/** Group options (any member): payments need the receiver's confirmation, group locked. */
export function useUpdateGroupOptions(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (options: GroupOptions) =>
      unwrap(
        api.PATCH('/v1/groups/{group_id}', {
          params: { path: { group_id: groupId } },
          body: options,
        }),
      ),
    // The response is the updated group: shown at once, no refetch needed. The groups list
    // holds the same group (its card shows the lock), so it gets the new copy too.
    onSuccess: (group) => {
      qc.setQueryData(queryKeys.group(groupId), group);
      qc.setQueryData<Group[]>(queryKeys.groups(), (list) =>
        list?.map((g) => (g.id === group.id ? group : g)),
      );
    },
  });
}

/**
 * Google Sheets (docs/06): the response is the new status, shown on the group at once.
 * Coming back from Google's consent screen refetches the stale group (app focus); that
 * fetch is cancelled first so its older answer cannot overwrite the new status.
 */
function useSetSheets(groupId: string) {
  const qc = useQueryClient();
  return async (sheets: Group['sheets']) => {
    const queryKey = queryKeys.group(groupId);
    await qc.cancelQueries({ queryKey, exact: true });
    qc.setQueryData<Group>(queryKey, (group) => (group ? { ...group, sheets } : group));
  };
}

/** Creates the group's spreadsheet with a one-time Google token (`drive.file`) and fills it. */
export function useConnectSheets(groupId: string) {
  const setSheets = useSetSheets(groupId);
  return useMutation({
    mutationFn: (accessToken: string) =>
      unwrap(
        api.POST('/v1/groups/{group_id}/sheets', {
          params: { path: { group_id: groupId } },
          body: { access_token: accessToken },
        }),
      ),
    onSuccess: setSheets,
  });
}

/** "Update Google Sheets": a Google failure comes back as the status's `error`, not as an error. */
export function useSyncSheets(groupId: string) {
  const setSheets = useSetSheets(groupId);
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/groups/{group_id}/sheets/sync', { params: { path: { group_id: groupId } } }),
      ),
    onSuccess: setSheets,
  });
}

/** Forgets the spreadsheet (the file stays in its owner's Drive): its owner or the admin. */
export function useDisconnectSheets(groupId: string) {
  const setSheets = useSetSheets(groupId);
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/v1/groups/{group_id}/sheets', { params: { path: { group_id: groupId } } }),
      ),
    onSuccess: () => setSheets(null),
  });
}

export function useLeaveGroup(groupId: string) {
  const invalidate = useInvalidateMembership();
  return useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/groups/{group_id}/members/me/leave', {
          params: { path: { group_id: groupId } },
        }),
      ),
    onSuccess: invalidate,
  });
}

export function useRemoveMember(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) =>
      unwrap(
        api.DELETE('/v1/groups/{group_id}/members/{member_id}', {
          params: { path: { group_id: groupId, member_id: memberId } },
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.group(groupId) }),
  });
}

export function useDeleteGroup(groupId: string) {
  const invalidate = useInvalidateMembership();
  return useMutation({
    mutationFn: (confirmName: string) =>
      unwrap(
        api.DELETE('/v1/groups/{group_id}', {
          params: { path: { group_id: groupId } },
          body: { confirm_name: confirmName },
        }),
      ),
    onSuccess: invalidate,
  });
}

export function useCreateCategory(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CategoryCreateInput) =>
      unwrap(
        api.POST('/v1/groups/{group_id}/categories', {
          params: { path: { group_id: groupId } },
          body: input,
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.categories(groupId) }),
  });
}

/**
 * Rename a category or change its icon or cost type; expenses keep it, so only the list
 * refetches. The mutation stays pending until that refetch ends, so screens can show the
 * value being saved without flicking back to the old one.
 */
export function useUpdateCategory(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ categoryId, input }: { categoryId: string; input: CategoryUpdateInput }) =>
      unwrap(
        api.PATCH('/v1/groups/{group_id}/categories/{category_id}', {
          params: { path: { group_id: groupId, category_id: categoryId } },
          body: input,
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.categories(groupId) }),
  });
}

/**
 * "Delete" a category: the API archives it, so old expenses still show it but pickers no
 * longer offer it. Its presets are deleted with it.
 */
export function useArchiveCategory(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (categoryId: string) =>
      unwrap(
        api.DELETE('/v1/groups/{group_id}/categories/{category_id}', {
          params: { path: { group_id: groupId, category_id: categoryId } },
        }),
      ),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.categories(groupId) }),
        qc.invalidateQueries({ queryKey: queryKeys.categoryPresets(groupId) }),
      ]),
  });
}

export function useCreateCategoryPreset(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CategoryPresetCreateInput) =>
      unwrap(
        api.POST('/v1/groups/{group_id}/category-presets', {
          params: { path: { group_id: groupId } },
          body: input,
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.categoryPresets(groupId) }),
  });
}

export function useDeleteCategoryPreset(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (presetId: string) =>
      unwrap(
        api.DELETE('/v1/groups/{group_id}/category-presets/{preset_id}', {
          params: { path: { group_id: groupId, preset_id: presetId } },
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.categoryPresets(groupId) }),
  });
}

/** Replace the group's default rule; it applies only to expenses created afterwards. */
export function useSetDefaultRule(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rule: SplitRule) =>
      unwrap(
        api.PUT('/v1/groups/{group_id}/split-rules/default', {
          params: { path: { group_id: groupId } },
          body: rule,
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.splitRules(groupId) }),
  });
}

export function useCreateExpense(groupId: string) {
  const invalidate = useInvalidateExpenseChange(groupId);
  return useMutation({
    // The client-generated `input.id` makes the POST idempotent: a retry returns the
    // stored expense instead of creating a duplicate.
    mutationFn: (input: ExpenseCreateInput) =>
      unwrap(
        api.POST('/v1/groups/{group_id}/expenses', {
          params: { path: { group_id: groupId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

export function useUpdateExpense(groupId: string) {
  const invalidate = useInvalidateExpenseChange(groupId);
  return useMutation({
    mutationFn: ({ expense, changes }: { expense: Expense; changes: ExpenseUpdateInput }) =>
      unwrap(
        api.PATCH('/v1/groups/{group_id}/expenses/{expense_id}', {
          params: {
            path: { group_id: groupId, expense_id: expense.id },
            header: ifMatch(expense.version),
          },
          body: changes,
        }),
      ),
    onSettled: invalidate,
  });
}

export function useDeleteExpense(groupId: string) {
  const invalidate = useInvalidateExpenseChange(groupId);
  return useMutation({
    mutationFn: (expense: Expense) =>
      unwrap(
        api.DELETE('/v1/groups/{group_id}/expenses/{expense_id}', {
          params: {
            path: { group_id: groupId, expense_id: expense.id },
            header: ifMatch(expense.version),
          },
        }),
      ),
    onSettled: invalidate,
  });
}

export function useRecordPayment(groupId: string) {
  const invalidate = useInvalidatePaymentChange(groupId);
  return useMutation({
    // Client-generated id: a retry returns the stored payment (no double payment).
    mutationFn: (input: PaymentCreateInput) =>
      unwrap(
        api.POST('/v1/groups/{group_id}/payments', {
          params: { path: { group_id: groupId } },
          body: input,
        }),
      ),
    onSettled: invalidate,
  });
}

export type PaymentAction = 'confirm' | 'dispute' | 'cancel';

function postPaymentAction(
  groupId: string,
  payment: Payment,
  action: PaymentAction,
  note?: string,
) {
  const params = {
    path: { group_id: groupId, payment_id: payment.id },
    header: ifMatch(payment.version),
  };
  switch (action) {
    case 'confirm':
      return api.POST('/v1/groups/{group_id}/payments/{payment_id}/confirm', {
        params,
        body: { note },
      });
    case 'cancel':
      return api.POST('/v1/groups/{group_id}/payments/{payment_id}/cancel', {
        params,
        body: { note },
      });
    case 'dispute':
      // A dispute needs a note; an empty one is rejected by the API like a missing one.
      return api.POST('/v1/groups/{group_id}/payments/{payment_id}/dispute', {
        params,
        body: { note: note ?? '' },
      });
  }
}

export function usePaymentAction(groupId: string) {
  const invalidate = useInvalidatePaymentChange(groupId);
  return useMutation({
    mutationFn: ({
      payment,
      action,
      note,
    }: {
      payment: Payment;
      action: PaymentAction;
      note?: string;
    }) => unwrap(postPaymentAction(groupId, payment, action, note)),
    onSettled: invalidate,
  });
}
