import { useState } from 'react';
import { router } from 'expo-router';
import ArrowLeftRight from 'lucide-react-native/icons/arrow-left-right';
import ChartPie from 'lucide-react-native/icons/chart-pie';
import EllipsisVertical from 'lucide-react-native/icons/ellipsis-vertical';
import Search from 'lucide-react-native/icons/search';
import Settings from 'lucide-react-native/icons/settings';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { SheetModal } from '@/components/SheetModal';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

/**
 * Group header, top right: search, insights and a ⋮ menu (settle up, group settings).
 * `disabled` shows them inert while the group loads, so the header keeps its final layout.
 */
export function GroupHeaderActions({ groupId, disabled = false }: { groupId: string; disabled?: boolean }) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const params = { groupId };
  return (
    <View className='flex-row items-center'>
      <Button
        variant='ghost'
        size='icon'
        accessibilityLabel={t('search.title')}
        disabled={disabled}
        onPress={() => router.navigate({ pathname: '/group/[groupId]/search', params })}>
        <Icon as={Search} size={22} />
      </Button>
      <Button
        variant='ghost'
        size='icon'
        accessibilityLabel={t('insights.title')}
        disabled={disabled}
        onPress={() => router.navigate({ pathname: '/group/[groupId]/insights', params })}>
        <Icon as={ChartPie} size={22} />
      </Button>
      <Button
        variant='ghost'
        size='icon'
        accessibilityLabel={t('group.menu')}
        disabled={disabled}
        onPress={() => setMenuOpen(true)}>
        <Icon as={EllipsisVertical} size={22} />
      </Button>
      <SheetModal
        variant='menu'
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={t('group.menu')}
        options={[
          {
            key: 'settle',
            icon: ArrowLeftRight,
            label: t('settle.open'),
            onPress: () => router.navigate({ pathname: '/group/[groupId]/settle', params }),
          },
          {
            key: 'settings',
            icon: Settings,
            label: t('group.settings'),
            onPress: () => router.navigate({ pathname: '/group/[groupId]/settings', params }),
          },
        ]}
      />
    </View>
  );
}
