import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import i18n from '@/i18n';
import { CANCEL_DISTANCE, MicButton } from './MicButton';
import type { VoiceStatus } from './useVoiceInput';

const at = (x: number, y = 0) => ({ nativeEvent: { pageX: x, pageY: y } });

async function renderMic(status: VoiceStatus = 'idle') {
  const handlers = {
    onStart: jest.fn(),
    onFinish: jest.fn(),
    onCancel: jest.fn(),
    onCancelArmed: jest.fn(),
  };
  await render(<MicButton status={status} {...handlers} />);
  // Let the screen reader check settle.
  await act(async () => {});
  return handlers;
}

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

describe('MicButton', () => {
  it('records while held and transcribes on release', async () => {
    const h = await renderMic();
    const mic = screen.getByTestId('mic-button');
    expect(mic).toHaveAccessibleName('Grabar un mensaje de voz');
    await fireEvent(mic, 'responderGrant', at(100));
    expect(h.onStart).toHaveBeenCalledTimes(1);
    await fireEvent(mic, 'responderMove', at(110));
    await fireEvent(mic, 'responderRelease', at(110));
    expect(h.onFinish).toHaveBeenCalledTimes(1);
    expect(h.onCancel).not.toHaveBeenCalled();
  });

  it('sliding away before releasing cancels', async () => {
    const h = await renderMic();
    const mic = screen.getByTestId('mic-button');
    await fireEvent(mic, 'responderGrant', at(100));
    await fireEvent(mic, 'responderMove', at(100 - CANCEL_DISTANCE - 1));
    expect(h.onCancelArmed).toHaveBeenLastCalledWith(true);
    await fireEvent(mic, 'responderRelease', at(100 - CANCEL_DISTANCE - 1));
    expect(h.onCancel).toHaveBeenCalledTimes(1);
    expect(h.onFinish).not.toHaveBeenCalled();
    expect(h.onCancelArmed).toHaveBeenLastCalledWith(false);
  });

  it('shows progress while transcribing', async () => {
    await renderMic('transcribing');
    expect(screen.getByLabelText('Transcribiendo…')).toBeTruthy();
    expect(screen.queryByTestId('mic-button')).toBeNull();
  });

  it('becomes tap to start / tap to stop with a screen reader', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const idle = await renderMic();
    await fireEvent.press(screen.getByRole('button', { name: 'Grabar un mensaje de voz' }));
    expect(idle.onStart).toHaveBeenCalledTimes(1);

    const recording = await renderMic('recording');
    await fireEvent.press(screen.getByRole('button', { name: 'Terminar y transcribir' }));
    expect(recording.onFinish).toHaveBeenCalledTimes(1);
  });
});
