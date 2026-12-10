import { useState } from 'react';
import { zPaymentCreate, zPaymentDispute } from '@split-ranch/api-client/zod';
import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import type { TFunction } from 'i18next';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { CheckboxBox } from '@/components/Checkbox';
import { FormField } from '@/components/FormField';
import { OfflineNotice } from '@/components/OfflineNotice';
import { MoneyInput } from '@/components/MoneyInput';
import { MoneyText } from '@/components/MoneyText';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { ScreenBackground } from '@/components/ScreenBackground';
import { currentMoneyLocale } from '@/i18n';
import { apiErrorCode, errorMessage } from '@/lib/api';
import { trimmed, useZodForm } from '@/lib/forms';
import { queryKeys } from '@/lib/query/client';
import { displayMoney } from '@/lib/money';
import { spokenMoney } from '@/lib/money/spoken';
import { useRefreshByUser, useRefreshOnFocus } from '@/lib/query/refresh';
import { cn } from '@/lib/utils';
import { isOneOf } from '@/lib/one-of';
import {
  type PaymentAction,
  useBalance,
  useGroup,
  useOpenPayments,
  usePaymentAction,
  usePaymentHistory,
  useRecordPayment,
} from './api';
import { ErrorScreen, LockedNotice, memberName } from './components';
import { instantLabel } from './dates';
import { useGroupId } from './route';
import { PaymentIds } from './payment-ids';
import { checkPartialAmount, halfOf } from './settle-amount';
import type { Group, Payment, PaymentMethod, Suggestion } from './types';

// The API's payment methods, in the order the selector shows them.
const PAYMENT_METHODS: readonly PaymentMethod[] = zPaymentCreate.shape.method.options;
const DEFAULT_METHOD: PaymentMethod = 'bizum';

function suggestionKey(s: Suggestion): string {
  return `${s.from_member_id}-${s.to_member_id}`;
}

/**
 * Settle up: suggested payments (greedy, after counting payments already sent), recorded in bulk
 * from the selected ones the caller is part of; the open payments, where the receiver confirms
 * or disputes and the payer cancels; and the history of confirmed ones.
 */
export function SettleScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const group = useGroup(groupId);
  const balance = useBalance(groupId);
  const openPayments = useOpenPayments(groupId);
  const history = usePaymentHistory(groupId);
  useRefreshOnFocus(groupId);
  const { isRefetchingByUser, refetchByUser } = useRefreshByUser(
    group.refetch,
    balance.refetch,
    openPayments.refetch,
    history.refetch,
  );

  if (group.isPending || balance.isPending || openPayments.isPending || history.isPending)
    return <SettleSkeleton />;
  if (
    group.isLoadingError ||
    balance.isLoadingError ||
    openPayments.isLoadingError ||
    history.isLoadingError
  ) {
    return (
      <ErrorScreen
        t={t}
        onRetry={() => {
          void group.refetch();
          void balance.refetch();
          void openPayments.refetch();
          void history.refetch();
        }}
      />
    );
  }
  const g = group.data;
  const open = openPayments.data;
  const past = history.data.pages.flatMap((page) => page.items);
  const loadMore = () => {
    // Guard from the TanStack docs: fetchNextPage while a refetch runs can drop pages.
    if (history.hasNextPage && !history.isFetching) void history.fetchNextPage();
  };

  // Virtualized: a group kept for years piles up confirmed payments, loaded page by page.
  // Open payments sit above them in the header, all of them, so none is ever out of reach.
  return (
    <SafeAreaView edges={['bottom']} className='flex-1 bg-background'>
      <ScreenBackground />
      <FlatList
        data={past}
        keyExtractor={(p) => p.id}
        contentContainerClassName='px-4 py-4'
        keyboardShouldPersistTaps='handled'
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl refreshing={isRefetchingByUser} onRefresh={() => void refetchByUser()} />
        }
        ListHeaderComponent={
          <View className='gap-4'>
            <OfflineNotice />
            {g.locked ? <LockedNotice t={t} /> : null}
            <SuggestionsCard group={g} suggestions={balance.data.suggestions} />
            {open.length > 0 ? <OpenPaymentsCard group={g} payments={open} /> : null}
            {past.length > 0 ? (
              <Text className='pt-2 text-sm font-semibold text-muted-foreground' role='heading'>
                {t('settle.history')}
              </Text>
            ) : null}
          </View>
        }
        ItemSeparatorComponent={Separator}
        renderItem={({ item }) => <PaymentRow group={g} payment={item} />}
        ListEmptyComponent={
          open.length === 0 ? (
            <Text className='pt-4 text-muted-foreground'>{t('settle.noPayments')}</Text>
          ) : undefined
        }
        ListFooterComponent={
          history.isFetchingNextPage ? (
            <View className='py-4'>
              <ActivityIndicator />
            </View>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

/** Suggestion and history rows shown while loading. */
const SKELETON_SUGGESTIONS = 2;
const SKELETON_PAYMENTS = 2;

/**
 * Loading state with the loaded screen's layout: the suggestions card (rows, method, note
 * and the record button) and the payment history with its real heading.
 */
function SettleSkeleton() {
  const { t } = useTranslation();
  return (
    <SafeAreaView edges={['bottom']} className='flex-1 bg-background'>
      <ScreenBackground />
      <ScrollView contentContainerClassName='gap-4 px-4 py-4'>
        <OfflineNotice />
        <Card>
          <CardContent className='pt-2'>
            {Array.from({ length: SKELETON_SUGGESTIONS }, (_, i) => (
              <View key={i}>
                {i > 0 ? <Separator /> : null}
                <View className='flex-row items-center gap-3 py-4'>
                  <View className='flex-1 flex-row items-center gap-2'>
                    <Skeleton className='h-6 w-16' />
                    <Icon as={ArrowRight} size={18} className='text-muted-foreground/40' />
                    <Skeleton className='h-6 w-16' />
                  </View>
                  <Skeleton className='h-9 w-24' />
                </View>
              </View>
            ))}
            <View className='gap-4'>
              <Separator />
              <View className='gap-1.5'>
                <Label>{t('settle.method')}</Label>
                <Skeleton className='h-12 w-full' />
              </View>
              <View className='gap-1.5'>
                <Label>{t('settle.note')}</Label>
                <Skeleton className='h-12 w-full' />
              </View>
              <Skeleton className='h-12 w-full rounded-sm' />
            </View>
          </CardContent>
        </Card>
        <View>
          <Text className='pt-2 text-sm font-semibold text-muted-foreground'>
            {t('settle.history')}
          </Text>
          {Array.from({ length: SKELETON_PAYMENTS }, (_, i) => (
            <View key={i}>
              {i > 0 ? <Separator /> : null}
              <View className='gap-2 py-3'>
                <View className='flex-row items-center gap-2'>
                  <Skeleton className='h-5 flex-1' />
                  <Skeleton className='h-5 w-16' />
                </View>
                <Skeleton className='h-4 w-1/2' />
                <Skeleton className='h-6 w-20 rounded-full' />
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** Payments waiting for the receiver to confirm them: where each side acts. */
function OpenPaymentsCard({ group, payments }: { group: Group; payments: Payment[] }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settle.openPayments')}</CardTitle>
      </CardHeader>
      <CardContent>
        {payments.map((p, i) => (
          <View key={p.id}>
            {i > 0 ? <Separator /> : null}
            <PaymentRow group={group} payment={p} />
          </View>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Who owes whom, plus one shared form (method + note) that records every selected suggestion.
 * Only suggestions the caller pays or receives can be recorded (the API rejects the rest).
 * In a two-person group there is a single suggestion, so no checkbox: it is always included.
 */
/**
 * The settle-up form. Values: the shared method and note, the suggestions left out
 * (deselected rather than selected, so suggestions arriving after a refresh start included)
 * and the ones paid only in part (keyed like `suggestionKey`; absent = "pay it all", null =
 * empty or unparseable). Method and note follow the API's PaymentCreate rules; a partial
 * amount must be more than zero and at most what is owed. The output is the list of
 * payments to record.
 */
function buildSettleSchema(t: TFunction, group: Group, suggestions: readonly Suggestion[]) {
  const me = group.my_member_id;
  const showCheckboxes = group.members.filter((m) => m.status !== 'left').length > 2;
  const locale = currentMoneyLocale();
  return z
    .object({
      method: zPaymentCreate.shape.method,
      note: z
        .string()
        .trim()
        // Optional in the API: its rules (max length) apply to the text itself.
        .pipe(zPaymentCreate.shape.note.unwrap().unwrap())
        .transform((note) => note || undefined),
      deselected: z.array(z.string()),
      partial: z.record(z.string(), z.number().nullable()),
    })
    .transform((values, ctx) => {
      const selected = suggestions.filter(
        (s) =>
          (s.from_member_id === me || s.to_member_id === me) &&
          (!showCheckboxes || !values.deselected.includes(suggestionKey(s))),
      );
      if (selected.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['deselected'],
          message: t('settle.nothingSelected'),
        });
        return z.NEVER;
      }
      const payments = selected.map((s) => {
        const key = suggestionKey(s);
        if (!(key in values.partial)) return { suggestion: s, amountCents: s.amount_cents };
        const check = checkPartialAmount(values.partial[key] ?? null, s.amount_cents);
        if (check.ok) return { suggestion: s, amountCents: check.amountCents };
        ctx.addIssue({
          code: 'custom',
          path: ['partial', key],
          message:
            check.error === 'tooMuch'
              ? t('settle.amountTooMuch', { amount: displayMoney(s.amount_cents, locale) })
              : t('settle.amountEmpty'),
        });
        return { suggestion: s, amountCents: s.amount_cents };
      });
      return { method: values.method, note: values.note, payments };
    });
}

function SuggestionsCard({ group, suggestions }: { group: Group; suggestions: Suggestion[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const record = useRecordPayment(group.id);
  const schema = buildSettleSchema(t, group, suggestions);
  const { control, handleSubmit, setValue, getValues, formState } = useZodForm(schema, {
    defaultValues: { method: DEFAULT_METHOD, note: '', deselected: [], partial: {} },
  });
  const [method, deselectedKeys, partialByKey] = useWatch({
    control,
    name: ['method', 'deselected', 'partial'],
  });
  const note = useWatch({ control, name: 'note' });
  // Validated live, so the button and the partial amounts' errors follow what submit checks.
  const parsed = schema.safeParse({
    method,
    note,
    deselected: deselectedKeys,
    partial: partialByKey,
  });
  const partialError = (key: string) =>
    parsed.error?.issues.find((issue) => issue.path[0] === 'partial' && issue.path[1] === key)
      ?.message;
  // Stable id per suggestion and amount: a retry reuses it, so a payment is never recorded twice.
  const [paymentIds] = useState(() => new PaymentIds(() => Crypto.randomUUID()));
  // Also update the group's Google spreadsheet, on by default when it has one (docs/06).
  const [syncSheets, setSyncSheets] = useState(true);

  const setPartialAmount = (key: string, cents: number | null | undefined) => {
    const { [key]: _previous, ...rest } = getValues('partial');
    setValue('partial', cents === undefined ? rest : { ...rest, [key]: cents });
  };

  if (suggestions.length === 0) {
    return (
      <Card>
        <CardContent className='py-6'>
          <Text className='text-center text-muted-foreground'>{t('settle.nothingToPay')}</Text>
        </CardContent>
      </Card>
    );
  }

  const me = group.my_member_id;
  const showCheckboxes = group.members.filter((m) => m.status !== 'left').length > 2;
  // A locked group records no payments: every suggestion is shown read only.
  const isMine = (s: Suggestion) =>
    !group.locked && (s.from_member_id === me || s.to_member_id === me);
  const isSelected = (s: Suggestion) =>
    isMine(s) && (!showCheckboxes || !deselectedKeys.includes(suggestionKey(s)));
  const actionable = suggestions.filter(isMine);
  const selected = suggestions.filter(isSelected);
  // What each selected suggestion records: the full amount unless a valid partial one was typed.
  const amountFor = (s: Suggestion): number | null => {
    const key = suggestionKey(s);
    if (!(key in partialByKey)) return s.amount_cents;
    return partialError(key) === undefined ? (partialByKey[key] ?? null) : null;
  };

  const toggle = (s: Suggestion) => {
    const key = suggestionKey(s);
    const current = getValues('deselected');
    setValue(
      'deselected',
      current.includes(key) ? current.filter((k) => k !== key) : [...current, key],
    );
  };

  const submit = handleSubmit(async ({ method: chosen, note: trimmedNote, payments }) => {
    const results = await Promise.allSettled(
      payments.map(async ({ suggestion: s, amountCents }, index) => {
        const attempt = {
          fromMemberId: s.from_member_id,
          toMemberId: s.to_member_id,
          owedCents: s.amount_cents,
          amountCents,
        };
        await record.mutateAsync({
          id: paymentIds.idFor(attempt),
          from_member_id: s.from_member_id,
          to_member_id: s.to_member_id,
          amount_cents: amountCents,
          method: chosen,
          note: trimmedNote,
          // Payments change no monthly total: one update after the first is enough.
          sync_sheets: index === 0 && group.sheets !== null && syncSheets,
        });
        paymentIds.recorded(attempt);
        // The next suggestion for this pair (what is still owed) starts again as "pay it all".
        setPartialAmount(suggestionKey(s), undefined);
      }),
    );
    const failures = results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason);
    const [firstFailure] = failures;
    if (failures.length === 0) setValue('note', '');
    else if (failures.some((error) => apiErrorCode(error) === 'invalid_payment')) {
      // Someone in a suggestion left the group meanwhile: reload the members (balance and
      // payments are refetched after every recording attempt anyway).
      toast.error(t('common.memberGone'));
      void qc.invalidateQueries({ queryKey: queryKeys.group(group.id), exact: true });
    } else toast.error(errorMessage(t, firstFailure, t('settle.actionFailed')));
  });

  const only = selected.length === 1 ? selected[0] : undefined;
  // The single-payment label names the amount, so a partial payment is explicit before recording it.
  const onlyAmount = only !== undefined ? amountFor(only) : null;
  // Visible text uses the formatted amount; the screen-reader label spells it out.
  const labelFor = (amountText: string) =>
    only?.from_member_id === me
      ? onlyAmount !== null
        ? t('settle.iPaidAmount', { amount: amountText })
        : t('settle.iPaid')
      : only?.to_member_id === me
        ? onlyAmount !== null
          ? t('settle.iReceivedAmount', { amount: amountText })
          : t('settle.iReceived')
        : t('settle.recordSelected', { count: selected.length });
  const buttonLabel = labelFor(
    onlyAmount !== null ? displayMoney(onlyAmount, currentMoneyLocale()) : '',
  );
  const spokenButtonLabel = labelFor(onlyAmount !== null ? spokenMoney(onlyAmount, t) : '');

  return (
    <Card>
      <CardContent className='pt-2'>
        {suggestions.map((s, i) => (
          <View key={suggestionKey(s)}>
            {i > 0 ? <Separator /> : null}
            <SuggestionRow
              group={group}
              suggestion={s}
              showCheckbox={showCheckboxes}
              mine={isMine(s)}
              checked={isSelected(s)}
              onToggle={() => toggle(s)}
              partialCents={
                suggestionKey(s) in partialByKey
                  ? (partialByKey[suggestionKey(s)] ?? null)
                  : undefined
              }
              partialError={partialError(suggestionKey(s))}
              onPartialChange={(cents) => setPartialAmount(suggestionKey(s), cents)}
            />
          </View>
        ))}

        {actionable.length > 0 ? (
          <View className='gap-4'>
            <Separator />
            <FormField
              control={control}
              name='method'
              label={t('settle.method')}
              render={({ field, inputId }) => (
                <Select
                  value={{ value: field.value, label: t(`settle.method_${field.value}`) }}
                  onValueChange={(option) => {
                    if (isOneOf(PAYMENT_METHODS, option?.value)) field.onChange(option.value);
                  }}
                >
                  <SelectTrigger aria-labelledby={`${inputId}-label`}>
                    <SelectValue placeholder={t('settle.method')} />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m} value={m} label={t(`settle.method_${m}`)} />
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <FormField
              control={control}
              name='note'
              label={t('settle.note')}
              render={({ field, fieldState, inputId }) => (
                <Input
                  aria-labelledby={`${inputId}-label`}
                  placeholder={t('settle.notePlaceholder')}
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  maxLength={280}
                  className={fieldState.error ? 'border-destructive' : undefined}
                />
              )}
            />
            {group.sheets !== null ? (
              <Pressable
                role='checkbox'
                aria-checked={syncSheets}
                onPress={() => setSyncSheets((value) => !value)}
                className='flex-row items-center gap-3'
              >
                <CheckboxBox checked={syncSheets} />
                <Text className='flex-1'>{t('settle.syncSheets')}</Text>
              </Pressable>
            ) : null}
            <Button
              disabled={formState.isSubmitting || !parsed.success}
              accessibilityLabel={spokenButtonLabel}
              onPress={() => void submit()}
            >
              <Text>{buttonLabel}</Text>
            </Button>
          </View>
        ) : null}
      </CardContent>
    </Card>
  );
}

function SuggestionRow({
  group,
  suggestion,
  showCheckbox,
  mine,
  checked,
  onToggle,
  partialCents,
  partialError,
  onPartialChange,
}: {
  group: Group;
  suggestion: Suggestion;
  showCheckbox: boolean;
  mine: boolean;
  checked: boolean;
  onToggle: () => void;
  /** undefined: paying it all (default); number or null: the partial amount being typed. */
  partialCents: number | null | undefined;
  /** Why the partial amount cannot be recorded (from the form schema), if it cannot. */
  partialError: string | undefined;
  /** undefined goes back to paying it all. */
  onPartialChange: (cents: number | null | undefined) => void;
}) {
  const { t } = useTranslation();
  const me = group.my_member_id;
  const from = memberName(group, suggestion.from_member_id, t);
  const to = memberName(group, suggestion.to_member_id, t);
  // Coloured from the caller's side: what I owe is negative, what I am owed is positive.
  const tone =
    suggestion.from_member_id === me
      ? 'negative'
      : suggestion.to_member_id === me
        ? 'positive'
        : 'muted';
  const canPayPart = mine && checked;
  const iPay = suggestion.from_member_id === me;

  const content = (
    <View className={cn('flex-row items-center gap-3 py-4', showCheckbox && !mine && 'opacity-60')}>
      {showCheckbox ? <CheckboxBox checked={checked} /> : null}
      <View className='flex-1 gap-1'>
        <View className='flex-row flex-wrap items-center gap-x-2'>
          <Text className='text-lg font-semibold'>{from}</Text>
          <Icon as={ArrowRight} size={18} className='text-muted-foreground' />
          <Text className='text-lg font-semibold'>{to}</Text>
        </View>
        {showCheckbox && !mine ? (
          <Text className='text-sm text-muted-foreground'>{t('settle.notYours')}</Text>
        ) : null}
      </View>
      <MoneyText
        cents={suggestion.amount_cents}
        tone={tone}
        size='3xl'
        accessibilityPrefix={t('settle.paysSpoken', { from, to })}
      />
    </View>
  );

  const row =
    !showCheckbox || !mine ? (
      content
    ) : (
      <Pressable
        role='checkbox'
        aria-checked={checked}
        aria-label={t('settle.selectSuggestion', { from, to })}
        onPress={onToggle}
        className='active:opacity-70'
      >
        {content}
      </Pressable>
    );

  if (!canPayPart) return row;
  return (
    <View>
      {row}
      {partialCents === undefined ? (
        <Button
          variant='link'
          size='sm'
          className='-mt-3 mb-1 self-start px-0'
          onPress={() => onPartialChange(suggestion.amount_cents)}
        >
          <Text>{iPay ? t('settle.payPart') : t('settle.receivePart')}</Text>
        </Button>
      ) : (
        <PartialAmountEditor
          group={group}
          suggestion={suggestion}
          iPay={iPay}
          valueCents={partialCents}
          error={partialError}
          onChange={onPartialChange}
        />
      )}
    </View>
  );
}

/**
 * Inline editor for paying only part of a suggestion: the amount (prefilled with all of it),
 * what will still be owed afterwards, and shortcuts for half or going back to all of it.
 */
function PartialAmountEditor({
  group,
  suggestion,
  iPay,
  valueCents,
  error,
  onChange,
}: {
  group: Group;
  suggestion: Suggestion;
  iPay: boolean;
  valueCents: number | null;
  error: string | undefined;
  onChange: (cents: number | null | undefined) => void;
}) {
  const { t } = useTranslation();
  const locale = currentMoneyLocale();
  const owed = suggestion.amount_cents;
  const check = checkPartialAmount(valueCents, owed);
  const debtor = memberName(group, suggestion.from_member_id, t);
  const inputId = `settle-partial-${suggestionKey(suggestion)}`;

  const remainingFor = (amount: string) =>
    check.ok
      ? check.remainingCents === 0
        ? t('settle.settlesAll')
        : iPay
          ? t('settle.remainingIOwe', { amount })
          : t('settle.remainingOwedToMe', { name: debtor, amount })
      : undefined;
  const remaining = check.ok ? remainingFor(displayMoney(check.remainingCents, locale)) : undefined;
  const spokenRemaining = check.ok ? remainingFor(spokenMoney(check.remainingCents, t)) : undefined;

  return (
    <View className='mb-4 gap-2 rounded-md bg-muted/50 p-3'>
      <Label nativeID={inputId}>
        {iPay ? t('settle.amountToPay') : t('settle.amountReceived')}
      </Label>
      <MoneyInput
        nativeID={inputId}
        size='lg'
        valueCents={valueCents}
        onChangeCents={(cents) => onChange(cents)}
        accessibilityLabel={iPay ? t('settle.amountToPay') : t('settle.amountReceived')}
        error={error}
      />
      {remaining ? (
        <Text
          className='text-sm text-muted-foreground'
          accessibilityLiveRegion='polite'
          accessibilityLabel={spokenRemaining}
        >
          {remaining}
        </Text>
      ) : null}
      <View className='flex-row flex-wrap gap-2'>
        {owed >= 2 ? (
          <Button size='sm' variant='outline' onPress={() => onChange(halfOf(owed))}>
            <Text>{t('settle.half')}</Text>
          </Button>
        ) : null}
        <Button
          size='sm'
          variant='ghost'
          accessibilityLabel={t('settle.allOfIt', { amount: spokenMoney(owed, t) })}
          onPress={() => onChange(undefined)}
        >
          <Text>{t('settle.allOfIt', { amount: displayMoney(owed, locale) })}</Text>
        </Button>
      </View>
    </View>
  );
}

/** "Not received" needs a reason (the API rejects a blank one). */
const disputeSchema = z.object({ note: trimmed(zPaymentDispute.shape.note) });

function PaymentRow({ group, payment }: { group: Group; payment: Payment }) {
  const { t } = useTranslation();
  const action = usePaymentAction(group.id);
  const [disputing, setDisputing] = useState(false);
  const { control, handleSubmit } = useZodForm(disputeSchema, { defaultValues: { note: '' } });
  const disputeNote = useWatch({ control, name: 'note' });
  const canDispute = disputeSchema.safeParse({ note: disputeNote }).success;
  const me = group.my_member_id;
  const iReceive = payment.to_member_id === me;
  const iPay = payment.from_member_id === me;
  // Open payments can be answered, unless the group is locked.
  const open = !group.locked && (payment.status === 'sent' || payment.status === 'disputed');

  const run = (kind: PaymentAction, note?: string) =>
    action.mutate(
      { payment, action: kind, note },
      {
        onSuccess: () => setDisputing(false),
        onError: (error) =>
          toast.error(
            apiErrorCode(error) === 'payment_state_changed' ||
              apiErrorCode(error) === 'version_conflict'
              ? t('settle.changed')
              : errorMessage(t, error, t('settle.actionFailed')),
          ),
      },
    );

  return (
    <View className='gap-2 py-3'>
      <View className='flex-row items-center gap-2'>
        <Text
          className='flex-1'
          accessibilityLabel={t('settle.paysSpoken', {
            from: memberName(group, payment.from_member_id, t),
            to: memberName(group, payment.to_member_id, t),
          })}
        >
          {t('settle.pays', {
            from: memberName(group, payment.from_member_id, t),
            to: memberName(group, payment.to_member_id, t),
          })}
        </Text>
        <MoneyText cents={payment.amount_cents} />
      </View>
      <Text className='text-sm text-muted-foreground'>
        {instantLabel(payment.created_at, currentMoneyLocale(), group.timezone)}
        {payment.method ? ` · ${t(`settle.method_${payment.method}`)}` : ''}
      </Text>
      <View className='flex-row items-center gap-2'>
        <Badge variant={payment.status === 'confirmed' ? 'default' : 'secondary'}>
          <Text>{t(`settle.status_${payment.status}`)}</Text>
        </Badge>
        {payment.note ? (
          <Text className='flex-1 text-sm text-muted-foreground'>{payment.note}</Text>
        ) : null}
      </View>
      {open && iReceive ? (
        <View className='flex-row flex-wrap gap-2'>
          <Button size='sm' disabled={action.isPending} onPress={() => run('confirm')}>
            <Text>{t('settle.received')}</Text>
          </Button>
          {payment.status === 'sent' ? (
            <Button
              size='sm'
              variant='outline'
              disabled={action.isPending}
              onPress={() => setDisputing(true)}
            >
              <Text>{t('settle.notReceived')}</Text>
            </Button>
          ) : null}
        </View>
      ) : null}
      {disputing ? (
        <View className='gap-2'>
          <FormField
            control={control}
            name='note'
            label={t('settle.disputeNote')}
            render={({ field, inputId }) => (
              <Input
                aria-labelledby={`${inputId}-label`}
                placeholder={t('settle.disputeNote')}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                maxLength={280}
              />
            )}
          />
          <Button
            size='sm'
            variant='outline'
            disabled={action.isPending || !canDispute}
            onPress={() => void handleSubmit(({ note }) => run('dispute', note))()}
          >
            <Text>{t('settle.notReceived')}</Text>
          </Button>
        </View>
      ) : null}
      {open && iPay ? (
        <Button size='sm' variant='ghost' disabled={action.isPending} onPress={() => run('cancel')}>
          <Text>{t('settle.cancel')}</Text>
        </Button>
      ) : null}
    </View>
  );
}
