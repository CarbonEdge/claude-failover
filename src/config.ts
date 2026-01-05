import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { Config, ProviderName, ProviderConfig } from './types/common';

const DEFAULT_CONFIG: Config = {
  provider: 'openai',
  models: {
    'claude-sonnet-4-20250514': 'gpt-4o',
    'claude-opus-4-5-20251101': 'gpt-4-turbo',
    'claude-3-5-haiku-20241022': 'gpt-4o-mini',
    'default': 'gpt-4o',
  },
  providers: {
    openai: {
      baseUrl: 'https://api.openai.com/v1',
    },
    gemini: {
      model: 'gemini-1.5-pro',
    },
    ollama: {
      baseUrl: 'http://localhost:11434',
      model: 'llama3.2',
    },
    openrouter: {
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'anthropic/claude-3.5-sonnet',
    },
  },
  server: {
    port: 8080,
    host: 'localhost',
  },
};

let currentConfig: Config = { ...DEFAULT_CONFIG };

/**
 * Load configuration from config.yaml file
 */
export function loadConfig(configPath?: string): Config {
  const filePath = configPath || path.join(process.cwd(), 'config.yaml');

  try {
    if (fs.existsSync(filePath)) {
      const fileContents = fs.readFileSync(filePath, 'utf8');
      const parsed = yaml.parse(fileContents) as Partial<Config>;

      // Merge with defaults
      currentConfig = {
        ...DEFAULT_CONFIG,
        ...parsed,
        models: {
          ...DEFAULT_CONFIG.models,
          ...(parsed.models || {}),
        },
        providers: {
          openai: { ...DEFAULT_CONFIG.providers.openai, ...(parsed.providers?.openai || {}) },
          gemini: { ...DEFAULT_CONFIG.providers.gemini, ...(parsed.providers?.gemini || {}) },
          ollama: { ...DEFAULT_CONFIG.providers.ollama, ...(parsed.providers?.ollama || {}) },
          openrouter: { ...DEFAULT_CONFIG.providers.openrouter, ...(parsed.providers?.openrouter || {}) },
        },
        server: {
          ...DEFAULT_CONFIG.server,
          ...(parsed.server || {}),
        },
      };

      // Apply environment variables
      applyEnvironmentVariables();

      console.log(`[Config] Loaded from ${filePath}`);
    } else {
      console.log(`[Config] No config.yaml found, using defaults`);
      applyEnvironmentVariables();
    }
  } catch (error) {
    console.error(`[Config] Error loading config: ${error}`);
    applyEnvironmentVariables();
  }

  return currentConfig;
}

/**
 * Apply environment variables to configuration
 */
function applyEnvironmentVariables(): void {
  // API Keys
  if (process.env.OPENAI_API_KEY) {
    currentConfig.providers.openai.apiKey = process.env.OPENAI_API_KEY;
  }
  if (process.env.GEMINI_API_KEY) {
    currentConfig.providers.gemini.apiKey = process.env.GEMINI_API_KEY;
  }
  if (process.env.OPENROUTER_API_KEY) {
    currentConfig.providers.openrouter.apiKey = process.env.OPENROUTER_API_KEY;
  }

  // Base URLs
  if (process.env.OPENAI_BASE_URL) {
    currentConfig.providers.openai.baseUrl = process.env.OPENAI_BASE_URL;
  }
  if (process.env.OLLAMA_BASE_URL) {
    currentConfig.providers.ollama.baseUrl = process.env.OLLAMA_BASE_URL;
  }

  // Server config
  if (process.env.PORT) {
    currentConfig.server.port = parseInt(process.env.PORT, 10);
  }

  // Active provider override
  if (process.env.LLM_PROVIDER) {
    currentConfig.provider = process.env.LLM_PROVIDER as ProviderName;
  }
}

/**
 * Get current configuration
 */
export function getConfig(): Config {
  return currentConfig;
}

/**
 * Get active provider name
 */
export function getActiveProvider(): ProviderName {
  return currentConfig.provider;
}

/**
 * Get provider configuration
 */
export function getProviderConfig(provider?: ProviderName): ProviderConfig {
  const p = provider || currentConfig.provider;
  return currentConfig.providers[p];
}

/**
 * Map an Anthropic model name to the provider's model
 */
export function mapModel(anthropicModel: string, provider?: ProviderName): string {
  const p = provider || currentConfig.provider;

  // Check direct mapping first
  if (currentConfig.models[anthropicModel]) {
    return currentConfig.models[anthropicModel];
  }

  // Check if it's a model alias (sonnet, opus, haiku)
  const modelLower = anthropicModel.toLowerCase();
  if (currentConfig.models[modelLower]) {
    return currentConfig.models[modelLower];
  }

  // Use provider's default model if set
  const providerConfig = currentConfig.providers[p];
  if (providerConfig.model) {
    return providerConfig.model;
  }

  // Fallback to default mapping
  return currentConfig.models['default'] || 'gpt-4o';
}

/**
 * Set active provider at runtime
 */
export function setActiveProvider(provider: ProviderName): void {
  if (!['openai', 'gemini', 'ollama', 'openrouter'].includes(provider)) {
    throw new Error(`Invalid provider: ${provider}`);
  }
  currentConfig.provider = provider;
  console.log(`[Config] Active provider set to: ${provider}`);
}

/**
 * Update configuration at runtime
 */
export function updateConfig(updates: Partial<Config>): void {
  if (updates.provider) {
    setActiveProvider(updates.provider);
  }
  if (updates.models) {
    currentConfig.models = { ...currentConfig.models, ...updates.models };
  }
  if (updates.providers) {
    for (const [key, value] of Object.entries(updates.providers)) {
      const providerKey = key as ProviderName;
      currentConfig.providers[providerKey] = {
        ...currentConfig.providers[providerKey],
        ...value,
      };
    }
  }
}

/**
 * Check if a provider is properly configured
 */
export function isProviderConfigured(provider: ProviderName): boolean {
  const config = currentConfig.providers[provider];

  switch (provider) {
    case 'openai':
      return !!config.apiKey;
    case 'gemini':
      return !!config.apiKey;
    case 'ollama':
      return !!config.baseUrl; // Ollama doesn't need API key
    case 'openrouter':
      return !!config.apiKey;
    default:
      return false;
  }
}

/**
 * Get list of configured providers
 */
export function getConfiguredProviders(): ProviderName[] {
  const providers: ProviderName[] = ['openai', 'gemini', 'ollama', 'openrouter'];
  return providers.filter(isProviderConfigured);
}
