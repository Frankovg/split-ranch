import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import i18n from '@/i18n';
import { ExpenseProposalCard, type ProposalState } from './ExpenseProposalCard';
import proposalFixture from './fixtures/proposal.json';
import { type ProposalPart, proposalPartSchema } from './parts';

const [mockJuli, mockFranco] = proposalFixture.shares.map((s) => s.memberId) as [string, string];
const mockMutate = jest.fn();

// The card uses memberName from the groups components, which import the router and the
// theme (persisted preferences: MMKV, a native module).
jest.mock('expo-router', () => ({ router: {} }));
jest.mock('@/theme/ThemeSync', () => ({ useAppColorScheme: () => 'dark' }));
// Toasts animate with Reanimated worklets, which do not run under Jest.
jest.mock('sonner-native', () => ({ toast: { error: jest.fn() } }));
// The API client pulls in the session storage (MMKV, a native module).
jest.mock('@/lib/api', () => ({
  errorMessage: (_t: unknown, _error: unknown, fallback: string) => fallback,
}));
jest.mock('@/features/groups/api', () => ({
  useGroup: () => ({
    data: {
      my_member_id: mockJuli,
      members: [
        { id: mockJuli, display_name: 'Juli', status: 'active', account_deleted: false },
        { id: mockFranco, display_name: 'Franco', status: 'active', account_deleted: false },
      ],
    },
  }),
  useCategories: () => ({ data: [] }),
  useCreateExpense: () => ({ mutate: mockMutate, isPending: false }),
}));

const proposal: ProposalPart = proposalPartSchema.parse(proposalFixture);

async function renderCard(state: ProposalState = 'open') {
  const onSaved = jest.fn();
  const onDismiss = jest.fn();
  await render(
    <ExpenseProposalCard
      groupId='g1'
      proposal={proposal}
      state={state}
      onSaved={onSaved}
      onDismiss={onDismiss}
    />,
  );
  return { onSaved, onDismiss };
}

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

beforeEach(() => {
  mockMutate.mockReset();
});

describe('ExpenseProposalCard', () => {
  it('shows the expense, who paid and each share', async () => {
    await renderCard();
    expect(screen.getByRole('heading')).toHaveTextContent('Luz');
    expect(screen.getByText(/Pagó Tú/i)).toBeTruthy();
    expect(screen.getByText('Franco')).toBeTruthy();
  });

  it('confirm posts the proposal as is, with its id and source', async () => {
    const { onSaved } = await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));
    expect(mockMutate).toHaveBeenCalledTimes(1);
    const [body, callbacks] = mockMutate.mock.calls[0] as [
      Record<string, unknown>,
      { onSuccess: () => void },
    ];
    expect(body).toEqual({
      id: proposal.id,
      amount_cents: 4550,
      description: 'Luz',
      category_id: null,
      payer_member_id: mockJuli,
      expense_date: '2026-03-24',
      split: proposal.split,
      source: 'ai_voice',
    });
    callbacks.onSuccess();
    expect(onSaved).toHaveBeenCalled();
  });

  it('discard only hides it, and a saved card has no buttons', async () => {
    const { onDismiss } = await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'Descartar' }));
    expect(onDismiss).toHaveBeenCalled();
    expect(mockMutate).not.toHaveBeenCalled();

    await renderCard('saved');
    expect(screen.getByText('Guardado')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
  });

  it('a replaced card can no longer be confirmed', async () => {
    await renderCard('replaced');
    expect(screen.getByText('«Luz»: reemplazado por la corrección.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
  });
});
