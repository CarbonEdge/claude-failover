import {
  AnthropicRequest,
  AnthropicResponse,
  AnthropicStreamEvent,
} from '../types/anthropic';
import { ProviderName, ProviderConfig } from '../types/common';

/**
 * Abstract base class for LLM providers
 * Each provider adapter must implement these methods
 */
export abstract class LLMProvider {
  abstract readonly name: ProviderName;
  protected config: ProviderConfig;

  constructor(config: ProviderConfig) {
    this.config = config;
  }

  /**
   * Check if the provider is properly configured and available
   */
  abstract isAvailable(): boolean;

  /**
   * Execute a non-streaming chat completion
   * Converts Anthropic request to provider format, executes, and converts response back
   */
  abstract chat(request: AnthropicRequest): Promise<AnthropicResponse>;

  /**
   * Execute a streaming chat completion
   * Returns an async generator that yields Anthropic-format stream events
   */
  abstract chatStream(
    request: AnthropicRequest
  ): AsyncGenerator<AnthropicStreamEvent, void, unknown>;

  /**
   * Get the model to use for this request
   */
  protected getModel(requestedModel: string): string {
    // Subclasses can override this for custom model mapping
    return this.config.model || requestedModel;
  }

  /**
   * Update provider configuration
   */
  updateConfig(config: Partial<ProviderConfig>): void {
    this.config = { ...this.config, ...config };
  }
}

/**
 * Provider registry - holds instances of all providers
 */
const providers: Map<ProviderName, LLMProvider> = new Map();

/**
 * Register a provider instance
 */
export function registerProvider(provider: LLMProvider): void {
  providers.set(provider.name, provider);
}

/**
 * Get a provider by name
 */
export function getProvider(name: ProviderName): LLMProvider | undefined {
  return providers.get(name);
}

/**
 * Get all registered providers
 */
export function getAllProviders(): LLMProvider[] {
  return Array.from(providers.values());
}

/**
 * Check if a provider is registered
 */
export function hasProvider(name: ProviderName): boolean {
  return providers.has(name);
}
