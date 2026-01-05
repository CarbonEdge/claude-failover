import 'dotenv/config';
import { createServer } from './server';
import { loadConfig, getConfig, getActiveProvider, getConfiguredProviders } from './config';
import { registerProvider } from './providers/base';
import { OpenAIProvider } from './providers/openai';
import { GeminiProvider } from './providers/gemini';
import { OllamaProvider } from './providers/ollama';
import { OpenRouterProvider } from './providers/openrouter';

/**
 * Initialize and start the Claude Failover Gateway
 */
async function main(): Promise<void> {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║          Claude Failover Gateway                         ║');
  console.log('║   Route Claude Code requests to alternative providers    ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
  console.log();

  // Load configuration
  const config = loadConfig();

  // Initialize providers
  console.log('[Init] Registering providers...');

  const openai = new OpenAIProvider(config.providers.openai);
  registerProvider(openai);
  console.log(`  - OpenAI: ${openai.isAvailable() ? '✓ configured' : '✗ not configured (missing OPENAI_API_KEY)'}`);

  const gemini = new GeminiProvider(config.providers.gemini);
  registerProvider(gemini);
  console.log(`  - Gemini: ${gemini.isAvailable() ? '✓ configured' : '✗ not configured (missing GEMINI_API_KEY)'}`);

  const ollama = new OllamaProvider(config.providers.ollama);
  registerProvider(ollama);
  console.log(`  - Ollama: ${ollama.isAvailable() ? '✓ configured' : '✗ not configured'}`);

  const openrouter = new OpenRouterProvider(config.providers.openrouter);
  registerProvider(openrouter);
  console.log(`  - OpenRouter: ${openrouter.isAvailable() ? '✓ configured' : '✗ not configured (missing OPENROUTER_API_KEY)'}`);

  console.log();

  // Check if active provider is available
  const activeProvider = getActiveProvider();
  const configuredProviders = getConfiguredProviders();

  if (!configuredProviders.includes(activeProvider)) {
    console.warn(`[Warning] Active provider '${activeProvider}' is not configured!`);
    if (configuredProviders.length > 0) {
      console.warn(`  Available providers: ${configuredProviders.join(', ')}`);
    } else {
      console.warn('  No providers are configured. Set API keys in .env file.');
    }
    console.log();
  }

  // Create and start server
  const app = createServer();
  const { port, host } = config.server;

  app.listen(port, host, () => {
    console.log(`[Server] Running at http://${host}:${port}`);
    console.log(`[Server] Active provider: ${activeProvider}`);
    console.log();
    console.log('To use with Claude Code:');
    console.log(`  export ANTHROPIC_BASE_URL=http://${host}:${port}`);
    console.log('  export ANTHROPIC_API_KEY=gateway');
    console.log('  claude');
    console.log();
    console.log('Endpoints:');
    console.log(`  POST /v1/messages     - Anthropic Messages API (main endpoint)`);
    console.log(`  GET  /health          - Health check`);
    console.log(`  GET  /config          - View current configuration`);
    console.log(`  POST /config          - Update configuration`);
    console.log(`  POST /provider/:name  - Switch active provider`);
    console.log(`  GET  /model/:model    - Check model mapping`);
    console.log();
    console.log('Press Ctrl+C to stop');
    console.log('─'.repeat(60));
  });
}

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled rejection at:', promise, 'reason:', reason);
});

// Start the server
main().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
