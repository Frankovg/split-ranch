import { describe, expect, it } from 'vitest';
import { customCategories, settingsCategories } from './custom-categories';
import type { Category } from './types';

const category = (overrides: Partial<Category>): Category => ({
  id: 'id',
  name: 'Name',
  icon: 'tag',
  color: null,
  is_default: false,
  sort_key: 0,
  cost_type: 'variable',
  hidden: false,
  archived_at: null,
  ...overrides,
});

describe('customCategories', () => {
  it('keeps only active custom categories, sorted by name ignoring case and accents', () => {
    const result = customCategories(
      [
        category({ id: 'gym', name: 'gimnasio' }),
        category({ id: 'default', name: 'Ocio', icon: 'ticket', is_default: true }),
        category({ id: 'archived', name: 'Antiguo', archived_at: '2026-01-01T00:00:00Z' }),
        category({ id: 'pets', name: 'Ánimales' }),
      ],
      'es',
    );
    expect(result.map((c) => c.id)).toEqual(['pets', 'gym']);
  });
});

describe('settingsCategories', () => {
  it('lists active defaults first, then custom ones, each by label, without the legacy "Otros"', () => {
    const labels: Record<string, string> = { cart: 'Supermercado', shield: 'Seguros' };
    const result = settingsCategories(
      [
        category({ id: 'gym', name: 'gimnasio' }),
        category({ id: 'insurance', name: 'Insurance', icon: 'shield', is_default: true, cost_type: 'fixed' }),
        category({ id: 'groceries', name: 'Groceries', icon: 'cart', is_default: true }),
        category({ id: 'legacy', name: 'Otros', icon: 'dots', is_default: true }),
        category({ id: 'archived', name: 'Antiguo', archived_at: '2026-01-01T00:00:00Z' }),
        category({ id: 'pets', name: 'Ánimales' }),
      ],
      (c) => (c.is_default && c.icon ? (labels[c.icon] ?? c.name) : c.name),
      'es',
    );
    expect(result.map((r) => r.category.id)).toEqual(['insurance', 'groceries', 'pets', 'gym']);
    expect(result[0]?.label).toBe('Seguros');
  });
});
