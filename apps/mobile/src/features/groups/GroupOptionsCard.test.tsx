import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import i18n from '@/i18n';
import { OptionsCard } from './GroupSettingsScreen';
import type { Group } from './types';

const mockMutate = jest.fn();
const mockUpdate = { mutate: mockMutate, isPending: false, variables: undefined as unknown };
jest.mock('./api', () => ({ useUpdateGroupOptions: () => mockUpdate }));
// Google sign-in and its native module: not under test.
jest.mock('./SheetsCard', () => ({ SheetsCard: () => null }));
jest.mock('expo-router', () => ({ router: { navigate: jest.fn(), dismissTo: jest.fn() } }));
// The real API client pulls in Supabase and its encrypted storage (native modules).
jest.mock('@/lib/api', () => ({ errorMessage: jest.fn(), apiErrorCode: jest.fn() }));
// sonner-native installs gesture-handler UI bindings, which the jest-expo runtime lacks.
jest.mock('sonner-native', () => ({ toast: { error: jest.fn() } }));
// Screen chrome that reads native stores (theme in MMKV, network state): not under test.
jest.mock('@/components/OfflineNotice', () => ({ OfflineNotice: () => null }));
jest.mock('@/components/ScreenBackground', () => ({ ScreenBackground: () => null }));

const group = (requireConfirmation: boolean, locked = false): Group => ({
  id: 'g1',
  name: 'Piso',
  timezone: 'Europe/Madrid',
  require_payment_confirmation: requireConfirmation,
  locked,
  created_at: '2026-12-01T00:00:00Z',
  members: [],
  my_member_id: 'm1',
  my_role: 'member',
  sheets: null,
});

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

beforeEach(() => {
  mockMutate.mockClear();
  mockUpdate.isPending = false;
  mockUpdate.variables = undefined;
});

describe('Group options card', () => {
  it('shows the payment confirmation switch on by default and turns it off', async () => {
    const user = userEvent.setup();
    await render(<OptionsCard group={group(true)} />);

    const toggle = screen.getByRole('switch', { name: i18n.t('group.confirmPayments') });
    expect(toggle).toBeChecked();
    await user.press(toggle);

    expect(mockMutate).toHaveBeenCalledWith(
      { require_payment_confirmation: false },
      expect.anything(),
    );
  });

  it('shows the lock switch off by default and locks the group', async () => {
    const user = userEvent.setup();
    await render(<OptionsCard group={group(true)} />);

    const toggle = screen.getByRole('switch', { name: i18n.t('group.lockGroup') });
    expect(toggle).not.toBeChecked();
    await user.press(toggle);

    expect(mockMutate).toHaveBeenCalledWith({ locked: true }, expect.anything());
  });

  it('keeps the other option at its stored value while one is saved', async () => {
    mockUpdate.isPending = true;
    mockUpdate.variables = { locked: false };
    await render(<OptionsCard group={group(true, true)} />);

    expect(screen.getByRole('switch', { name: i18n.t('group.lockGroup') })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: i18n.t('group.confirmPayments') })).toBeChecked();
  });

  it('shows the value being saved while the request runs', async () => {
    mockUpdate.isPending = true;
    mockUpdate.variables = { require_payment_confirmation: false };
    await render(<OptionsCard group={group(true)} />);

    const toggle = screen.getByRole('switch', { name: i18n.t('group.confirmPayments') });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
  });
});
