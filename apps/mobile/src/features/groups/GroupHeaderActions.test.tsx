import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import i18n from '@/i18n';
import { GroupHeaderActions } from './GroupHeaderActions';

/** The ⋮ menu's sheet reads the safe-area insets. */
const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderActions = (disabled?: boolean) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <GroupHeaderActions groupId={GROUP_ID} disabled={disabled} />
    </SafeAreaProvider>,
  );

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({ router: { navigate: (...args: unknown[]) => mockNavigate(...args) } }));

const GROUP_ID = '00000000-0000-4000-8000-000000000001';

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

describe('GroupHeaderActions', () => {
  it('navigates from the header buttons', async () => {
    const user = userEvent.setup();
    await renderActions();

    await user.press(screen.getByRole('button', { name: i18n.t('search.title') }));

    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/group/[groupId]/search',
      params: { groupId: GROUP_ID },
    });
  });

  it('keeps every button visible but inert while the group loads', async () => {
    mockNavigate.mockClear();
    const user = userEvent.setup();
    await renderActions(true);

    for (const key of ['search.title', 'insights.title', 'group.menu'] as const) {
      const button = screen.getByRole('button', { name: i18n.t(key) });
      expect(button).toBeDisabled();
      await user.press(button);
    }

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByText(i18n.t('group.settings'))).toBeNull();
  });
});
