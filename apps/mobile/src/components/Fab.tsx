import type { LucideIcon } from 'lucide-react-native';
import Plus from 'lucide-react-native/icons/plus';
import { type ReactNode, useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { useAppColorScheme } from '@/theme/ThemeSync';
import { type TokenName, tokenColor } from '@/theme/tokens';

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
 * A bottom action row placed like the FAB: the "+" (or nothing, e.g. in a locked group) in
 * the centre, an optional small action on its right. A spacer on the left keeps the "+"
 * exactly where `Fab` puts it, so screens with and without the row line up.
 */
export function FabRow({ secondary, primary }: { secondary?: ReactNode; primary?: ReactNode }) {
  return (
    <View className='absolute bottom-6 flex-row items-center gap-4 self-center'>
      <View className={SMALL_FAB_SIZE} />
      <View className='h-16 w-16'>{primary}</View>
      <View className={SMALL_FAB_SIZE}>{secondary}</View>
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

/** Diameter in px of `SMALL_FAB_SIZE` (h-12 / w-12). */
const SMALL_FAB_PX = 48;
/** Duration of one shine sweep across the button. */
const SHINE_SWEEP_MS = 700;
/** Quiet time between two sweeps. */
const SHINE_PAUSE_MS = 3_500;

/**
 * A diagonal band of light that sweeps across its round parent every few seconds, and a
 * small pop of the icon as it passes. Built from plain translucent bars (wider and fainter
 * on the outside) so it needs no native gradient. Static with reduced motion.
 */
function useShine(enabled: boolean) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const active = enabled && !reduceMotion;

  useEffect(() => {
    if (!active) return;
    progress.value = withDelay(
      1_000,
      withRepeat(
        withSequence(
          withTiming(1, { duration: SHINE_SWEEP_MS, easing: Easing.inOut(Easing.quad) }),
          withTiming(1, { duration: SHINE_PAUSE_MS }),
          // Jump back to the start while invisible.
          withTiming(0, { duration: 0 }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(progress);
  }, [active, progress]);

  const bandStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(progress.value, [0, 1], [-SMALL_FAB_PX, SMALL_FAB_PX]) },
      { rotate: '20deg' },
    ],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 0.5, 1], [1, 1.15, 1]) }],
  }));

  return { active, bandStyle, iconStyle };
}

/** A smaller round action next to the "+" (e.g. the assistant). `shine` adds a periodic glint. */
export function SmallFab({
  icon,
  label,
  hint,
  shine = false,
  iconColor = 'primary',
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  shine?: boolean;
  /** Theme token for the icon colour, passed straight to the icon (not via className). */
  iconColor?: TokenName;
  onPress: () => void;
}) {
  const { active, bandStyle, iconStyle } = useShine(shine);
  const scheme = useAppColorScheme();
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      className={`${SMALL_FAB_SIZE} items-center justify-center rounded-full border border-border bg-card shadow-md shadow-black/30 active:bg-accent`}
    >
      {active ? (
        // Clipped in its own layer so the button's shadow is not cut off.
        <View pointerEvents='none' className='absolute inset-0 overflow-hidden rounded-full'>
          {/* Layout through `style`: NativeWind does not style Reanimated's Animated.View. */}
          <Animated.View style={[styles.band, bandStyle]}>
            {/* Brand colour, so it shows on the white card (light) and the grey one (dark). */}
            <View className='w-2 bg-primary/15' />
            <View className='w-1.5 bg-primary/30' />
            <View className='w-1.5 bg-primary/50' />
            <View className='w-1.5 bg-primary/30' />
            <View className='w-2 bg-primary/15' />
          </Animated.View>
        </View>
      ) : null}
      <Animated.View style={active ? iconStyle : undefined}>
        <Icon as={icon} size={22} color={tokenColor(scheme, iconColor)} />
      </Animated.View>
    </Pressable>
  );
}

/** Loading placeholder of the FAB: same size and position, placed the same way. */
export function FabSkeleton() {
  return <Skeleton className='absolute bottom-6 h-16 w-16 self-center rounded-full' />;
}

const styles = StyleSheet.create({
  // Taller than the button so the rotated band still covers it top to bottom.
  band: {
    position: 'absolute',
    top: -8,
    bottom: -8,
    left: 0,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
});
