/** Pure helpers for the custom categories screen (kept free of React Native imports for tests). */
import type { Category } from './types';

/**
 * Active categories for the category settings screens (fixed costs, visibility): the
 * defaults first, then the custom ones, each sorted by display label. The legacy default
 * "Otros" (icon `dots`) is left out.
 */
export function settingsCategories(
  categories: Category[],
  label: (category: Category) => string,
  locale: string,
): { category: Category; label: string }[] {
  return categories
    .filter((c) => !c.archived_at && !(c.is_default && c.icon === 'dots'))
    .map((category) => ({ category, label: label(category) }))
    .sort(
      (a, b) =>
        Number(!a.category.is_default) - Number(!b.category.is_default) ||
        a.label.localeCompare(b.label, locale, { sensitivity: 'base' }),
    );
}

/** Active categories the members created (not the defaults), sorted by name. */
export function customCategories(categories: Category[], locale: string): Category[] {
  return [...categories]
    .filter((c) => !c.is_default && !c.archived_at)
    .sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: 'base' }));
}
