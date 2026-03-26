import { BrowserPool } from '../browser/browser-pool';
import { PlatformManager } from '../platforms/platform-manager';
import { CacheManager } from './cache-manager';
import { createLoggerInstance } from '../utils/logger';

interface ServerConfig {
  port: number;
  host: string;
}

interface BrowserConfig {
  headless: boolean;
  timeout: number;
  maxInstances: number;
}

interface CacheConfig {
  enabled: boolean;
  ttl: number;
  maxSize: number;
}

interface PlatformsConfig {
  [key: string]: {
    enabled: boolean;
    [key: string]: any;
  };
}

interface ZeroTokenServiceConfig {
  server: ServerConfig;
  browser: BrowserConfig;
  cache: CacheConfig;
  platforms: PlatformsConfig;
}

export class ZeroTokenService {
  private config: ZeroTokenServiceConfig;
  private logger = createLoggerInstance('zero-token-service');
  
  // 组件
  private browserPool: BrowserPool;
  private platformManager: PlatformManager;
  private cacheManager: CacheManager;
  private server: any = null;
  
  private isRunning = false;

  constructor(config: Partial<ZeroTokenServiceConfig> = {}) {
    this.config = {
      server: {
        port: config.server?.port || 3001,
        host: config.server?.host || 'localhost'
      },
      browser: {
        headless: config.browser?.headless !== false,
        timeout: config.browser?.timeout || 30000,
        maxInstances: config.browser?.maxInstances || 3
      },
      cache: {
        enabled: config.cache?.enabled !== false,
        ttl: config.cache?.ttl || 3600,
        maxSize: config.cache?.maxSize || 100
      },
      platforms: config.platforms || {
        deepseek: {
          enabled: true
        }
      }
    };

    // 初始化组件
    this.browserPool = new BrowserPool(this.config.browser);
    this.cacheManager = new CacheManager(this.config.cache);
    this.platformManager = new PlatformManager({
      platforms: this.config.platforms,
      browserPool: this.browserPool
    });
  }

  /**
   * 启动服务
   */
  async start() {
    if (this.isRunning) {
      throw new Error('Service is already running');
    }

    this.logger.info('Starting Zero Token Service');
    
    try {
      // 初始化缓存
      await this.cacheManager.init();
      
      // 初始化服务器（先启动服务器，再初始化浏览器池）
      const { ZeroTokenServer } = await import('../server/server');
      this.server = new ZeroTokenServer({
        ...this.config.server,
        platformManager: this.platformManager,
        cacheManager: this.cacheManager
      });
      
      await this.server.start();
      
      // 尝试初始化浏览器池（即使失败也不影响服务启动）
      try {
        await this.browserPool.init();
      } catch (browserError: any) {
        this.logger.warn('Failed to initialize browser pool (service will still run)', { error: browserError.message });
      }
      
      this.isRunning = true;
      this.logger.info('Zero Token Service started successfully', {
        port: this.config.server.port
      });
      
    } catch (error: any) {
      this.logger.error('Failed to start Zero Token Service', { error: error.message });
      
      // 清理失败
      await this.stop();
      throw error;
    }
  }

  /**
   * 停止服务
   */
  async stop() {
    this.logger.info('Stopping Zero Token Service');
    
    const stopPromises = [];
    
    if (this.server) {
      stopPromises.push(this.server.stop().catch((err: any) => 
        this.logger.warn('Error stopping server', { error: err.message })
      ));
    }
    
    if (this.browserPool) {
      stopPromises.push(this.browserPool.cleanup().catch((err: any) =>
        this.logger.warn('Error cleaning up browser pool', { error: err.message })
      ));
    }
    
    if (this.cacheManager) {
      stopPromises.push(this.cacheManager.cleanup().catch((err: any) =>
        this.logger.warn('Error cleaning up cache', { error: err.message })
      ));
    }
    
    if (this.platformManager) {
      stopPromises.push(this.platformManager.cleanup().catch((err: any) =>
        this.logger.warn('Error cleaning up platform manager', { error: err.message })
      ));
    }
    
    await Promise.allSettled(stopPromises);
    
    this.isRunning = false;
    this.logger.info('Zero Token Service stopped');
  }

  /**
   * 处理聊天完成请求
   */
  async chatCompletion(request: any) {
    if (!this.isRunning) {
      throw new Error('Service is not running');
    }
    
    // 检查缓存
    const cachedResponse = this.cacheManager.getCachedChatCompletion(request);
    if (cachedResponse) {
      return cachedResponse;
    }
    
    // 处理请求
    const response = await this.platformManager.chatCompletion(request);
    
    // 缓存响应
    this.cacheManager.cacheChatCompletion(request, response);
    
    return response;
  }

  /**
   * 列出可用模型
   */
  async listModels() {
    if (!this.isRunning) {
      throw new Error('Service is not running');
    }
    
    return await this.platformManager.listModels();
  }

  /**
   * 获取服务状态
   */
  async getStatus() {
    const status: any = {
      running: this.isRunning,
      overall: 'unknown',
      components: {}
    };
    
    if (this.server) {
      status.components.server = await this.server.getStatus();
    }
    
    if (this.browserPool) {
      status.components.browser = this.browserPool.getStatus();
    }
    
    if (this.cacheManager) {
      status.components.cache = this.cacheManager.getStatus();
    }
    
    if (this.platformManager) {
      status.components.platforms = await this.platformManager.getStatus();
    }
    
    // 确定整体状态
    if (!this.isRunning) {
      status.overall = 'stopped';
    } else {
      const allHealthy = Object.values(status.components).every((comp: any) => 
        comp && comp.healthy !== false
      );
      status.overall = allHealthy ? 'healthy' : 'degraded';
    }
    
    return status;
  }

  /**
   * 重新加载配置
   */
  async reloadConfig(newConfig: Partial<ZeroTokenServiceConfig>) {
    this.logger.info('Reloading configuration');
    
    // 停止当前服务
    await this.stop();
    
    // 更新配置
    this.config = {
      ...this.config,
      ...newConfig,
      server: {
        ...this.config.server,
        ...newConfig.server
      },
      browser: {
        ...this.config.browser,
        ...newConfig.browser
      },
      cache: {
        ...this.config.cache,
        ...newConfig.cache
      },
      platforms: {
        ...this.config.platforms,
        ...newConfig.platforms
      }
    };
    
    // 重新初始化组件
    this.browserPool = new BrowserPool(this.config.browser);
    this.cacheManager = new CacheManager(this.config.cache);
    this.platformManager = new PlatformManager({
      platforms: this.config.platforms,
      browserPool: this.browserPool
    });
    
    // 重新启动服务
    await this.start();
    
    this.logger.info('Configuration reloaded successfully');
  }
}