import Share2 from 'lucide-react-native/icons/share-2';
import { type ComponentRef, type RefObject, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { shareAsync } from 'expo-sharing';
import { toast } from 'sonner-native';
import { Donut, Legend } from '@/components/charts/Donut';
import type { PieModel } from '@/components/charts/pie';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { dayLabel, monthLabel } from '@/features/groups/dates';
import { currentMoneyLocale } from '@/i18n';
import { useAppColorScheme } from '@/theme/ThemeSync';
import { type ColorScheme, tokenColor } from '@/theme/tokens';
import { chartPie } from './chart';
import type { ChartPart } from './parts';

/** Width (dp) of the shared image: phone-sized whatever the screen it was taken on. */
const SNAPSHOT_WIDTH = 360;

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

function ChartHeading({ title, period }: { title: string; period: string | undefined }) {
  return (
    <View className='flex-1 gap-0.5'>
      <Text className='font-semibold' role='heading'>
        {title}
      </Text>
      {period ? <Text className='text-xs text-muted-foreground'>{period}</Text> : null}
    </View>
  );
}

/**
 * The chart as it is shared: no selection, every legend row, and the app's name. Drawn off
 * screen only while a share is in progress, then captured as a PNG.
 */
function ChartSnapshot({
  title,
  period,
  pie,
  scheme,
  locale,
  snapshotRef,
  onReady,
}: {
  title: string;
  period: string | undefined;
  pie: PieModel;
  scheme: ColorScheme;
  locale: string;
  snapshotRef: RefObject<ComponentRef<typeof View> | null>;
  onReady: () => void;
}) {
  const { t } = useTranslation();
  const noop = () => {};
  return (
    <View
      ref={snapshotRef}
      collapsable={false}
      pointerEvents='none'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      onLayout={onReady}
      className='gap-3 p-4'
      style={{
        position: 'absolute',
        left: -10000,
        top: 0,
        width: SNAPSHOT_WIDTH,
        backgroundColor: tokenColor(scheme, 'card'),
      }}
    >
      <ChartHeading title={title} period={period} />
      <View className='flex-row items-center gap-4'>
        <Donut pie={pie} scheme={scheme} selectedKey={undefined} onToggle={noop} locale={locale} />
        <Legend pie={pie} scheme={scheme} selectedKey={undefined} onToggle={noop} expanded />
      </View>
      <Text className='text-right text-xs text-muted-foreground'>{t('common.appName')}</Text>
    </View>
  );
}

/**
 * A `data-chart` part: the server's totals drawn with the Insights donut and legend. A chart
 * with one slice is not drawn (always 100%): the assistant's text gives that total. The share
 * button sends the chart as a PNG through the system share sheet (WhatsApp, Photos, Files…).
 */
export function ChartPartView({ chart }: { chart: ChartPart }) {
  const { t } = useTranslation();
  const scheme = useAppColorScheme();
  const locale = currentMoneyLocale();
  const [selectedKey, setSelectedKey] = useState<string | undefined>();
  const [sharing, setSharing] = useState(false);
  const snapshotRef = useRef<ComponentRef<typeof View>>(null);
  // onLayout can fire more than once; only the first one of each share captures.
  const capturing = useRef(false);
  const pie = chartPie(chart, {
    uncategorized: t('categories.other'),
    rest: t('insights.rest'),
    month: (isoDate) => capitalize(monthLabel(isoDate, locale)),
  });
  if (chart.slices.length < 2) return null;
  const toggle = (key: string) => setSelectedKey((current) => (current === key ? undefined : key));
  const period =
    chart.from && chart.to
      ? t('assistant.chartPeriod', {
          from: dayLabel(chart.from, locale),
          to: dayLabel(chart.to, locale),
        })
      : undefined;

  const captureAndShare = () => {
    if (capturing.current) return;
    capturing.current = true;
    // Wait one frame so the off-screen chart is drawn before it is captured.
    requestAnimationFrame(async () => {
      try {
        const uri = await captureRef(snapshotRef, { format: 'png', result: 'tmpfile' });
        await shareAsync(uri, {
          mimeType: 'image/png',
          UTI: 'public.png',
          dialogTitle: chart.title,
        });
      } catch (error) {
        console.warn('Chart share failed', error);
        toast.error(t('assistant.shareChartFailed'));
      } finally {
        capturing.current = false;
        setSharing(false);
      }
    });
  };

  return (
    <Card className='py-4'>
      <CardContent className='gap-3 px-4'>
        <View className='flex-row items-start gap-2'>
          <ChartHeading title={chart.title} period={period} />
          <Button
            variant='ghost'
            size='icon'
            className='-mr-2 -mt-2'
            disabled={sharing}
            onPress={() => setSharing(true)}
            accessibilityLabel={t('assistant.shareChart')}
          >
            <Icon as={Share2} size={18} />
          </Button>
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
      {sharing ? (
        <ChartSnapshot
          title={chart.title}
          period={period}
          pie={pie}
          scheme={scheme}
          locale={locale}
          snapshotRef={snapshotRef}
          onReady={captureAndShare}
        />
      ) : null}
    </Card>
  );
}
