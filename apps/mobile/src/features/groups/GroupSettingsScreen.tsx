import { zGroupCreate, zGroupDeleteIn } from '@split-ranch/api-client/zod';
import { router } from 'expo-router';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Eye from 'lucide-react-native/icons/eye';
import LogOut from 'lucide-react-native/icons/log-out';
import Percent from 'lucide-react-native/icons/percent';
import Repeat from 'lucide-react-native/icons/repeat';
import Share2 from 'lucide-react-native/icons/share-2';
import Tags from 'lucide-react-native/icons/tags';
import UserMinus from 'lucide-react-native/icons/user-minus';
import Wand2 from 'lucide-react-native/icons/wand-sparkles';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Share, View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { showDialog } from '@/components/AppDialog';
import { FormField } from '@/components/FormField';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { formatPercent } from '@/lib/money';
import { apiErrorCode, errorMessage } from '@/lib/api';
import { trimmed, useZodForm } from '@/lib/forms';
import {
  useCreateInvitation,
  useDeleteGroup,
  useGroup,
  useLeaveGroup,
  useRemoveMember,
  useRenameGroup,
  useSplitRules,
  useUpdateGroupOptions,
  type GroupOptions,
} from './api';
import { activeMembers, ErrorScreen, LoadingScreen, memberName } from './components';
import { useGroupId } from './route';
import { SheetsCard } from './SheetsCard';
import type { Group, SplitRule } from './types';

/** Name, members, invite code and options (any member); remove members and delete (admin only). */
export function GroupSettingsScreen() {
  const { t } = useTranslation();
  const group = useGroup(useGroupId());
  if (group.isPending) return <LoadingScreen />;
  if (group.isLoadingError) return <ErrorScreen t={t} onRetry={() => void group.refetch()} />;
  return <Settings group={group.data} />;
}

function Settings({ group }: { group: Group }) {
  const { t } = useTranslation();
  const isAdmin = group.my_role === 'admin';
  const invite = useCreateInvitation(group.id);
  const leave = useLeaveGroup(group.id);
  const removeMember = useRemoveMember(group.id);
  const rules = useSplitRules(group.id);

  const balanceError = (error: unknown) =>
    toast.error(
      apiErrorCode(error) === 'member_has_open_balance' ||
        apiErrorCode(error) === 'group_has_open_balances'
        ? t('group.settleFirst')
        : errorMessage(t, error, t('common.error')),
    );

  const onInvite = () =>
    invite.mutate(undefined, {
      onSuccess: async (inv) => {
        try {
          await Share.share({
            message: t('group.inviteMessage', { name: group.name, code: inv.code }),
          });
        } catch (error) {
          console.warn('Share failed', error);
        }
      },
      onError: (error) => toast.error(errorMessage(t, error, t('group.inviteFailed'))),
    });

  const onLeave = () =>
    showDialog({
      icon: LogOut,
      title: t('group.leaveTitle', { name: group.name }),
      description: t('group.leaveBody'),
      buttons: [
        { label: t('common.cancel'), style: 'cancel' },
        {
          label: t('group.leave'),
          style: 'destructive',
          // The group screens behind this one are gone for this user: back to the group list.
          onPress: () =>
            leave.mutate(undefined, {
              onSuccess: () => router.dismissTo('/'),
              onError: balanceError,
            }),
        },
      ],
    });

  const onRemove = (memberId: string) =>
    showDialog({
      icon: UserMinus,
      title: t('group.removeTitle', { name: memberName(group, memberId, t) }),
      description: t('group.removeBody'),
      buttons: [
        { label: t('common.cancel'), style: 'cancel' },
        {
          label: t('group.remove'),
          style: 'destructive',
          onPress: () => removeMember.mutate(memberId, { onError: balanceError }),
        },
      ],
    });

  return (
    <Screen>
      <Card>
        <CardHeader>
          <CardTitle>{t('group.name')}</CardTitle>
        </CardHeader>
        <CardContent>
          <RenameGroupForm group={group} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className='flex-row items-center justify-between'>
          <CardTitle>{t('home.members')}</CardTitle>
          <Button variant='ghost' size='sm' disabled={invite.isPending} onPress={onInvite}>
            <Icon as={Share2} size={18} />
            <Text>{t('group.invite')}</Text>
          </Button>
        </CardHeader>
        <CardContent>
          {activeMembers(group).map((m) => (
            <View key={m.id} className='flex-row items-center justify-between py-1'>
              <View>
                <Text>{memberName(group, m.id, t)}</Text>
                {m.role === 'admin' ? (
                  <Text className='text-sm text-muted-foreground'>{t('group.admin')}</Text>
                ) : null}
              </View>
              {isAdmin && m.id !== group.my_member_id ? (
                <Button
                  variant='ghost'
                  size='icon'
                  accessibilityLabel={t('group.removeTitle', { name: memberName(group, m.id, t) })}
                  onPress={() => onRemove(m.id)}
                >
                  <Icon as={UserMinus} size={18} />
                </Button>
              ) : null}
              {m.id === group.my_member_id ? (
                <Button variant='ghost' size='sm' disabled={leave.isPending} onPress={onLeave}>
                  <Icon as={LogOut} size={18} className='text-destructive' />
                  <Text className='text-destructive'>{t('group.leave')}</Text>
                </Button>
              ) : null}
            </View>
          ))}
          <Text className='pt-2 text-sm text-muted-foreground'>{t('group.inviteHint')}</Text>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('rule.title')}</CardTitle>
          <CardDescription>
            {rules.data ? (
              <RuleSummary group={group} rule={rules.data.default} />
            ) : (
              t('rule.settingsHint')
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            variant='outline'
            onPress={() =>
              router.navigate({
                pathname: '/group/[groupId]/split-rule',
                params: { groupId: group.id },
              })
            }
          >
            <Icon as={Percent} size={18} />
            <Text>{t('rule.edit')}</Text>
            <Icon as={ChevronRight} size={18} className='ml-auto' />
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('categories.title')}</CardTitle>
          <CardDescription>{t('categories.settingsHint')}</CardDescription>
        </CardHeader>
        <CardContent className='gap-3'>
          <Button
            variant='outline'
            onPress={() =>
              router.navigate({
                pathname: '/group/[groupId]/categories',
                params: { groupId: group.id },
              })
            }
          >
            <Icon as={Tags} size={18} />
            <Text>{t('categories.listTitle')}</Text>
            <Icon as={ChevronRight} size={18} className='ml-auto' />
          </Button>
          <Button
            variant='outline'
            onPress={() =>
              router.navigate({
                pathname: '/group/[groupId]/category-presets',
                params: { groupId: group.id },
              })
            }
          >
            <Icon as={Wand2} size={18} />
            <Text>{t('group.presets')}</Text>
            <Icon as={ChevronRight} size={18} className='ml-auto' />
          </Button>
          <Button
            variant='outline'
            onPress={() =>
              router.navigate({
                pathname: '/group/[groupId]/category-cost-types',
                params: { groupId: group.id },
              })
            }
          >
            <Icon as={Repeat} size={18} />
            <Text>{t('categories.costTypesTitle')}</Text>
            <Icon as={ChevronRight} size={18} className='ml-auto' />
          </Button>
          <Button
            variant='outline'
            onPress={() =>
              router.navigate({
                pathname: '/group/[groupId]/category-visibility',
                params: { groupId: group.id },
              })
            }
          >
            <Icon as={Eye} size={18} />
            <Text>{t('categories.visibilityTitle')}</Text>
            <Icon as={ChevronRight} size={18} className='ml-auto' />
          </Button>
        </CardContent>
      </Card>

      <OptionsCard group={group} />

      <SheetsCard group={group} />

      {isAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('group.deleteTitle')}</CardTitle>
            <CardDescription>{t('group.deleteBody', { name: group.name })}</CardDescription>
          </CardHeader>
          <CardContent>
            <DeleteGroupForm group={group} onError={balanceError} />
          </CardContent>
        </Card>
      ) : null}
    </Screen>
  );
}

/**
 * Group options as switches (any member). The switch shows the value being saved while the
 * request runs, and falls back to the group's value if it fails.
 */
export function OptionsCard({ group }: { group: Group }) {
  const { t } = useTranslation();
  const update = useUpdateGroupOptions(group.id);
  // While a request runs, the option it changes shows the value being saved.
  const shown = (key: keyof GroupOptions): boolean =>
    (update.isPending ? update.variables[key] : undefined) ?? group[key];
  const set = (key: keyof GroupOptions, checked: boolean) =>
    update.mutate(
      { [key]: checked },
      { onError: (error) => toast.error(errorMessage(t, error, t('group.optionsFailed'))) },
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('group.options')}</CardTitle>
      </CardHeader>
      <CardContent className='gap-5'>
        <OptionRow
          label={t('group.confirmPayments')}
          hint={t('group.confirmPaymentsHint')}
          checked={shown('require_payment_confirmation')}
          disabled={update.isPending}
          onChange={(checked) => set('require_payment_confirmation', checked)}
        />
        <OptionRow
          label={t('group.lockGroup')}
          hint={t('group.lockGroupHint')}
          checked={shown('locked')}
          disabled={update.isPending}
          onChange={(checked) => set('locked', checked)}
        />
      </CardContent>
    </Card>
  );
}

/**
 * One option: label and hint on the left, the switch on the right (the label toggles too).
 * The switch is centred on the label line, not on label + hint; the hint keeps the
 * label's column width (the spacer matches the switch's `w-8`).
 */
function OptionRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <View className='gap-0.5'>
      <View className='flex-row items-start gap-4'>
        <View className='flex-1'>
          <Label disabled={disabled} onPress={() => !disabled && onChange(!checked)}>
            {label}
          </Label>
        </View>
        <Switch
          checked={checked}
          disabled={disabled}
          onCheckedChange={onChange}
          accessibilityLabel={label}
        />
      </View>
      <View className='flex-row gap-4'>
        <Text className='flex-1 text-sm text-muted-foreground'>{hint}</Text>
        <View className='w-8' />
      </View>
    </View>
  );
}

const renameSchema = z.object({ name: trimmed(zGroupCreate.shape.name) });

/** Rename the group; saving is offered only once the name changed. */
function RenameGroupForm({ group }: { group: Group }) {
  const { t } = useTranslation();
  const rename = useRenameGroup(group.id);
  const { control, handleSubmit } = useZodForm(renameSchema, {
    defaultValues: { name: group.name },
  });
  const name = useWatch({ control, name: 'name' });
  const submit = handleSubmit((values) =>
    rename.mutate(values.name, {
      onError: (error) => toast.error(errorMessage(t, error, t('common.error'))),
    }),
  );
  return (
    <View className='gap-3'>
      <FormField
        control={control}
        name='name'
        label={t('group.name')}
        render={({ field, fieldState, inputId }) => (
          <Input
            aria-labelledby={`${inputId}-label`}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            maxLength={80}
            className={fieldState.error ? 'border-destructive' : undefined}
          />
        )}
      />
      <Button
        variant='outline'
        disabled={rename.isPending || name.trim() === group.name}
        onPress={() => void submit()}
      >
        <Text>{t('common.save')}</Text>
      </Button>
    </View>
  );
}

/**
 * The typed name must match the group's. Trimmed on both sides like the API: names saved
 * with surrounding spaces (before names were trimmed) must still be deletable.
 */
function deleteSchema(groupName: string) {
  return z.object({
    confirm_name: trimmed(zGroupDeleteIn.shape.confirm_name).refine(
      (name) => name === groupName.trim(),
    ),
  });
}

/** Admin only: delete the group after typing its name (the button stays off until it matches). */
function DeleteGroupForm({ group, onError }: { group: Group; onError: (error: unknown) => void }) {
  const { t } = useTranslation();
  const deleteGroup = useDeleteGroup(group.id);
  const schema = deleteSchema(group.name);
  const { control, handleSubmit } = useZodForm(schema, { defaultValues: { confirm_name: '' } });
  const typed = useWatch({ control, name: 'confirm_name' });
  const matches = schema.safeParse({ confirm_name: typed }).success;
  const submit = handleSubmit((values) =>
    deleteGroup.mutate(values.confirm_name, { onSuccess: () => router.dismissTo('/'), onError }),
  );
  return (
    <View className='gap-3'>
      <FormField
        control={control}
        name='confirm_name'
        label={t('group.deleteConfirm')}
        render={({ field, inputId }) => (
          <Input
            aria-labelledby={`${inputId}-label`}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
          />
        )}
      />
      <Button
        variant='destructive'
        disabled={deleteGroup.isPending || !matches}
        onPress={() => void submit()}
      >
        <Text>{t('group.delete')}</Text>
      </Button>
    </View>
  );
}

/** "Equal parts" or "Custom: You 60 %, Ana 40 %" (members who left are not listed). */
function RuleSummary({ group, rule }: { group: Group; rule: SplitRule }) {
  const { t } = useTranslation();
  if (rule.split_type !== 'percentages') return t('rule.summaryEqual');
  const locale = currentMoneyLocale();
  const active = new Set(activeMembers(group).map((m) => m.id));
  const parts = rule.shares
    .filter((s) => active.has(s.member_id))
    .map((s) => `${memberName(group, s.member_id, t)} ${formatPercent(s.basis_points, locale)} %`);
  return t('rule.summaryCustom', { parts: parts.join(', ') });
}
