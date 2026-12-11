import {
  computeBalances,
  resolveShares,
  settle,
  type LedgerExpense,
  type Share,
} from '@split-ranch/domain';
import type { QuickEvent, QuickParticipant } from './types';

/**
 * Build @split-ranch/domain inputs from a Quick split event and run
 * resolveShares -> computeBalances -> settle. No money arithmetic happens here beyond adding
 * up what people paid.
 */

export type IncompleteReason = 'no_participants' | 'no_amount' | 'no_expenses';

/**
 * Synthetic ledger id for several payers of the mode 1 total: it is booked as paid by this pot and each
 * payer pays their part into it, so the pot nets to zero and every person gets paid = what
 * they put in, owed = their share. It never appears in results.
 */
const POT_ID = '__pot__';

export interface PersonAmount {
  id: string;
  name: string;
  amountCents: number;
}

export interface PersonBalance {
  id: string;
  name: string;
  paidCents: number;
  owedCents: number;
  netCents: number;
}

export interface NamedTransfer {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amountCents: number;
}

export interface QuickResultOk {
  status: 'ok';
  totalCents: number;
  /** What each person's share costs, canonical order. */
  perPerson: PersonAmount[];
  /** Paid / owed / net, canonical order. */
  balances: PersonBalance[];
  transfers: NamedTransfer[];
  /** Itemised expenses skipped because they are incomplete (e.g. nobody selected). */
  skippedExpenseIds: string[];
}

export type QuickResult = { status: 'incomplete'; reason: IncompleteReason } | QuickResultOk;

interface PayerPart {
  id: string;
  amountCents: number;
}

/**
 * Build the ledger of mode 1 ("split a total"): the total is what everyone put in, shared
 * equally among all participants.
 */
export function buildTotalLedger(
  event: QuickEvent,
): { ledger: LedgerExpense[]; totalCents: number } | IncompleteReason {
  if (event.participants.length === 0) return 'no_participants';
  const parts = event.participants
    .map((p) => ({ id: p.id, amountCents: event.total.paidCents[p.id] ?? 0 }))
    .filter((p) => p.amountCents > 0);
  const first = parts[0];
  if (!first) return 'no_amount';
  const totalCents = parts.reduce((acc, p) => acc + p.amountCents, 0);
  const shares = resolveShares({
    amountCents: totalCents,
    payerId: first.id, // the payer does not affect equal shares
    splitType: 'equal',
    participants: event.participants.map((p) => ({ id: p.id })),
  });
  return {
    ledger: ledgerRows(totalCents, shares, parts.length === 1 ? first.id : parts),
    totalCents,
  };
}

/** Ledger rows of one expense: a plain row for one payer, or the pot rows for several. */
function ledgerRows(
  amountCents: number,
  shares: readonly Share[],
  payer: string | PayerPart[],
): LedgerExpense[] {
  if (typeof payer === 'string') return [{ payerId: payer, amountCents, shares }];
  return [
    { payerId: POT_ID, amountCents, shares },
    ...payer.map((p) => ({
      payerId: p.id,
      amountCents: p.amountCents,
      shares: [{ id: POT_ID, amountCents: p.amountCents }],
    })),
  ];
}

/** Build the ledger of mode 2 ("itemised"): one equal split per valid expense. */
export function buildItemisedLedger(event: QuickEvent): {
  ledger: LedgerExpense[];
  totalCents: number;
  skippedExpenseIds: string[];
} {
  const order = event.participants.map((p) => p.id);
  const ledger: LedgerExpense[] = [];
  const skippedExpenseIds: string[] = [];
  let totalCents = 0;
  for (const e of event.expenses) {
    // Keep participants in canonical order and drop ids that no longer exist.
    const ids = order.filter((id) => e.participantIds.includes(id));
    if (e.amountCents <= 0 || ids.length === 0 || !order.includes(e.payerId)) {
      skippedExpenseIds.push(e.id);
      continue;
    }
    const shares = resolveShares({
      amountCents: e.amountCents,
      payerId: e.payerId,
      splitType: 'equal',
      participants: ids.map((id) => ({ id })),
    });
    ledger.push({ payerId: e.payerId, amountCents: e.amountCents, shares });
    totalCents += e.amountCents;
  }
  return { ledger, totalCents, skippedExpenseIds };
}

function nameLookup(participants: readonly QuickParticipant[]): (id: string) => string {
  const names = new Map(participants.map((p) => [p.id, p.name]));
  return (id) => names.get(id) ?? '?';
}

export function computeQuickResult(event: QuickEvent): QuickResult {
  if (event.participants.length === 0) return { status: 'incomplete', reason: 'no_participants' };
  const order = event.participants.map((p) => p.id);
  const name = nameLookup(event.participants);

  let ledger: LedgerExpense[];
  let skippedExpenseIds: string[] = [];
  let totalCents: number;

  if (event.mode === 'total') {
    const built = buildTotalLedger(event);
    if (typeof built === 'string') return { status: 'incomplete', reason: built };
    ({ ledger, totalCents } = built);
  } else {
    const built = buildItemisedLedger(event);
    skippedExpenseIds = built.skippedExpenseIds;
    if (built.ledger.length === 0) return { status: 'incomplete', reason: 'no_expenses' };
    ({ ledger, totalCents } = built);
  }

  const balances = computeBalances(order, ledger).filter((b) => b.id !== POT_ID);
  const perPerson: PersonAmount[] = balances.map((b) => ({
    id: b.id,
    name: name(b.id),
    amountCents: b.owedCents,
  }));

  const transfers: NamedTransfer[] = settle(balances).map((t) => ({
    fromId: t.fromId,
    fromName: name(t.fromId),
    toId: t.toId,
    toName: name(t.toId),
    amountCents: t.amountCents,
  }));
  return {
    status: 'ok',
    totalCents,
    perPerson,
    balances: balances.map((b) => ({ ...b, name: name(b.id) })),
    transfers,
    skippedExpenseIds,
  };
}
