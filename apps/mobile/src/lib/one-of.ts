/**
 * Type guard for the string a UI control hands back (tabs, toggle groups, selects): narrows
 * it to one of `options` instead of casting, so an unexpected value is ignored rather than
 * stored as if it were valid.
 */
export function isOneOf<T extends string>(options: readonly T[], value: string | undefined): value is T {
  return value !== undefined && (options as readonly string[]).includes(value);
}
