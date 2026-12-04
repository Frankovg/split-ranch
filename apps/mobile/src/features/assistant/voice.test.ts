import { describe, expect, it, vi } from 'vitest';

class MockApiError extends Error {
  constructor(readonly body: unknown) {
    super('API request failed');
  }
}
class MockOfflineError extends Error {}
const post = vi.fn();
const opened: string[] = [];

// expo-file-system's File is a Blob read from disk; Expo's fetch sends its bytes.
vi.mock('expo-file-system', () => ({
  File: class extends Blob {
    constructor(uri: string) {
      super(['audio']);
      opened.push(uri);
    }
  },
}));

vi.mock('@/lib/api', () => ({
  api: { POST: post },
  unwrap: async (call: Promise<{ data: unknown }>) => (await call).data,
  apiErrorCode: (error: unknown) =>
    error instanceof MockApiError ? (error.body as { code: string }).code : undefined,
  OfflineError: MockOfflineError,
}));

const { formatElapsed, transcribe, voiceErrorKey, VOICE_RECORDING } = await import('./voice');

describe('voice helpers', () => {
  it('formats the elapsed time as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(9_999)).toBe('0:09');
    expect(formatElapsed(61_000)).toBe('1:01');
  });

  it('records speech-sized audio', () => {
    expect(VOICE_RECORDING).toMatchObject({
      extension: '.m4a',
      sampleRate: 16000,
      numberOfChannels: 1,
      bitRate: 32000,
      android: { outputFormat: 'mpeg4', audioEncoder: 'aac', audioSource: 'voice_recognition' },
    });
  });

  it('maps the API codes of /transcribe', () => {
    const coded = (code: string) => new MockApiError({ code });
    expect(voiceErrorKey(coded('voice_unavailable'))).toBe('unavailable');
    expect(voiceErrorKey(coded('assistant_upstream_error'))).toBe('upstream');
    expect(voiceErrorKey(coded('audio_too_large'))).toBe('tooLong');
    expect(voiceErrorKey(coded('audio_too_short'))).toBe('tooShort');
    expect(voiceErrorKey(new MockOfflineError())).toBe('offline');
    expect(voiceErrorKey(new Error('boom'))).toBe('generic');
  });

  it('uploads the file as multipart with the locale', async () => {
    post.mockResolvedValue({ data: { text: 'pagué 45 de luz' } });
    await expect(transcribe('g1', 'file:///cache/rec.m4a', 'es')).resolves.toBe(
      'pagué 45 de luz',
    );
    const [path, options] = post.mock.calls[0] as [
      string,
      {
        params: unknown;
        body: { file: string; locale: string };
        bodySerializer: (b: { file: string; locale: string }) => FormData;
      },
    ];
    expect(path).toBe('/v1/groups/{group_id}/assistant/transcribe');
    expect(options.params).toEqual({ path: { group_id: 'g1' } });
    const form = options.bodySerializer(options.body);
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('locale')).toBe('es');
    // An expo-file-system File (not React Native's { uri } object, which Expo's fetch refuses).
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(opened).toEqual(['file:///cache/rec.m4a']);
  });
});
