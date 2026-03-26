import { createLoggerInstance } from '../utils/logger';
import { DeepSeekAdapter } from './deepseek';
import { PlatformAdapter } from './base';
import { BrowserPool } from '../browser/browser-pool';

interface PlatformConfig {
  [key: string]: {
    enabled: boolean;
    [key: string]: any;
  };
}

interface PlatformManagerConfig {
  platforms: PlatformConfig;
  browserPool: BrowserPool;
}

export class PlatformManager {
  private config: PlatformManagerConfig;
  private logger = createLoggerInstance('platform-manager');
  private adapters = new Map<string, PlatformAdapter>();

  constructor(config: PlatformManagerConfig) {
    this.config = config;
    this.initializeAdapters();
  }

  /**
   * Initialize platform adapters based on configuration
   */
  private initializeAdapters() {
    const { platforms } = this.config;
    
    // Register available adapters
    const adapterConstructors: any = {
      deepseek: DeepSeekAdapter,
      // 可以在这里添加其他平台适配器
    };
    
    for (const [platformName, platformConfig] of Object.entries(platforms)) {
      if (platformConfig.enabled && adapterConstructors[platformName]) {
        try {
          const adapter = new adapterConstructors[platformName]({
            ...platformConfig,
            browserPool: this.config.browserPool
          });
          this.adapters.set(platformName, adapter);
          this.logger.info(`Initialized platform adapter: ${platformName}`);
        } catch (error: any) {
          this.logger.error(`Failed to initialize platform adapter: ${platformName}`, { error: error.message });
        }
      }
    }
    
    this.logger.info(`Total adapters initialized: ${this.adapters.size}`);
  }

  /**
   * Get adapter for a platform
   * @param platform - Platform name
   */
  getAdapter(platform: string): PlatformAdapter {
    // Handle auto-selection
    if (platform === 'auto') {
      if (this.adapters.size === 0) {
        throw new Error('No platform adapters available for auto-selection');
      }
      // Return the first available adapter
      const firstAdapter = this.adapters.values().next().value;
      if (!firstAdapter) {
        throw new Error('No platform adapters available');
      }
      this.logger.debug(`Auto-selected platform: ${platform}`);
      return firstAdapter;
    }
    
    const adapter = this.adapters.get(platform);
    if (!adapter) {
      throw new Error(`No adapter found for platform: ${platform}`);
    }
    return adapter;
  }

  /**
   * Parse model ID to get platform and model name
   * @param modelId - Full model ID (e.g., "zero-token/deepseek-web")
   */
  parseModelId(modelId: string): { platform: string; model: string } {
    // Model ID format: zero-token/<platform>-<model> or zero-token/<platform>
    const parts = modelId.split('/');
    if (parts.length !== 2 || parts[0] !== 'zero-token') {
      throw new Error(`Invalid model ID format: ${modelId}. Expected format: zero-token/<platform>-<model>`);
    }
    
    const platformPart = parts[1];
    const dashIndex = platformPart.indexOf('-');
    
    if (dashIndex === -1) {
      // No model specified, use default
      return { platform: platformPart, model: 'default' };
    }
    
    return {
      platform: platformPart.substring(0, dashIndex),
      model: platformPart.substring(dashIndex + 1)
    };
  }

  /**
   * Handle chat completion request
   * @param request - OpenAI-compatible request
   */
  async chatCompletion(request: any): Promise<any> {
    const { platform, model } = this.parseModelId(request.model);
    
    this.logger.debug('Processing chat completion', { platform, model, requestId: request.id });
    
    const adapter = this.getAdapter(platform);
    
    // Handle default model selection
    let finalModel = model;
    if (model === 'default') {
      // Choose default model based on platform
      const defaultModels: any = {
        deepseek: 'web',
        // 可以在这里添加其他平台的默认模型
      };
      finalModel = defaultModels[platform] || 'web';
      this.logger.debug(`Using default model for ${platform}: ${finalModel}`);
    }
    
    const response = await adapter.chatCompletion(request, finalModel);
    
    return response;
  }

  /**
   * List available models
   */
  async listModels() {
    const models: any = {};
    
    for (const [platformName, adapter] of this.adapters) {
      try {
        const platformModels = await adapter.listModels();
        
        for (const [modelName, modelInfo] of Object.entries(platformModels)) {
          const fullModelId = `zero-token/${platformName}-${modelName}`;
          models[fullModelId] = {
            id: fullModelId,
            name: `${platformName} ${modelInfo.name || modelName}`,
            platform: platformName,
            contextWindow: modelInfo.contextWindow || 131072,
            maxTokens: modelInfo.maxTokens || 8192,
            capabilities: modelInfo.capabilities || {}
          };
        }
      } catch (error: any) {
        this.logger.error(`Failed to list models for platform: ${platformName}`, { error: error.message });
      }
    }
    
    // Add auto-select model
    models['zero-token/auto'] = {
      id: 'zero-token/auto',
      name: 'Auto-select (Zero Token)',
      platform: 'auto',
      contextWindow: 131072,
      maxTokens: 8192,
      capabilities: {
        autoSelect: true
      }
    };
    
    return models;
  }

  /**
   * Get status of all platforms
   */
  async getStatus() {
    const status: any = {
      healthy: true,
      platforms: {}
    };
    
    for (const [platformName, adapter] of this.adapters) {
      try {
        const platformStatus = await adapter.getStatus();
        status.platforms[platformName] = platformStatus;
        
        if (!platformStatus.healthy) {
          status.healthy = false;
        }
      } catch (error: any) {
        status.platforms[platformName] = {
          healthy: false,
          error: error.message
        };
        status.healthy = false;
      }
    }
    
    return status;
  }

  /**
   * Clean up resources
   */
  async cleanup() {
    this.logger.info('Cleaning up platform adapters');
    
    const cleanupPromises = [];
    for (const [_, adapter] of this.adapters) {
      if (adapter.cleanup) {
        cleanupPromises.push(
          adapter.cleanup().catch(err => 
            this.logger.warn('Error cleaning up adapter', { error: err.message })
          )
        );
      }
    }
    
    await Promise.allSettled(cleanupPromises);
    this.adapters.clear();
  }
}