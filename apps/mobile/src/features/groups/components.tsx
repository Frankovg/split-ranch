import type { TFunction } from 'i18next';
import { router } from 'expo-router';
import Anchor from 'lucide-react-native/icons/anchor';
import Lock from 'lucide-react-native/icons/lock';
import AlertTriangle from 'lucide-react-native/icons/triangle-exclamation-point';
import { useColorScheme } from 'nativewind';
import { Pressable, View } from 'react-native';
import { EmptyState } from '@/components/EmptyState';
import { MoneyText } from '@/components/MoneyText';
import { Screen } from '@/components/Screen';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { tokenColor } from '@/theme/tokens';
import { categoryIcon, categoryLabel } from './categories';
import { timeLabel } from './dates';
import type { Category, Expense, Group, Member } from './types';

/** Members that still take part in the group (not `left`). */
export function activeMembers(group: Group): Member[] {
  return group.members.filter((m) => m.status === 'active');
}

/**
 * Display name of a member: "You" for the current user, "(left)" for members who left and
 * "Former member" for those who deleted their account (they have no name any more).
 */
export function memberName(group: Group, memberId: string, t: TFunction): string {
  if (memberId === group.my_member_id) return t('home.you');
  const member = group.members.find((m) => m.id === memberId);
  if (member?.account_deleted) return t('group.formerMember');
  const name = member?.display_name ?? t('home.unnamed');
  return member?.status === 'left' ? t('group.leftName', { name }) : name;
}

/** Display name of the user who created an expense (by user id, not member id). */
export function userName(group: Group, userId: string | null, t: TFunction): string {
  const member = group.members.find((m) => m.user_id === userId);
  return member ? memberName(group, member.id, t) : t('home.unnamed');
}

/**
 * Shown on group screens while the group is locked: it can be read but not changed.
 * Brand pink (the `negative` token) so it stands out from the mint of the regular UI.
 */
export function LockedNotice({ t }: { t: TFunction }) {
  return (
    <View
      className='flex-row items-start gap-3 rounded-xl border border-negative bg-negative/15 px-4 py-3'
      role='alert'
    >
      <Icon as={Lock} size={22} className='mt-0.5 text-negative' />
      <View className='flex-1 gap-0.5'>
        <Text className='font-semibold'>{t('group.lockedTitle')}</Text>
        <Text className='text-sm text-foreground'>{t('group.lockedNotice')}</Text>
      </View>
    </View>
  );
}

export function LoadingScreen() {
  return (
    <Screen>
      <Skeleton className='h-32 w-full rounded-xl' />
      <Skeleton className='h-20 w-full rounded-xl' />
      <Skeleton className='h-20 w-full rounded-xl' />
    </Screen>
  );
}

export function ErrorScreen({ t, onRetry }: { t: TFunction; onRetry: () => void }) {
  return (
    <Screen>
      <EmptyState
        icon={AlertTriangle}
        title={t('common.error')}
        action={{ label: t('common.retry'), onPress: onRetry }}
      />
    </Screen>
  );
}

/** Loading placeholder with ExpenseRow's layout: icon, three text lines and the amount. */
export function ExpenseRowSkeleton() {
  return (
    <View className='flex-row items-center gap-3 py-3'>
      <Skeleton className='size-10 rounded-full' />
      <View className='flex-1 gap-1.5'>
        <Skeleton className='h-5 w-3/5' />
        <Skeleton className='h-4 w-2/5' />
        <Skeleton className='h-3 w-1/2' />
      </View>
      <Skeleton className='h-5 w-16' />
    </View>
  );
}

/** One expense: category icon (anchored when its category is a fixed cost), description, who paid, who added it and when; tap to edit. */
export function ExpenseRow({
  expense,
  group,
  category,
  t,
}: {
  expense: Expense;
  group: Group;
  /** The expense's category; undefined = "Other" (no category). */
  category?: Category;
  t: TFunction;
}) {
  const payer = memberName(group, expense.payer_member_id, t);
  const name = category ? categoryLabel(category, t) : t('categories.other');
  const fixed = category?.cost_type === 'fixed';
  const label = fixed ? t('categories.fixedLabel', { name }) : name;
  // NativeWind's hook directly: ThemeSync would pull MMKV into every screen test that imports this file.
  const scheme = useColorScheme().colorScheme === 'dark' ? 'dark' : 'light';
  const meta = [
    t('expenses.addedBy', { name: userName(group, expense.created_by_user_id, t) }),
    timeLabel(expense.created_at, currentMoneyLocale(), group.timezone),
  ].join(' · ');
  return (
    <Pressable
      accessibilityRole='button'
      onPress={() =>
        router.navigate({
          pathname: '/group/[groupId]/expense/[id]',
          params: { groupId: group.id, id: expense.id },
        })
      }
      className='flex-row items-center gap-3 py-3 active:opacity-70'
    >
      <View
        accessible
        accessibilityLabel={label}
        className='size-10 items-center justify-center rounded-full bg-primary/15'
      >
        <Icon as={categoryIcon(category)} size={20} className='text-primary' />
        {fixed ? (
          <View className='absolute -bottom-1 -right-1'>
            {/* Brand pink-violet (#e453bc, chart-6), passed straight to the icon like the assistant's sparkle. */}
            <Icon as={Anchor} size={12} strokeWidth={2.5} color={tokenColor(scheme, 'chart-6')} />
          </View>
        ) : null}
      </View>
      <View className='flex-1 gap-0.5'>
        <Text className='font-medium' numberOfLines={2}>
          {expense.description}
        </Text>
        <Text className='text-sm text-muted-foreground'>
          {t('expenses.paidBy', { name: payer })}
        </Text>
        <Text className='text-xs text-muted-foreground'>{meta}</Text>
      </View>
      <MoneyText cents={expense.amount_cents} />
    </Pressable>
  );
}
