import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { Screen } from '@/components/Screen';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { errorMessage } from '@/lib/api';
import { useCategories, useUpdateCategory } from './api';
import { categoryIcon, categoryLabel } from './categories';
import { ErrorScreen, LoadingScreen } from './components';
import { settingsCategories } from './custom-categories';
import { useGroupId } from './route';
import type { Category } from './types';

/**
 * Every active category of the group, defaults and custom ones, with a switch that shows
 * or hides it in the new expense form. Hidden categories stay on the expenses that use
 * them. Any member.
 */
export function CategoryVisibilityScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const categories = useCategories(groupId);
  if (categories.isPending) return <LoadingScreen />;
  if (categories.isLoadingError) return <ErrorScreen t={t} onRetry={() => void categories.refetch()} />;
  return <Visibility groupId={groupId} categories={categories.data} />;
}

function Visibility({ groupId, categories }: { groupId: string; categories: Category[] }) {
  const { t } = useTranslation();
  const update = useUpdateCategory(groupId);
  const rows = settingsCategories(categories, (c) => categoryLabel(c, t), currentMoneyLocale());

  // While a request runs, the category it changes shows the state being saved.
  const isVisible = (category: Category): boolean => {
    const pending = update.isPending && update.variables.categoryId === category.id ? update.variables.input.hidden : undefined;
    return !(pending ?? category.hidden);
  };
  const set = (category: Category, visible: boolean) =>
    update.mutate(
      { categoryId: category.id, input: { hidden: !visible } },
      { onError: (error) => toast.error(errorMessage(t, error, t('categories.updateFailed'))) },
    );

  return (
    <Screen>
      <Text className='text-sm text-muted-foreground'>{t('categories.visibilityIntro')}</Text>
      <Card>
        <CardContent className='gap-1'>
          {rows.map(({ category, label }) => {
            const visible = isVisible(category);
            return (
              <View key={category.id} className='flex-row items-center gap-3 py-2'>
                <Icon
                  as={categoryIcon(category)}
                  size={20}
                  className={category.is_default ? 'text-primary' : 'text-muted-foreground'}
                />
                <View className='flex-1'>
                  <Label disabled={update.isPending} onPress={() => !update.isPending && set(category, !visible)}>
                    {label}
                  </Label>
                </View>
                <Switch
                  checked={visible}
                  disabled={update.isPending}
                  onCheckedChange={(checked) => set(category, checked)}
                  accessibilityLabel={t('categories.visibleLabel', { name: label })}
                />
              </View>
            );
          })}
        </CardContent>
      </Card>
    </Screen>
  );
}
