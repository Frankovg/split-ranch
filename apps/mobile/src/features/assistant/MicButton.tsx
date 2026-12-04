import Mic from 'lucide-react-native/icons/mic';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AccessibilityInfo,
  ActivityIndicator,
  type GestureResponderEvent,
  Pressable,
  View,
} from 'react-native';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';
import type { VoiceStatus } from './useVoiceInput';

/** How far the finger slides from where it pressed before releasing cancels. */
export const CANCEL_DISTANCE = 60;

const BUTTON = 'h-11 w-11 items-center justify-center rounded-full';

function useScreenReader(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (active) setEnabled(on);
    });
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setEnabled);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);
  return enabled;
}

/**
 * The mic next to the assistant input, on its right. Hold to talk, release to transcribe, slide away to
 * cancel. TalkBack cannot hold a button, so with a screen reader it becomes tap to start /
 * tap to stop.
 */
export function MicButton({
  status,
  disabled = false,
  onStart,
  onFinish,
  onCancel,
  onCancelArmed,
}: {
  status: VoiceStatus;
  disabled?: boolean;
  onStart: () => void;
  onFinish: () => void;
  onCancel: () => void;
  /** Whether releasing now would cancel (the finger slid away), for the hint. */
  onCancelArmed: (armed: boolean) => void;
}) {
  const { t } = useTranslation();
  const screenReader = useScreenReader();
  const origin = useRef({ x: 0, y: 0 });
  const armed = useRef(false);
  const recording = status === 'recording';
  const transcribing = status === 'transcribing';
  const className = cn(BUTTON, recording ? 'bg-destructive' : 'bg-primary');

  if (transcribing) {
    return (
      <View
        className={cn(BUTTON, 'bg-secondary')}
        accessible
        accessibilityLabel={t('assistant.voice.transcribing')}
        accessibilityState={{ busy: true }}
      >
        <ActivityIndicator size='small' />
      </View>
    );
  }

  if (screenReader) {
    return (
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={
          recording ? t('assistant.voice.stopRecording') : t('assistant.voice.record')
        }
        accessibilityHint={recording ? undefined : t('assistant.voice.tapHint')}
        accessibilityState={{ disabled, selected: recording }}
        disabled={disabled}
        onPress={recording ? onFinish : onStart}
        className={cn(className, disabled && 'opacity-40')}
      >
        <Icon as={Mic} size={20} className='text-primary-foreground' />
      </Pressable>
    );
  }

  const setArmed = (next: boolean) => {
    if (armed.current === next) return;
    armed.current = next;
    onCancelArmed(next);
  };
  const moved = (e: GestureResponderEvent) =>
    Math.hypot(e.nativeEvent.pageX - origin.current.x, e.nativeEvent.pageY - origin.current.y) >
    CANCEL_DISTANCE;

  return (
    <View
      testID='mic-button'
      accessible
      accessibilityRole='button'
      accessibilityLabel={t('assistant.voice.record')}
      accessibilityHint={t('assistant.voice.holdHint')}
      accessibilityState={{ disabled, selected: recording }}
      className={cn(className, disabled && 'opacity-40')}
      onStartShouldSetResponder={() => !disabled}
      // Keep the gesture while the finger slides (a parent list must not take it over).
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        origin.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        setArmed(false);
        onStart();
      }}
      onResponderMove={(e) => setArmed(moved(e))}
      onResponderRelease={(e) => {
        const cancel = moved(e);
        setArmed(false);
        if (cancel) onCancel();
        else onFinish();
      }}
      onResponderTerminate={() => {
        setArmed(false);
        onCancel();
      }}
    >
      <Icon as={Mic} size={20} className={recording ? 'text-destructive-foreground' : 'text-primary-foreground'} />
    </View>
  );
}
