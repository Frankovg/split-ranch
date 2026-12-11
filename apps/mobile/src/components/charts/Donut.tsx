import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { PieChart } from 'react-native-gifted-charts';
import { Text } from '@/components/ui/text';
import { displayMoney } from '@/lib/money';
import { spokenMoney } from '@/lib/money/spoken';
import { cn } from '@/lib/utils';
import { type ColorScheme, tokenColor } from '@/theme/tokens';
import { percentOf, type PieModel, type Slice } from './pie';

/**
 * The donut and its legend, shared by Insights and the assistant's chart answers (docs/07).
 * Both take a `PieModel` from `buildPie`; the selected slice (tap on the ring or a legend
 * row) is owned by the caller.
 */

export const PIE_RADIUS = 76;
export const PIE_INNER_RADIUS = 54;
/** Legend rows shown before the legend scrolls. */
export const LEGEND_VISIBLE_ROWS = 5;
export const LEGEND_ROW_HEIGHT = 28;
/** Alpha of the slices that are not selected, so the selected one stands out. */
const DIMMED_SLICE_ALPHA = 0.35;

export function Donut({
  pie,
  scheme,
  selectedKey,
  onToggle,
  locale,
}: {
  pie: PieModel;
  scheme: ColorScheme;
  selectedKey: string | undefined;
  onToggle: (key: string) => void;
  locale: string;
}) {
  const { t } = useTranslation();
  const surface = tokenColor(scheme, 'card');
  const selected = pie.slices.find((s) => s.key === selectedKey);
  // A single slice needs no gap stroke: it would draw a seam at 12 o'clock.
  const stroke = pie.slices.length > 1 ? 2 : 0;
  return (
    <View
      accessible
      accessibilityLabel={`${t('insights.total')}: ${spokenMoney(pie.totalCents, t)}`}
      importantForAccessibility='yes'
    >
      <PieChart
        donut
        radius={PIE_RADIUS}
        innerRadius={PIE_INNER_RADIUS}
        innerCircleColor={surface}
        strokeColor={surface}
        strokeWidth={stroke}
        extraRadius={6}
        data={pie.slices.map((s) => ({
          value: s.cents,
          color: tokenColor(
            scheme,
            s.color,
            selected && s.key !== selected.key ? DIMMED_SLICE_ALPHA : undefined,
          ),
          focused: s.key === selectedKey,
          onPress: () => onToggle(s.key),
        }))}
        centerLabelComponent={() => (
          <View className='items-center px-1' style={{ maxWidth: PIE_INNER_RADIUS * 2 - 8 }}>
            <Text className='text-xs text-muted-foreground' numberOfLines={1}>
              {selected
                ? `${selected.label} · ${percentOf(selected.cents, pie.totalCents)}%`
                : t('insights.total')}
            </Text>
            <Text
              className='text-sm font-semibold tabular-nums'
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {displayMoney(selected ? selected.cents : pie.totalCents, locale)}
            </Text>
          </View>
        )}
      />
    </View>
  );
}

/**
 * Slice names with their colour and share; scrolls once it has more than five rows, unless
 * `expanded` (a still image, where every row must be visible).
 */
export function Legend({
  pie,
  scheme,
  selectedKey,
  onToggle,
  expanded = false,
}: {
  pie: PieModel;
  scheme: ColorScheme;
  selectedKey: string | undefined;
  onToggle: (key: string) => void;
  expanded?: boolean;
}) {
  const scrolls = !expanded && pie.slices.length > LEGEND_VISIBLE_ROWS;
  return (
    <ScrollView
      className='flex-1'
      style={expanded ? undefined : { maxHeight: LEGEND_VISIBLE_ROWS * LEGEND_ROW_HEIGHT }}
      scrollEnabled={scrolls}
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
    >
      {pie.slices.map((slice: Slice) => {
        const selected = slice.key === selectedKey;
        return (
          <Pressable
            key={slice.key}
            accessibilityRole='button'
            accessibilityState={{ selected }}
            onPress={() => onToggle(slice.key)}
            style={{ height: LEGEND_ROW_HEIGHT }}
            className={cn(
              'flex-row items-center gap-2 rounded-sm px-1 active:bg-accent',
              selectedKey !== undefined && !selected && 'opacity-50',
            )}
          >
            <Swatch color={tokenColor(scheme, slice.color)} />
            <Text className={cn('flex-1 text-sm', selected && 'font-semibold')} numberOfLines={1}>
              {slice.label}
            </Text>
            <Text className='text-xs tabular-nums text-muted-foreground'>
              {percentOf(slice.cents, pie.totalCents)}%
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function Swatch({ color }: { color: string }) {
  return <View className='h-3 w-3 rounded-sm' style={{ backgroundColor: color }} />;
}
