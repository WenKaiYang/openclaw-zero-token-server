import NodeCache from 'node-cache';
import { createLoggerInstance } from '../utils/logger';

interface CacheConfig {
  enabled: boolean;
  ttl: number; // 缓存过期时间（秒）
  maxSize: number; // 最大缓存项数
}

export class CacheManager {
  private cache: NodeCache;
  private config: CacheConfig;
  private logger = createLoggerInstance('cache-manager');

  constructor(config: Partial<CacheConfig> = {}) {
    this.config = {
      enabled: config.enabled !== false,
      ttl: config.ttl || 3600,
      maxSize: config.maxSize || 100
    };

    this.cache = new NodeCache({
      stdTTL: this.config.ttl,
      checkperiod: 60,
      maxKeys: this.config.maxSize
    });
  }

  async init() {
    this.logger.info('Initializing cache manager', {
      enabled: this.config.enabled,
      ttl: this.config.ttl,
      maxSize: this.config.maxSize
    });
  }

  /**
   * 生成缓存键
   */
  private generateKey(prefix: string, data: any): string {
    const stringData = typeof data === 'string' ? data : JSON.stringify(data);
    return `${prefix}:${Buffer.from(stringData).toString('base64')}`;
  }

  /**
   * 获取缓存
   */
  get<T>(key: string): T | undefined {
    if (!this.config.enabled) {
      return undefined;
    }

    const value = this.cache.get<T>(key);
    if (value) {
      this.logger.debug('Cache hit', { key });
    } else {
      this.logger.debug('Cache miss', { key });
    }
    return value;
  }

  /**
   * 设置缓存
   */
  set<T>(key: string, value: T, ttl?: number): boolean {
    if (!this.config.enabled) {
      return false;
    }

    const success = this.cache.set(key, value, ttl || this.config.ttl);
    if (success) {
      this.logger.debug('Cache set', { key });
    }
    return success;
  }

  /**
   * 删除缓存
   */
  del(key: string): number {
    if (!this.config.enabled) {
      return 0;
    }

    const count = this.cache.del(key);
    if (count > 0) {
      this.logger.debug('Cache deleted', { key });
    }
    return count;
  }

  /**
   * 清除所有缓存
   */
  flush(): void {
    if (!this.config.enabled) {
      return;
    }

    this.cache.flushAll();
    this.logger.info('Cache flushed');
  }

  /**
   * 获取缓存状态
   */
  getStatus() {
    const stats = this.cache.getStats();
    return {
      enabled: this.config.enabled,
      keys: stats.keys,
      hits: stats.hits,
      misses: stats.misses,
      ratio: stats.keys > 0 ? (stats.hits / (stats.hits + stats.misses) * 100).toFixed(2) : '0.00'
    };
  }

  /**
   * 清理资源
   */
  async cleanup() {
    this.flush();
    this.logger.info('Cache manager cleaned up');
  }

  /**
   * 缓存聊天完成请求
   */
  cacheChatCompletion(request: any, response: any): boolean {
    if (!this.config.enabled) {
      return false;
    }

    const key = this.generateKey('chat-completion', {
      model: request.model,
      messages: request.messages,
      temperature: request.temperature,
      max_tokens: request.max_tokens
    });

    return this.set(key, response);
  }

  /**
   * 获取缓存的聊天完成响应
   */
  getCachedChatCompletion(request: any): any {
    if (!this.config.enabled) {
      return undefined;
    }

    const key = this.generateKey('chat-completion', {
      model: request.model,
      messages: request.messages,
      temperature: request.temperature,
      max_tokens: request.max_tokens
    });

    return this.get(key);
  }
}