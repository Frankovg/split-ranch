import { useState } from 'react';
import type { TFunction } from 'i18next';
import Plus from 'lucide-react-native/icons/plus';
import Trash2 from 'lucide-react-native/icons/trash';
import { Controller } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { useZodForm } from '@/lib/forms';
import { useQuickSplitsStore } from '@/stores/quick-splits';
import { canRemoveParticipant, isDuplicateName, normaliseName } from '../model';
import type { QuickEvent, QuickParticipant } from '../types';

function initials(name: string): string {
  return name
    .split(' ')
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/**
 * A participant name: normalised like the model stores it, not blank, and not already in the
 * event (case ignored). `exceptId` is the participant being renamed.
 */
function nameSchema(t: TFunction, event: QuickEvent, exceptId?: string) {
  return z
    .string()
    .transform(normaliseName)
    .pipe(z.string().min(1, t('form.required')))
    .refine((name) => !isDuplicateName(event, name, exceptId), t('quick.duplicateName'));
}

function ParticipantDialog({
  event,
  participant,
  onClose,
}: {
  event: QuickEvent;
  participant: QuickParticipant;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const update = useQuickSplitsStore((s) => s.updateParticipant);
  const remove = useQuickSplitsStore((s) => s.removeParticipant);
  const setMe = useQuickSplitsStore((s) => s.setMe);
  const wasMe = event.meId === participant.id;
  const { control, handleSubmit, formState } = useZodForm(
    z.object({ name: nameSchema(t, event, participant.id), isMe: z.boolean() }),
    { mode: 'onChange', defaultValues: { name: participant.name, isMe: wasMe } },
  );

  const onSave = handleSubmit(({ name, isMe }) => {
    update(event.id, participant.id, { name });
    if (isMe !== wasMe) setMe(event.id, isMe ? participant.id : null);
    onClose();
  });

  const onRemove = () => {
    if (!canRemoveParticipant(event, participant.id)) {
      toast.error(t('quick.cantRemovePayer', { name: participant.name }));
      return;
    }
    remove(event.id, participant.id);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('quick.editParticipant', { name: participant.name })}</DialogTitle>
        </DialogHeader>
        <FormField
          control={control}
          name='name'
          label={t('quick.participantName')}
          render={({ field, fieldState, inputId }) => (
            <Input
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              aria-labelledby={`${inputId}-label`}
              aria-invalid={fieldState.invalid}
            />
          )}
        />
        <Controller
          control={control}
          name='isMe'
          render={({ field }) => (
            <View className='min-h-12 flex-row items-center gap-3'>
              <Switch checked={field.value} onCheckedChange={field.onChange} accessibilityLabel={t('quick.thisIsMe')} />
              <Text className='flex-1' onPress={() => field.onChange(!field.value)}>
                {t('quick.thisIsMe')}
              </Text>
            </View>
          )}
        />
        <DialogFooter className='flex-row flex-wrap justify-between gap-2'>
          <Button variant='ghost' onPress={onRemove}>
            <Icon as={Trash2} size={18} className='text-destructive' />
            <Text className='text-destructive'>{t('quick.removeParticipant', { name: participant.name })}</Text>
          </Button>
          <Button onPress={() => void onSave()} disabled={!formState.isValid}>
            <Text>{t('common.save')}</Text>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ParticipantsSection({ event }: { event: QuickEvent }) {
  const { t } = useTranslation();
  const addParticipant = useQuickSplitsStore((s) => s.addParticipant);
  const [editing, setEditing] = useState<QuickParticipant | null>(null);
  const { control, handleSubmit, reset, formState } = useZodForm(z.object({ name: nameSchema(t, event) }), {
    mode: 'onChange',
    defaultValues: { name: '' },
  });

  const onAdd = handleSubmit(({ name }) => {
    if (addParticipant(event.id, name)) reset({ name: '' });
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('quick.participants')}</CardTitle>
      </CardHeader>
      <CardContent className='gap-3'>
        <View className='flex-row flex-wrap gap-2'>
          {event.participants.map((p) => (
            <Button
              key={p.id}
              variant='outline'
              size='sm'
              className='rounded-full pl-1'
              onPress={() => setEditing(p)}
              accessibilityLabel={t('quick.editParticipant', { name: p.name })}>
              <Avatar alt={p.name} className='size-8'>
                <AvatarFallback>
                  <Text className='text-xs'>{initials(p.name)}</Text>
                </AvatarFallback>
              </Avatar>
              <Text>{p.id === event.meId ? t('quick.nameYou', { name: p.name }) : p.name}</Text>
            </Button>
          ))}
        </View>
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
                  accessibilityLabel={t('quick.participantName')}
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
            accessibilityLabel={t('quick.addParticipant')}>
            <Icon as={Plus} size={22} />
          </Button>
        </View>
      </CardContent>
      {editing ? <ParticipantDialog event={event} participant={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}
