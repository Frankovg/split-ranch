import { describe, expect, it } from 'vitest';
import { historyEntries, revisionChanges } from './expense-history';
import type { ExpenseRevision, ExpenseSnapshot } from './types';

const base: ExpenseSnapshot = {
  id: 'e1',
  amount_cents: 3000,
  description: 'Groceries',
  notes: null,
  category_id: 'cat-food',
  payer_member_id: 'a',
  expense_date: '2026-11-20',
  split_type: 'equal',
  split_origin: 'group_default',
  participant_mode: 'everyone',
  rule_fallback: false,
  source: 'manual',
  deleted_at: null,
  version: 1,
  shares: [
    { member_id: 'a', amount_cents: 1500, weight: null, basis_points: null, exact_cents: null },
    { member_id: 'b', amount_cents: 1500, weight: null, basis_points: null, exact_cents: null },
  ],
};

const snapshot = (changes: Partial<ExpenseSnapshot>): ExpenseSnapshot => ({ ...base, ...changes });

const revision = (
  version: number,
  action: ExpenseRevision['action'],
  before: ExpenseSnapshot | null,
  after: ExpenseSnapshot | null,
): ExpenseRevision => ({
  id: `r${version}`,
  version,
  action,
  actor_user_id: 'u1',
  reason: null,
  before,
  after,
  created_at: '2026-11-20T10:00:00Z',
});

describe('revisionChanges', () => {
  it('lists each changed field in form order', () => {
    const after = snapshot({
      description: 'Market',
      payer_member_id: 'b',
      category_id: null,
      expense_date: '2026-11-21',
    });
    expect(revisionChanges(base, after)).toEqual([
      { field: 'description', from: 'Groceries', to: 'Market' },
      { field: 'category', from: 'cat-food', to: null },
      { field: 'payer', from: 'a', to: 'b' },
      { field: 'date', from: '2026-11-20', to: '2026-11-21' },
    ]);
  });

  it('does not report the split when only the amount re-allocated the same shares', () => {
    const after = snapshot({
      amount_cents: 4000,
      shares: base.shares.map((s) => ({ ...s, amount_cents: 2000 })),
    });
    expect(revisionChanges(base, after)).toEqual([{ field: 'amount', from: 3000, to: 4000 }]);
  });

  it('reports the split when its members change', () => {
    const after = snapshot({
      shares: [{ member_id: 'a', amount_cents: 3000, weight: null, basis_points: null, exact_cents: null }],
    });
    expect(revisionChanges(base, after)).toEqual([{ field: 'split' }]);
  });

  it('reports the split when share amounts change with the same total', () => {
    const after = snapshot({
      split_type: 'exact',
      shares: [
        { member_id: 'a', amount_cents: 1000, weight: null, basis_points: null, exact_cents: 1000 },
        { member_id: 'b', amount_cents: 2000, weight: null, basis_points: null, exact_cents: 2000 },
      ],
    });
    expect(revisionChanges(base, after)).toEqual([{ field: 'split' }]);
  });
});

describe('historyEntries', () => {
  it('puts the newest first and skips updates without visible changes', () => {
    const v2 = snapshot({ version: 2, description: 'Market' });
    const v3 = { ...v2, version: 3 };
    const entries = historyEntries([
      revision(1, 'create', null, base),
      revision(2, 'update', base, v2),
      revision(3, 'update', v2, v3),
      revision(4, 'delete', v3, { ...v3, version: 4 }),
    ]);
    expect(entries.map((e) => [e.revision.version, e.changes.length])).toEqual([
      [4, 0],
      [2, 1],
      [1, 0],
    ]);
  });
});
