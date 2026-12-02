import type { ExpenseRevision, ExpenseSnapshot } from './types';

/** One visible difference between two versions of an expense. */
export type RevisionChange =
  | { field: 'amount'; from: number; to: number }
  | { field: 'description'; from: string; to: string }
  | { field: 'notes' }
  | { field: 'category'; from: string | null; to: string | null }
  | { field: 'payer'; from: string; to: string }
  | { field: 'date'; from: string; to: string }
  | { field: 'split' };

/** Members of a split with their inputs, in a stable order (used to compare two splits). */
function splitKey(snapshot: ExpenseSnapshot, withAmounts: boolean): string {
  const shares = [...snapshot.shares]
    .sort((a, b) => a.member_id.localeCompare(b.member_id))
    .map((s) => [s.member_id, s.weight, s.basis_points, withAmounts ? s.amount_cents : null]);
  return JSON.stringify([snapshot.split_type, shares]);
}

/**
 * What changed from `before` to `after`, in the order of the expense form. A new amount
 * re-allocates every share, so then the split only counts as changed when its type, its
 * members or their weights/percentages changed; otherwise any share amount counts.
 */
export function revisionChanges(before: ExpenseSnapshot, after: ExpenseSnapshot): RevisionChange[] {
  const changes: RevisionChange[] = [];
  const amountChanged = before.amount_cents !== after.amount_cents;
  if (amountChanged) changes.push({ field: 'amount', from: before.amount_cents, to: after.amount_cents });
  if (before.description !== after.description)
    changes.push({ field: 'description', from: before.description, to: after.description });
  if ((before.category_id ?? null) !== (after.category_id ?? null))
    changes.push({ field: 'category', from: before.category_id ?? null, to: after.category_id ?? null });
  if (before.payer_member_id !== after.payer_member_id)
    changes.push({ field: 'payer', from: before.payer_member_id, to: after.payer_member_id });
  if (before.expense_date !== after.expense_date)
    changes.push({ field: 'date', from: before.expense_date, to: after.expense_date });
  if (splitKey(before, !amountChanged) !== splitKey(after, !amountChanged)) changes.push({ field: 'split' });
  if ((before.notes ?? null) !== (after.notes ?? null)) changes.push({ field: 'notes' });
  return changes;
}

/** A revision ready to show: newest first, with its changes (empty for create/delete). */
export interface HistoryEntry {
  revision: ExpenseRevision;
  changes: RevisionChange[];
}

/** Revisions newest first; updates that changed nothing visible are left out. */
export function historyEntries(revisions: readonly ExpenseRevision[]): HistoryEntry[] {
  return [...revisions]
    .sort((a, b) => b.version - a.version)
    .map((revision) => ({
      revision,
      changes:
        revision.action === 'update' && revision.before && revision.after
          ? revisionChanges(revision.before, revision.after)
          : [],
    }))
    .filter((entry) => entry.revision.action !== 'update' || entry.changes.length > 0);
}
