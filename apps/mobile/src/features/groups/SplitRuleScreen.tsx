import { zBasisPointsShare, zEqualSplit, zPercentagesSplit } from '@split-ranch/api-client/zod';
import { BASIS_POINTS_TOTAL } from '@split-ranch/domain';
import { router } from 'expo-router';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { PercentInput } from '@/components/PercentInput';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { currentMoneyLocale } from '@/i18n';
import { formatPercent } from '@/lib/money';
import { cn } from '@/lib/utils';
import { isOneOf } from '@/lib/one-of';
import { errorMessage } from '@/lib/api';
import { useZodForm } from '@/lib/forms';
import { useGroup, useSetDefaultRule, useSplitRules } from './api';
import { activeMembers, ErrorScreen, LoadingScreen, memberName } from './components';
import { useGroupId } from './route';
import { equalValues, rebalance, sumOf } from './split-form';
import {
  ruleFormFromRule,
  ruleMembersChanged,
  ruleProblem,
  ruleSignature,
  toRule,
  type RuleFormState,
  type RuleMode,
} from './split-rule';
import type { Group, SplitRule } from './types';

const RULE_MODES = ['equal', 'custom'] as const satisfies readonly RuleMode[];

/** The group's default split rule: equal parts or a percentage per member. Any member. */
export function SplitRuleScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const group = useGroup(groupId);
  const rules = useSplitRules(groupId);
  if (group.isPending || rules.isPending) return <LoadingScreen />;
  if (group.isLoadingError || rules.isLoadingError)
    return (
      <ErrorScreen
        t={t}
        onRetry={() => {
          void group.refetch();
          void rules.refetch();
        }}
      />
    );
  return <RuleEditor group={group.data} rule={rules.data.default} />;
}

/**
 * The rule form, sent as the API's split spec: percentages must add up to 100 % (checked
 * with `ruleProblem`, the same helper that drives the live hint), and the result must be a
 * valid "equal" or "percentages" spec for the API.
 */
function buildSchema(everyone: readonly string[]) {
  return z
    .object({
      mode: z.enum(RULE_MODES),
      percents: z.record(z.string(), zBasisPointsShare.shape.basis_points),
      locked: z.array(z.string()),
    })
    .refine((state) => ruleProblem(state, everyone) === null, { path: ['percents'] })
    .transform((state) => toRule(state, everyone))
    .pipe(z.discriminatedUnion('split_type', [zEqualSplit, zPercentagesSplit]));
}

function RuleEditor({ group, rule }: { group: Group; rule: SplitRule }) {
  const { t } = useTranslation();
  const locale = currentMoneyLocale();
  const everyone = activeMembers(group).map((m) => m.id);
  const save = useSetDefaultRule(group.id);
  const { control, handleSubmit, setValue, getValues, formState } = useZodForm(buildSchema(everyone), {
    defaultValues: ruleFormFromRule(rule, everyone),
  });
  const [mode, percents, locked] = useWatch({ control, name: ['mode', 'percents', 'locked'] });
  const state: RuleFormState = { mode, percents, locked };
  const submitted = formState.isSubmitted;
  const membersChanged = ruleMembersChanged(rule, everyone);
  const problem = ruleProblem(state, everyone);
  const unchanged = ruleSignature(toRule(state, everyone)) === ruleSignature(rule) && !membersChanged;

  const setMode = (mode: RuleMode) => {
    const current = getValues();
    if (mode === current.mode) return;
    // A fresh custom rule starts from equal percentages.
    if (mode === 'custom' && current.mode === 'equal') {
      setValue('percents', equalValues(BASIS_POINTS_TOTAL, everyone));
      setValue('locked', []);
    }
    setValue('mode', mode);
  };

  const setPercent = (id: string, bps: number) => {
    const current = getValues();
    const r = rebalance(current.percents, everyone, current.locked, id, bps, BASIS_POINTS_TOTAL);
    setValue('percents', r.values, { shouldValidate: submitted });
    setValue('locked', r.locked);
  };

  const onSave = handleSubmit((spec) => {
    if (save.isPending) return;
    save.mutate(spec, {
      onSuccess: () => router.back(),
      onError: (error) => toast.error(errorMessage(t, error, t('rule.saveFailed'))),
    });
  });

  return (
    <Screen>
      <Text className='text-sm text-muted-foreground'>{t('rule.intro')}</Text>

      <ToggleGroup
        type='single'
        variant='outline'
        value={state.mode}
        onValueChange={(v) => isOneOf(RULE_MODES, v) && setMode(v)}
        className='w-full'>
        {RULE_MODES.map((mode, i) => (
          <ToggleGroupItem
            key={mode}
            value={mode}
            isFirst={i === 0}
            isLast={i === RULE_MODES.length - 1}
            className='flex-1'>
            <Text>{t(`rule.mode.${mode}`)}</Text>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <Card>
        <CardHeader>
          <CardTitle>{t(`rule.mode.${state.mode}`)}</CardTitle>
          <CardDescription>{t(`rule.hint.${state.mode}`)}</CardDescription>
        </CardHeader>
        <CardContent className='gap-1'>
          {everyone.map((id) => {
            const name = memberName(group, id, t);
            return (
              <View key={id} className='min-h-14 flex-row items-center gap-3'>
                <Text className='flex-1' numberOfLines={1}>
                  {name}
                </Text>
                {state.mode === 'custom' ? (
                  <PercentInput
                    className='w-28'
                    valueBasisPoints={state.percents[id] ?? 0}
                    onChangeBasisPoints={(bps) => setPercent(id, bps)}
                    locale={locale}
                    accessibilityLabel={t('expenses.percentOf', { name })}
                    invalid={submitted && problem === 'percent_sum'}
                  />
                ) : (
                  <Text className='tabular-nums text-muted-foreground'>
                    {formatPercent(state.percents[id] ?? 0, locale)}{' '}
                    %
                  </Text>
                )}
              </View>
            );
          })}
          {problem === 'percent_sum' ? (
            <Text className={cn('pt-2 text-sm', submitted ? 'text-destructive' : 'text-muted-foreground')}>
              {t('expenses.percentSum', {
                current: formatPercent(sumOf(state.percents, everyone), locale),
              })}
            </Text>
          ) : null}
          {membersChanged ? (
            <Text className='pt-2 text-sm text-muted-foreground'>{t('rule.membersChanged')}</Text>
          ) : null}
        </CardContent>
      </Card>

      <Text className='text-sm text-muted-foreground'>{t('rule.onlyNew')}</Text>

      <Button size='lg' disabled={save.isPending || unchanged} onPress={() => void onSave()}>
        <Text>{t('common.save')}</Text>
      </Button>
    </Screen>
  );
}
