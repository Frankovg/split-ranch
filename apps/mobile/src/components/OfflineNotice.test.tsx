import { afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { onlineManager } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import i18n from '@/i18n';
import { OfflineNotice } from './OfflineNotice';

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe('OfflineNotice', () => {
  it('renders nothing while online', async () => {
    await render(<OfflineNotice />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('appears when the connection drops and goes away when it is back', async () => {
    await render(<OfflineNotice />);

    await act(async () => onlineManager.setOnline(false));
    expect(screen.getByRole('alert')).toHaveTextContent('Sin conexión: puede que no veas los últimos cambios.');

    await act(async () => onlineManager.setOnline(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
