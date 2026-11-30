import { type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { cn } from '@/lib/utils';
import { OfflineNotice } from './OfflineNotice';
import { ScreenBackground } from './ScreenBackground';

type ScreenProps = {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  className?: string;
  /** Show the offline notice on top; off for screens that never use the network. */
  offlineNotice?: boolean;
};

/** Screen container: themed background, safe area, standard gutter (px-4). */
export function Screen({
  children,
  scroll = true,
  edges = ['bottom'],
  className,
  offlineNotice = true,
}: ScreenProps) {
  const notice = offlineNotice ? <OfflineNotice /> : null;
  return (
    <SafeAreaView edges={edges} className='flex-1 bg-background'>
      <ScreenBackground />
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps='handled'
          contentContainerClassName={cn('gap-4 px-4 py-4', className)}>
          {notice}
          {children}
        </ScrollView>
      ) : (
        <View className={cn('flex-1 gap-4 px-4 py-4', className)}>
          {notice}
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}
