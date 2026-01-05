import {
  GoogleGenerativeAI,
  Content,
  Part,
  FunctionDeclaration,
  Tool as GeminiTool,
  GenerateContentResult,
} from '@google/generative-ai';
import { LLMProvider } from './base';
import {
  AnthropicRequest,
  AnthropicResponse,
  AnthropicStreamEvent,
  ContentBlock,
  AnthropicMessage,
  TextBlock,
  ToolUseBlock,
  ToolResultBlock,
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

export class GeminiProvider extends LLMProvider {
  readonly name = 'gemini' as const;
  private client: GoogleGenerativeAI | null = null;

  constructor(config: ProviderConfig) {
    super(config);
    this.initClient();
  }

  private initClient(): void {
    if (this.config.apiKey) {
      this.client = new GoogleGenerativeAI(this.config.apiKey);
    }
  }

  isAvailable(): boolean {
    return !!this.config.apiKey && !!this.client;
  }

  updateConfig(config: Partial<ProviderConfig>): void {
    super.updateConfig(config);
    this.initClient();
  }

  /**
   * Convert Anthropic messages to Gemini format
   */
  private convertMessages(messages: AnthropicMessage[]): Content[] {
    const contents: Content[] = [];

    for (const msg of messages) {
      const parts: Part[] = [];
      const content = msg.content;

      if (typeof content === 'string') {
        parts.push({ text: content });
      } else {
        for (const block of content) {
          if (block.type === 'text') {
            parts.push({ text: block.text });
          } else if (block.type === 'image') {
            parts.push({
              inlineData: {
                mimeType: block.source.media_type,
                data: block.source.data,
              },
            });
          } else if (block.type === 'tool_use') {
            parts.push({
              functionCall: {
                name: block.name,
                args: block.input as Record<string, unknown>,
              },
            });
          } else if (block.type === 'tool_result') {
            const resultContent = typeof block.content === 'string'
              ? block.content
              : (block.content as TextBlock[]).map(b => b.text).join('\n');
            parts.push({
              functionResponse: {
                name: block.tool_use_id,
                response: { result: resultContent },
              },
            });
          }
        }
      }

      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      });
    }

    return contents;
  }

  /**
   * Convert Anthropic tools to Gemini format
   */
  private convertTools(tools: AnthropicRequest['tools']): GeminiTool[] | undefined {
    if (!tools || tools.length === 0) return undefined;

    const functionDeclarations: FunctionDeclaration[] = tools.map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema as FunctionDeclaration['parameters'],
    }));

    return [{ functionDeclarations }];
  }

  async chat(request: AnthropicRequest): Promise<AnthropicResponse> {
    if (!this.client) {
      throw new Error('Gemini client not initialized. Check API key.');
    }

    const modelName = mapModel(request.model, 'gemini');
    const model = this.client.getGenerativeModel({
      model: modelName,
      systemInstruction: request.system
        ? (typeof request.system === 'string' ? request.system : request.system.map(b => b.text).join('\n'))
        : undefined,
    });

    const contents = this.convertMessages(request.messages);
    const tools = this.convertTools(request.tools);

    const result: GenerateContentResult = await model.generateContent({
      contents,
      tools,
      generationConfig: {
        maxOutputTokens: request.max_tokens,
        temperature: request.temperature,
        topP: request.top_p,
        topK: request.top_k,
        stopSequences: request.stop_sequences,
      },
    });

    const response = result.response;
    const contentBlocks: ContentBlock[] = [];
    let stopReason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' = 'end_turn';

    for (const candidate of response.candidates || []) {
      for (const part of candidate.content.parts) {
        if ('text' in part && part.text) {
          contentBlocks.push({
            type: 'text',
            text: part.text,
          });
        } else if ('functionCall' in part && part.functionCall) {
          contentBlocks.push({
            type: 'tool_use',
            id: generateId('toolu'),
            name: part.functionCall.name,
            input: part.functionCall.args as Record<string, unknown>,
          });
          stopReason = 'tool_use';
        }
      }

      // Map finish reason
      if (candidate.finishReason === 'MAX_TOKENS') {
        stopReason = 'max_tokens';
      } else if (candidate.finishReason === 'STOP') {
        stopReason = 'end_turn';
      }
    }

    return {
      id: generateId('msg'),
      type: 'message',
      role: 'assistant',
      content: contentBlocks,
      model: modelName,
      stop_reason: stopReason,
      stop_sequence: null,
      usage: {
        input_tokens: response.usageMetadata?.promptTokenCount || 0,
        output_tokens: response.usageMetadata?.candidatesTokenCount || 0,
      },
    };
  }

  async *chatStream(
    request: AnthropicRequest
  ): AsyncGenerator<AnthropicStreamEvent, void, unknown> {
    if (!this.client) {
      throw new Error('Gemini client not initialized. Check API key.');
    }

    const modelName = mapModel(request.model, 'gemini');
    const model = this.client.getGenerativeModel({
      model: modelName,
      systemInstruction: request.system
        ? (typeof request.system === 'string' ? request.system : request.system.map(b => b.text).join('\n'))
        : undefined,
    });

    const contents = this.convertMessages(request.messages);
    const tools = this.convertTools(request.tools);

    const result = await model.generateContentStream({
      contents,
      tools,
      generationConfig: {
        maxOutputTokens: request.max_tokens,
        temperature: request.temperature,
        topP: request.top_p,
        topK: request.top_k,
        stopSequences: request.stop_sequences,
      },
    });

    const messageId = generateId('msg');
    let outputTokens = 0;
    let currentBlockIndex = 0;
    let hasStartedText = false;
    let finishReason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' = 'end_turn';

    // Send message_start
    yield createMessageStartEvent(messageId, modelName, 0);

    for await (const chunk of result.stream) {
      const text = chunk.text();

      if (text) {
        if (!hasStartedText) {
          yield createTextBlockStartEvent(currentBlockIndex);
          hasStartedText = true;
        }
        yield createTextDeltaEvent(currentBlockIndex, text);
        outputTokens += Math.ceil(text.length / 4);
      }

      // Check for function calls in the chunk
      const candidates = chunk.candidates || [];
      for (const candidate of candidates) {
        for (const part of candidate.content.parts) {
          if ('functionCall' in part && part.functionCall) {
            // Close text block if open
            if (hasStartedText) {
              yield createBlockStopEvent(currentBlockIndex);
              currentBlockIndex++;
              hasStartedText = false;
            }

            const toolId = generateId('toolu');
            yield createToolUseBlockStartEvent(currentBlockIndex, toolId, part.functionCall.name);
            yield createInputJsonDeltaEvent(
              currentBlockIndex,
              JSON.stringify(part.functionCall.args)
            );
            yield createBlockStopEvent(currentBlockIndex);
            currentBlockIndex++;
            finishReason = 'tool_use';
          }
        }

        if (candidate.finishReason === 'MAX_TOKENS') {
          finishReason = 'max_tokens';
        }
      }
    }

    // Close text block if still open
    if (hasStartedText) {
      yield createBlockStopEvent(currentBlockIndex);
    }

    yield createMessageDeltaEvent(finishReason, outputTokens);
    yield createMessageStopEvent();
  }
}
