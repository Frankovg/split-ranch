import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react-native';
import { useSessionStore } from '@/stores/session';
import { AuthListener } from './AuthListener';

type TestSession = { user: { id: string } };
type AuthCallback = (event: string, session: TestSession | null) => void;

const mockAuth = {
  callback: null as AuthCallback | null,
  unsubscribe: jest.fn(),
  getSession: jest.fn<() => Promise<{ data: { session: TestSession | null } }>>(),
};
const mockClear = jest.fn();
const mockRemoveClient = jest.fn<() => Promise<void>>();

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockAuth.getSession(),
      onAuthStateChange: (callback: AuthCallback) => {
        mockAuth.callback = callback;
        return { data: { subscription: { unsubscribe: mockAuth.unsubscribe } } };
      },
    },
  },
  bindAuthAutoRefresh: () => () => {},
}));
jest.mock('@/lib/query/client', () => ({ queryClient: { clear: () => mockClear() } }));
jest.mock('@/lib/query/persister', () => ({ queryPersister: { removeClient: () => mockRemoveClient() } }));
jest.mock('@/lib/sentry', () => ({ setSentryUser: jest.fn() }));

const session = { user: { id: 'user-1' } };

/** Fires a Supabase auth event (RNTL v14: `act` is awaited, like `render`). */
async function emit(event: string, next: typeof session | null) {
  await act(async () => mockAuth.callback?.(event, next));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.callback = null;
  mockAuth.getSession.mockResolvedValue({ data: { session } });
  mockRemoveClient.mockResolvedValue(undefined);
  useSessionStore.setState({ status: 'loading', session: null });
});

describe('AuthListener', () => {
  it('restores the stored session on mount', async () => {
    await render(<AuthListener />);
    expect(useSessionStore.getState().status).toBe('signedIn');
  });

  it('wipes the query cache, in memory and on disk, on sign-out', async () => {
    await render(<AuthListener />);

    await emit('SIGNED_OUT', null);

    expect(mockClear).toHaveBeenCalledTimes(1);
    expect(mockRemoveClient).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState()).toMatchObject({ status: 'signedOut', session: null });
  });

  it('keeps the cache on other auth events', async () => {
    await render(<AuthListener />);

    await emit('TOKEN_REFRESHED', session);

    expect(mockClear).not.toHaveBeenCalled();
    expect(mockRemoveClient).not.toHaveBeenCalled();
    expect(useSessionStore.getState().status).toBe('signedIn');
  });

  it('still signs out when removing the disk cache fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockRemoveClient.mockRejectedValue(new Error('disk'));
    await render(<AuthListener />);

    await emit('SIGNED_OUT', null);

    expect(useSessionStore.getState().status).toBe('signedOut');
    expect(warn).toHaveBeenCalledWith('Failed to remove the persisted query cache', expect.any(Error));
    warn.mockRestore();
  });

  it('stops listening when unmounted', async () => {
    const { unmount } = await render(<AuthListener />);
    await act(async () => unmount());
    expect(mockAuth.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
