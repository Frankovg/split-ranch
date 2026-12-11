import ArrowRight from 'lucide-react-native/icons/arrow-right';
import Check from 'lucide-react-native/icons/check';
import Share2 from 'lucide-react-native/icons/share-2';
import { useTranslation } from 'react-i18next';
import { Share, View } from 'react-native';
import { MoneyText } from '@/components/MoneyText';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { useQuickSplitsStore } from '@/stores/quick-splits';
import type { QuickResult, QuickResultOk } from '../compute';
import { buildShareText } from '../share-text';
import type { QuickEvent } from '../types';

type ResultCardProps = { event: QuickEvent; result: QuickResult };

/**
 * Manual "Pay" / "Paid" switch on a payment, for the person who sends it. Only the user
 * changes it; it marks the person, so all their payments show as paid.
 */
function PayButton({ event, id, name }: { event: QuickEvent; id: string; name: string }) {
  const { t } = useTranslation();
  const togglePaid = useQuickSplitsStore((s) => s.togglePaid);
  const paid = event.paidIds.includes(id);
  const label = t(paid ? 'quick.status.paid' : 'quick.status.pay');
  return (
    <Button
      size='sm'
      variant={paid ? 'secondary' : 'outline'}
      onPress={() => togglePaid(event.id, id)}
      role='switch'
      accessibilityState={{ checked: paid }}
      accessibilityLabel={t('quick.status.toggle', { name, status: label })}
    >
      {paid ? <Icon as={Check} size={16} className='text-positive' /> : null}
      <Text className={paid ? 'text-positive' : undefined}>{label}</Text>
    </Button>
  );
}

/**
 * What each person's share costs. Splitting a total gives everyone the same share up to one
 * cent of rounding, so it is shown once, rounded up (the largest share); itemised expenses can
 * differ, so they are listed.
 */
function EachShare({ event, result }: { event: QuickEvent; result: QuickResultOk }) {
  const { t } = useTranslation();

  if (event.mode === 'total') {
    const max = Math.max(...result.perPerson.map((p) => p.amountCents));
    return (
      <View className='min-h-10 flex-row flex-wrap items-center justify-between gap-2'>
        <Text className='font-semibold'>{t('quick.each')}</Text>
        <MoneyText cents={max} size='lg' accessibilityPrefix={t('quick.each')} />
      </View>
    );
  }

  return (
    <View className='gap-2'>
      <Text className='font-semibold'>{t('quick.each')}</Text>
      {result.perPerson.map((p) => (
        <View key={p.id} className='min-h-10 flex-row flex-wrap items-center justify-between gap-2'>
          <Text className='flex-shrink'>{p.name}</Text>
          <MoneyText cents={p.amountCents} accessibilityPrefix={p.name} />
        </View>
      ))}
    </View>
  );
}

export function ResultCard({ event, result }: ResultCardProps) {
  const { t } = useTranslation();

  if (result.status === 'incomplete') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('quick.result')}</CardTitle>
        </CardHeader>
        <CardContent>
          <Text className='text-muted-foreground'>{t(`quick.incomplete.${result.reason}`)}</Text>
        </CardContent>
      </Card>
    );
  }

  const title = event.title.trim() || t('quick.defaultTitle');
  const onShare = async () => {
    const message = buildShareText(
      title,
      result,
      {
        total: t('share.total'),
        paidBy: t('share.paidBy'),
        each: t('share.each'),
        payments: t('share.payments'),
        noPayments: t('share.noPayments'),
        paid: t('share.paid'),
      },
      currentMoneyLocale(),
      event.paidIds,
    );
    try {
      await Share.share({ message });
    } catch (error) {
      console.warn('Share failed', error);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('quick.result')}</CardTitle>
      </CardHeader>
      <CardContent className='gap-4'>
        {result.skippedExpenseIds.length > 0 ? (
          <Badge variant='outline' className='self-start border-warning'>
            <Text className='text-warning'>
              {t('quick.skipped', { count: result.skippedExpenseIds.length })}
            </Text>
          </Badge>
        ) : null}

        <EachShare event={event} result={result} />

        <Separator />
        <View className='gap-2'>
          <Text className='font-semibold'>{t('quick.balances')}</Text>
          {result.balances.map((b) => (
            <View key={b.id} className='min-h-10 flex-row flex-wrap items-center justify-between gap-2'>
              <Text className='flex-shrink'>{b.name}</Text>
              <MoneyText
                cents={b.netCents}
                tone={b.netCents > 0 ? 'positive' : b.netCents < 0 ? 'negative' : 'muted'}
                accessibilityPrefix={b.name}
              />
            </View>
          ))}
        </View>

        <Separator />
        <View className='gap-2'>
          <Text className='font-semibold'>{t('quick.transfers')}</Text>
          {result.transfers.length === 0 ? (
            <Text className='text-muted-foreground'>{t('quick.noTransfers')}</Text>
          ) : (
            result.transfers.map((tr) => {
              const paid = event.paidIds.includes(tr.fromId);
              const spoken = t('settle.paysSpoken', { from: tr.fromName, to: tr.toName });
              return (
                <View
                  key={`${tr.fromId}-${tr.toId}`}
                  className='flex-row flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2'
                >
                  <View
                    className='flex-1 flex-row flex-wrap items-center gap-1'
                    accessible
                    accessibilityLabel={spoken}
                  >
                    <Text className='font-medium'>{tr.fromName}</Text>
                    <Icon as={ArrowRight} size={16} className='text-muted-foreground' />
                    <Text className='font-medium'>{tr.toName}</Text>
                  </View>
                  <MoneyText
                    cents={tr.amountCents}
                    tone={paid ? 'muted' : 'default'}
                    accessibilityPrefix={spoken}
                  />
                  <PayButton event={event} id={tr.fromId} name={tr.fromName} />
                </View>
              );
            })
          )}
        </View>

        <Button onPress={onShare}>
          <Icon as={Share2} size={18} />
          <Text>{t('quick.shareResult')}</Text>
        </Button>
      </CardContent>
    </Card>
  );
}
