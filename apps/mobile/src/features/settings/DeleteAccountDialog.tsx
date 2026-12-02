import { zMeDeleteIn } from '@split-ranch/api-client/zod';
import { useMutation } from '@tanstack/react-query';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { signOut } from '@/features/auth/google';
import { api, apiErrorCode, ApiError, unwrap, errorMessage } from '@/lib/api';
import { useZodForm } from '@/lib/forms';

/** Groups the API lists in `409 account_has_open_balances`. */
function unsettledGroups(error: unknown): string[] {
  if (apiErrorCode(error) !== 'account_has_open_balances' || !(error instanceof ApiError)) return [];
  const groups = (error.body as { groups?: { group_name?: unknown }[] }).groups ?? [];
  return groups.map((g) => (typeof g.group_name === 'string' ? g.group_name : '')).filter(Boolean);
}

/**
 * Confirms account deletion by typing a word. The API refuses while any group has an open
 * balance; on success this device signs out (the server already dropped its push token).
 */
export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const word = t('settings.deleteWord');
  // The user types the word in their language; the API gets its fixed confirmation literal.
  const schema = z.object({
    confirm: z
      .string()
      .refine((typed) => typed.trim().toUpperCase() === word)
      .transform(() => zMeDeleteIn.shape.confirm.value),
  });
  const { control, handleSubmit } = useZodForm(schema, { defaultValues: { confirm: '' } });
  const typed = useWatch({ control, name: 'confirm' });
  const matches = schema.safeParse({ confirm: typed }).success;
  const remove = useMutation({
    mutationFn: (body: z.output<typeof schema>) => unwrap(api.DELETE('/v1/me', { body })),
    onSuccess: async () => {
      toast.success(t('settings.deleted'));
      await signOut('local');
    },
    onError: (error) => {
      if (unsettledGroups(error).length === 0) toast.error(errorMessage(t, error, t('settings.deleteFailed')));
    },
  });
  const blocking = unsettledGroups(remove.error);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('settings.deleteTitle')}</DialogTitle>
          <DialogDescription>{t('settings.deleteBody')}</DialogDescription>
        </DialogHeader>
        {blocking.length > 0 ? (
          <View className='gap-1 rounded-lg border border-warning p-3'>
            <Text className='font-medium'>{t('settings.deleteSettleFirst')}</Text>
            {blocking.map((name) => (
              <Text key={name} className='text-muted-foreground'>
                • {name}
              </Text>
            ))}
          </View>
        ) : null}
        <FormField
          control={control}
          name='confirm'
          label={t('settings.deleteConfirmLabel', { word })}
          render={({ field, inputId }) => (
            <Input
              aria-labelledby={`${inputId}-label`}
              autoCapitalize='characters'
              autoCorrect={false}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
            />
          )}
        />
        <DialogFooter>
          <Button variant='outline' onPress={onClose}>
            <Text>{t('common.cancel')}</Text>
          </Button>
          <Button
            variant='destructive'
            disabled={remove.isPending || !matches}
            onPress={() => void handleSubmit((body) => remove.mutate(body))()}>
            <Text>{t('settings.deleteConfirm')}</Text>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
