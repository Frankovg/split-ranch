import { OfflineError } from '@/lib/api';

/**
 * Why an assistant answer failed, as an `assistant.errors.*` key. The API never sends
 * sentences: a failure before the stream is a problem+json body with a `code` (the AI SDK
 * puts the body in the error's message and the status in `statusCode`), and a failure
 * once streaming is an `error` part whose text is the code itself.
 */
export type AssistantErrorKey =
  | 'upstream'
  | 'refused'
  | 'incomplete'
  | 'unavailable'
  | 'rateLimited'
  | 'tooLong'
  | 'offline'
  | 'generic';

const BY_CODE: Record<string, AssistantErrorKey> = {
  assistant_upstream_error: 'upstream',
  assistant_refused: 'refused',
  assistant_incomplete: 'incomplete',
  assistant_unavailable: 'unavailable',
  rate_limited: 'rateLimited',
  invalid_request: 'tooLong',
};

function codeOf(message: string): string {
  try {
    const body: unknown = JSON.parse(message);
    if (
      typeof body === 'object' &&
      body !== null &&
      'code' in body &&
      typeof body.code === 'string'
    ) {
      return body.code;
    }
  } catch {
    // Not JSON: the message is the code of an `error` part (or a network error text).
  }
  return message;
}

export function assistantErrorKey(error: unknown): AssistantErrorKey {
  if (error instanceof OfflineError) return 'offline';
  if (!(error instanceof Error)) return 'generic';
  const status = (error as { statusCode?: unknown }).statusCode;
  if (status === 429) return 'rateLimited';
  return BY_CODE[codeOf(error.message)] ?? 'generic';
}
