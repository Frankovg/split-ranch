import { zExpenseCreate, zGroupCreate } from '@split-ranch/api-client/zod';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { formErrorMap, trimmed } from './forms';

/** Echoes the key and its options, so the tests read which message was picked. */
const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key} ${JSON.stringify(options)}` : key) as unknown as TFunction;

function messages(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value, { error: formErrorMap(t) });
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('form validation helpers', () => {
  it('rejects a blank name the way the API does (trimmed first)', () => {
    const name = trimmed(zGroupCreate.shape.name);
    expect(name.parse('  Piso  ')).toBe('Piso');
    expect(messages(name, '   ')).toEqual(['form.required']);
  });

  it('turns the API limits into messages in the app language', () => {
    const description = trimmed(zExpenseCreate.shape.description);
    expect(messages(description, 'x'.repeat(141))).toEqual(['form.tooLong {"max":140}']);
    expect(messages(z.object({ id: zExpenseCreate.shape.payer_member_id }), { id: 'nope' })).toEqual([
      'form.invalid',
    ]);
  });

  it("keeps a form's own message over the generic one", () => {
    const name = trimmed(zGroupCreate.shape.name, 'categories.nameRequired');
    expect(messages(name, '')).toEqual(['categories.nameRequired']);
  });
});
