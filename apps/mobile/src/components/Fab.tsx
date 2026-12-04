import type { LucideIcon } from 'lucide-react-native';
import Plus from 'lucide-react-native/icons/plus';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';

/** Height plus bottom margin of the FAB: lists add this as bottom padding so nothing hides under it. */
export const FAB_CLEARANCE = 96;

const FAB_CLASS =
  'h-16 w-16 items-center justify-center rounded-full bg-primary shadow-lg shadow-black/40 active:bg-primary/85';
/** Side of the small round actions next to the FAB (and of the spacer that balances them). */
const SMALL_FAB_SIZE = 'h-12 w-12';

/**
 * The primary "+" action, centred at the bottom of the screen (mint, as the portfolio's
 * accent). Place it as the last child of a `flex-1` container that has no bottom padding:
 * absolute children ignore the parent's padding, so a SafeAreaView's bottom inset does not
 * lift it above the Android navigation bar. Wrap it in a plain `flex-1` View inside the
 * SafeAreaView instead.
 */
export function Fab({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      onPress={onPress}
      className={`absolute bottom-6 self-center ${FAB_CLASS}`}
    >
      <Icon as={Plus} size={30} className='text-primary-foreground' />
    </Pressable>
  );
}

/**
 * A bottom action row placed like the FAB: an optional small action on the left, the "+"
 * (or nothing, e.g. in a locked group) in the centre. A spacer on the right keeps the "+"
 * exactly where `Fab` puts it, so screens with and without the row line up.
 */
export function FabRow({ secondary, primary }: { secondary?: ReactNode; primary?: ReactNode }) {
  return (
    <View className='absolute bottom-6 flex-row items-center gap-4 self-center'>
      <View className={SMALL_FAB_SIZE}>{secondary}</View>
      <View className='h-16 w-16'>{primary}</View>
      <View className={SMALL_FAB_SIZE} />
    </View>
  );
}

/** The "+" inside a `FabRow`. */
export function FabButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      onPress={onPress}
      className={FAB_CLASS}
    >
      <Icon as={Plus} size={30} className='text-primary-foreground' />
    </Pressable>
  );
}

/** A smaller round action next to the "+" (e.g. the assistant). */
export function SmallFab({
  icon,
  label,
  hint,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      className={`${SMALL_FAB_SIZE} items-center justify-center rounded-full border border-border bg-card shadow-md shadow-black/30 active:bg-accent`}
    >
      <Icon as={icon} size={22} className='text-primary' />
    </Pressable>
  );
}

/** Loading placeholder of the FAB: same size and position, placed the same way. */
export function FabSkeleton() {
  return <Skeleton className='absolute bottom-6 h-16 w-16 self-center rounded-full' />;
}
