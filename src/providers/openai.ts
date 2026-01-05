import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
} from 'openai/resources/chat/completions';
import { LLMProvider } from './base';
import {
  AnthropicRequest,
  AnthropicResponse,
  AnthropicStreamEvent,
  ContentBlock,
  TextBlock,
  ToolUseBlock,
  ToolResultBlock,
  AnthropicMessage,
} from '../types/anthropic';
import { ProviderConfig, generateId } from '../types/common';
import {
  createMessageStartEvent,
  createTextBlockStartEvent,
  createToolUseBlockStartEvent,
  createTextDeltaEvent,
  createInputJsonDeltaEvent,
  createBlockStopEvent,
  createMessageDeltaEvent,
  createMessageStopEvent,
} from '../utils/streaming';
import { mapModel } from '../config';

/**
 * Convert Anthropic messages to OpenAI format
 */
function convertMessages(
  messages: AnthropicMessage[],
  systemPrompt?: string | { type: 'text'; text: string }[]
): ChatCompletionMessageParam[] {
  const openAIMessages: ChatCompletionMessageParam[] = [];

  // Add system message if present
  if (systemPrompt) {
    const systemText = typeof systemPrompt === 'string'
      ? systemPrompt
      : systemPrompt.map(b => b.text).join('\n');
    openAIMessages.push({
      role: 'system',
      content: systemText,
    });
  }

  for (const msg of messages) {
    const content = msg.content;

    if (msg.role === 'user') {
      if (Array.isArray(content)) {
        const toolResults = content.filter((b): b is ToolResultBlock => b.type === 'tool_result');
        const otherContent = content.filter((b) => b.type !== 'tool_result');

        // Add tool result messages
        for (const result of toolResults) {
          const resultContent = typeof result.content === 'string'
            ? result.content
            : (result.content as TextBlock[]).map(b => b.text).join('\n');
          openAIMessages.push({
            role: 'tool',
            tool_call_id: result.tool_use_id,
            content: resultContent,
          });
        }

        // Add regular user content if any
        if (otherContent.length > 0) {
          const textContent = otherContent
            .filter((b): b is TextBlock => b.type === 'text')
            .map(b => b.text)
            .join('\n');
          if (textContent) {
            openAIMessages.push({
              role: 'user',
              content: textContent,
            });
          }
        }
      } else {
        openAIMessages.push({
          role: 'user',
          content: content,
        });
      }
    } else if (msg.role === 'assistant') {
      if (Array.isArray(content)) {
        const toolUses = content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
        const textBlocks = content.filter((b): b is TextBlock => b.type === 'text');
        const textContent = textBlocks.map(b => b.text).join('\n');

        const toolCalls = toolUses.map(tu => ({
          id: tu.id,
          type: 'function' as const,
          function: {
            name: tu.name,
            arguments: JSON.stringify(tu.input),
          },
        }));

        openAIMessages.push({
          role: 'assistant',
          content: textContent || null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        });
      } else {
        openAIMessages.push({
          role: 'assistant',
          content: content,
        });
      }
    }
  }

  return openAIMessages;
}

/**
 * Convert Anthropic tools to OpenAI format
 */
function convertTools(tools: AnthropicRequest['tools']): ChatCompletionTool[] | undefined {
  if (!tools || tools.length === 0) return undefined;

  return tools.map(tool => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
    },
  }));
}

/**
 * Map finish reason from OpenAI to Anthropic format
 */
function mapFinishReason(
  finishReason: string | null
): 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' | null {
  switch (finishReason) {
    case 'stop':
      return 'end_turn';
    case 'length':
      return 'max_tokens';
    case 'tool_calls':
      return 'tool_use';
    case 'content_filter':
      return 'end_turn';
    default:
      return null;
  }
}

export class OpenAIProvider extends LLMProvider {
  readonly name = 'openai' as const;
  private client: OpenAI | null = null;

  constructor(config: ProviderConfig) {
    super(config);
    this.initClient();
  }

  private initClient(): void {
    if (this.config.apiKey) {
      this.client = new OpenAI({
        apiKey: this.config.apiKey,
        baseURL: this.config.baseUrl,
      });
    }
  }

  isAvailable(): boolean {
    return !!this.config.apiKey && !!this.client;
  }

  updateConfig(config: Partial<ProviderConfig>): void {
    super.updateConfig(config);
    this.initClient();
  }

  async chat(request: AnthropicRequest): Promise<AnthropicResponse> {
    if (!this.client) {
      throw new Error('OpenAI client not initialized. Check API key.');
    }

    const model = mapModel(request.model, 'openai');
    const messages = convertMessages(request.messages, request.system);
    const tools = convertTools(request.tools);

    const params: ChatCompletionCreateParamsNonStreaming = {
      model,
      messages,
      max_tokens: request.max_tokens,
      stream: false,
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.top_p !== undefined ? { top_p: request.top_p } : {}),
      ...(request.stop_sequences ? { stop: request.stop_sequences } : {}),
      ...(tools ? { tools } : {}),
    };

    const response = await this.client.chat.completions.create(params);

    const choice = response.choices[0];
    const contentBlocks: ContentBlock[] = [];

    // Add text content
    if (choice.message.content) {
      contentBlocks.push({
        type: 'text',
        text: choice.message.content,
      });
    }

    // Add tool calls
    if (choice.message.tool_calls) {
      for (const tc of choice.message.tool_calls) {
        contentBlocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.function.name,
          input: JSON.parse(tc.function.arguments || '{}'),
        });
      }
    }

    return {
      id: generateId('msg'),
      type: 'message',
      role: 'assistant',
      content: contentBlocks,
      model: response.model,
      stop_reason: mapFinishReason(choice.finish_reason),
      stop_sequence: null,
      usage: {
        input_tokens: response.usage?.prompt_tokens || 0,
        output_tokens: response.usage?.completion_tokens || 0,
      },
    };
  }

  async *chatStream(
    request: AnthropicRequest
  ): AsyncGenerator<AnthropicStreamEvent, void, unknown> {
    if (!this.client) {
      throw new Error('OpenAI client not initialized. Check API key.');
    }

    const model = mapModel(request.model, 'openai');
    const messages = convertMessages(request.messages, request.system);
    const tools = convertTools(request.tools);

    const params: ChatCompletionCreateParamsStreaming = {
      model,
      messages,
      max_tokens: request.max_tokens,
      stream: true,
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.top_p !== undefined ? { top_p: request.top_p } : {}),
      ...(request.stop_sequences ? { stop: request.stop_sequences } : {}),
      ...(tools ? { tools } : {}),
    };

    const stream = await this.client.chat.completions.create(params);

    const messageId = generateId('msg');
    let outputTokens = 0;
    let currentBlockIndex = 0;
    let hasStartedText = false;
    let finishReason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' = 'end_turn';

    // Track tool calls being built
    const toolCalls: Map<number, { id: string; name: string; arguments: string }> = new Map();

    // Send message_start
    yield createMessageStartEvent(messageId, model, 0);

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      if (!choice) continue;

      const delta = choice.delta;

      // Handle text content
      if (delta.content) {
        if (!hasStartedText) {
          yield createTextBlockStartEvent(currentBlockIndex);
          hasStartedText = true;
        }
        yield createTextDeltaEvent(currentBlockIndex, delta.content);
        outputTokens += Math.ceil(delta.content.length / 4); // Rough estimate
      }

      // Handle tool calls
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const tcIndex = tc.index;

          if (!toolCalls.has(tcIndex)) {
            // Close text block if open
            if (hasStartedText) {
              yield createBlockStopEvent(currentBlockIndex);
              currentBlockIndex++;
              hasStartedText = false;
            }

            // Start new tool use block
            toolCalls.set(tcIndex, {
              id: tc.id || generateId('toolu'),
              name: tc.function?.name || '',
              arguments: '',
            });

            if (tc.id && tc.function?.name) {
              yield createToolUseBlockStartEvent(
                currentBlockIndex + tcIndex,
                tc.id,
                tc.function.name
              );
            }
          }

          const toolCall = toolCalls.get(tcIndex)!;

          // Update tool call name if provided
          if (tc.function?.name && !toolCall.name) {
            toolCall.name = tc.function.name;
          }

          // Accumulate arguments
          if (tc.function?.arguments) {
            toolCall.arguments += tc.function.arguments;
            yield createInputJsonDeltaEvent(
              currentBlockIndex + tcIndex,
              tc.function.arguments
            );
          }
        }
      }

      // Handle finish reason
      if (choice.finish_reason) {
        finishReason = mapFinishReason(choice.finish_reason) || 'end_turn';
      }
    }

    // Close any open blocks
    if (hasStartedText) {
      yield createBlockStopEvent(currentBlockIndex);
      currentBlockIndex++;
    }

    // Close tool use blocks
    for (const [tcIndex] of toolCalls) {
      yield createBlockStopEvent(currentBlockIndex + tcIndex);
    }

    // Send message_delta and message_stop
    yield createMessageDeltaEvent(finishReason, outputTokens);
    yield createMessageStopEvent();
  }
}
