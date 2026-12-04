import { TextDecoderStream, TextEncoderStream } from '@stardazed/streams-text-encoding';
import structuredClone from '@ungap/structured-clone';

/**
 * Web APIs the AI SDK needs (the assistant chat, docs/07) that React Native's runtime lacks:
 * `TextDecoderStream` to read the streamed answer and `structuredClone` for the messages.
 * Each one is only installed when missing. Imported first by the root layout.
 */
const scope = globalThis as Record<string, unknown>;
if (typeof scope.structuredClone !== 'function') scope.structuredClone = structuredClone;
if (typeof scope.TextEncoderStream !== 'function') scope.TextEncoderStream = TextEncoderStream;
if (typeof scope.TextDecoderStream !== 'function') scope.TextDecoderStream = TextDecoderStream;
