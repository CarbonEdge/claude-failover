import { Response } from 'express';
import { AnthropicStreamEvent } from '../types/anthropic';

/**
 * Send a Server-Sent Event to the response
 */
export function sendSSE(res: Response, event: AnthropicStreamEvent): void {
  res.write(`event: ${event.type}\n`);
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

/**
 * Set up SSE headers on the response
 */
export function setupSSE(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
}

/**
 * Send a ping event to keep the connection alive
 */
export function sendPing(res: Response): void {
  sendSSE(res, { type: 'ping' });
}

/**
 * Send an error event
 */
export function sendError(res: Response, type: string, message: string): void {
  sendSSE(res, {
    type: 'error',
    error: { type, message },
  });
}

/**
 * Create a message_start event
 */
export function createMessageStartEvent(
  messageId: string,
  model: string,
  inputTokens: number = 0
): AnthropicStreamEvent {
  return {
    type: 'message_start',
    message: {
      id: messageId,
      type: 'message',
      role: 'assistant',
      content: [],
      model,
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: inputTokens,
        output_tokens: 0,
      },
    },
  };
}

/**
 * Create a content_block_start event for text
 */
export function createTextBlockStartEvent(index: number): AnthropicStreamEvent {
  return {
    type: 'content_block_start',
    index,
    content_block: {
      type: 'text',
      text: '',
    },
  };
}

/**
 * Create a content_block_start event for tool use
 */
export function createToolUseBlockStartEvent(
  index: number,
  id: string,
  name: string
): AnthropicStreamEvent {
  return {
    type: 'content_block_start',
    index,
    content_block: {
      type: 'tool_use',
      id,
      name,
      input: {},
    },
  };
}

/**
 * Create a text delta event
 */
export function createTextDeltaEvent(index: number, text: string): AnthropicStreamEvent {
  return {
    type: 'content_block_delta',
    index,
    delta: {
      type: 'text_delta',
      text,
    },
  };
}

/**
 * Create an input JSON delta event for tool use
 */
export function createInputJsonDeltaEvent(
  index: number,
  partialJson: string
): AnthropicStreamEvent {
  return {
    type: 'content_block_delta',
    index,
    delta: {
      type: 'input_json_delta',
      partial_json: partialJson,
    },
  };
}

/**
 * Create a content_block_stop event
 */
export function createBlockStopEvent(index: number): AnthropicStreamEvent {
  return {
    type: 'content_block_stop',
    index,
  };
}

/**
 * Create a message_delta event
 */
export function createMessageDeltaEvent(
  stopReason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use',
  outputTokens: number
): AnthropicStreamEvent {
  return {
    type: 'message_delta',
    delta: {
      stop_reason: stopReason,
      stop_sequence: null,
    },
    usage: {
      output_tokens: outputTokens,
    },
  };
}

/**
 * Create a message_stop event
 */
export function createMessageStopEvent(): AnthropicStreamEvent {
  return {
    type: 'message_stop',
  };
}

/**
 * Async generator helper that handles cleanup on abort
 */
export async function* withCleanup<T>(
  generator: AsyncGenerator<T>,
  cleanup: () => void
): AsyncGenerator<T> {
  try {
    for await (const item of generator) {
      yield item;
    }
  } finally {
    cleanup();
  }
}
