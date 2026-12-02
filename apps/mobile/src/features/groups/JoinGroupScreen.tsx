import { router } from 'expo-router';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { apiErrorCode, errorMessage } from '@/lib/api';
import { useZodForm } from '@/lib/forms';
import { useAcceptInvitation } from './api';
import { invitationCode } from './invitation';

/** The code goes in the URL path (no request body): what was typed or pasted, reduced to the code. */
function buildSchema(t: TFunction) {
  return z.object({
    code: z
      .string()
      .transform(invitationCode)
      .pipe(z.string().min(1, t('groups.codeMissing'))),
  });
}

/** Join with an invitation code, then straight into the group (the form leaves the back stack). */
export function JoinGroupScreen() {
  const { t } = useTranslation();
  const accept = useAcceptInvitation();
  const { control, handleSubmit } = useZodForm(buildSchema(t), { defaultValues: { code: '' } });

  const submit = handleSubmit(({ code }) =>
    accept.mutate(code, {
      onSuccess: (group) => router.replace({ pathname: '/group/[groupId]', params: { groupId: group.id } }),
      onError: (error) =>
        toast.error(
          apiErrorCode(error) === 'already_member'
            ? t('groups.alreadyMember')
            : errorMessage(t, error, t('groups.joinFailed')),
        ),
    }),
  );

  return (
    <Screen>
      <Text className='text-muted-foreground'>{t('groups.joinBody')}</Text>
      <FormField
        control={control}
        name='code'
        label={t('groups.code')}
        render={({ field, fieldState, inputId }) => (
          <Input
            aria-labelledby={`${inputId}-label`}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            autoCapitalize='characters'
            autoCorrect={false}
            maxLength={80}
            autoFocus
            returnKeyType='done'
            onSubmitEditing={() => !accept.isPending && void submit()}
            className={fieldState.error ? 'border-destructive' : undefined}
          />
        )}
      />
      <Button size='lg' disabled={accept.isPending} onPress={() => void submit()}>
        <Text>{t('groups.join')}</Text>
      </Button>
    </Screen>
  );
}
