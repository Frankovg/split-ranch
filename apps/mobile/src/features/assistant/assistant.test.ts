import { describe, expect, it, vi } from 'vitest';
import chartFixture from './fixtures/chart.json';
import proposalFixture from './fixtures/proposal.json';

const authFetch = vi.fn<(request: Request, fetchImpl?: typeof fetch) => Promise<Response>>();

vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: { apiUrl: 'https://api.test' }, isApiConfigured: true }));
vi.mock('@/lib/api', () => {
  class OfflineError extends Error {}
  return { authFetch, OfflineError };
});

const { chartPartSchema, proposalPartSchema, replacedProposalIds, textFirst } = await import(
  './parts'
);
const { chartPie } = await import('./chart');
const { assistantErrorKey } = await import('./errors');
const { createAssistantTransport } = await import('./transport');
const { OfflineError } = await import('@/lib/api');

const labels = {
  uncategorized: 'Otros',
  rest: 'Resto',
  month: (isoDate: string) => `mes ${isoDate}`,
};

describe('data-chart part', () => {
  it('parses the example the API tests produce too', () => {
    expect(chartPartSchema.parse(chartFixture)).toEqual(chartFixture);
  });

  it('refuses a chart without its totals', () => {
    expect(chartPartSchema.safeParse({ ...chartFixture, totalCents: undefined }).success).toBe(
      false,
    );
  });

  it('names months and the uncategorized slice, and keeps the server order for colours', () => {
    const pie = chartPie(
      {
        kind: 'pie',
        title: 'x',
        totalCents: 600,
        slices: [
          { key: 'uncategorized', label: '', cents: 100 },
          { key: 'c1', label: 'Super', cents: 500 },
        ],
      },
      labels,
    );
    expect(pie.slices.map((s) => [s.label, s.cents, s.color])).toEqual([
      ['Super', 500, 'chart-2'],
      ['Otros', 100, 'chart-1'],
    ]);
    const months = chartPie(chartPartSchema.parse(chartFixture), labels);
    expect(months.slices.map((s) => s.label)).toEqual(['mes 2026-01-01', 'mes 2026-03-01']);
    expect(months.totalCents).toBe(2275);
  });
});

describe('data-expense-proposal part', () => {
  it('parses the example the API tests check too', () => {
    expect(proposalPartSchema.parse(proposalFixture)).toEqual(proposalFixture);
  });

  it('refuses a proposal without an explicit split or with an unknown source', () => {
    expect(proposalPartSchema.safeParse({ ...proposalFixture, split: null }).success).toBe(false);
    expect(proposalPartSchema.safeParse({ ...proposalFixture, source: 'manual' }).success).toBe(
      false,
    );
  });
});

describe('replacedProposalIds', () => {
  it('collects the proposals a later assistant proposal corrects', () => {
    const first = proposalPartSchema.parse({ ...proposalFixture, replaces: null });
    const fix = { ...first, id: '6c1a4f0e-8e2d-4b54-8b62-1d3f2a0e9b21', replaces: first.id };
    const ids = replacedProposalIds([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'luz 45,50' }] },
      { id: 'a1', role: 'assistant', parts: [{ type: 'data-expense-proposal', id: first.id, data: first }] },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'no, eran 50' }] },
      { id: 'a2', role: 'assistant', parts: [{ type: 'data-expense-proposal', id: fix.id, data: fix }] },
    ]);
    expect([...ids]).toEqual([first.id]);
  });
});

describe('textFirst', () => {
  it('puts the text before the charts and cards, keeping the order inside each group', () => {
    const chart = {
      type: 'data-chart' as const,
      id: 'c',
      data: chartPartSchema.parse(chartFixture),
    };
    const proposal = {
      type: 'data-expense-proposal' as const,
      id: 'p',
      data: proposalPartSchema.parse(proposalFixture),
    };
    const ordered = textFirst([
      { type: 'text', text: 'Miro.' },
      chart,
      proposal,
      { type: 'text', text: 'Gastaste 22,75 €.' },
    ]);
    expect(ordered.map((p) => (p.type === 'text' ? p.text : p.type))).toEqual([
      'Miro.',
      'Gastaste 22,75 €.',
      'data-chart',
      'data-expense-proposal',
    ]);
  });
});

describe('assistantErrorKey', () => {
  const apiError = (status: number, body: object) =>
    Object.assign(new Error(JSON.stringify(body)), { statusCode: status });

  it('maps problem+json codes from before the stream', () => {
    expect(assistantErrorKey(apiError(502, { code: 'assistant_upstream_error' }))).toBe('upstream');
    expect(assistantErrorKey(apiError(503, { code: 'assistant_unavailable' }))).toBe(
      'unavailable',
    );
    expect(assistantErrorKey(apiError(422, { code: 'invalid_request' }))).toBe('tooLong');
    expect(assistantErrorKey(apiError(429, { code: 'something_else' }))).toBe('rateLimited');
  });

  it('maps the code of an error part', () => {
    expect(assistantErrorKey(new Error('assistant_refused'))).toBe('refused');
    expect(assistantErrorKey(new Error('assistant_incomplete'))).toBe('incomplete');
  });

  it('falls back to a generic message', () => {
    expect(assistantErrorKey(new Error('Network request failed'))).toBe('generic');
    expect(assistantErrorKey('nope')).toBe('generic');
    expect(assistantErrorKey(new OfflineError())).toBe('offline');
  });
});

describe('createAssistantTransport', () => {
  it('posts to the group route through authFetch with source and locale', async () => {
    authFetch.mockResolvedValue(
      new Response('data: {"type":"start"}\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
    const transport = createAssistantTransport('g1', 'en');
    const stream = await transport.sendMessages({
      chatId: 'chat',
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
      body: { source: 'ai_voice' },
      messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hola' }] }],
    });
    // Drain it so the request completes.
    const reader = stream.getReader();
    while (!(await reader.read()).done);

    const [request] = authFetch.mock.calls[0]!;
    expect(request.url).toBe('https://api.test/v1/groups/g1/assistant/messages');
    expect(request.method).toBe('POST');
    const body = (await request.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ id: 'chat', source: 'ai_voice', locale: 'en' });
    expect(body.messages).toEqual([
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hola' }] },
    ]);
  });

  it('sends ai_text unless the message says otherwise', async () => {
    authFetch.mockResolvedValue(new Response('data: [DONE]\n\n'));
    const transport = createAssistantTransport('g1', 'es');
    const stream = await transport.sendMessages({
      chatId: 'chat',
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
      messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hola' }] }],
    });
    const reader = stream.getReader();
    while (!(await reader.read()).done);
    const request = authFetch.mock.calls.at(-1)![0];
    expect(await request.json()).toMatchObject({ source: 'ai_text', locale: 'es' });
  });
});
