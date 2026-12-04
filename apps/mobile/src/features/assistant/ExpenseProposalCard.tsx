import Check from 'lucide-react-native/icons/check';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { MoneyText } from '@/components/MoneyText';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useCategories, useCreateExpense, useGroup } from '@/features/groups/api';
import { categoriesById, categoryLabel } from '@/features/groups/categories';
import { memberName } from '@/features/groups/components';
import { dayLabel } from '@/features/groups/dates';
import { currentMoneyLocale } from '@/i18n';
import { errorMessage } from '@/lib/api';
import type { ProposalPart } from './parts';

/** `replaced`: a later proposal corrects this one, so it can no longer be confirmed. */
export type ProposalState = 'open' | 'saved' | 'dismissed' | 'replaced';

/**
 * A `data-expense-proposal` part: the expense the assistant prepared and how it is split.
 * "Confirmar" posts it to `POST /expenses` exactly as shown (the server's id makes a
 * second tap or a retry save it once); "Descartar" only hides it. A proposal corrected by a
 * later one shows one muted line instead. The state lives in the screen, so it survives the
 * list unmounting the card.
 */
export function ExpenseProposalCard({
  groupId,
  proposal,
  state,
  onSaved,
  onDismiss,
}: {
  groupId: string;
  proposal: ProposalPart;
  state: ProposalState;
  onSaved: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const group = useGroup(groupId).data;
  const categories = useCategories(groupId).data;
  const create = useCreateExpense(groupId);
  const locale = currentMoneyLocale();
  if (state === 'dismissed') return null;
  if (state === 'replaced') {
    return (
      <Text className='text-sm text-muted-foreground'>
        {t('assistant.proposal.replaced', { description: proposal.description })}
      </Text>
    );
  }

  const name = (memberId: string) => (group ? memberName(group, memberId, t) : '…');
  const category = proposal.categoryId
    ? categoriesById(categories).get(proposal.categoryId)
    : undefined;
  const details = [
    dayLabel(proposal.expenseDate, locale),
    category ? categoryLabel(category, t) : t('categories.other'),
    t('assistant.proposal.paidBy', { name: name(proposal.payerMemberId) }),
  ].join(' · ');

  const confirm = () =>
    create.mutate(
      {
        id: proposal.id,
        amount_cents: proposal.amountCents,
        description: proposal.description,
        category_id: proposal.categoryId,
        payer_member_id: proposal.payerMemberId,
        expense_date: proposal.expenseDate,
        split: proposal.split,
        source: proposal.source,
      },
      {
        onSuccess: onSaved,
        onError: (error) => toast.error(errorMessage(t, error, t('expenses.saveFailed'))),
      },
    );

  return (
    <Card className='py-4'>
      <CardContent className='gap-3 px-4'>
        <View className='flex-row items-start justify-between gap-3'>
          <View className='flex-1 gap-0.5'>
            <Text className='text-xs uppercase text-muted-foreground'>
              {t('assistant.proposal.title')}
            </Text>
            <Text className='font-semibold' role='heading'>
              {proposal.description}
            </Text>
            <Text className='text-xs text-muted-foreground'>{details}</Text>
          </View>
          <MoneyText cents={proposal.amountCents} />
        </View>
        <View className='gap-1' accessibilityLabel={t('assistant.proposal.shares')}>
          {proposal.shares.map((s) => (
            <View key={s.memberId} className='flex-row items-center justify-between gap-3'>
              <Text className='flex-1 text-sm' numberOfLines={1}>
                {name(s.memberId)}
              </Text>
              <MoneyText cents={s.cents} size='sm' accessibilityPrefix={name(s.memberId)} />
            </View>
          ))}
        </View>
        {state === 'saved' ? (
          <View
            className='flex-row items-center gap-2'
            accessible
            accessibilityLiveRegion='polite'
          >
            <Icon as={Check} size={18} className='text-primary' />
            <Text className='text-sm text-primary'>{t('assistant.proposal.saved')}</Text>
          </View>
        ) : (
          <View className='flex-row justify-end gap-2'>
            <Button variant='outline' size='sm' disabled={create.isPending} onPress={onDismiss}>
              <Text>{t('assistant.proposal.dismiss')}</Text>
            </Button>
            <Button size='sm' disabled={create.isPending} onPress={confirm}>
              <Text>{t('assistant.proposal.confirm')}</Text>
            </Button>
          </View>
        )}
      </CardContent>
    </Card>
  );
}
