// Common types shared across providers

export type ProviderName = 'openai' | 'gemini' | 'ollama' | 'openrouter';

export interface ProviderConfig {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface Config {
  provider: ProviderName;
  models: Record<string, string>;
  providers: Record<ProviderName, ProviderConfig>;
  server: {
    port: number;
    host: string;
  };
}

export interface GatewayError {
  type: string;
  message: string;
  provider?: string;
  originalError?: unknown;
}

// Utility function to generate unique IDs
export function generateId(prefix: string = 'msg'): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let id = prefix + '_';
  for (let i = 0; i < 24; i++) {
    id += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return id;
}
