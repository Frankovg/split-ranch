import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import i18n from '@/i18n';
import { CreateGroupScreen } from './CreateGroupScreen';

/** The screen's container reads the safe-area insets. */
const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const mockMutate = jest.fn();
jest.mock('./api', () => ({ useCreateGroup: () => ({ mutate: mockMutate, isPending: false }) }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));
// The real API client pulls in Supabase and its encrypted storage (native modules).
jest.mock('@/lib/api', () => ({ errorMessage: jest.fn() }));
// sonner-native installs gesture-handler UI bindings, which the jest-expo runtime lacks.
jest.mock('sonner-native', () => ({ toast: { error: jest.fn() } }));
// Screen chrome that reads native stores (theme in MMKV, network state): not under test.
jest.mock('@/components/OfflineNotice', () => ({ OfflineNotice: () => null }));
jest.mock('@/components/ScreenBackground', () => ({ ScreenBackground: () => null }));

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

beforeEach(() => {
  mockMutate.mockClear();
});

const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <CreateGroupScreen />
    </SafeAreaProvider>,
  );

describe('CreateGroupScreen (React Hook Form + generated Zod schema)', () => {
  it('shows the required message and sends nothing for a blank name', async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.type(screen.getByPlaceholderText(i18n.t('groups.namePlaceholder')), '   ');
    await user.press(screen.getByRole('button', { name: i18n.t('groups.create') }));

    expect(await screen.findByText(i18n.t('form.required'))).toBeOnTheScreen();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('sends the trimmed name', async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.type(screen.getByPlaceholderText(i18n.t('groups.namePlaceholder')), '  Piso Lavapiés  ');
    await user.press(screen.getByRole('button', { name: i18n.t('groups.create') }));

    expect(mockMutate).toHaveBeenCalledWith('Piso Lavapiés', expect.anything());
  });
});
