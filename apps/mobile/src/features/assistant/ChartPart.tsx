import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Donut, Legend } from '@/components/charts/Donut';
import { Card, CardContent } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { dayLabel, monthLabel } from '@/features/groups/dates';
import { currentMoneyLocale } from '@/i18n';
import { useAppColorScheme } from '@/theme/ThemeSync';
import { chartPie } from './chart';
import type { ChartPart } from './parts';

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** A `data-chart` part: the server's totals drawn with the Insights donut and legend. */
export function ChartPartView({ chart }: { chart: ChartPart }) {
  const { t } = useTranslation();
  const scheme = useAppColorScheme();
  const locale = currentMoneyLocale();
  const [selectedKey, setSelectedKey] = useState<string | undefined>();
  const pie = chartPie(chart, {
    uncategorized: t('categories.other'),
    rest: t('insights.rest'),
    month: (isoDate) => capitalize(monthLabel(isoDate, locale)),
  });
  if (pie.slices.length === 0) return null;
  const toggle = (key: string) => setSelectedKey((current) => (current === key ? undefined : key));
  return (
    <Card className='py-4'>
      <CardContent className='gap-3 px-4'>
        <View className='gap-0.5'>
          <Text className='font-semibold' role='heading'>
            {chart.title}
          </Text>
          {chart.from && chart.to ? (
            <Text className='text-xs text-muted-foreground'>
              {t('assistant.chartPeriod', {
                from: dayLabel(chart.from, locale),
                to: dayLabel(chart.to, locale),
              })}
            </Text>
          ) : null}
        </View>
        <View className='flex-row items-center gap-4'>
          <Donut
            pie={pie}
            scheme={scheme}
            selectedKey={selectedKey}
            onToggle={toggle}
            locale={locale}
          />
          <Legend pie={pie} scheme={scheme} selectedKey={selectedKey} onToggle={toggle} />
        </View>
      </CardContent>
    </Card>
  );
}
