import { chromium, Browser, Page, BrowserContext } from 'playwright';
import { createLoggerInstance } from '../utils/logger';

interface BrowserInstance {
  browser: Browser;
  contexts: BrowserContext[];
  lastUsed: number;
}

interface BrowserPoolConfig {
  maxInstances: number;
  headless: boolean;
  timeout: number;
}

export class BrowserPool {
  private config: BrowserPoolConfig;
  private pool: Map<string, BrowserInstance> = new Map();
  private logger = createLoggerInstance('browser-pool');
  private nextInstanceId = 1;

  constructor(config: Partial<BrowserPoolConfig> = {}) {
    this.config = {
      maxInstances: config.maxInstances || 3,
      headless: config.headless !== false,
      timeout: config.timeout || 30000
    };
  }

  async init() {
    this.logger.info('Initializing browser pool', { maxInstances: this.config.maxInstances });
    // 预创建一个浏览器实例
    await this.createBrowserInstance();
  }

  private async createBrowserInstance(): Promise<string> {
    const instanceId = `browser-${this.nextInstanceId++}`;
    
    try {
      this.logger.info('Creating browser instance', { instanceId });
      
      const browser = await chromium.launch({
        headless: this.config.headless,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--remote-debugging-port=9223'
        ]
      });

      const context = await browser.newContext();
      
      this.pool.set(instanceId, {
        browser,
        contexts: [context],
        lastUsed: Date.now()
      });

      this.logger.info('Browser instance created', { instanceId });
      return instanceId;
    } catch (error: any) {
      this.logger.error('Failed to create browser instance', { error: error.message });
      throw error;
    }
  }

  async acquire(): Promise<string> {
    // 尝试获取现有实例
    for (const [instanceId, instance] of this.pool.entries()) {
      if (instance.contexts.length < 5) { // 每个浏览器最多5个上下文
        instance.lastUsed = Date.now();
        return instanceId;
      }
    }

    // 如果没有可用实例且未达到最大限制，创建新实例
    if (this.pool.size < this.config.maxInstances) {
      return await this.createBrowserInstance();
    }

    // 如果达到最大限制，获取最旧的实例
    let oldestInstanceId = null;
    let oldestTime = Infinity;

    for (const [instanceId, instance] of this.pool.entries()) {
      if (instance.lastUsed < oldestTime) {
        oldestTime = instance.lastUsed;
        oldestInstanceId = instanceId;
      }
    }

    if (oldestInstanceId) {
      const instance = this.pool.get(oldestInstanceId);
      if (instance) {
        instance.lastUsed = Date.now();
        // 如果上下文已满，创建新上下文
        if (instance.contexts.length >= 5) {
          const newContext = await instance.browser.newContext();
          instance.contexts.push(newContext);
        }
        return oldestInstanceId;
      }
    }

    throw new Error('No browser instances available');
  }

  async getPage(instanceId: string): Promise<Page> {
    const instance = this.pool.get(instanceId);
    if (!instance) {
      throw new Error(`Browser instance ${instanceId} not found`);
    }

    // 使用最后一个上下文创建新页面
    const context = instance.contexts[instance.contexts.length - 1];
    const page = await context.newPage();
    
    return page;
  }

  async release(instanceId: string) {
    // 这里可以添加清理逻辑，比如关闭不需要的页面
    const instance = this.pool.get(instanceId);
    if (instance) {
      instance.lastUsed = Date.now();
    }
  }

  async cleanup() {
    this.logger.info('Cleaning up browser pool');
    
    for (const [instanceId, instance] of this.pool.entries()) {
      try {
        for (const context of instance.contexts) {
          await context.close();
        }
        await instance.browser.close();
        this.logger.info('Browser instance cleaned up', { instanceId });
      } catch (error: any) {
        this.logger.error('Error cleaning up browser instance', { 
          instanceId, 
          error: error.message 
        });
      }
    }

    this.pool.clear();
  }

  getStatus() {
    return {
      healthy: this.pool.size > 0,
      instances: this.pool.size,
      maxInstances: this.config.maxInstances
    };
  }
}