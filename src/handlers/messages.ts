import { Request, Response } from 'express';
import { AnthropicRequest, AnthropicStreamEvent } from '../types/anthropic';
import { getActiveProvider } from '../config';
import { getProvider } from '../providers/base';
import { setupSSE, sendSSE, sendError } from '../utils/streaming';

/**
 * Validate the incoming Anthropic request
 */
function validateRequest(body: unknown): body is AnthropicRequest {
  if (!body || typeof body !== 'object') return false;

  const reqBody = body as Record<string, unknown>;

  if (typeof reqBody.model !== 'string') return false;
  if (!Array.isArray(reqBody.messages)) return false;
  if (typeof reqBody.max_tokens !== 'number') return false;

  return true;
}

/**
 * Handle POST /v1/messages
 * Main endpoint that mimics Anthropic's Messages API
 */
export async function handleMessages(req: Request, res: Response): Promise<void> {
  const startTime = Date.now();

  if (!validateRequest(req.body)) {
    res.status(400).json({
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message: 'Invalid request format. Required: model (string), messages (array), max_tokens (number)',
      },
    });
    return;
  }

  const anthropicRequest: AnthropicRequest = req.body;
  const providerName = getActiveProvider();
  const provider = getProvider(providerName);

  if (!provider) {
    res.status(500).json({
      type: 'error',
      error: {
        type: 'internal_error',
        message: `Provider '${providerName}' not registered`,
      },
    });
    return;
  }

  if (!provider.isAvailable()) {
    res.status(503).json({
      type: 'error',
      error: {
        type: 'service_unavailable',
        message: `Provider '${providerName}' is not properly configured. Check API key.`,
      },
    });
    return;
  }

  console.log(
    `[${providerName}] Request: model=${anthropicRequest.model}, ` +
    `messages=${anthropicRequest.messages.length}, ` +
    `stream=${anthropicRequest.stream || false}`
  );

  try {
    if (anthropicRequest.stream) {
      setupSSE(res);

      let isClientConnected = true;
      req.on('close', () => {
        isClientConnected = false;
      });

      const generator = provider.chatStream(anthropicRequest);

      try {
        for await (const event of generator) {
          if (!isClientConnected) {
            console.log('[Stream] Client disconnected, stopping stream');
            break;
          }
          sendSSE(res, event);
        }
      } finally {
        if (isClientConnected) {
          res.end();
        }
      }
    } else {
      const response = await provider.chat(anthropicRequest);
      res.json(response);
    }

    const duration = Date.now() - startTime;
    console.log(`[${providerName}] Completed in ${duration}ms`);
  } catch (error) {
    console.error(`[${providerName}] Error:`, error);

    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    if (anthropicRequest.stream && res.headersSent) {
      sendError(res, 'api_error', errorMessage);
      res.end();
    } else {
      res.status(500).json({
        type: 'error',
        error: {
          type: 'api_error',
          message: errorMessage,
        },
      });
    }
  }
}
