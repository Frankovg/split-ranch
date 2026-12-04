import { buildPie, type PieModel } from '@/components/charts/pie';
import type { ChartPart } from './parts';

const MONTH_KEY = /^\d{4}-\d{2}$/;

interface ChartLabels {
  /** Name of the slice of expenses without a category. */
  uncategorized: string;
  /** Name of the folded slice when there are more than six. */
  rest: string;
  /** "2026-03" → "marzo de 2026". */
  month: (isoDate: string) => string;
}

/**
 * The donut model of a `data-chart` part. Slices keep the server's order for their colours
 * (largest first for categories and payers, oldest first for months); the app names the
 * slices the server leaves unlabelled and formats months in the user's language.
 */
export function chartPie(chart: ChartPart, labels: ChartLabels): PieModel {
  const totals = chart.slices.map((s) => ({
    key: s.key,
    label: MONTH_KEY.test(s.key)
      ? labels.month(`${s.key}-01`)
      : s.label || (s.key === 'uncategorized' ? labels.uncategorized : '—'),
    cents: s.cents,
  }));
  return buildPie(
    totals,
    chart.slices.map((s) => s.key),
    labels.rest,
  );
}
