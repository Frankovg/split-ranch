import { zGroupCreate } from '@split-ranch/api-client/zod';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { errorMessage } from '@/lib/api';
import { trimmed, useZodForm } from '@/lib/forms';
import { useCreateGroup } from './api';

const schema = z.object({ name: trimmed(zGroupCreate.shape.name) });

/** New group: a name, then straight into the group (the form leaves the back stack). */
export function CreateGroupScreen() {
  const { t } = useTranslation();
  const create = useCreateGroup();
  const { control, handleSubmit } = useZodForm(schema, { defaultValues: { name: '' } });

  const submit = handleSubmit(({ name }) =>
    create.mutate(name, {
      onSuccess: (group) => router.replace({ pathname: '/group/[groupId]', params: { groupId: group.id } }),
      onError: (error) => toast.error(errorMessage(t, error, t('groups.createFailed'))),
    }),
  );

  return (
    <Screen>
      <Text className='text-muted-foreground'>{t('groups.createBody')}</Text>
      <FormField
        control={control}
        name='name'
        label={t('groups.name')}
        render={({ field, fieldState, inputId }) => (
          <Input
            aria-labelledby={`${inputId}-label`}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            placeholder={t('groups.namePlaceholder')}
            maxLength={80}
            autoFocus
            returnKeyType='done'
            onSubmitEditing={() => !create.isPending && void submit()}
            className={fieldState.error ? 'border-destructive' : undefined}
          />
        )}
      />
      <Button size='lg' disabled={create.isPending} onPress={() => void submit()}>
        <Text>{t('groups.create')}</Text>
      </Button>
    </Screen>
  );
}
