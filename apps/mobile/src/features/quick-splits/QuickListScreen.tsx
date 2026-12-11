import { memo, useMemo } from 'react';
import { router } from 'expo-router';
import Calculator from 'lucide-react-native/icons/calculator';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Trash2 from 'lucide-react-native/icons/trash';
import { useTranslation } from 'react-i18next';
import { FlatList, Pressable, View } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { type Edge, SafeAreaView } from 'react-native-safe-area-context';
import { EmptyState } from '@/components/EmptyState';
import { Fab, FAB_CLEARANCE } from '@/components/Fab';
import { MoneyText } from '@/components/MoneyText';
import { ScreenBackground } from '@/components/ScreenBackground';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { sortEvents, useQuickSplitsStore } from '@/stores/quick-splits';
import { computeQuickResult } from './compute';
import type { QuickEvent } from './types';

/** Width of the red delete area revealed by swiping a row to the left. */
const DELETE_ACTION_WIDTH = 96;
/** How far the row must be dragged before releasing it deletes (most of the red area). */
const DELETE_THRESHOLD = 72;

const openEvent = (id: string) => router.navigate({ pathname: '/quick/[id]', params: { id } });

const EventRow = memo(function EventRow({
  event,
  onDelete,
}: {
  event: QuickEvent;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();
  const result = useMemo(() => computeQuickResult(event), [event]);
  const title = event.title.trim() || t('quick.defaultTitle');
  return (
    // Released past the threshold, the row opens and is deleted at once;
    // released before it, the row springs back. The red area is only a visual cue.
    <Swipeable
      rightThreshold={DELETE_THRESHOLD}
      overshootRight={false}
      onSwipeableOpen={() => onDelete(event.id)}
      renderRightActions={() => (
        <View
          style={{ width: DELETE_ACTION_WIDTH }}
          importantForAccessibility='no-hide-descendants'
          className='ml-2 items-center justify-center rounded-lg bg-destructive'>
          <Icon as={Trash2} size={22} className='text-white' />
        </View>
      )}>
      <Pressable
        onPress={() => openEvent(event.id)}
        role='button'
        // Swiping is not available to screen readers: offer delete as an action.
        accessibilityActions={[{ name: 'delete', label: t('quick.deleteEvent') }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && onDelete(event.id)}
        className='min-h-14 flex-row items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 active:bg-accent'>
        <View className='flex-1 gap-0.5'>
          <Text className='font-semibold'>{title}</Text>
          <Text className='text-sm text-muted-foreground'>
            {event.participants.map((p) => p.name).join(', ')}
          </Text>
        </View>
        {result.status === 'ok' ? <MoneyText cents={result.totalCents} /> : null}
        <Icon as={ChevronRight} size={20} className='text-muted-foreground' />
      </Pressable>
    </Swipeable>
  );
});

/**
 * List of local Quick splits; shared by the signed-in tab and the signed-out route.
 * The "+" creates a split; swiping a row to the left and releasing deletes it.
 * `edges`: the tab bar covers the bottom inset in the tab; the signed-out route passes 'bottom'.
 */
export function QuickListScreen({ edges = [] }: { edges?: Edge[] }) {
  const { t } = useTranslation();
  const eventsById = useQuickSplitsStore((s) => s.events);
  const createEvent = useQuickSplitsStore((s) => s.createEvent);
  const deleteEvent = useQuickSplitsStore((s) => s.deleteEvent);
  const events = useMemo(() => sortEvents(eventsById), [eventsById]);

  const onNew = () => openEvent(createEvent(t('quick.defaultTitle')));

  return (
    <SafeAreaView edges={edges} className='flex-1 bg-background'>
      <ScreenBackground />
      {/* Plain flex-1 wrapper: the absolute "+" ignores the SafeAreaView's bottom padding. */}
      <View className='flex-1'>
        <FlatList
          data={events}
          keyExtractor={(e) => e.id}
          renderItem={({ item }) => <EventRow event={item} onDelete={deleteEvent} />}
          contentContainerClassName='gap-2 px-4 pt-4'
          contentContainerStyle={{ paddingBottom: FAB_CLEARANCE }}
          ListEmptyComponent={
            <EmptyState
              icon={Calculator}
              title={t('quick.emptyTitle')}
              body={t('quick.emptyBody')}
            />
          }
        />
        <Fab label={t('quick.new')} onPress={onNew} />
      </View>
    </SafeAreaView>
  );
}
