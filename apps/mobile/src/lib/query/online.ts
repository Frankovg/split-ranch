import { onlineManager } from '@tanstack/react-query';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { useSyncExternalStore } from 'react';

/**
 * Online state for TanStack Query (docs: "React Native" > online status). Without it the
 * query client assumes it is always online: offline refetches fail after their retries and
 * screens drop the persisted cache for an error. With it, queries pause while offline,
 * keep showing their cached data and refetch on reconnect.
 */

/** An unknown state counts as online: a false "offline" would pause every query. */
export function isOnlineState(state: Pick<NetworkState, 'isConnected'>): boolean {
  return state.isConnected !== false;
}

/** Feeds the device network state to `onlineManager`. Call once at startup. */
export function setupOnlineManager(): void {
  onlineManager.setEventListener((setOnline) => {
    // The listener only reports changes: read the current state once too.
    getNetworkStateAsync()
      .then((state) => setOnline(isOnlineState(state)))
      .catch((error: unknown) => console.warn('Failed to read the network state', error));
    const subscription = addNetworkStateListener((state) => setOnline(isOnlineState(state)));
    return () => subscription.remove();
  });
}

const subscribe = (onChange: () => void) => onlineManager.subscribe(onChange);
const getSnapshot = () => onlineManager.isOnline();

/** Whether TanStack Query currently considers the device online. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot);
}
