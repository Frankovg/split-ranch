import { zCategoryPresetCreate } from '@split-ranch/api-client/zod';
import type { TFunction } from 'i18next';
import Trash2 from 'lucide-react-native/icons/trash';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { apiErrorCode, errorMessage } from '@/lib/api';
import { trimmed, useZodForm } from '@/lib/forms';
import { useCategories, useCategoryPresets, useCreateCategoryPreset, useDeleteCategoryPreset } from './api';
import { categoriesById, categoryIcon, categoryLabel, selectableCategories, sortByLabel } from './categories';
import { presetKeywordTaken } from './category-presets';
import { ErrorScreen, LoadingScreen } from './components';
import { useGroupId } from './route';
import type { Category, CategoryPreset } from './types';

/** The group's category presets: the saved keywords and a form to add one. Any member. */
export function CategoryPresetsScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const categories = useCategories(groupId);
  const presets = useCategoryPresets(groupId);
  if (!groupId || categories.isPending || presets.isPending) return <LoadingScreen />;
  if (categories.isLoadingError || presets.isLoadingError)
    return (
      <ErrorScreen
        t={t}
        onRetry={() => {
          void categories.refetch();
          void presets.refetch();
        }}
      />
    );
  return <Presets groupId={groupId} categories={categories.data} presets={presets.data} />;
}

/** A keyword the group does not have yet (case and accents ignored) and a category. */
function buildSchema(t: TFunction, presets: readonly CategoryPreset[]) {
  return z.object({
    keyword: trimmed(zCategoryPresetCreate.shape.keyword, t('presets.keywordRequired')).refine(
      (keyword) => !presetKeywordTaken(keyword, presets),
      t('presets.exists'),
    ),
    category_id: z.string().min(1, t('presets.categoryRequired')).pipe(zCategoryPresetCreate.shape.category_id),
  });
}

function Presets({
  groupId,
  categories,
  presets,
}: {
  groupId: string;
  categories: Category[];
  presets: CategoryPreset[];
}) {
  const { t } = useTranslation();
  const locale = currentMoneyLocale();
  const create = useCreateCategoryPreset(groupId);
  const remove = useDeleteCategoryPreset(groupId);
  const { control, handleSubmit, reset } = useZodForm(buildSchema(t, presets), {
    defaultValues: { keyword: '', category_id: '' },
  });
  const categoryId = useWatch({ control, name: 'category_id' });

  const byId = categoriesById(categories);
  const options = sortByLabel(
    selectableCategories(categories).map((c) => ({ value: c.id, label: categoryLabel(c, t), icon: categoryIcon(c) })),
    locale,
  );
  const selected = options.find((o) => o.value === categoryId);

  const submit = handleSubmit((input) => {
    if (create.isPending) return;
    create.mutate(input, {
      // Ready for the next one; the category often repeats, so it stays selected.
      onSuccess: () => reset({ keyword: '', category_id: input.category_id }),
      onError: (error) =>
        toast.error(apiErrorCode(error) === 'preset_exists' ? t('presets.exists') : errorMessage(t, error, t('presets.saveFailed'))),
    });
  });

  return (
    <Screen>
      <Text className='text-sm text-muted-foreground'>{t('presets.intro')}</Text>

      <Card>
        <CardHeader>
          <CardTitle>{t('presets.addTitle')}</CardTitle>
        </CardHeader>
        <CardContent className='gap-3'>
          <FormField
            control={control}
            name='keyword'
            label={t('presets.keyword')}
            render={({ field, fieldState, inputId }) => (
              <Input
                aria-labelledby={`${inputId}-label`}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                placeholder={t('presets.keywordPlaceholder')}
                maxLength={40}
                returnKeyType='done'
                onSubmitEditing={() => void submit()}
                className={fieldState.error ? 'border-destructive' : undefined}
              />
            )}
          />

          <FormField
            control={control}
            name='category_id'
            label={t('presets.category')}
            render={({ field, fieldState, inputId }) => (
              <Select
                value={selected ? { value: selected.value, label: selected.label } : undefined}
                onValueChange={(option) => field.onChange(option?.value ?? '')}>
                <SelectTrigger
                  aria-labelledby={`${inputId}-label`}
                  className={fieldState.error ? 'border-destructive' : undefined}>
                  <View className='flex-1 flex-row items-center gap-2'>
                    {selected ? <Icon as={selected.icon} size={18} className='text-primary' /> : null}
                    <SelectValue placeholder={t('presets.category')} />
                  </View>
                </SelectTrigger>
                <SelectContent>
                  <ScrollView className='max-h-80' keyboardShouldPersistTaps='handled'>
                    {options.map((o) => (
                      <SelectItem key={o.value} value={o.value} label={o.label}>
                        <Icon as={o.icon} size={18} className='text-primary' />
                      </SelectItem>
                    ))}
                  </ScrollView>
                </SelectContent>
              </Select>
            )}
          />

          <Button disabled={create.isPending} onPress={() => void submit()}>
            <Text>{t('presets.add')}</Text>
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('presets.listTitle')}</CardTitle>
          {presets.length === 0 ? <CardDescription>{t('presets.empty')}</CardDescription> : null}
        </CardHeader>
        {presets.length > 0 ? (
          <CardContent>
            {presets.map((preset) => {
              const category = byId.get(preset.category_id);
              return (
                <View key={preset.id} className='flex-row items-center justify-between gap-3 py-1'>
                  <View className='flex-1'>
                    <Text className='font-medium'>{preset.keyword}</Text>
                    <View className='flex-row items-center gap-1.5'>
                      <Icon as={categoryIcon(category)} size={14} className='text-muted-foreground' />
                      <Text className='text-sm text-muted-foreground'>
                        {category ? categoryLabel(category, t) : t('categories.other')}
                      </Text>
                    </View>
                  </View>
                  <Button
                    variant='ghost'
                    size='icon'
                    disabled={remove.isPending}
                    accessibilityLabel={t('presets.deleteLabel', { keyword: preset.keyword })}
                    onPress={() => remove.mutate(preset.id, { onError: (error) => toast.error(errorMessage(t, error, t('presets.deleteFailed'))) })}>
                    <Icon as={Trash2} size={18} />
                  </Button>
                </View>
              );
            })}
          </CardContent>
        ) : null}
      </Card>
    </Screen>
  );
}
