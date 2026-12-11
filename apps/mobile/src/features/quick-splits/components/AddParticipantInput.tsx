import type { TFunction } from 'i18next';
import Plus from 'lucide-react-native/icons/plus';
import { Controller } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Text } from '@/components/ui/text';
import { useZodForm } from '@/lib/forms';
import { useQuickSplitsStore } from '@/stores/quick-splits';
import { isDuplicateName, normaliseName } from '../model';
import type { QuickEvent } from '../types';

/**
 * A participant name: normalised like the model stores it, not blank, and not already in the
 * event (case ignored).
 */
function nameSchema(t: TFunction, event: QuickEvent) {
  return z
    .string()
    .transform(normaliseName)
    .pipe(z.string().min(1, t('form.required')))
    .refine((name) => !isDuplicateName(event, name), t('quick.duplicateName'));
}

/** Name field + button to add a participant to the event. */
export function AddParticipantInput({ event }: { event: QuickEvent }) {
  const { t } = useTranslation();
  const addParticipant = useQuickSplitsStore((s) => s.addParticipant);
  const { control, handleSubmit, reset, formState } = useZodForm(
    z.object({ name: nameSchema(t, event) }),
    { mode: 'onChange', defaultValues: { name: '' } },
  );

  const onAdd = handleSubmit(({ name }) => {
    if (addParticipant(event.id, name)) reset({ name: '' });
  });

  return (
    <View className='gap-1.5'>
      <Label nativeID='quick-add-participant'>{t('quick.addParticipant')}</Label>
      <View className='flex-row items-start gap-2'>
        <Controller
          control={control}
          name='name'
          render={({ field, fieldState }) => (
            <View className='flex-1 gap-1'>
              <Input
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                placeholder={t('quick.participantPlaceholder')}
                aria-labelledby='quick-add-participant'
                onSubmitEditing={() => void onAdd()}
                submitBehavior='submit'
                returnKeyType='done'
                aria-invalid={fieldState.invalid}
              />
              {/* Only "already in the list" is worth saying while typing; empty just disables the button. */}
              {fieldState.error && field.value.trim() !== '' ? (
                <Text className='text-sm text-destructive'>{fieldState.error.message}</Text>
              ) : null}
            </View>
          )}
        />
        <Button
          size='icon'
          onPress={() => void onAdd()}
          disabled={!formState.isValid}
          accessibilityLabel={t('quick.addParticipant')}
        >
          <Icon as={Plus} size={22} />
        </Button>
      </View>
    </View>
  );
}
