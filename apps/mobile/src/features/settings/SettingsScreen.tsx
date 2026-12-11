import { useState } from 'react';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import Bell from 'lucide-react-native/icons/bell';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import LogOut from 'lucide-react-native/icons/log-out';
import Palette from 'lucide-react-native/icons/palette';
import ShieldCheck from 'lucide-react-native/icons/shield-check';
import Trash2 from 'lucide-react-native/icons/trash';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { toast } from 'sonner-native';
import { useShallow } from 'zustand/react/shallow';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Label } from '@/components/ui/label';
import { Text } from '@/components/ui/text';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { signOut, type SignOutResult } from '@/features/auth/google';
import { unregisterDevice } from '@/features/notifications/register';
import { withTimeout } from '@/lib/with-timeout';
import { isOneOf } from '@/lib/one-of';
import {
  usePreferencesStore,
  type LanguagePreference,
  type ThemePreference,
} from '@/stores/preferences';
import { useSessionStore } from '@/stores/session';
import { DeleteAccountDialog } from './DeleteAccountDialog';

const THEMES: ThemePreference[] = ['system', 'light', 'dark'];
const LANGUAGES: LanguagePreference[] = ['system', 'es', 'en'];

/**
 * Bounds the push-token removal: offline or with the API asleep it could otherwise block
 * sign-out for about a minute. Late completion is harmless (it only clears the token).
 */
const UNREGISTER_TIMEOUT_MS = 10_000;

/** Stop pushes to this phone first: the API call still needs the session. */
async function signOutDevice(): Promise<SignOutResult> {
  try {
    await withTimeout(unregisterDevice(), UNREGISTER_TIMEOUT_MS);
  } catch (error) {
    console.warn('Failed to unregister the push token', error);
  }
  return signOut();
}

export function SettingsScreen() {
  const { t } = useTranslation();
  const { theme, language, setTheme, setLanguage } = usePreferencesStore(
    useShallow((s) => ({
      theme: s.theme,
      language: s.language,
      setTheme: s.setTheme,
      setLanguage: s.setLanguage,
    })),
  );
  const [deleting, setDeleting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // Only the email: the session object changes on every token refresh.
  const email = useSessionStore((s) => s.session?.user.email);

  const themeLabel: Record<ThemePreference, string> = {
    system: t('settings.themeSystem'),
    light: t('settings.themeLight'),
    dark: t('settings.themeDark'),
  };
  const languageLabel: Record<LanguagePreference, string> = {
    system: t('settings.languageSystem'),
    es: t('settings.languageEs'),
    en: t('settings.languageEn'),
  };

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      const { allDevices } = await signOutDevice();
      // This device is signed out either way; say so when the other devices are not.
      if (!allDevices) toast(t('auth.signedOutThisDeviceOnly'));
    } catch (error) {
      console.warn('Sign-out failed', error);
      toast.error(t('auth.signOutFailed'));
    } finally {
      setSigningOut(false);
    }
  };

  return (
    // No bottom safe-area edge: the tab bar below already covers the system inset.
    <Screen edges={[]}>
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.appearance')}</CardTitle>
        </CardHeader>
        <CardContent className='gap-4'>
          <View className='gap-2'>
            <Label>{t('settings.theme')}</Label>
            <ToggleGroup
              type='single'
              variant='outline'
              value={theme}
              onValueChange={(v) => isOneOf(THEMES, v) && setTheme(v)}>
              {THEMES.map((v) => (
                <ToggleGroupItem key={v} value={v} isFirst={v === 'system'} isLast={v === 'dark'} className='flex-1'>
                  <Text>{themeLabel[v]}</Text>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </View>
          <View className='gap-2'>
            <Label>{t('settings.language')}</Label>
            <ToggleGroup
              type='single'
              variant='outline'
              value={language}
              onValueChange={(v) => isOneOf(LANGUAGES, v) && setLanguage(v)}>
              {LANGUAGES.map((v) => (
                <ToggleGroupItem key={v} value={v} isFirst={v === 'system'} isLast={v === 'en'} className='flex-1'>
                  <Text>{languageLabel[v]}</Text>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </View>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('notifications.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <Button variant='outline' className='justify-start' onPress={() => router.navigate('/notifications')}>
            <Icon as={Bell} size={18} />
            <Text className='flex-1 text-left'>{t('settings.notifications')}</Text>
            <Icon as={ChevronRight} size={18} className='text-muted-foreground' />
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('settings.account')}</CardTitle>
        </CardHeader>
        <CardContent className='gap-3'>
          {email ? <Text className='text-muted-foreground'>{t('auth.signedInAs', { email })}</Text> : null}
          <Button className='justify-start' disabled={signingOut} onPress={() => void onSignOut()}>
            <Icon as={LogOut} size={18} />
            <Text className='flex-1 text-left'>{signingOut ? t('auth.signingOut') : t('auth.signOut')}</Text>
          </Button>
          <Button variant='outline' className='justify-start' onPress={() => router.navigate('/privacy')}>
            <Icon as={ShieldCheck} size={18} />
            <Text className='flex-1 text-left'>{t('auth.privacy')}</Text>
            <Icon as={ChevronRight} size={18} className='text-muted-foreground' />
          </Button>
          <Button variant='ghost' onPress={() => setDeleting(true)}>
            <Icon as={Trash2} size={18} className='text-destructive' />
            <Text className='text-destructive'>{t('settings.deleteAccount')}</Text>
          </Button>
        </CardContent>
      </Card>
      {deleting ? <DeleteAccountDialog onClose={() => setDeleting(false)} /> : null}

      {__DEV__ ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('settings.developer')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Button variant='secondary' onPress={() => router.navigate('/dev/gallery')}>
              <Icon as={Palette} size={18} />
              <Text>{t('settings.gallery')}</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <Text className='text-center text-sm text-muted-foreground'>
        {t('settings.version', { version: Constants.expoConfig?.version ?? '?' })}
      </Text>
    </Screen>
  );
}
