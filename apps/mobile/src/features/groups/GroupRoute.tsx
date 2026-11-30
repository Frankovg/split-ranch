import { useLocalSearchParams } from 'expo-router';
import { type ComponentType } from 'react';
import { NotFoundScreen } from '@/components/NotFoundScreen';
import { isGroupId } from './route';

/**
 * Wraps a group route: a `groupId` that is not one UUID (a mistyped or tampered deep link)
 * shows "not found" instead of the screen, so no request is sent with it and `useGroupId`
 * can assume a valid id.
 */
export function withGroupRoute(Screen: ComponentType) {
  return function GroupRoute() {
    const { groupId } = useLocalSearchParams();
    if (!isGroupId(groupId)) return <NotFoundScreen />;
    return <Screen />;
  };
}
