import { describe, expect, it } from 'vitest';
import { computeQuickResult, type QuickResultOk } from './compute';
import {
  addParticipant,
  canRemoveParticipant,
  createQuickEvent,
  migrateEventV1,
  migrateEventV3,
  removeParticipant,
  setMode,
  setPaidAmount,
  togglePaid,
  totalPaidCents,
  upsertExpense,
} from './model';
import { buildShareText } from './share-text';
import type { QuickEvent } from './types';

const NOW = '2026-11-07T12:00:00.000Z';

function withPeople(title: string, names: string[]): QuickEvent {
  let e = createQuickEvent('ev1', title, NOW);
  for (const n of names) e = addParticipant(e, n.toLowerCase(), n, NOW);
  return e;
}

function ok(e: QuickEvent): QuickResultOk {
  const r = computeQuickResult(e);
  if (r.status !== 'ok') throw new Error(`expected ok, got ${r.reason}`);
  return r;
}

const amounts = (r: QuickResultOk) =>
  Object.fromEntries(r.perPerson.map((p) => [p.name, p.amountCents]));
const transfers = (r: QuickResultOk) =>
  r.transfers.map((t) => [t.fromName, t.toName, t.amountCents]);

describe('mode 1: split a total', () => {
  const dinner = () =>
    setPaidAmount(
      withPeople('Cena viernes', ['Ana', 'Bea', 'Carlos', 'Dani']),
      'carlos',
      8750,
      NOW,
    );

  it('dinner 87,50 € paid by Carlos (docs/03 §6)', () => {
    const r = ok(dinner());
    expect(r.totalCents).toBe(8750);
    expect(amounts(r)).toEqual({ Ana: 2188, Bea: 2188, Carlos: 2187, Dani: 2187 });
    expect(r.balances.map((b) => [b.name, b.netCents])).toEqual([
      ['Ana', -2188],
      ['Bea', -2188],
      ['Carlos', 6563],
      ['Dani', -2187],
    ]);
    expect(transfers(r)).toEqual([
      ['Ana', 'Carlos', 2188],
      ['Bea', 'Carlos', 2188],
      ['Dani', 'Carlos', 2187],
    ]);
  });

  it('builds the WhatsApp text exactly as documented', () => {
    expect(buildShareText('Cena viernes', ok(dinner()))).toBe(
      [
        '🧾 *Cena viernes*',
        'Total: 87,50 €',
        'Pagado por: Carlos',
        '',
        '👥 *Lo que le toca a cada uno*',
        '• Ana: 21,88 €',
        '• Bea: 21,88 €',
        '• Carlos: 21,87 €',
        '• Dani: 21,87 €',
        '',
        '💸 *Quién paga a quién*',
        '• Ana → Carlos: 21,88 €',
        '• Bea → Carlos: 21,88 €',
        '• Dani → Carlos: 21,87 €',
      ].join('\n'),
    );
  });

  it('several payers: the total is their sum; paid and transfers follow what each one put in', () => {
    let e = withPeople('Cena viernes', ['Ana', 'Bea', 'Carlos', 'Dani']);
    e = setPaidAmount(setPaidAmount(e, 'ana', 5000, NOW), 'carlos', 3750, NOW);
    expect(totalPaidCents(e)).toBe(8750);
    const r = ok(e);
    expect(r.totalCents).toBe(8750);
    expect(amounts(r)).toEqual({ Ana: 2188, Bea: 2188, Carlos: 2187, Dani: 2187 });
    expect(r.balances.map((b) => [b.name, b.paidCents, b.owedCents, b.netCents])).toEqual([
      ['Ana', 5000, 2188, 2812],
      ['Bea', 0, 2188, -2188],
      ['Carlos', 3750, 2187, 1563],
      ['Dani', 0, 2187, -2187],
    ]);
    expect(transfers(r)).toEqual([
      ['Bea', 'Ana', 2188],
      ['Dani', 'Carlos', 1563],
      ['Dani', 'Ana', 624],
    ]);
    expect(buildShareText('Cena viernes', r).split('\n')[2]).toBe(
      'Pagado por: Ana (50,00 €), Carlos (37,50 €)',
    );
  });

  it('everyone paid the same: nobody owes anything', () => {
    let e = withPeople('x', ['Ana', 'Bea']);
    e = setPaidAmount(setPaidAmount(e, 'ana', 1000, NOW), 'bea', 1000, NOW);
    expect(ok(e).transfers).toEqual([]);
  });

  it('setPaidAmount: 0 or null clears it, unknown ids are ignored', () => {
    const e = setPaidAmount(withPeople('x', ['Ana']), 'ana', 500, NOW);
    expect(e.total.paidCents).toEqual({ ana: 500 });
    expect(setPaidAmount(e, 'ghost', 10, NOW)).toBe(e);
    expect(setPaidAmount(e, 'ana', 0, NOW).total.paidCents).toEqual({});
    expect(setPaidAmount(e, 'ana', null, NOW).total.paidCents).toEqual({});
  });

  it('reports incomplete inputs', () => {
    expect(computeQuickResult(createQuickEvent('x', 'x', NOW))).toEqual({
      status: 'incomplete',
      reason: 'no_participants',
    });
    expect(computeQuickResult(withPeople('x', ['Ana', 'Bea']))).toMatchObject({
      reason: 'no_amount',
    });
  });

  it('migrates v3 totals to what each person paid', () => {
    const legacy = (total: Record<string, unknown>) => ({
      ...withPeople('x', ['Ana', 'Bea']),
      total,
    });
    const base = { amountCents: 3000, excludedIds: ['bea'], weights: { ana: 2 } };
    expect(migrateEventV3(legacy({ ...base, payerId: 'ana', payerAmounts: null })).total).toEqual({
      paidCents: { ana: 3000 },
    });
    expect(
      migrateEventV3(legacy({ ...base, payerId: null, payerAmounts: { ana: 1000, bea: 2000 } }))
        .total,
    ).toEqual({ paidCents: { ana: 1000, bea: 2000 } });
    // v1/v2 totals have no payerAmounts; without a payer nothing was paid.
    expect(migrateEventV3(legacy({ ...base, payerId: null })).total).toEqual({ paidCents: {} });
  });
});

describe('mode 2: itemised expenses', () => {
  const trip = () => {
    let e = setMode(withPeople('Viaje', ['Ana', 'Bea', 'Carlos']), 'itemised', NOW);
    const all = ['ana', 'bea', 'carlos'];
    e = upsertExpense(
      e,
      { id: 'h', description: 'Hotel', amountCents: 30000, payerId: 'ana', participantIds: all },
      NOW,
    );
    e = upsertExpense(
      e,
      {
        id: 'f',
        description: 'Gasolina',
        amountCents: 5000,
        payerId: 'bea',
        participantIds: ['bea', 'ana'],
      },
      NOW,
    );
    e = upsertExpense(
      e,
      { id: 'd', description: 'Cena', amountCents: 9100, payerId: 'carlos', participantIds: all },
      NOW,
    );
    return e;
  };

  it('trip example (docs/03 §6)', () => {
    const r = ok(trip());
    expect(r.totalCents).toBe(44100);
    expect(amounts(r)).toEqual({ Ana: 15534, Bea: 15533, Carlos: 13033 });
    expect(r.balances.map((b) => b.netCents)).toEqual([14466, -10533, -3933]);
    expect(transfers(r)).toEqual([
      ['Bea', 'Ana', 10533],
      ['Carlos', 'Ana', 3933],
    ]);
  });

  it('skips incomplete expenses and protects payers from removal', () => {
    let e = trip();
    e = upsertExpense(
      e,
      { id: 'z', description: '', amountCents: 500, payerId: 'ana', participantIds: [] },
      NOW,
    );
    expect(ok(e).skippedExpenseIds).toEqual(['z']);
    expect(canRemoveParticipant(e, 'carlos')).toBe(false);
    expect(removeParticipant(e, 'carlos', NOW)).toBe(e);
  });

  it('migrates v3 expenses paid by several people into one expense per payer', () => {
    const all = ['ana', 'bea', 'carlos'];
    const legacy = {
      ...withPeople('Viaje', ['Ana', 'Bea', 'Carlos']),
      mode: 'itemised',
      total: { amountCents: null, payerId: null, excludedIds: [], weights: {} },
      expenses: [
        { id: 'h', description: 'Hotel', amountCents: 30000, payerId: '', payerAmounts: { ana: 20000, bea: 10000 }, participantIds: all },
        { id: 'x', description: 'Taxi', amountCents: 2000, payerId: '', payerAmounts: { ana: 500 }, participantIds: all },
        { id: 'd', description: 'Cena', amountCents: 9000, payerId: 'carlos', payerAmounts: null, participantIds: all },
      ],
    };
    const e = migrateEventV3(legacy);
    expect(e.expenses).toEqual([
      { id: 'h', description: 'Hotel', amountCents: 20000, payerId: 'ana', participantIds: all },
      { id: 'h-bea', description: 'Hotel', amountCents: 10000, payerId: 'bea', participantIds: all },
      // Parts that did not add up were skipped before and stay skipped (no payer).
      { id: 'x', description: 'Taxi', amountCents: 2000, payerId: '', participantIds: all },
      { id: 'd', description: 'Cena', amountCents: 9000, payerId: 'carlos', participantIds: all },
    ]);
    const r = ok(e);
    expect(r.skippedExpenseIds).toEqual(['x']);
    // Same balances as with two payers (Ana +70,00, Bea −30,00, Carlos −40,00) up to one cent:
    // each half of the hotel is now rounded on its own.
    expect(r.balances.map((b) => [b.name, b.paidCents, b.netCents])).toEqual([
      ['Ana', 20000, 6999],
      ['Bea', 10000, -3000],
      ['Carlos', 9000, -3999],
    ]);
  });
});

describe('participants', () => {
  it('keeps creation order and rejects empty or duplicate names', () => {
    let e = withPeople('x', ['Zoe', 'Ana']);
    e = addParticipant(e, 'dup', '  ana ', NOW);
    e = addParticipant(e, 'empty', '   ', NOW);
    expect(e.participants.map((p) => p.name)).toEqual(['Zoe', 'Ana']);
  });

  it('removal drops what they paid in mode 1', () => {
    let e = withPeople('x', ['Ana', 'Bea']);
    e = setPaidAmount(setPaidAmount(e, 'ana', 500, NOW), 'bea', 300, NOW);
    e = removeParticipant(e, 'bea', NOW);
    expect(e.total.paidCents).toEqual({ ana: 500 });
    expect(totalPaidCents(e)).toBe(500);
  });
});

describe('paid status', () => {
  it('toggles paid by hand', () => {
    let e = withPeople('x', ['Ana', 'Bea']);
    expect(togglePaid(e, 'ghost', NOW)).toBe(e);
    e = togglePaid(togglePaid(e, 'ana', NOW), 'bea', NOW);
    expect(e.paidIds).toEqual(['ana', 'bea']);
    e = togglePaid(e, 'ana', NOW);
    expect(e.paidIds).toEqual(['bea']);
  });

  it('keeps the paid status when amounts change', () => {
    let e = setPaidAmount(withPeople('x', ['Ana', 'Bea']), 'ana', 1000, NOW);
    e = togglePaid(e, 'bea', NOW);
    e = setPaidAmount(e, 'ana', 2000, NOW);
    expect(e.paidIds).toEqual(['bea']);
  });

  it('removing a participant clears their paid status', () => {
    let e = togglePaid(withPeople('x', ['Ana', 'Bea']), 'bea', NOW);
    e = removeParticipant(e, 'bea', NOW);
    expect(e.paidIds).toEqual([]);
  });

  it('ticks paid debtors in the share text', () => {
    let e = setPaidAmount(withPeople('Cena', ['Ana', 'Bea', 'Carlos']), 'ana', 3000, NOW);
    e = togglePaid(e, 'bea', NOW);
    const text = buildShareText(e.title, ok(e), undefined, 'es-ES', e.paidIds);
    expect(text.split('\n').slice(-2)).toEqual([
      '• Bea → Ana: 10,00 € ✅ pagado',
      '• Carlos → Ana: 10,00 €',
    ]);
  });

  it('lists what each payer paid when there are several', () => {
    let e = setMode(withPeople('Viaje', ['Ana', 'Bea']), 'itemised', NOW);
    e = upsertExpense(
      e,
      {
        id: 'h',
        description: 'Hotel',
        amountCents: 3000,
        payerId: 'ana',
        participantIds: ['ana', 'bea'],
      },
      NOW,
    );
    e = upsertExpense(
      e,
      {
        id: 'c',
        description: 'Cena',
        amountCents: 1000,
        payerId: 'bea',
        participantIds: ['ana', 'bea'],
      },
      NOW,
    );
    const text = buildShareText(e.title, ok(e));
    expect(text.split('\n')[2]).toBe('Pagado por: Ana (30,00 €), Bea (10,00 €)');
  });

  it('migrates v1 events: adds paid and drops payment handles', () => {
    const v1 = { ...withPeople('x', ['Ana']), paidIds: undefined } as Record<string, unknown>;
    (v1.participants as Record<string, unknown>[])[0]!.paypalMe = 'ana';
    const e = migrateEventV1(v1);
    expect(e.paidIds).toEqual([]);
    expect(e.participants[0]).toEqual({ id: 'ana', name: 'Ana' });
  });
});
