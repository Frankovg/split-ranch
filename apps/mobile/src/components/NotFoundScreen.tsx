import { router } from 'expo-router';
import SearchX from 'lucide-react-native/icons/search-x';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';

/** "This page does not exist", with a way back home: unknown deep links and bad route params. */
export function NotFoundScreen() {
  const { t } = useTranslation();
  return (
    <Screen offlineNotice={false}>
      <EmptyState
        icon={SearchX}
        title={t('notFound.title')}
        body={t('notFound.body')}
        action={{ label: t('notFound.home'), onPress: () => router.replace('/') }}
      />
    </Screen>
  );
}
