import { describe, expect, it } from 'vitest';
import { expenseChanges, type EditedExpense, type ExpenseFormValues } from './expense-changes';
import { initialSplitState } from './split-form';

const original: EditedExpense = {
  amount_cents: 5000,
  description: 'Groceries',
  category_id: 'cat-food',
  payer_member_id: 'a',
  expense_date: '2026-11-20',
};

const startSplit = initialSplitState(5000, ['a', 'b']);

/** The form exactly as it opened for `original`. */
const untouched: ExpenseFormValues = {
  amountCents: 5000,
  description: 'Groceries',
  categoryId: 'cat-food',
  payerMemberId: 'a',
  expenseDate: '2026-11-20',
  split: startSplit,
  startSplit,
  showSplit: true,
};

describe('expenseChanges', () => {
  it('sends nothing when nothing changed', () => {
    expect(expenseChanges(original, untouched)).toEqual({});
  });

  it('sends only the changed fields', () => {
    expect(expenseChanges(original, { ...untouched, amountCents: 6000 })).toEqual({ amount_cents: 6000 });
    expect(expenseChanges(original, { ...untouched, payerMemberId: 'b', expenseDate: '2026-11-21' })).toEqual({
      payer_member_id: 'b',
      expense_date: '2026-11-21',
    });
  });

  it('compares and sends the description trimmed', () => {
    expect(expenseChanges(original, { ...untouched, description: '  Groceries ' })).toEqual({});
    expect(expenseChanges(original, { ...untouched, description: ' Dinner ' })).toEqual({ description: 'Dinner' });
  });

  it('sends null to clear the category ("Other")', () => {
    expect(expenseChanges(original, { ...untouched, categoryId: null })).toEqual({ category_id: null });
  });

  it('diffs against the version the form opened with, not a newer one', () => {
    // Someone else renamed the expense meanwhile; this form only changed the amount. Diffing
    // against the opened version leaves their description alone (no silent revert).
    expect(expenseChanges(original, { ...untouched, amountCents: 7000 })).toEqual({ amount_cents: 7000 });
    const newer = { ...original, description: 'Supermarket' };
    expect(expenseChanges(newer, { ...untouched, amountCents: 7000 })).toHaveProperty('description', 'Groceries');
  });

  it('sends the split when the table changed', () => {
    const split = { ...startSplit, enabled: false };
    expect(expenseChanges(original, { ...untouched, split })).toEqual({ split: { split_type: 'personal' } });
  });

  it('does not send the split when the table is hidden', () => {
    const split = { ...startSplit, enabled: false };
    expect(expenseChanges(original, { ...untouched, split, showSplit: false })).toEqual({});
  });

  it('resends an exact split when only the amount changed', () => {
    const exact = { ...startSplit, mode: 'amount' as const, amounts: { a: 3000, b: 3000 } };
    const changes = expenseChanges(original, { ...untouched, amountCents: 6000, split: exact, startSplit: exact });
    expect(changes.amount_cents).toBe(6000);
    expect(changes.split).toBeDefined();
  });

  it('does not resend an equal split when only the amount changed', () => {
    expect(expenseChanges(original, { ...untouched, amountCents: 6000 })).not.toHaveProperty('split');
  });
});
