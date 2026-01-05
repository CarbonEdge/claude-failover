import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { handleMessages } from './handlers/messages';
import {
  getConfig,
  getActiveProvider,
  setActiveProvider,
  updateConfig,
  getConfiguredProviders,
  mapModel,
} from './config';
import { ProviderName } from './types/common';

/**
 * Create and configure the Express server
 */
export function createServer(): Application {
  const app = express();

  // Middleware
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  // Request logging middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      console.log(`${req.method} ${req.path} - ${res.statusCode} (${duration}ms)`);
    });
    next();
  });

  // Health check
  app.get('/health', (req: Request, res: Response) => {
    res.json({
      status: 'ok',
      provider: getActiveProvider(),
      configured: getConfiguredProviders(),
    });
  });

  // Get current configuration
  app.get('/config', (req: Request, res: Response) => {
    const config = getConfig();
    res.json({
      provider: config.provider,
      models: config.models,
      configured_providers: getConfiguredProviders(),
      server: config.server,
    });
  });

  // Update configuration at runtime
  app.post('/config', (req: Request, res: Response) => {
    try {
      const updates = req.body;

      if (updates.provider) {
        const provider = updates.provider as ProviderName;
        if (!['openai', 'gemini', 'ollama', 'openrouter'].includes(provider)) {
          res.status(400).json({
            error: `Invalid provider: ${provider}. Valid options: openai, gemini, ollama, openrouter`,
          });
          return;
        }
        setActiveProvider(provider);
      }

      if (updates.models) {
        updateConfig({ models: updates.models });
      }

      res.json({
        status: 'ok',
        provider: getActiveProvider(),
        message: 'Configuration updated',
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid configuration',
      });
    }
  });

  // Switch provider (convenience endpoint)
  app.post('/provider/:name', (req: Request, res: Response) => {
    const provider = req.params.name as ProviderName;

    if (!['openai', 'gemini', 'ollama', 'openrouter'].includes(provider)) {
      res.status(400).json({
        error: `Invalid provider: ${provider}. Valid options: openai, gemini, ollama, openrouter`,
      });
      return;
    }

    setActiveProvider(provider);
    res.json({
      status: 'ok',
      provider: getActiveProvider(),
      message: `Switched to ${provider}`,
    });
  });

  // Model mapping check
  app.get('/model/:model', (req: Request, res: Response) => {
    const requestedModel = req.params.model;
    const provider = (req.query.provider as ProviderName) || getActiveProvider();
    const mappedModel = mapModel(requestedModel, provider);

    res.json({
      requested: requestedModel,
      provider,
      mapped: mappedModel,
    });
  });

  // Main Messages API endpoint (Anthropic-compatible)
  app.post('/v1/messages', handleMessages);

  // Also support /messages for convenience
  app.post('/messages', handleMessages);

  // 404 handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({
      type: 'error',
      error: {
        type: 'not_found',
        message: `Route ${req.method} ${req.path} not found`,
      },
    });
  });

  // Error handler
  app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
    console.error('Unhandled error:', err);
    res.status(500).json({
      type: 'error',
      error: {
        type: 'internal_error',
        message: err.message || 'Internal server error',
      },
    });
  });

  return app;
}
