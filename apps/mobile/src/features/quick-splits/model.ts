import type { QuickEvent, QuickExpense, QuickMode, QuickParticipant } from './types';

/**
 * Pure, immutable updates for a Quick split event. The Zustand store wraps these;
 * ids and timestamps are injected so the functions stay deterministic and testable.
 */

export function createQuickEvent(id: string, title: string, now: string): QuickEvent {
  return {
    id,
    title,
    createdAt: now,
    updatedAt: now,
    mode: 'total',
    participants: [],
    total: { paidCents: {} },
    expenses: [],
    paidIds: [],
  };
}

function touch(event: QuickEvent, now: string, patch: Partial<QuickEvent>): QuickEvent {
  return { ...event, ...patch, updatedAt: now };
}

export function normaliseName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** True when a participant already uses this name (case-insensitive). */
export function isDuplicateName(event: QuickEvent, name: string): boolean {
  const n = normaliseName(name).toLocaleLowerCase();
  return event.participants.some((p) => p.name.toLocaleLowerCase() === n);
}

export function addParticipant(
  event: QuickEvent,
  id: string,
  name: string,
  now: string,
): QuickEvent {
  const clean = normaliseName(name);
  if (clean === '' || isDuplicateName(event, clean)) return event;
  return touch(event, now, { participants: [...event.participants, { id, name: clean }] });
}

/** A participant who paid an itemised expense cannot be removed until that expense changes. */
export function canRemoveParticipant(event: QuickEvent, id: string): boolean {
  return !event.expenses.some((e) => e.payerId === id);
}

export function removeParticipant(event: QuickEvent, id: string, now: string): QuickEvent {
  if (!canRemoveParticipant(event, id)) return event;
  const { [id]: _paid, ...paidCents } = event.total.paidCents;
  return touch(event, now, {
    participants: event.participants.filter((p) => p.id !== id),
    total: { paidCents },
    expenses: event.expenses.map((e) => ({
      ...e,
      participantIds: e.participantIds.filter((x) => x !== id),
    })),
    paidIds: event.paidIds.filter((x) => x !== id),
  });
}

/** Manual "has paid" switch for one participant (the Pay button on their payments). */
export function togglePaid(event: QuickEvent, id: string, now: string): QuickEvent {
  if (!event.participants.some((p) => p.id === id)) return event;
  const paidIds = event.paidIds.includes(id)
    ? event.paidIds.filter((x) => x !== id)
    : [...event.paidIds, id];
  return touch(event, now, { paidIds });
}

export function setTitle(event: QuickEvent, title: string, now: string): QuickEvent {
  return touch(event, now, { title });
}

export function setMode(event: QuickEvent, mode: QuickMode, now: string): QuickEvent {
  return touch(event, now, { mode });
}

/** How much one participant put into the shared total; null or 0 clears it. */
export function setPaidAmount(
  event: QuickEvent,
  id: string,
  cents: number | null,
  now: string,
): QuickEvent {
  if (!event.participants.some((p) => p.id === id)) return event;
  const { [id]: _old, ...paidCents } = event.total.paidCents;
  if (cents !== null && cents > 0) paidCents[id] = cents;
  return touch(event, now, { total: { paidCents } });
}

/** Sum of what existing participants put in (mode 1 total). */
export function totalPaidCents(event: QuickEvent): number {
  return event.participants.reduce((acc, p) => acc + (event.total.paidCents[p.id] ?? 0), 0);
}

/** Insert or replace an itemised expense (matched by id). */
export function upsertExpense(event: QuickEvent, expense: QuickExpense, now: string): QuickEvent {
  const exists = event.expenses.some((e) => e.id === expense.id);
  return touch(event, now, {
    expenses: exists
      ? event.expenses.map((e) => (e.id === expense.id ? expense : e))
      : [...event.expenses, expense],
  });
}

export function removeExpense(event: QuickEvent, expenseId: string, now: string): QuickEvent {
  return touch(event, now, { expenses: event.expenses.filter((e) => e.id !== expenseId) });
}

/**
 * Persisted-store migration v1 -> v2: adds `paidIds` and drops the old payment handles
 * (`paypalMe`, `revolut`) that participants used to carry.
 */
export function migrateEventV1(raw: unknown): QuickEvent {
  const e = raw as QuickEvent & { participants: (QuickParticipant & Record<string, unknown>)[] };
  return {
    ...e,
    participants: e.participants.map((p) => ({ id: p.id, name: p.name })),
    paidIds: e.paidIds ?? [],
  };
}

/** Mode 1 total as versions 1–3 stored it: one total, optional payer(s), exclusions and weights. */
interface LegacyQuickTotal {
  amountCents: number | null;
  payerId: string | null;
  payerAmounts?: Record<string, number> | null;
}

/** An itemised expense as version 3 stored it: optionally paid by several people. */
type LegacyQuickExpense = QuickExpense & { payerAmounts?: Record<string, number> | null };

/**
 * An itemised expense paid by several people becomes one expense per payer, each for what that
 * person put in, shared by the same people (equal shares match the old ones up to a cent of
 * rounding). Parts that did not add up were skipped before; they stay skipped (no payer).
 */
function splitLegacyExpense(e: LegacyQuickExpense): QuickExpense[] {
  const { payerAmounts, ...expense } = e;
  if (!payerAmounts) return [expense];
  const parts = Object.entries(payerAmounts).filter(([, cents]) => cents > 0);
  const sum = parts.reduce((acc, [, cents]) => acc + cents, 0);
  if (parts.length === 0 || sum !== e.amountCents) return [{ ...expense, payerId: '' }];
  return parts.map(([payerId, cents], i) => ({
    ...expense,
    id: i === 0 ? e.id : `${e.id}-${payerId}`,
    amountCents: cents,
    payerId,
  }));
}

/**
 * Persisted-store migration v3 -> v4 (also covers v1/v2 totals, which had no `payerAmounts`):
 * - mode 1 stores only what each person paid. Several payers keep their amounts; a single payer
 *   gets the whole total; with no payer nothing was paid. Exclusions and weights are dropped
 *   (everyone now shares equally);
 * - itemised expenses have a single payer (see `splitLegacyExpense`);
 * - the "this is me" marker (`meId`) is dropped.
 */
export function migrateEventV3(raw: unknown): QuickEvent {
  const { meId: _me, ...e } = raw as Omit<QuickEvent, 'total' | 'expenses'> & {
    total: LegacyQuickTotal;
    expenses: LegacyQuickExpense[];
    meId?: string | null;
  };
  const { amountCents, payerId, payerAmounts } = e.total;
  const paidCents = payerAmounts
    ? { ...payerAmounts }
    : payerId !== null && amountCents !== null && amountCents > 0
      ? { [payerId]: amountCents }
      : {};
  return { ...e, total: { paidCents }, expenses: e.expenses.flatMap(splitLegacyExpense) };
}
