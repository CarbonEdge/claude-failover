import {
  AnthropicMessage,
  AnthropicRequest,
  AnthropicTool,
  ContentBlock,
  TextBlock,
  ToolUseBlock,
  ToolResultBlock,
} from '../types/anthropic';
import {
  OpenAIMessage,
  OpenAIRequest,
  OpenAITool,
  OpenAIToolCall,
  OpenAIContentPart,
} from '../types/openai';

/**
 * Convert Anthropic content blocks to OpenAI format
 */
function contentBlocksToOpenAI(
  content: string | ContentBlock[]
): string | OpenAIContentPart[] | null {
  if (typeof content === 'string') {
    return content;
  }

  // Check if it's simple text-only content
  const textBlocks = content.filter((b): b is TextBlock => b.type === 'text');
  if (textBlocks.length === content.length && textBlocks.length === 1) {
    return textBlocks[0].text;
  }

  // Convert to OpenAI content parts
  const parts: OpenAIContentPart[] = [];
  for (const block of content) {
    if (block.type === 'text') {
      parts.push({ type: 'text', text: block.text });
    } else if (block.type === 'image') {
      parts.push({
        type: 'image_url',
        image_url: {
          url: `data:${block.source.media_type};base64,${block.source.data}`,
        },
      });
    }
    // tool_use and tool_result are handled separately
  }

  return parts.length > 0 ? parts : null;
}

/**
 * Extract tool calls from Anthropic content blocks
 */
function extractToolCalls(content: ContentBlock[]): OpenAIToolCall[] {
  const toolCalls: OpenAIToolCall[] = [];

  for (const block of content) {
    if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        type: 'function',
        function: {
          name: block.name,
          arguments: JSON.stringify(block.input),
        },
      });
    }
  }

  return toolCalls;
}

/**
 * Convert Anthropic messages to OpenAI format
 */
export function anthropicToOpenAIMessages(
  messages: AnthropicMessage[],
  systemPrompt?: string | { type: 'text'; text: string }[]
): OpenAIMessage[] {
  const openAIMessages: OpenAIMessage[] = [];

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
      // Check for tool results in user messages
      if (Array.isArray(content)) {
        const toolResults = content.filter((b): b is ToolResultBlock => b.type === 'tool_result');
        const otherContent = content.filter((b) => b.type !== 'tool_result');

        // Add tool result messages
        for (const result of toolResults) {
          const resultContent = typeof result.content === 'string'
            ? result.content
            : result.content.map(b => (b as TextBlock).text).join('\n');
          openAIMessages.push({
            role: 'tool',
            tool_call_id: result.tool_use_id,
            content: resultContent,
          });
        }

        // Add regular user content if any
        if (otherContent.length > 0) {
          openAIMessages.push({
            role: 'user',
            content: contentBlocksToOpenAI(otherContent),
          });
        }
      } else {
        openAIMessages.push({
          role: 'user',
          content: content,
        });
      }
    } else if (msg.role === 'assistant') {
      if (Array.isArray(content)) {
        const toolCalls = extractToolCalls(content);
        const textContent = contentBlocksToOpenAI(
          content.filter(b => b.type === 'text' || b.type === 'image')
        );

        openAIMessages.push({
          role: 'assistant',
          content: textContent,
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
export function anthropicToOpenAITools(tools: AnthropicTool[]): OpenAITool[] {
  return tools.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
    },
  }));
}

/**
 * Convert Anthropic request to OpenAI format
 */
export function anthropicToOpenAIRequest(
  request: AnthropicRequest,
  model: string
): OpenAIRequest {
  const openAIRequest: OpenAIRequest = {
    model,
    messages: anthropicToOpenAIMessages(request.messages, request.system),
    max_tokens: request.max_tokens,
    stream: request.stream,
  };

  if (request.temperature !== undefined) {
    openAIRequest.temperature = request.temperature;
  }

  if (request.top_p !== undefined) {
    openAIRequest.top_p = request.top_p;
  }

  if (request.stop_sequences) {
    openAIRequest.stop = request.stop_sequences;
  }

  if (request.tools && request.tools.length > 0) {
    openAIRequest.tools = anthropicToOpenAITools(request.tools);

    // Map tool_choice
    if (request.tool_choice) {
      switch (request.tool_choice.type) {
        case 'auto':
          openAIRequest.tool_choice = 'auto';
          break;
        case 'none':
          openAIRequest.tool_choice = 'none';
          break;
        case 'any':
          openAIRequest.tool_choice = 'required';
          break;
        case 'tool':
          openAIRequest.tool_choice = {
            type: 'function',
            function: { name: request.tool_choice.name },
          };
          break;
      }
    }
  }

  return openAIRequest;
}

/**
 * Convert OpenAI tool calls to Anthropic tool_use blocks
 */
export function openAIToolCallsToAnthropic(toolCalls: OpenAIToolCall[]): ToolUseBlock[] {
  return toolCalls.map(tc => ({
    type: 'tool_use' as const,
    id: tc.id,
    name: tc.function.name,
    input: JSON.parse(tc.function.arguments || '{}'),
  }));
}

/**
 * Map OpenAI finish reason to Anthropic stop reason
 */
export function mapFinishReason(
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
