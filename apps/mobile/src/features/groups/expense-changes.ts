/**
 * The PATCH body when editing an expense: only the fields that changed, so any other edit
 * keeps the stored participants and inputs. Always computed against the version the form
 * was opened with (the one sent in `If-Match`), never a newer copy refetched meanwhile.
 */
import { splitSignature, toSplitSpec, type SplitFormState } from './split-form';
import type { Expense, ExpenseUpdateInput } from './types';

export type EditedExpense = Pick<
  Expense,
  'amount_cents' | 'description' | 'category_id' | 'payer_member_id' | 'expense_date'
>;

export interface ExpenseFormValues {
  amountCents: number;
  /** As typed; compared and sent trimmed. */
  description: string;
  /** null = "Other" (no category). */
  categoryId: string | null;
  payerMemberId: string;
  expenseDate: string;
  split: SplitFormState;
  /** The split table as the form opened it. */
  startSplit: SplitFormState;
  /** The split table is shown (the group has more than one member to split with). */
  showSplit: boolean;
}

export function expenseChanges(original: EditedExpense, form: ExpenseFormValues): ExpenseUpdateInput {
  const changes: ExpenseUpdateInput = {};
  const description = form.description.trim();
  if (form.amountCents !== original.amount_cents) changes.amount_cents = form.amountCents;
  if (description !== original.description) changes.description = description;
  if (form.categoryId !== original.category_id) changes.category_id = form.categoryId;
  if (form.payerMemberId !== original.payer_member_id) changes.payer_member_id = form.payerMemberId;
  if (form.expenseDate !== original.expense_date) changes.expense_date = form.expenseDate;
  const splitChanged = splitSignature(form.split) !== splitSignature(form.startSplit);
  // An exact split must be sent again when the amount changes (the API rejects it otherwise).
  const resendExact =
    changes.amount_cents !== undefined && form.split.enabled && form.split.mode === 'amount';
  if (form.showSplit && (splitChanged || resendExact)) changes.split = toSplitSpec(form.split);
  return changes;
}
