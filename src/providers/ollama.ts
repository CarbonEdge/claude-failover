import axios, { AxiosInstance } from 'axios';
import { LLMProvider } from './base';
import {
  AnthropicRequest,
  AnthropicResponse,
  AnthropicStreamEvent,
  ContentBlock,
  AnthropicMessage,
  TextBlock,
  ToolUseBlock,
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

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

interface OllamaTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface OllamaRequest {
  model: string;
  messages: OllamaMessage[];
  stream?: boolean;
  options?: {
    temperature?: number;
    top_p?: number;
    top_k?: number;
    num_predict?: number;
    stop?: string[];
  };
  tools?: OllamaTool[];
}

interface OllamaResponse {
  model: string;
  created_at: string;
  message: {
    role: 'assistant';
    content: string;
    tool_calls?: Array<{
      function: {
        name: string;
        arguments: Record<string, unknown>;
      };
    }>;
  };
  done: boolean;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
}

interface OllamaStreamChunk {
  model: string;
  created_at: string;
  message: {
    role: 'assistant';
    content: string;
  };
  done: boolean;
  total_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
}

export class OllamaProvider extends LLMProvider {
  readonly name = 'ollama' as const;
  private client: AxiosInstance;

  constructor(config: ProviderConfig) {
    super(config);
    this.client = axios.create({
      baseURL: config.baseUrl || 'http://localhost:11434',
      timeout: 300000, // 5 minute timeout for slow local models
    });
  }

  isAvailable(): boolean {
    return !!this.config.baseUrl;
  }

  /**
   * Convert Anthropic messages to Ollama format
   */
  private convertMessages(
    messages: AnthropicMessage[],
    systemPrompt?: string | { type: 'text'; text: string }[]
  ): OllamaMessage[] {
    const ollamaMessages: OllamaMessage[] = [];

    // Add system message
    if (systemPrompt) {
      const systemText = typeof systemPrompt === 'string'
        ? systemPrompt
        : systemPrompt.map(b => b.text).join('\n');
      ollamaMessages.push({
        role: 'system',
        content: systemText,
      });
    }

    for (const msg of messages) {
      const content = msg.content;
      let textContent = '';
      const images: string[] = [];

      if (typeof content === 'string') {
        textContent = content;
      } else {
        for (const block of content) {
          if (block.type === 'text') {
            textContent += block.text;
          } else if (block.type === 'image') {
            images.push(block.source.data);
          } else if (block.type === 'tool_result') {
            // Include tool results as text
            const resultText = typeof block.content === 'string'
              ? block.content
              : (block.content as TextBlock[]).map(b => b.text).join('\n');
            textContent += `\n[Tool Result for ${block.tool_use_id}]: ${resultText}`;
          } else if (block.type === 'tool_use') {
            // Include tool use info for context
            textContent += `\n[Tool Call: ${block.name}(${JSON.stringify(block.input)})]`;
          }
        }
      }

      ollamaMessages.push({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: textContent,
        ...(images.length > 0 ? { images } : {}),
      });
    }

    return ollamaMessages;
  }

  /**
   * Convert Anthropic tools to Ollama format
   */
  private convertTools(tools: AnthropicRequest['tools']): OllamaTool[] | undefined {
    if (!tools || tools.length === 0) return undefined;

    return tools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.input_schema,
      },
    }));
  }

  async chat(request: AnthropicRequest): Promise<AnthropicResponse> {
    const model = mapModel(request.model, 'ollama');
    const messages = this.convertMessages(request.messages, request.system);
    const tools = this.convertTools(request.tools);

    const ollamaRequest: OllamaRequest = {
      model,
      messages,
      stream: false,
      options: {
        temperature: request.temperature,
        top_p: request.top_p,
        top_k: request.top_k,
        num_predict: request.max_tokens,
        stop: request.stop_sequences,
      },
      ...(tools ? { tools } : {}),
    };

    const response = await this.client.post<OllamaResponse>('/api/chat', ollamaRequest);
    const data = response.data;

    const contentBlocks: ContentBlock[] = [];
    let stopReason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' = 'end_turn';

    // Add text content
    if (data.message.content) {
      contentBlocks.push({
        type: 'text',
        text: data.message.content,
      });
    }

    // Add tool calls
    if (data.message.tool_calls) {
      for (const tc of data.message.tool_calls) {
        contentBlocks.push({
          type: 'tool_use',
          id: generateId('toolu'),
          name: tc.function.name,
          input: tc.function.arguments,
        });
      }
      stopReason = 'tool_use';
    }

    return {
      id: generateId('msg'),
      type: 'message',
      role: 'assistant',
      content: contentBlocks,
      model: data.model,
      stop_reason: stopReason,
      stop_sequence: null,
      usage: {
        input_tokens: data.prompt_eval_count || 0,
        output_tokens: data.eval_count || 0,
      },
    };
  }

  async *chatStream(
    request: AnthropicRequest
  ): AsyncGenerator<AnthropicStreamEvent, void, unknown> {
    const model = mapModel(request.model, 'ollama');
    const messages = this.convertMessages(request.messages, request.system);

    const ollamaRequest: OllamaRequest = {
      model,
      messages,
      stream: true,
      options: {
        temperature: request.temperature,
        top_p: request.top_p,
        top_k: request.top_k,
        num_predict: request.max_tokens,
        stop: request.stop_sequences,
      },
    };

    const response = await this.client.post('/api/chat', ollamaRequest, {
      responseType: 'stream',
    });

    const messageId = generateId('msg');
    let outputTokens = 0;
    let hasStartedText = false;
    let inputTokens = 0;

    // Send message_start
    yield createMessageStartEvent(messageId, model, 0);

    // Process the stream
    const stream = response.data;
    let buffer = '';

    for await (const chunk of stream) {
      buffer += chunk.toString();

      // Process complete JSON objects from the buffer
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // Keep incomplete line in buffer

      for (const line of lines) {
        if (!line.trim()) continue;

        try {
          const data: OllamaStreamChunk = JSON.parse(line);

          if (data.message?.content) {
            if (!hasStartedText) {
              yield createTextBlockStartEvent(0);
              hasStartedText = true;
            }
            yield createTextDeltaEvent(0, data.message.content);
            outputTokens += Math.ceil(data.message.content.length / 4);
          }

          if (data.done) {
            inputTokens = data.prompt_eval_count || 0;
            outputTokens = data.eval_count || outputTokens;
          }
        } catch (e) {
          // Skip invalid JSON lines
          console.error('[Ollama] Failed to parse chunk:', line);
        }
      }
    }

    // Process any remaining buffer
    if (buffer.trim()) {
      try {
        const data: OllamaStreamChunk = JSON.parse(buffer);
        if (data.message?.content) {
          if (!hasStartedText) {
            yield createTextBlockStartEvent(0);
            hasStartedText = true;
          }
          yield createTextDeltaEvent(0, data.message.content);
        }
      } catch (e) {
        // Ignore
      }
    }

    // Close blocks
    if (hasStartedText) {
      yield createBlockStopEvent(0);
    }

    yield createMessageDeltaEvent('end_turn', outputTokens);
    yield createMessageStopEvent();
  }
}
