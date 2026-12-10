import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Response = {
  type: 'success' | 'noSavedCredentialFound' | 'cancelled';
  data: { idToken: string } | null;
};

const configure = vi.fn();
const checkPlayServices = vi.fn<() => Promise<void>>();
const nativeSignIn = vi.fn<() => Promise<Response>>();
const createAccount = vi.fn<() => Promise<Response>>();
const presentExplicitSignIn = vi.fn<() => Promise<Response>>();
const nativeSignOut = vi.fn<() => Promise<void>>();
const requestScopes = vi.fn<(scopes: string[]) => Promise<{ accessToken: string | null }>>();
const signInWithIdToken = vi.fn();
const supabaseSignOut = vi.fn<(options: { scope: string }) => Promise<{ error: Error | null }>>();
const env = { googleWebClientId: 'web-client-id' };

vi.mock('react-native-nitro-google-signin', () => ({
  GoogleOneTapSignIn: {
    configure,
    checkPlayServices,
    signIn: nativeSignIn,
    createAccount,
    presentExplicitSignIn,
    signOut: nativeSignOut,
    requestScopes,
  },
  isSuccessResponse: (r: Response) => r.type === 'success' && r.data !== null,
  isNoSavedCredentialFoundResponse: (r: Response) => r.type === 'noSavedCredentialFound',
  isErrorWithCode: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
  statusCodes: { SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED', DEVELOPER_ERROR: 'DEVELOPER_ERROR' },
}));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytesAsync: async (n: number) => new Uint8Array(n).fill(7),
  digestStringAsync: async (_alg: string, data: string) =>
    createHash('sha256').update(data).digest('hex'),
}));
vi.mock('@/lib/env', () => ({ env }));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { signInWithIdToken, signOut: supabaseSignOut } },
}));

const {
  readIdTokenNonce,
  requestDriveAccessToken,
  signInWithGoogle,
  signOut,
  SignInCancelledError,
  AuthNotConfiguredError,
} = await import('./google');

const RAW_NONCE = '07'.repeat(32);
const HASHED_NONCE = createHash('sha256').update(RAW_NONCE).digest('hex');

function fakeIdToken(claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

const success = (claims: Record<string, unknown> = { nonce: HASHED_NONCE }): Response => ({
  type: 'success',
  data: { idToken: fakeIdToken(claims) },
});
const noCredential: Response = { type: 'noSavedCredentialFound', data: null };

beforeEach(() => {
  vi.clearAllMocks();
  env.googleWebClientId = 'web-client-id';
  checkPlayServices.mockResolvedValue();
  signInWithIdToken.mockResolvedValue({ error: null });
});

describe('readIdTokenNonce', () => {
  it('reads the nonce claim and ignores malformed tokens', () => {
    expect(readIdTokenNonce(fakeIdToken({ nonce: 'abc' }))).toBe('abc');
    expect(readIdTokenNonce(fakeIdToken({ sub: '1' }))).toBeUndefined();
    expect(readIdTokenNonce('not-a-jwt')).toBeUndefined();
    expect(readIdTokenNonce('a.%%%.c')).toBeUndefined();
  });
});

describe('signInWithGoogle', () => {
  it('puts the hashed nonce in the ID token request and sends the raw nonce to Supabase', async () => {
    const response = success();
    createAccount.mockResolvedValue(response);

    await signInWithGoogle();

    expect(configure).toHaveBeenCalledWith({ webClientId: 'web-client-id', nonce: HASHED_NONCE });
    expect(signInWithIdToken).toHaveBeenCalledWith({
      provider: 'google',
      token: response.data?.idToken,
      nonce: RAW_NONCE,
    });
  });

  it('offers every device account and never only the authorized ones', async () => {
    createAccount.mockResolvedValue(success());

    await signInWithGoogle();

    expect(createAccount).toHaveBeenCalledOnce();
    expect(nativeSignIn).not.toHaveBeenCalled();
    expect(presentExplicitSignIn).not.toHaveBeenCalled();
  });

  it('falls back to the explicit sign-in dialog when no account is available', async () => {
    createAccount.mockResolvedValue(noCredential);
    presentExplicitSignIn.mockResolvedValue(success());

    await signInWithGoogle();

    expect(createAccount).toHaveBeenCalledOnce();
    expect(presentExplicitSignIn).toHaveBeenCalledOnce();
    expect(signInWithIdToken).toHaveBeenCalledOnce();
  });

  it('maps a cancelled picker to SignInCancelledError without calling Supabase', async () => {
    createAccount.mockResolvedValue({ type: 'cancelled', data: null });

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(SignInCancelledError);
    expect(signInWithIdToken).not.toHaveBeenCalled();
  });

  it.each([
    ['a different nonce', { nonce: 'other' }],
    ['no nonce', { sub: '1' }],
  ])('rejects an ID token with %s before it reaches Supabase', async (_label, claims) => {
    createAccount.mockResolvedValue(success(claims));

    await expect(signInWithGoogle()).rejects.toThrow('expected nonce');
    expect(signInWithIdToken).not.toHaveBeenCalled();
  });

  it('runs a single flow for concurrent calls so the nonce is not overwritten', async () => {
    createAccount.mockResolvedValue(success());

    const first = signInWithGoogle();
    const second = signInWithGoogle();
    expect(second).toBe(first);
    await Promise.all([first, second]);

    expect(configure).toHaveBeenCalledOnce();
    expect(signInWithIdToken).toHaveBeenCalledOnce();

    // A later attempt starts a new flow with its own nonce.
    await signInWithGoogle();
    expect(configure).toHaveBeenCalledTimes(2);
  });

  it('throws AuthNotConfiguredError without a web client id', async () => {
    env.googleWebClientId = '';

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(AuthNotConfiguredError);
    expect(configure).not.toHaveBeenCalled();
  });
});

describe('signOut', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    nativeSignOut.mockResolvedValue();
  });

  it('signs out every device when the server accepts the global sign-out', async () => {
    supabaseSignOut.mockResolvedValue({ error: null });

    await expect(signOut()).resolves.toEqual({ allDevices: true });
    expect(supabaseSignOut).toHaveBeenCalledOnce();
    expect(supabaseSignOut).toHaveBeenCalledWith({ scope: 'global' });
    expect(nativeSignOut).toHaveBeenCalledOnce();
  });

  it('falls back to a local sign-out when the global one fails (e.g. offline)', async () => {
    supabaseSignOut
      .mockResolvedValueOnce({ error: new Error('network') })
      .mockResolvedValueOnce({ error: null });

    await expect(signOut()).resolves.toEqual({ allDevices: false });
    expect(supabaseSignOut).toHaveBeenNthCalledWith(1, { scope: 'global' });
    expect(supabaseSignOut).toHaveBeenNthCalledWith(2, { scope: 'local' });
    expect(nativeSignOut).toHaveBeenCalledOnce();
  });

  it('does not retry a local sign-out: it already cleared this device', async () => {
    supabaseSignOut.mockResolvedValue({ error: new Error('network') });

    await expect(signOut('local')).resolves.toEqual({ allDevices: false });
    expect(supabaseSignOut).toHaveBeenCalledOnce();
    expect(supabaseSignOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('still resolves when the Google library sign-out fails', async () => {
    supabaseSignOut.mockResolvedValue({ error: null });
    nativeSignOut.mockRejectedValue(new Error('native'));

    await expect(signOut()).resolves.toEqual({ allDevices: true });
  });
});

describe('requestDriveAccessToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.googleWebClientId = 'web-client-id';
    checkPlayServices.mockResolvedValue();
  });

  it('asks for drive.file and the email, and returns the token', async () => {
    requestScopes.mockResolvedValue({ accessToken: 'drive-token' });
    await expect(requestDriveAccessToken()).resolves.toBe('drive-token');
    expect(configure).toHaveBeenCalledWith({ webClientId: 'web-client-id' });
    expect(requestScopes).toHaveBeenCalledWith([
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);
  });

  it('turns a cancel into SignInCancelledError', async () => {
    requestScopes.mockRejectedValueOnce({ code: 'SIGN_IN_CANCELLED' });
    await expect(requestDriveAccessToken()).rejects.toBeInstanceOf(SignInCancelledError);
    requestScopes.mockResolvedValueOnce({ accessToken: null });
    await expect(requestDriveAccessToken()).rejects.toBeInstanceOf(SignInCancelledError);
  });

  it('needs the Google client id', async () => {
    env.googleWebClientId = '';
    await expect(requestDriveAccessToken()).rejects.toBeInstanceOf(AuthNotConfiguredError);
    expect(requestScopes).not.toHaveBeenCalled();
  });
});
