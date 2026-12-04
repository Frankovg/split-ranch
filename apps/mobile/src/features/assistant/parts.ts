import type { UIMessage } from 'ai';
import { z } from 'zod';

/**
 * The structured parts the API streams next to the assistant's text (docs/07
 * "Structured parts"). They are not in packages/api-client (the stream is not part of the
 * OpenAPI document), so their Zod schemas live here; `fixtures/*.json` holds one example
 * per part that the API's tests check too, keeping both sides in sync.
 */

const sliceSchema = z.object({
  /** Category id or 'uncategorized'; member id; or 'YYYY-MM'. */
  key: z.string(),
  /** Empty when the app must name it (expenses without a category). */
  label: z.string(),
  cents: z.number().int().nonnegative(),
});

/** `data-chart`: totals drawn with the Insights donut. The model never writes the numbers. */
export const chartPartSchema = z.object({
  kind: z.literal('pie'),
  title: z.string(),
  from: z.string().optional(),
  to: z.string().optional(),
  totalCents: z.number().int().nonnegative(),
  slices: z.array(sliceSchema),
});

/** `data-tool-status` (transient, only seen in `onData`): a tool is running. */
export const toolStatusPartSchema = z.object({ name: z.string() });

export type ChartPart = z.infer<typeof chartPartSchema>;
export type ToolStatusPart = z.infer<typeof toolStatusPartSchema>;

export type AssistantDataParts = {
  chart: ChartPart;
  'tool-status': ToolStatusPart;
};

export type AssistantMessage = UIMessage<never, AssistantDataParts>;

/** Validated by `useChat` as the parts arrive; keys are the part names without `data-`. */
export const dataPartSchemas = {
  chart: chartPartSchema,
  'tool-status': toolStatusPartSchema,
};
