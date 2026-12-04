import { DefaultChatTransport } from 'ai';
import { fetch as expoFetch } from 'expo/fetch';
import { authFetch } from '@/lib/api';
import { env } from '@/lib/env';
import type { AssistantMessage } from './parts';

export type AssistantSource = 'ai_text' | 'ai_voice';
export type AssistantLocale = 'es' | 'en';

/**
 * The chat transport for one group's assistant (`POST /v1/groups/{id}/assistant/messages`).
 * React Native's `fetch` cannot stream a response body, so requests go through
 * `expo/fetch`, wrapped in `authFetch` for the access token and its refresh on 401 (the
 * same path as every other API call). `source` and `locale` travel in the body; a message
 * dictated by voice overrides `source` per call (`sendMessage(…, { body: { source } })`).
 */
export function createAssistantTransport(
  groupId: string,
  locale: AssistantLocale,
): DefaultChatTransport<AssistantMessage> {
  return new DefaultChatTransport<AssistantMessage>({
    api: `${env.apiUrl}/v1/groups/${groupId}/assistant/messages`,
    fetch: (input, init) =>
      authFetch(new Request(input, init), expoFetch as unknown as typeof globalThis.fetch),
    body: { source: 'ai_text' satisfies AssistantSource, locale },
  });
}
