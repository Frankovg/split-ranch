// Source: react-native-reusables select (CLI 0.7.1, nativewind) @ 2026-11-07. Local changes: touch targets raised to >= 48dp (h-12), removed sm: shrink; SelectItem renders its children (e.g. an icon) before the item text; SelectContent is as wide as its trigger on native (`matchTriggerWidth`, default true); SelectTrigger dismisses an open keyboard on native and re-measures itself once it hides.
import { type ComponentProps, Fragment, type ReactNode, useCallback, useEffect, useRef } from 'react';
import { Icon } from '@/components/ui/icon';
import { NativeOnlyAnimatedView } from '@/components/ui/native-only-animated-view';
import { TextClassContext } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import * as SelectPrimitive from '@rn-primitives/select';
import Check from 'lucide-react-native/icons/check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronDownIcon from 'lucide-react-native/icons/chevron-down';
import ChevronUpIcon from 'lucide-react-native/icons/chevron-up';
import { type EventSubscription, Keyboard, Platform, StyleSheet, View } from 'react-native';
import { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { FullWindowOverlay as RNFullWindowOverlay } from 'react-native-screens';

type Option = SelectPrimitive.Option;

const Select = SelectPrimitive.Root;

const SelectGroup = SelectPrimitive.Group;

function SelectValue({
  ref,
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Value> & {
    className?: string;
  }) {
  const { value } = SelectPrimitive.useRootContext();
  return (
    <SelectPrimitive.Value
      ref={ref}
      className={cn(
        'text-foreground line-clamp-1 flex flex-row items-center gap-2 text-sm',
        !value && 'text-muted-foreground',
        className
      )}
      {...props}
    />
  );
}

function SelectTrigger({
  ref,
  className,
  children,
  size = 'default',
  onPress,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger> & {
    children?: ReactNode;
    size?: 'default' | 'sm';
  }) {
  const { setTriggerPosition } = SelectPrimitive.useRootContext();
  const triggerRef = useRef<SelectPrimitive.TriggerRef | null>(null);
  const hideSubscription = useRef<EventSubscription | null>(null);
  useEffect(() => () => hideSubscription.current?.remove(), []);

  const setRefs = useCallback(
    (node: SelectPrimitive.TriggerRef | null) => {
      triggerRef.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );

  // An open keyboard would cover the menu: close it, then re-measure the trigger once
  // it is gone, since the layout (and the trigger's position) shifts as it hides.
  const handlePress: typeof onPress = (event) => {
    if (Platform.OS !== 'web' && Keyboard.isVisible()) {
      hideSubscription.current?.remove();
      hideSubscription.current = Keyboard.addListener('keyboardDidHide', () => {
        hideSubscription.current?.remove();
        hideSubscription.current = null;
        triggerRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
          setTriggerPosition({ width, pageX, pageY, height });
        });
      });
      Keyboard.dismiss();
    }
    onPress?.(event);
  };

  return (
    <SelectPrimitive.Trigger
      ref={setRefs}
      onPress={handlePress}
      className={cn(
        'border-input dark:bg-input/30 dark:active:bg-input/50 bg-background flex h-12 flex-row items-center justify-between gap-2 rounded-md border px-3 py-2 shadow-sm shadow-black/5',
        Platform.select({
          web: 'focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:hover:bg-input/50 w-fit whitespace-nowrap text-sm outline-none transition-[color,box-shadow] focus-visible:ring-[3px] disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:shrink-0',
        }),
        props.disabled && 'opacity-50',
        size === 'sm' && 'h-10 py-2',
        className
      )}
      {...props}>
      <>{children}</>
      <Icon as={ChevronDown} aria-hidden={true} className='text-muted-foreground size-4' />
    </SelectPrimitive.Trigger>
  );
}

const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : Fragment;

function SelectContent({
  className,
  children,
  position = 'popper',
  portalHost,
  matchTriggerWidth = true,
  style,
  ...props
}: ComponentProps<typeof SelectPrimitive.Content> & {
    className?: string;
    portalHost?: string;
    /** Native: the menu is exactly as wide as its trigger (measured when it opens); false = content width. */
    matchTriggerWidth?: boolean;
  }) {
  const { triggerPosition } = SelectPrimitive.useRootContext();
  const width = matchTriggerWidth && triggerPosition ? triggerPosition.width : undefined;
  return (
    <SelectPrimitive.Portal hostName={portalHost}>
      <FullWindowOverlay>
        <SelectPrimitive.Overlay
          style={Platform.select({ native: StyleSheet.absoluteFill })}
          asChild={Platform.OS !== 'web'}>
          <NativeOnlyAnimatedView
            className='z-50'
            entering={FadeIn.reduceMotion(ReduceMotion.System)}
            exiting={FadeOut.reduceMotion(ReduceMotion.System)}
            as='Pressable'>
            <TextClassContext.Provider value='text-popover-foreground'>
              <SelectPrimitive.Content
                className={cn(
                  'bg-popover border-border relative z-50 min-w-[8rem] rounded-md border shadow-md shadow-black/5',
                  Platform.select({
                    web: cn(
                      'animate-in fade-in-0 zoom-in-95 origin-(--radix-select-content-transform-origin) max-h-52 overflow-y-auto overflow-x-hidden',
                      props.side === 'bottom' && 'slide-in-from-top-2',
                      props.side === 'top' && 'slide-in-from-bottom-2'
                    ),
                    native: 'p-1',
                  }),
                  position === 'popper' &&
                  Platform.select({
                    web: cn(
                      props.side === 'bottom' && 'translate-y-1',
                      props.side === 'top' && '-translate-y-1'
                    ),
                  }),
                  className
                )}
                position={position}
                style={width === undefined ? style : { ...StyleSheet.flatten(style), width }}
                {...props}>
                <SelectScrollUpButton />
                <SelectPrimitive.Viewport
                  className={cn(
                    'p-1',
                    position === 'popper' &&
                    cn(
                      'w-full',
                      Platform.select({
                        web: 'h-[var(--radix-select-trigger-height)] min-w-[var(--radix-select-trigger-width)]',
                      })
                    )
                  )}>
                  {children}
                </SelectPrimitive.Viewport>
                <SelectScrollDownButton />
              </SelectPrimitive.Content>
            </TextClassContext.Provider>
          </NativeOnlyAnimatedView>
        </SelectPrimitive.Overlay>
      </FullWindowOverlay>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      className={cn('text-muted-foreground px-2 py-2 text-xs sm:py-1.5', className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.Item>, 'children'> & { children?: ReactNode }) {
  return (
    <SelectPrimitive.Item
      className={cn(
        'active:bg-accent group relative flex min-h-12 w-full flex-row items-center gap-2 rounded-sm py-3 pl-2 pr-8',
        Platform.select({
          web: 'focus:bg-accent focus:text-accent-foreground *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2 cursor-default outline-none data-[disabled]:pointer-events-none [&_svg]:pointer-events-none',
        }),
        props.disabled && 'opacity-50',
        className
      )}
      {...props}>
      <View className='absolute right-2 flex size-3.5 items-center justify-center'>
        <SelectPrimitive.ItemIndicator>
          <Icon as={Check} className='text-muted-foreground size-4 shrink-0' />
        </SelectPrimitive.ItemIndicator>
      </View>
      {children}
      <SelectPrimitive.ItemText className='text-foreground group-active:text-accent-foreground select-none text-sm' />
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      className={cn(
        'bg-border -mx-1 my-1 h-px',
        Platform.select({ web: 'pointer-events-none' }),
        className
      )}
      {...props}
    />
  );
}

/**
 * @platform Web only
 * Returns null on native platforms
 */
function SelectScrollUpButton({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  if (Platform.OS !== 'web') {
    return null;
  }
  return (
    <SelectPrimitive.ScrollUpButton
      className={cn('flex cursor-default items-center justify-center py-1', className)}
      {...props}>
      <Icon as={ChevronUpIcon} className='size-4' />
    </SelectPrimitive.ScrollUpButton>
  );
}

/**
 * @platform Web only
 * Returns null on native platforms
 */
function SelectScrollDownButton({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  if (Platform.OS !== 'web') {
    return null;
  }
  return (
    <SelectPrimitive.ScrollDownButton
      className={cn('flex cursor-default items-center justify-center py-1', className)}
      {...props}>
      <Icon as={ChevronDownIcon} className='size-4' />
    </SelectPrimitive.ScrollDownButton>
  );
}



export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  type Option,
};
