import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Collapsible, CollapsibleChevron } from '@/components/Collapsible';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { displayMoney } from '@/lib/money';
import { spokenMoney } from '@/lib/money/spoken';
import { useCategories, useExpenseRevisions } from './api';
import { categoryLabels } from './categories';
import { memberName, userName } from './components';
import { dayLabel, instantLabel } from './dates';
import { historyEntries, type HistoryEntry, type RevisionChange } from './expense-history';
import type { Expense, Group } from './types';

/** Placeholder rows while the history loads. */
const SKELETON_ENTRIES = 2;

/**
 * Who created, edited or deleted the expense and what each edit changed, at the bottom of
 * the expense screen. Folded by default; the history is only fetched once it is opened.
 */
export function ExpenseHistoryCard({ group, expense }: { group: Group; expense: Expense }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const revisions = useExpenseRevisions(group.id, expense.id, expanded);
  const edits = expense.version - 1;

  return (
    <Card className='gap-0 py-0'>
      <Pressable
        role='button'
        aria-expanded={expanded}
        accessibilityHint={t(expanded ? 'expenses.history.collapse' : 'expenses.history.expand')}
        onPress={() => setExpanded((v) => !v)}
        className='flex-row items-center gap-3 px-4 py-3 active:opacity-70'
      >
        <View className='flex-1 gap-0.5'>
          <Text className='font-semibold' role='heading'>
            {t('expenses.history.title')}
          </Text>
          <Text className='text-sm text-muted-foreground'>
            {edits > 0 ? t('expenses.history.edited', { count: edits }) : t('expenses.history.neverEdited')}
          </Text>
        </View>
        <CollapsibleChevron expanded={expanded} />
      </Pressable>
      <Collapsible expanded={expanded}>
        <Separator />
        <CardContent className='gap-3 px-4 py-3'>
          {revisions.isPending ? (
            Array.from({ length: SKELETON_ENTRIES }, (_, i) => (
              <View key={i} className='gap-1.5'>
                <Skeleton className='h-4 w-1/3' />
                <Skeleton className='h-4 w-2/3' />
              </View>
            ))
          ) : revisions.isError ? (
            <View className='gap-2'>
              <Text className='text-sm text-muted-foreground'>{t('expenses.history.loadFailed')}</Text>
              <Button variant='outline' size='sm' className='self-start' onPress={() => void revisions.refetch()}>
                <Text>{t('common.retry')}</Text>
              </Button>
            </View>
          ) : (
            historyEntries(revisions.data).map((entry) => (
              <HistoryRow key={entry.revision.id} group={group} entry={entry} />
            ))
          )}
        </CardContent>
      </Collapsible>
    </Card>
  );
}

function HistoryRow({ group, entry }: { group: Group; entry: HistoryEntry }) {
  const { t } = useTranslation();
  const categories = useCategories(group.id);
  const labels = categoryLabels(categories.data, t);
  const locale = currentMoneyLocale();
  const { revision, changes } = entry;

  return (
    <View className='gap-0.5'>
      <Text className='font-medium'>{t(`expenses.history.action.${revision.action}`)}</Text>
      <Text className='text-sm text-muted-foreground'>
        {userName(group, revision.actor_user_id, t)} ·{' '}
        {instantLabel(revision.created_at, locale, group.timezone)}
      </Text>
      {changes.map((change) => {
        const line = changeLine(change, { group, t, locale, categories: labels });
        return (
          <Text key={change.field} className='text-sm' accessibilityLabel={line.spoken}>
            {line.text}
          </Text>
        );
      })}
      {revision.reason ? (
        <Text className='text-sm'>{t('expenses.history.reason', { reason: revision.reason })}</Text>
      ) : null}
    </View>
  );
}

interface LineContext {
  group: Group;
  t: TFunction;
  locale: string;
  categories: Map<string, string>;
}

/** Text of one change ("Importe: 30,00 € → 45,00 €") and how a screen reader says it. */
function changeLine(change: RevisionChange, { group, t, locale, categories }: LineContext) {
  const pair = (field: string, from: string, to: string, spokenFrom = from, spokenTo = to) => ({
    text: t('expenses.history.change', { field, from, to }),
    spoken: t('expenses.history.changeSpoken', { field, from: spokenFrom, to: spokenTo }),
  });
  const single = (key: 'splitChanged' | 'notesChanged') => {
    const text = t(`expenses.history.${key}`);
    return { text, spoken: text };
  };
  const category = (id: string | null) => (id ? categories.get(id) : undefined) ?? t('categories.other');

  switch (change.field) {
    case 'amount':
      return pair(
        t('expenses.amount'),
        displayMoney(change.from, locale),
        displayMoney(change.to, locale),
        spokenMoney(change.from, t),
        spokenMoney(change.to, t),
      );
    case 'description':
      return pair(t('expenses.description'), `«${change.from}»`, `«${change.to}»`, change.from, change.to);
    case 'category':
      return pair(t('expenses.category'), category(change.from), category(change.to));
    case 'payer':
      return pair(t('expenses.payer'), memberName(group, change.from, t), memberName(group, change.to, t));
    case 'date':
      return pair(t('expenses.history.date'), dayLabel(change.from, locale), dayLabel(change.to, locale));
    case 'split':
      return single('splitChanged');
    case 'notes':
      return single('notesChanged');
  }
}
