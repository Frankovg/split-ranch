import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NotFoundScreen } from '@/components/NotFoundScreen';

/** Replaces Expo Router's default (untranslated) screen for routes that do not exist. */
export default function NotFoundRoute() {
  const { t } = useTranslation();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('notFound.title') }} />
      <NotFoundScreen />
    </>
  );
}
