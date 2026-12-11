/** Local-only Quick split data. Amounts are integer cents. Order of `participants` is canonical (creation order). */

export type QuickMode = 'total' | 'itemised';

export const QUICK_MODES = ['total', 'itemised'] as const satisfies readonly QuickMode[];

export interface QuickParticipant {
  id: string;
  name: string;
}

export interface QuickTotal {
  /**
   * Cents each participant put in (missing means 0). The total is their sum, shared equally
   * among all participants.
   */
  paidCents: Record<string, number>;
}

export interface QuickExpense {
  id: string;
  description: string;
  amountCents: number;
  /** Who paid the whole expense. */
  payerId: string;
  /** Subset of participant ids sharing this expense equally. */
  participantIds: string[];
}

export interface QuickEvent {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  mode: QuickMode;
  participants: QuickParticipant[];
  total: QuickTotal;
  expenses: QuickExpense[];
  /**
   * Participants marked by hand as "has paid" what they owe. Only the user changes it (the Pay
   * button on their payments); edits to amounts never change it automatically.
   */
  paidIds: string[];
}
