import { zCategoryCreate, zCategoryRead } from '@split-ranch/api-client/zod';
import { router, useLocalSearchParams } from 'expo-router';
import type { TFunction } from 'i18next';
import Tag from 'lucide-react-native/icons/tag';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { toast } from 'sonner-native';
import { z } from 'zod';
import { EmptyState } from '@/components/EmptyState';
import { FormField } from '@/components/FormField';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Text } from '@/components/ui/text';
import { apiErrorCode, errorMessage } from '@/lib/api';
import { trimmed, useZodForm } from '@/lib/forms';
import { cn } from '@/lib/utils';
import { useCategories, useCreateCategory, useUpdateCategory } from './api';
import { CATEGORY_ICONS } from './categories';
import { ErrorScreen, LoadingScreen } from './components';
import { useGroupId } from './route';
import type { Category } from './types';

const ICON_KEYS = Object.keys(CATEGORY_ICONS);
const COST_TYPES = zCategoryRead.shape.cost_type.options;
type CostType = (typeof COST_TYPES)[number];

/** New custom category for the open group: a name, an icon and its cost type. It stays in the group. */
export function NewCategoryScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const create = useCreateCategory(groupId ?? '');
  return (
    <CategoryForm
      initialName=''
      initialIcon='tag'
      initialCostType='variable'
      pending={create.isPending}
      onSave={(input) =>
        create.mutate(input, {
          onSuccess: () => router.back(),
          onError: (error) =>
            toast.error(apiErrorCode(error) === 'category_exists' ? t('categories.exists') : errorMessage(t, error, t('categories.saveFailed'))),
        })
      }
    />
  );
}

/** Rename a custom category of the open group, or change its icon or cost type. */
export function EditCategoryScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const { categoryId } = useLocalSearchParams<{ categoryId: string }>();
  const categories = useCategories(groupId);
  if (categories.isPending) return <LoadingScreen />;
  if (categories.isLoadingError) return <ErrorScreen t={t} onRetry={() => void categories.refetch()} />;
  const category = categories.data.find((c) => c.id === categoryId && !c.archived_at && !c.is_default);
  // Archived meanwhile, or a default category (named by the app, not editable here).
  if (!category)
    return (
      <Screen>
        <EmptyState
          icon={Tag}
          title={t('categories.notFound')}
          action={{ label: t('common.back'), onPress: () => router.back() }}
        />
      </Screen>
    );
  return <EditCategory groupId={groupId} category={category} />;
}

function EditCategory({ groupId, category }: { groupId: string; category: Category }) {
  const { t } = useTranslation();
  const update = useUpdateCategory(groupId);
  return (
    <CategoryForm
      initialName={category.name}
      initialIcon={category.icon && CATEGORY_ICONS[category.icon] ? category.icon : 'tag'}
      initialCostType={category.cost_type}
      pending={update.isPending}
      onSave={(input) =>
        update.mutate(
          { categoryId: category.id, input },
          {
            onSuccess: () => router.back(),
            onError: (error) =>
              toast.error(
                apiErrorCode(error) === 'category_exists' ? t('categories.exists') : errorMessage(t, error, t('categories.updateFailed')),
              ),
          },
        )
      }
    />
  );
}

function buildSchema(t: TFunction) {
  return z.object({
    name: trimmed(zCategoryCreate.shape.name, t('categories.nameRequired')),
    icon: z.enum(ICON_KEYS as [string, ...string[]]),
    costType: z.enum(COST_TYPES),
  });
}

function CategoryForm({
  initialName,
  initialIcon,
  initialCostType,
  pending,
  onSave,
}: {
  initialName: string;
  initialIcon: string;
  initialCostType: CostType;
  pending: boolean;
  onSave: (input: { name: string; icon: string; cost_type: CostType }) => void;
}) {
  const { t } = useTranslation();
  const { control, handleSubmit } = useZodForm(buildSchema(t), {
    defaultValues: { name: initialName, icon: initialIcon, costType: initialCostType },
  });
  const submit = handleSubmit(({ costType, ...values }) => {
    if (!pending) onSave({ ...values, cost_type: costType });
  });

  return (
    <Screen>
      <FormField
        control={control}
        name='name'
        label={t('categories.name')}
        render={({ field, fieldState, inputId }) => (
          <Input
            aria-labelledby={`${inputId}-label`}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            placeholder={t('categories.namePlaceholder')}
            maxLength={40}
            autoFocus={initialName === ''}
            returnKeyType='done'
            onSubmitEditing={() => void submit()}
            className={fieldState.error ? 'border-destructive' : undefined}
          />
        )}
      />

      <FormField
        control={control}
        name='icon'
        label={t('categories.icon')}
        render={({ field }) => (
          <View className='flex-row flex-wrap gap-2' role='radiogroup'>
            {ICON_KEYS.map((key) => {
              const selected = key === field.value;
              const IconComponent = CATEGORY_ICONS[key];
              if (!IconComponent) return null;
              return (
                <Pressable
                  key={key}
                  role='radio'
                  aria-checked={selected}
                  accessibilityLabel={t('categories.iconLabel', { icon: key })}
                  onPress={() => field.onChange(key)}
                  className={cn(
                    'size-12 items-center justify-center rounded-md border',
                    selected ? 'border-primary bg-primary/15' : 'border-input active:bg-accent',
                  )}>
                  <Icon as={IconComponent} size={22} className={selected ? 'text-primary' : 'text-foreground'} />
                </Pressable>
              );
            })}
          </View>
        )}
      />

      <FormField
        control={control}
        name='costType'
        label={t('categories.costType')}
        description={t('categories.costTypeHint')}
        render={({ field, inputId }) => (
          <Select
            value={{ value: field.value, label: t(`categories.${field.value}`) }}
            onValueChange={(option) => option && field.onChange(option.value)}
          >
            <SelectTrigger aria-labelledby={`${inputId}-label`}>
              <SelectValue placeholder={t('categories.variable')} />
            </SelectTrigger>
            <SelectContent>
              {COST_TYPES.map((type) => (
                <SelectItem key={type} value={type} label={t(`categories.${type}`)} />
              ))}
            </SelectContent>
          </Select>
        )}
      />

      <Button size='lg' disabled={pending} onPress={() => void submit()}>
        <Text>{t('common.save')}</Text>
      </Button>
    </Screen>
  );
}
