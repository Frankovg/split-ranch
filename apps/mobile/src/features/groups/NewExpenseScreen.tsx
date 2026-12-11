import { useEffect, useState } from 'react';
import { zExpenseCreate } from '@split-ranch/api-client/zod';
import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import type { TFunction } from 'i18next';
import Plus from 'lucide-react-native/icons/plus';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import Trash from 'lucide-react-native/icons/trash';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { showDialog } from '@/components/AppDialog';
import { DateInput } from '@/components/DateInput';
import { FormField } from '@/components/FormField';
import { MoneyInput } from '@/components/MoneyInput';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { ApiError, apiErrorCode, errorMessage } from '@/lib/api';
import { trimmed, useZodForm } from '@/lib/forms';
import { queryKeys } from '@/lib/query/client';
import { cn } from '@/lib/utils';
import { askOnceInContext } from '@/features/notifications/register';
import {
  expenseQuery,
  useCategories,
  useCategoryPresets,
  useCreateExpense,
  useDeleteExpense,
  useExpense,
  useGroup,
  useSplitRules,
  useUpdateExpense,
} from './api';
import { categoryIcon, categoryLabel, expenseFormCategories, sortByLabel } from './categories';
import { matchCategoryPreset } from './category-presets';
import { activeMembers, ErrorScreen, LockedNotice, memberName, userName } from './components';
import { todayIso } from './dates';
import { expenseChanges } from './expense-changes';
import { ExpenseHistoryCard } from './ExpenseHistoryCard';
import { invalidateExpenseChange } from './invalidation';
import { useGroupId } from './route';
import {
  equalValues,
  splitProblem,
  splitSignature,
  splitStateFromExpense,
  toSplitSpec,
  type SplitFormState,
} from './split-form';
import { splitStateFromRule } from './split-rule';
import { SplitTable } from './SplitTable';
import type { Expense, Group, SplitRule } from './types';

/** Select value of "Other": the expense has no category. */
const OTHER_CATEGORY = '__other__';

/** New expense, or edit/delete an existing one when `expenseId` is given. */
export function NewExpenseScreen({ expenseId }: { expenseId?: string }) {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const group = useGroup(groupId);
  const expense = useExpense(groupId, expenseId);
  // A new expense starts from the group's default rule. If the rules cannot be loaded (or
  // are not cached while offline, where the query pauses instead of failing) it starts
  // "Equally": an untouched table is not sent, so the API still applies the rule.
  const rules = useSplitRules(expenseId ? undefined : groupId);
  // Bumped only by an explicit reload after a version conflict: remounting the form is
  // what picks up the latest expense, so a background refetch never resets the user's edits.
  const [formKey, setFormKey] = useState(0);

  const reload = async () => {
    const result = await expense.refetch();
    // A failed refetch keeps the old data: do not remount the form with it.
    if (result.isError) throw result.error;
    setFormKey((k) => k + 1);
  };

  if (group.isPending || (expenseId ? expense.isPending : rules.isPending && !rules.isPaused)) {
    return <ExpenseFormSkeleton editing={expenseId !== undefined} />;
  }
  if (group.isLoadingError) return <ErrorScreen t={t} onRetry={() => void group.refetch()} />;
  if (expenseId && expense.isLoadingError)
    return <ErrorScreen t={t} onRetry={() => void expense.refetch()} />;
  return (
    <ExpenseForm
      key={formKey}
      group={group.data}
      initialExpense={expense.data}
      defaultRule={rules.data?.default}
      onReload={reload}
    />
  );
}

/** Member rows of the split table while loading (the member count is not known yet). */
const SKELETON_SPLIT_ROWS = 3;

/**
 * Loading state with ExpenseForm's layout: the real field labels (static text) over
 * placeholders of the same height as each input, the split table and the buttons.
 */
function ExpenseFormSkeleton({ editing }: { editing: boolean }) {
  const { t } = useTranslation();
  const field = (label: string, input: string) => (
    <View className='gap-1.5'>
      <Label>{label}</Label>
      <Skeleton className={input} />
    </View>
  );
  return (
    <Screen className='gap-5'>
      {editing ? <Skeleton className='h-4 w-2/3' /> : null}
      {field(t('expenses.amount'), 'h-16 w-full')}
      {field(t('expenses.description'), 'h-12 w-full')}
      <View className='gap-1.5'>
        <Label>{t('expenses.category')}</Label>
        <View className='flex-row items-center gap-2'>
          <Skeleton className='h-12 flex-1' />
          <Skeleton className='size-12' />
        </View>
      </View>
      <View className='flex-row gap-3'>
        <View className='flex-1'>{field(t('expenses.payer'), 'h-12 w-full')}</View>
        <View className='flex-1'>{field(t('expenses.when'), 'h-12 w-full')}</View>
      </View>
      <View className='overflow-hidden rounded-md border border-border'>
        <View className='min-h-14 flex-row items-center gap-2 border-b border-border bg-muted/40 px-2 py-1'>
          <View className='flex-1 flex-row items-center gap-1'>
            <CheckboxSkeleton />
            <Text className='font-semibold'>{t('expenses.split')}</Text>
          </View>
          <Skeleton className='h-12 flex-1' />
        </View>
        {Array.from({ length: SKELETON_SPLIT_ROWS }, (_, i) => (
          <View
            key={i}
            className={cn(
              'min-h-14 flex-row items-center gap-2 px-2',
              i < SKELETON_SPLIT_ROWS - 1 && 'border-b border-border',
            )}
          >
            <View className='flex-1 flex-row items-center gap-1'>
              <CheckboxSkeleton />
              <Skeleton className='h-4 w-2/3' />
            </View>
            <View className='flex-1 items-end'>
              <Skeleton className='h-5 w-16' />
            </View>
          </View>
        ))}
      </View>
      <Skeleton className='h-14 w-full rounded-sm' />
      {editing ? <Skeleton className='h-12 w-full rounded-sm' /> : null}
    </Screen>
  );
}

/** Same footprint as Checkbox: a 24dp box centred in its 40dp touch area. */
function CheckboxSkeleton() {
  return (
    <View className='size-10 items-center justify-center'>
      <Skeleton className='size-6' />
    </View>
  );
}

/**
 * The expense form. Field rules come from the API's ExpenseCreate (description length,
 * amount range, ids, date, split spec); the form adds its messages and the split table's
 * own check (percentages add up to 100 %, amounts add up to the total).
 */
function buildExpenseSchema(t: TFunction, showSplit: boolean) {
  const amountMessage = t('money.invalid');
  return z
    .object({
      description: trimmed(zExpenseCreate.shape.description, t('expenses.descriptionRequired')),
      // null while empty or unparseable (MoneyInput).
      amountCents: z
        .number()
        .nullable()
        .refine((cents) => zExpenseCreate.shape.amount_cents.safeParse(cents).success, amountMessage)
        .transform((cents) => cents ?? 0),
      payer: zExpenseCreate.shape.payer_member_id,
      expenseDate: zExpenseCreate.shape.expense_date,
      // '' = "Other" (no category).
      categoryId: z
        .string()
        .transform((id) => id || null)
        .pipe(zExpenseCreate.shape.category_id.unwrap()),
      split: z.custom<SplitFormState>(),
    })
    .refine((values) => !showSplit || splitProblem(values.split, values.amountCents) === null, {
      path: ['split'],
    })
    .refine((values) => !showSplit || zExpenseCreate.shape.split.safeParse(toSplitSpec(values.split)).success, {
      path: ['split'],
    });
}

type ExpenseFormValues = z.input<ReturnType<typeof buildExpenseSchema>>;

function ExpenseForm({
  group,
  initialExpense,
  defaultRule,
  onReload,
}: {
  group: Group;
  initialExpense?: Expense;
  defaultRule?: SplitRule;
  onReload: () => Promise<void>;
}) {
  // The version the form was opened with. The diff and `If-Match` are computed against it,
  // never against a newer copy refetched meanwhile: that would silently revert other
  // members' changes instead of getting a version conflict.
  const [expense] = useState(initialExpense);
  const { t } = useTranslation();
  const locale = currentMoneyLocale();
  const members = activeMembers(group);
  const everyone = members.map((m) => m.id);
  const categories = useCategories(group.id);
  const presets = useCategoryPresets(group.id);
  const create = useCreateExpense(group.id);
  const update = useUpdateExpense(group.id);
  const remove = useDeleteExpense(group.id);
  const qc = useQueryClient();
  // Stable per form: a double tap or a retry reuses the same id (idempotent POST).
  const [newId, setNewId] = useState(() => Crypto.randomUUID());
  const [recovering, setRecovering] = useState(false);
  const editing = expense !== undefined;
  // A locked group is read only: nothing can be added, edited or deleted.
  const readOnly = group.locked || (editing && !expense.can_edit);
  const today = todayIso(group.timezone);
  // Category presets pick the category of a new expense from its description until the
  // user chooses one by hand; edits never change the stored category on their own.
  const [categoryPicked, setCategoryPicked] = useState(editing);
  const [startSplit] = useState(() =>
    expense ? splitStateFromExpense(expense, everyone) : splitStateFromRule(defaultRule, everyone),
  );

  // Table rows: active members plus anyone who left but is still in a stored share
  // (shares are only ever added by the stored expense, so the start state is enough).
  const tableMembers = [...everyone, ...startSplit.included.filter((id) => !everyone.includes(id))];
  const showSplit = tableMembers.length > 1;

  const { control, handleSubmit, setValue, getValues, formState } = useZodForm(
    buildExpenseSchema(t, showSplit),
    {
      defaultValues: {
        description: expense?.description ?? '',
        amountCents: expense?.amount_cents ?? null,
        payer: expense?.payer_member_id ?? group.my_member_id,
        // The group's calendar day by default, not the device's (they differ abroad).
        expenseDate: expense?.expense_date ?? today,
        categoryId: expense?.category_id ?? '',
        split: startSplit,
      } satisfies ExpenseFormValues,
    },
  );
  const [categoryId, payer, expenseDate, amountCents, split] = useWatch({
    control,
    name: ['categoryId', 'payer', 'expenseDate', 'amountCents', 'split'],
  });
  const submitted = formState.isSubmitted;

  // After "Add category", select the category that appears in the list once it is created.
  // Own state is adjusted during render (react.dev "adjusting state when a prop changes");
  // only the form value, an external store, is synced in an effect.
  const [knownCategoryIds, setKnownCategoryIds] = useState<string[] | null>(null);
  const [createdCategoryId, setCreatedCategoryId] = useState<string | null>(null);
  const categoryList = categories.data ?? [];
  if (knownCategoryIds) {
    const created = categoryList.find((c) => !c.archived_at && !knownCategoryIds.includes(c.id));
    if (created) {
      setKnownCategoryIds(null);
      setCategoryPicked(true);
      setCreatedCategoryId(created.id);
    }
  }
  useEffect(() => {
    if (createdCategoryId) setValue('categoryId', createdCategoryId);
  }, [createdCategoryId, setValue]);

  const activeCategories = expenseFormCategories(categoryList, categoryId);
  const selectedCategory = activeCategories.find((c) => c.id === categoryId);
  const categoryOption = {
    value: categoryId || OTHER_CATEGORY,
    label: selectedCategory ? categoryLabel(selectedCategory, t) : t('categories.other'),
  };
  // Every category the group has not hidden plus "Other", always in alphabetical order.
  const categoryOptions = sortByLabel(
    [
      ...activeCategories.map((c) => ({
        value: c.id,
        label: categoryLabel(c, t),
        icon: categoryIcon(c),
      })),
      { value: OTHER_CATEGORY, label: t('categories.other'), icon: categoryIcon(null) },
    ],
    locale,
  );
  const payerOption = { value: payer, label: memberName(group, payer, t) };
  const busy = create.isPending || update.isPending || remove.isPending || recovering;

  const onDescriptionChange = (text: string, onChange: (text: string) => void) => {
    onChange(text);
    if (categoryPicked) return;
    const activeIds = new Set(expenseFormCategories(categoryList).map((c) => c.id));
    setValue('categoryId', matchCategoryPreset(text, presets.data, activeIds) ?? '');
  };

  const onCategoryChange = (value: string | undefined) => {
    setCategoryPicked(true);
    setValue('categoryId', !value || value === OTHER_CATEGORY ? '' : value);
  };

  const onAmountChange = (cents: number | null, onChange: (cents: number | null) => void) => {
    onChange(cents);
    // Typed amounts no longer add up to a new total: start again from equal amounts.
    const s = getValues('split');
    setValue(
      'split',
      { ...s, amounts: equalValues(cents ?? 0, s.included), locked: s.mode === 'amount' ? [] : s.locked },
      { shouldValidate: submitted },
    );
  };

  const addCategory = () => {
    setKnownCategoryIds(categoryList.map((c) => c.id));
    router.navigate({ pathname: '/group/[groupId]/category/new', params: { groupId: group.id } });
  };

  const onError = (error: unknown) => {
    const code = apiErrorCode(error);
    if (code === 'member_left') toast.error(t('expenses.memberLeft'));
    else if (code === 'invalid_payer') {
      // The chosen payer left the group while the form was open: reload the members.
      toast.error(t('common.memberGone'));
      void qc.invalidateQueries({ queryKey: queryKeys.group(group.id), exact: true });
    } else if (code === 'version_conflict') {
      showDialog({
        icon: RefreshCw,
        title: t('expenses.conflictTitle'),
        description: t('expenses.conflictBody'),
        buttons: [
          { label: t('common.cancel'), style: 'cancel' },
          {
            label: t('expenses.conflictReload'),
            onPress: () =>
              void onReload().catch((reloadError: unknown) => {
                console.warn('Failed to reload the expense after a version conflict', reloadError);
                toast.error(t('expenses.saveFailed'));
              }),
          },
        ],
      });
    } else toast.error(errorMessage(t, error, t('expenses.saveFailed')));
  };

  const onSuccess = () => router.back();

  /**
   * `id_conflict` on create: an earlier save with this id reached the server but its answer
   * was lost, and the form changed since, so the retry no longer matches it. Open the stored
   * expense for editing instead of failing on every retry (or duplicating it from a new form).
   */
  const recoverSavedExpense = async () => {
    setRecovering(true);
    try {
      const saved = await qc.fetchQuery(expenseQuery(group.id, newId));
      if (saved.deleted_at !== null) {
        // Saved and deleted since (deletes are soft, so the id stays taken): the next save
        // creates a new expense.
        setNewId(Crypto.randomUUID());
        toast.error(t('expenses.saveFailed'));
        return;
      }
      // The create's own onSuccess never ran: refresh the balance and lists now.
      void invalidateExpenseChange(qc, group.id);
      toast(t('expenses.alreadySaved'));
      router.replace({
        pathname: '/group/[groupId]/expense/[id]',
        params: { groupId: group.id, id: saved.id },
      });
    } catch (error) {
      console.warn('Failed to open the expense already saved with this id', error);
      // The id is taken outside this group: the next save creates a new expense.
      if (error instanceof ApiError && error.status === 404) setNewId(Crypto.randomUUID());
      toast.error(t('expenses.saveFailed'));
    } finally {
      setRecovering(false);
    }
  };

  const onSave = handleSubmit((values) => {
    if (!editing) {
      create.mutate(
        {
          id: newId,
          amount_cents: values.amountCents,
          description: values.description,
          category_id: values.categoryId,
          payer_member_id: values.payer,
          expense_date: values.expenseDate,
          // Untouched table (as the group rule set it up) = let the group/category rule decide.
          split:
            showSplit && splitSignature(values.split) !== splitSignature(startSplit)
              ? toSplitSpec(values.split)
              : undefined,
        },
        {
          onSuccess: () => {
            onSuccess();
            // First saved expense: a good moment to ask for the notification permission.
            void askOnceInContext().catch((error: unknown) =>
              console.warn('Failed to ask for the notification permission', error),
            );
          },
          onError: (error) => {
            if (apiErrorCode(error) === 'id_conflict') void recoverSavedExpense();
            else onError(error);
          },
        },
      );
      return;
    }
    const changes = expenseChanges(expense, {
      amountCents: values.amountCents,
      description: values.description,
      categoryId: values.categoryId,
      payerMemberId: values.payer,
      expenseDate: values.expenseDate,
      split: values.split,
      startSplit,
      showSplit,
    });
    if (Object.keys(changes).length === 0) {
      router.back();
      return;
    }
    update.mutate({ expense, changes }, { onSuccess, onError });
  });

  const onDelete = () => {
    if (!expense) return;
    showDialog({
      icon: Trash,
      title: t('expenses.deleteTitle'),
      description: t('expenses.deleteBody', { description: expense.description }),
      buttons: [
        { label: t('common.cancel'), style: 'cancel' },
        {
          label: t('common.delete'),
          style: 'destructive',
          onPress: () =>
            remove.mutate(expense, {
              onSuccess: () => router.back(),
              onError,
            }),
        },
      ],
    });
  };

  return (
    <Screen className='gap-5'>
      {group.locked ? <LockedNotice t={t} /> : null}
      {editing ? (
        <Text className='text-sm text-muted-foreground'>
          {t('expenses.addedBy', { name: userName(group, expense.created_by_user_id, t) })}
          {/* Edited = changed after creation (version 1 is the created one). Timestamps
              are not compared: created_at and updated_at may differ by a few ms on create. */}
          {expense.updated_by_user_id && expense.version > 1
            ? ` · ${t('expenses.editedBy', { name: userName(group, expense.updated_by_user_id, t) })}`
            : ''}
        </Text>
      ) : null}

      <FormField
        control={control}
        name='amountCents'
        label={t('expenses.amount')}
        render={({ field, fieldState, inputId }) => (
          <MoneyInput
            nativeID={inputId}
            size='lg'
            valueCents={field.value}
            onChangeCents={(cents) => onAmountChange(cents, field.onChange)}
            onBlur={field.onBlur}
            editable={!readOnly}
            autoFocus={!editing}
            accessibilityLabel={t('expenses.amount')}
            invalid={fieldState.invalid}
          />
        )}
      />

      <FormField
        control={control}
        name='description'
        label={t('expenses.description')}
        render={({ field, fieldState, inputId }) => (
          <Input
            aria-labelledby={`${inputId}-label`}
            value={field.value}
            onChangeText={(text) => onDescriptionChange(text, field.onChange)}
            onBlur={field.onBlur}
            placeholder={t('expenses.descriptionPlaceholder')}
            maxLength={140}
            editable={!readOnly}
            className={fieldState.error ? 'border-destructive' : undefined}
          />
        )}
      />

      <FormField
        control={control}
        name='categoryId'
        label={t('expenses.category')}
        render={({ inputId }) => (
          <View className='flex-row items-center gap-2'>
            <View className='flex-1'>
              <Select
                value={categoryOption}
                disabled={readOnly}
                onValueChange={(option) => onCategoryChange(option?.value)}
              >
                <SelectTrigger aria-labelledby={`${inputId}-label`} disabled={readOnly}>
                  <View className='flex-1 flex-row items-center gap-2'>
                    <Icon as={categoryIcon(selectedCategory)} size={18} className='text-primary' />
                    <SelectValue placeholder={t('categories.other')} />
                  </View>
                </SelectTrigger>
                <SelectContent>
                  <ScrollView className='max-h-80' keyboardShouldPersistTaps='handled'>
                    {categoryOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value} label={o.label}>
                        <Icon as={o.icon} size={18} className='text-primary' />
                      </SelectItem>
                    ))}
                  </ScrollView>
                </SelectContent>
              </Select>
            </View>
            <Button
              variant='outline'
              size='icon'
              className='size-12'
              disabled={readOnly}
              onPress={addCategory}
              accessibilityLabel={t('expenses.addCategory')}
            >
              <Icon as={Plus} size={20} />
            </Button>
          </View>
        )}
      />

      <View className='flex-row gap-3'>
        <FormField
          control={control}
          name='payer'
          label={t('expenses.payer')}
          className='flex-1'
          render={({ field, inputId }) => (
            <Select
              value={payerOption}
              disabled={readOnly}
              onValueChange={(option) => option && field.onChange(option.value)}
            >
              <SelectTrigger aria-labelledby={`${inputId}-label`} disabled={readOnly}>
                <SelectValue placeholder={t('home.you')} />
              </SelectTrigger>
              <SelectContent>
                {members.map((m) => (
                  <SelectItem key={m.id} value={m.id} label={memberName(group, m.id, t)} />
                ))}
              </SelectContent>
            </Select>
          )}
        />
        <FormField
          control={control}
          name='expenseDate'
          label={t('expenses.when')}
          className='flex-1'
          render={({ field }) => (
            <DateInput
              value={field.value}
              onChange={field.onChange}
              maximumDate={today > expenseDate ? today : expenseDate}
              locale={locale}
              accessibilityLabel={t('expenses.when')}
              disabled={readOnly}
            />
          )}
        />
      </View>

      {showSplit ? (
        <SplitTable
          group={group}
          memberIds={tableMembers}
          state={split}
          onChange={(next) => setValue('split', next, { shouldValidate: submitted })}
          amountCents={amountCents}
          readOnly={readOnly}
          submitted={submitted}
        />
      ) : null}

      <Button size='lg' disabled={busy || readOnly} onPress={() => void onSave()}>
        <Text>{t('common.save')}</Text>
      </Button>
      {editing && !readOnly ? (
        <Button variant='destructive' disabled={busy} onPress={onDelete}>
          <Text>{t('common.delete')}</Text>
        </Button>
      ) : null}
      {editing ? <ExpenseHistoryCard group={group} expense={expense} /> : null}
    </Screen>
  );
}
