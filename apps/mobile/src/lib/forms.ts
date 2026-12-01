import { zodResolver } from '@hookform/resolvers/zod';
import type { TFunction } from 'i18next';
import { type FieldValues, type UseFormProps, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

/**
 * Forms: React Hook Form + Zod (docs/05 "Forms"). Field rules come from the API's own Pydantic
 * models through the schemas generated in `@split-ranch/api-client/zod`, so the app checks
 * the same limits the API enforces; each form adds only its UX rules on top.
 */

/**
 * Error messages for the generic issues of the generated schemas (lengths, formats), in the
 * app language. Messages a form sets on its own checks take precedence (Zod's per-parse
 * error map has lower priority than schema- and check-level errors).
 */
export function formErrorMap(t: TFunction) {
  return (issue: z.core.$ZodRawIssue): string => {
    if (issue.code === 'too_small' && issue.origin === 'string') {
      return Number(issue.minimum) <= 1 ? t('form.required') : t('form.tooShort', { min: Number(issue.minimum) });
    }
    if (issue.code === 'too_big' && issue.origin === 'string') return t('form.tooLong', { max: Number(issue.maximum) });
    return t('form.invalid');
  };
}

/**
 * A text field the API rejects when blank (Pydantic `NonBlank` strips whitespace first):
 * trims the input, then applies the API's rule for that field. `requiredMessage` replaces
 * the generic "required" message when the field is left empty.
 */
export function trimmed<T extends z.ZodType<string, string>>(apiField: T, requiredMessage?: string) {
  const text = z.string().trim();
  return (requiredMessage ? text.min(1, requiredMessage) : text).pipe(apiField);
}

/** `useForm` validated by a Zod schema, with messages in the app language. */
export function useZodForm<TSchema extends z.ZodType<FieldValues, FieldValues>>(
  schema: TSchema,
  options?: Omit<UseFormProps<z.input<TSchema>, unknown, z.output<TSchema>>, 'resolver'>,
) {
  const { t } = useTranslation();
  return useForm<z.input<TSchema>, unknown, z.output<TSchema>>({
    ...options,
    resolver: zodResolver(schema, { error: formErrorMap(t) }),
  });
}
