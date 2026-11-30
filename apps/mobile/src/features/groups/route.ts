import { useLocalSearchParams } from 'expo-router';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A route param that can be a group id: one UUID (deep links can carry anything). */
export function isGroupId(value: string | string[] | undefined): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * The group a screen under `app/(app)/group/[groupId]/` belongs to. The group comes from
 * the route, so the back stack always matches what is on screen (group list → group → …).
 * Every group route is wrapped in `withGroupRoute`, which has already checked the param.
 */
export function useGroupId(): string {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  return groupId;
}
