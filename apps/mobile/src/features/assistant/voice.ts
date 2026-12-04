import type { RecordingOptions } from 'expo-audio';
import { File } from 'expo-file-system';
import { api, apiErrorCode, OfflineError, unwrap } from '@/lib/api';
import type { AssistantLocale } from './transport';

/** Hard stop of a recording (docs/07): 60 s is about 240 KB, far below the API's 2 MB. */
export const MAX_RECORDING_SECONDS = 60;
/** Shorter presses are taps, not speech: nothing is uploaded. */
export const MIN_RECORDING_MS = 500;

/**
 * Speech, not music: 16 kHz mono AAC at 32 kbps (60 s ≈ 240 KB), from the Android source
 * tuned for speech recognition. `RecordingPresets.HIGH_QUALITY` is 44.1 kHz stereo at
 * 128 kbps, four times the upload for no better transcript.
 */
export const VOICE_RECORDING: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac', audioSource: 'voice_recognition' },
  // 0x20 = AudioQuality.LOW; a literal keeps this module free of the native import.
  ios: { outputFormat: 'aac ', audioQuality: 32 },
  web: { mimeType: 'audio/webm', bitsPerSecond: 32000 },
};

/** Elapsed recording time as m:ss. */
export function formatElapsed(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export type VoiceErrorKey =
  | 'permission'
  | 'unavailable'
  | 'upstream'
  | 'tooLong'
  | 'tooShort'
  | 'offline'
  | 'generic';

/** Why a recording could not become text, as an `assistant.voice.errors.*` key. */
export function voiceErrorKey(error: unknown): VoiceErrorKey {
  if (error instanceof OfflineError) return 'offline';
  switch (apiErrorCode(error)) {
    case 'voice_unavailable':
      return 'unavailable';
    case 'assistant_upstream_error':
      return 'upstream';
    case 'audio_too_large':
      return 'tooLong';
    case 'audio_too_short':
      return 'tooShort';
    default:
      return 'generic';
  }
}

/**
 * Upload a recording and get its text through the regular `api` client (with its
 * `authFetch`). The global `fetch` is Expo's: its `FormData` takes an `expo-file-system`
 * `File` (read from disk when sent), not React Native's `{ uri, name, type }` object, which it
 * refuses with "Unsupported FormDataPart implementation". The part's filename and type come
 * from the file (`recording-….m4a`); the API checks the extension.
 */
export async function transcribe(
  groupId: string,
  uri: string,
  locale: AssistantLocale,
): Promise<string> {
  const { text } = await unwrap(
    api.POST('/v1/groups/{group_id}/assistant/transcribe', {
      params: { path: { group_id: groupId } },
      body: { file: uri, locale },
      bodySerializer: (body) => {
        const form = new FormData();
        form.append('file', new File(body.file));
        form.append('locale', body.locale);
        return form;
      },
    }),
  );
  return text;
}
