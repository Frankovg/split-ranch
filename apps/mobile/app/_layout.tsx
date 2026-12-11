import '@/lib/polyfills';
import '../global.css';
import '@/i18n';

import { PortalHost } from '@rn-primitives/portal';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { ErrorBoundary as ExpoErrorBoundary, SplashScreen, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useTranslation } from 'react-i18next';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Toaster } from 'sonner-native';
import { DialogHost } from '@/components/AppDialog';
import { useApiWarmUpOnForeground, warmUpApi } from '@/lib/api/warm-up';
import { AuthListener } from '@/features/auth/AuthListener';
import { BootGate } from '@/features/boot/BootGate';
import { watchGoneGroups } from '@/features/groups/gone-groups';
import { NotificationObserver } from '@/features/notifications/NotificationObserver';
import { LanguageSync } from '@/i18n/LanguageSync';
import { CACHE_BUSTER, CACHE_MAX_AGE, PERSIST_DEHYDRATE_OPTIONS, queryClient } from '@/lib/query/client';
import { setupOnlineManager } from '@/lib/query/online';
import { queryPersister } from '@/lib/query/persister';
import { useAppStateFocus } from '@/lib/query/refresh';
import { initSentry, wrapErrorBoundary, wrapRoot } from '@/lib/sentry';
import { useSessionStore } from '@/stores/session';
import { FONT_FAMILY, NAV_THEME } from '@/theme/navigation';
import { ThemeSync, useAppColorScheme } from '@/theme/ThemeSync';
import { tokenColor } from '@/theme/tokens';

// Before anything renders, so startup errors are reported too.
initSentry();

// Expo Router's default fallback screen, also reporting the render error it catches.
export const ErrorBoundary = wrapErrorBoundary(ExpoErrorBoundary);

void SplashScreen.preventAutoHideAsync();
// Start waking the API (Render free plan sleeps when idle) while the splash is still up.
warmUpApi();
// Offline: queries pause and keep their cached data instead of failing.
setupOnlineManager();
// Left or deleted groups: drop their cached data once no screen uses it.
watchGoneGroups(queryClient);

export default wrapRoot(RootLayout);

function RootLayout() {
  const scheme = useAppColorScheme();
  const status = useSessionStore((s) => s.status);
  const { t } = useTranslation();
  useAppStateFocus();
  useApiWarmUpOnForeground();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={{
            persister: queryPersister,
            maxAge: CACHE_MAX_AGE,
            buster: CACHE_BUSTER,
            dehydrateOptions: PERSIST_DEHYDRATE_OPTIONS,
          }}
        >
          <ThemeProvider value={NAV_THEME[scheme]}>
            <ThemeSync />
            <LanguageSync />
            <AuthListener />
            <NotificationObserver />
            <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
            {status === 'loading' ? null : (
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Protected
                  guard={status === 'signedIn'}
                  redirectTo='/sign-in'
                >
                  <Stack.Screen name='(app)' />
                </Stack.Protected>
                <Stack.Protected guard={status === 'signedOut'} redirectTo='/'>
                  <Stack.Screen name='(auth)' />
                </Stack.Protected>
                {/* Quick split editor: reachable signed in and signed out. */}
                <Stack.Screen
                  name='quick/[id]'
                  options={{ headerShown: true, title: t('quick.title') }}
                />
                {/* Privacy policy: linked from sign-in and from Settings. */}
                <Stack.Screen
                  name='privacy'
                  options={{ headerShown: true, title: t('privacy.title') }}
                />
                <Stack.Protected guard={__DEV__}>
                  <Stack.Screen
                    name='dev/gallery'
                    options={{ headerShown: true, title: t('gallery.title') }}
                  />
                </Stack.Protected>
              </Stack>
            )}
            {/* Hides the native splash and overlays the animated boot screen while the API wakes. */}
            <BootGate />
            <Toaster
              position='bottom-center'
              theme={scheme}
              toastOptions={{
                // Portfolio toasts: page surface, the variant shown by a brand-coloured border.
                style: {
                  backgroundColor: tokenColor(scheme, 'card'),
                  borderColor: tokenColor(scheme, 'border'),
                  borderWidth: 1,
                  borderRadius: 12,
                },
                titleStyle: { fontFamily: FONT_FAMILY, color: tokenColor(scheme, 'foreground') },
                descriptionStyle: { fontFamily: FONT_FAMILY, color: tokenColor(scheme, 'muted-foreground') },
                success: { borderColor: tokenColor(scheme, 'positive') },
                error: { borderColor: tokenColor(scheme, 'negative') },
                warning: { borderColor: tokenColor(scheme, 'warning') },
              }}
            />
            <DialogHost />
            <PortalHost />
          </ThemeProvider>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
