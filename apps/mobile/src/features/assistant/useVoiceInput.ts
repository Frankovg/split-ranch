import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantLocale } from './transport';
import {
  MAX_RECORDING_SECONDS,
  MIN_RECORDING_MS,
  transcribe,
  VOICE_RECORDING,
  type VoiceErrorKey,
  voiceErrorKey,
} from './voice';

export type VoiceStatus = 'idle' | 'recording' | 'transcribing';

function deleteRecording(uri: string | null) {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    // A leftover file in the cache is harmless: the OS clears it.
    console.warn('Failed to delete a voice recording', error);
  }
}

/**
 * Push to talk (docs/07 "Voice"): `start` records, `finish` uploads it to `/transcribe` and
 * hands the text to `onText`, `cancel` throws it away. The recorder is prepared ahead of
 * time (when the screen opens and after each recording) so the first word is not cut off.
 * The first `start` without permission only asks for it.
 */
export function useVoiceInput({
  groupId,
  locale,
  onText,
  onError,
}: {
  groupId: string;
  locale: AssistantLocale;
  onText: (text: string) => void;
  onError: (key: VoiceErrorKey) => void;
}) {
  const recorder = useAudioRecorder(VOICE_RECORDING);
  const recorderState = useAudioRecorderState(recorder, 250);
  const [status, setStatus] = useState<VoiceStatus>('idle');
  // Refs: the press handlers run before React re-renders with the new state.
  const statusRef = useRef<VoiceStatus>('idle');
  const granted = useRef(false);
  const prepared = useRef(false);
  const startedAt = useRef(0);
  // The finger is still on the button: a release while `start` awaits must not record.
  const held = useRef(false);

  const setVoiceStatus = useCallback((next: VoiceStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const prepare = useCallback(async () => {
    if (prepared.current) return;
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    prepared.current = true;
  }, [recorder]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const permission = await getRecordingPermissionsAsync();
      if (!active) return;
      granted.current = permission.granted;
      if (permission.granted) await prepare();
    })().catch((error: unknown) => console.warn('Failed to prepare the recorder', error));
    return () => {
      active = false;
    };
  }, [prepare]);

  const start = useCallback(async () => {
    if (statusRef.current !== 'idle') return;
    held.current = true;
    if (!granted.current) {
      const permission = await requestRecordingPermissionsAsync();
      granted.current = permission.granted;
      if (permission.granted) await prepare();
      else onError('permission');
      return;
    }
    try {
      await prepare();
      if (!held.current) return;
      recorder.record({ forDuration: MAX_RECORDING_SECONDS });
      startedAt.current = Date.now();
      setVoiceStatus('recording');
    } catch (error) {
      console.warn('Failed to start a voice recording', error);
      prepared.current = false;
      onError('generic');
    }
  }, [onError, prepare, recorder, setVoiceStatus]);

  /** Stop the recording; returns its file, or null when there is nothing to send. */
  const stopRecording = useCallback(async (): Promise<string | null> => {
    held.current = false;
    if (statusRef.current !== 'recording') return null;
    const elapsed = Date.now() - startedAt.current;
    try {
      await recorder.stop();
    } catch (error) {
      // It may have stopped already at the 60 s limit; its file is still there.
      console.warn('Failed to stop the voice recording', error);
    }
    prepared.current = false;
    const uri = recorder.uri;
    if (elapsed < MIN_RECORDING_MS) {
      deleteRecording(uri);
      return null;
    }
    return uri;
  }, [recorder]);

  const cancel = useCallback(async () => {
    const uri = await stopRecording();
    deleteRecording(uri);
    setVoiceStatus('idle');
    void prepare().catch((error: unknown) => console.warn('Failed to prepare the recorder', error));
  }, [prepare, setVoiceStatus, stopRecording]);

  const finish = useCallback(async () => {
    const uri = await stopRecording();
    if (!uri) {
      setVoiceStatus('idle');
      void prepare().catch((error: unknown) =>
        console.warn('Failed to prepare the recorder', error),
      );
      return;
    }
    setVoiceStatus('transcribing');
    try {
      const text = await transcribe(groupId, uri, locale);
      if (text) onText(text);
      else onError('tooShort');
    } catch (error) {
      console.warn('Failed to transcribe a voice recording', error);
      onError(voiceErrorKey(error));
    } finally {
      deleteRecording(uri);
      setVoiceStatus('idle');
      void prepare().catch((error: unknown) =>
        console.warn('Failed to prepare the recorder', error),
      );
    }
  }, [groupId, locale, onError, onText, prepare, setVoiceStatus, stopRecording]);

  return {
    status,
    elapsedMs: status === 'recording' ? recorderState.durationMillis : 0,
    start,
    finish,
    cancel,
  };
}
