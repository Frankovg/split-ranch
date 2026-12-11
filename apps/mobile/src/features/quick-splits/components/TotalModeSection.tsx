import Trash2 from 'lucide-react-native/icons/trash';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { MoneyInput } from '@/components/MoneyInput';
import { MoneyText } from '@/components/MoneyText';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { useQuickSplitsStore } from '@/stores/quick-splits';
import { canRemoveParticipant, totalPaidCents } from '../model';
import type { QuickEvent } from '../types';

/** Mode 1 inputs: how much each participant paid; the total is their sum, shared equally. */
export function TotalModeSection({ event }: { event: QuickEvent }) {
  const { t } = useTranslation();
  const setPaidAmount = useQuickSplitsStore((s) => s.setPaidAmount);
  const removeParticipant = useQuickSplitsStore((s) => s.removeParticipant);

  const onRemove = (id: string, name: string) => {
    if (!canRemoveParticipant(event, id)) {
      toast.error(t('quick.cantRemovePayer', { name }));
      return;
    }
    removeParticipant(event.id, id);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('quick.payerAmounts')}</CardTitle>
      </CardHeader>
      <CardContent className='gap-2'>
        {event.participants.length === 0 ? (
          <Text className='text-muted-foreground'>{t('quick.incomplete.no_participants')}</Text>
        ) : null}
        {event.participants.map((p) => (
          <View key={p.id} className='min-h-14 flex-row items-center'>
            <Text className='mr-3 flex-1'>{p.name}</Text>
            <MoneyInput
              className='w-36'
              valueCents={event.total.paidCents[p.id] ?? null}
              onChangeCents={(cents) => setPaidAmount(event.id, p.id, cents)}
              accessibilityLabel={t('quick.payerAmountOf', { name: p.name })}
            />
            {/* Negative right margin: the icon (not its touch area) lines up with the card edge. */}
            <Button
              variant='ghost'
              size='icon'
              className='-mr-3'
              onPress={() => onRemove(p.id, p.name)}
              accessibilityLabel={t('quick.removeParticipant', { name: p.name })}
            >
              <Icon as={Trash2} size={18} className='text-destructive' />
            </Button>
          </View>
        ))}
        {event.participants.length > 0 ? (
          <>
            <Separator />
            <View className='min-h-16 flex-row flex-wrap items-center justify-between gap-2 pt-2'>
              <Text className='text-lg font-semibold'>{t('quick.total')}</Text>
              <MoneyText
                cents={totalPaidCents(event)}
                size='3xl'
                accessibilityPrefix={t('quick.total')}
              />
            </View>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
