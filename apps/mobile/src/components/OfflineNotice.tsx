import WifiOff from 'lucide-react-native/icons/wifi-off';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useIsOnline } from '@/lib/query/online';
import { cn } from '@/lib/utils';

/** Small "offline, data may be out of date" notice; renders nothing while online. */
export function OfflineNotice({ className }: { className?: string }) {
  const { t } = useTranslation();
  const online = useIsOnline();
  if (online) return null;
  return (
    <View
      className={cn('flex-row items-center gap-2 rounded-lg border border-warning px-3 py-2', className)}
      // One accessible element, announced when it appears (TalkBack reads the live region).
      accessible
      accessibilityRole='alert'
      accessibilityLiveRegion='polite'>
      <Icon as={WifiOff} size={16} className='text-muted-foreground' />
      <Text className='flex-1 text-sm text-muted-foreground'>{t('common.offline')}</Text>
    </View>
  );
}
