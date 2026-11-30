import { describe, expect, it } from 'vitest';
import { PaymentIds, type PaymentAttempt } from './payment-ids';

function counterIds() {
  let n = 0;
  return new PaymentIds(() => `id-${++n}`);
}

const full: PaymentAttempt = { fromMemberId: 'a', toMemberId: 'b', owedCents: 5000, amountCents: 5000 };

describe('PaymentIds', () => {
  it('reuses the id when the same payment is retried', () => {
    const ids = counterIds();
    expect(ids.idFor(full)).toBe('id-1');
    expect(ids.idFor({ ...full })).toBe('id-1');
  });

  it('uses a new id for a different amount, pair or owed amount', () => {
    const ids = counterIds();
    const first = ids.idFor(full);
    const others = [
      ids.idFor({ ...full, amountCents: 2500 }),
      ids.idFor({ ...full, fromMemberId: 'b', toMemberId: 'a' }),
      ids.idFor({ ...full, owedCents: 6000, amountCents: 5000 }),
    ];
    expect(new Set([first, ...others]).size).toBe(4);
  });

  it('uses a new id once the payment was recorded', () => {
    const ids = counterIds();
    const first = ids.idFor(full);
    ids.recorded(full);
    // E.g. the payment was cancelled and the same suggestion is paid again.
    expect(ids.idFor(full)).not.toBe(first);
  });

  it('keeps the other pending ids when one is recorded', () => {
    const ids = counterIds();
    const partial = { ...full, amountCents: 2500 };
    const partialId = ids.idFor(partial);
    ids.idFor(full);
    ids.recorded(full);
    expect(ids.idFor(partial)).toBe(partialId);
  });
});
