import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import { createLoggerInstance } from '../utils/logger';
import { PlatformManager } from '../platforms/platform-manager';
import { CacheManager } from '../core/cache-manager';

interface ZeroTokenServerConfig {
  port: number;
  host: string;
  platformManager: PlatformManager;
  cacheManager: CacheManager;
}

export class ZeroTokenServer {
  private config: ZeroTokenServerConfig;
  private app: express.Application;
  private server: any = null;
  private logger = createLoggerInstance('zero-token-server');

  constructor(config: ZeroTokenServerConfig) {
    this.config = config;
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware() {
    this.app.use(cors());
    this.app.use(bodyParser.json({ limit: '10mb' }));
    this.app.use(bodyParser.urlencoded({ extended: true }));
  }

  private setupRoutes() {
    // 健康检查
    this.app.get('/health', async (req, res) => {
      try {
        const platformStatus = await this.config.platformManager.getStatus();
        const cacheStatus = this.config.cacheManager.getStatus();

        res.json({
          status: 'healthy',
          timestamp: new Date().toISOString(),
          platforms: platformStatus,
          cache: cacheStatus
        });
      } catch (error: any) {
        this.logger.error('Health check failed', { error: error.message });
        res.status(500).json({
          status: 'unhealthy',
          error: error.message
        });
      }
    });

    // 获取模型列表
    this.app.get('/v1/models', async (req, res) => {
      try {
        const models = await this.config.platformManager.listModels();
        
        const modelList = Object.values(models).map((model: any) => ({
          id: model.id,
          object: 'model',
          created: Math.floor(Date.now() / 1000),
          owned_by: 'zero-token',
          name: model.name,
          platform: model.platform,
          context_window: model.contextWindow,
          max_tokens: model.maxTokens,
          capabilities: model.capabilities
        }));

        res.json({
          object: 'list',
          data: modelList
        });
      } catch (error: any) {
        this.logger.error('Failed to list models', { error: error.message });
        res.status(500).json({
          error: {
            message: error.message,
            type: 'service_error',
            code: 'model_list_error'
          }
        });
      }
    });

    // 聊天完成
    this.app.post('/v1/chat/completions', async (req, res) => {
      try {
        const { model, messages, temperature = 0.7, max_tokens = 1000, stream = false } = req.body;
        
        // 验证请求
        if (!model || !messages || !Array.isArray(messages)) {
          return res.status(400).json({
            error: {
              message: 'Invalid request: model and messages are required',
              type: 'invalid_request_error',
              code: 'missing_required_fields'
            }
          });
        }

        // 检查是否有用户消息
        const userMessage = messages.filter((msg: any) => msg.role === 'user').pop();
        if (!userMessage) {
          return res.status(400).json({
            error: {
              message: 'No user message found',
              type: 'invalid_request_error',
              code: 'no_user_message'
            }
          });
        }

        // 检查缓存
        const cachedResponse = this.config.cacheManager.getCachedChatCompletion(req.body);
        if (cachedResponse) {
          this.logger.debug('Cache hit for chat completion');
          return res.json(cachedResponse);
        }

        // 处理请求
        this.logger.info('Processing chat completion request', {
          model,
          messageCount: messages.length,
          stream
        });

        const response = await this.config.platformManager.chatCompletion(req.body);

        // 缓存响应
        this.config.cacheManager.cacheChatCompletion(req.body, response);

        // 返回响应
        res.json(response);
      } catch (error: any) {
        this.logger.error('Chat completion failed', { error: error.message });
        res.status(500).json({
          error: {
            message: error.message,
            type: 'service_error',
            code: 'chat_completion_error'
          }
        });
      }
    });

    // 根路径
    this.app.get('/', (req, res) => {
      res.json({
        message: 'Zero Token AI Service',
        version: '1.0.0',
        endpoints: {
          health: '/health',
          models: '/v1/models',
          chat: '/v1/chat/completions'
        }
      });
    });
  }

  async start() {
    return new Promise<void>((resolve, reject) => {
      try {
        this.server = this.app.listen(this.config.port, this.config.host, () => {
          this.logger.info('Zero Token Server started', {
            host: this.config.host,
            port: this.config.port
          });
          resolve();
        });

        this.server.on('error', (error: any) => {
          this.logger.error('Server error', { error: error.message });
          reject(error);
        });
      } catch (error: any) {
        this.logger.error('Failed to start server', { error: error.message });
        reject(error);
      }
    });
  }

  async stop() {
    return new Promise<void>((resolve, reject) => {
      if (!this.server) {
        resolve();
        return;
      }

      try {
        this.server.close((error: any) => {
          if (error) {
            this.logger.error('Error stopping server', { error: error.message });
            reject(error);
          } else {
            this.logger.info('Server stopped');
            resolve();
          }
        });
      } catch (error: any) {
        this.logger.error('Failed to stop server', { error: error.message });
        reject(error);
      }
    });
  }

  async getStatus() {
    return {
      healthy: true,
      port: this.config.port,
      host: this.config.host
    };
  }
}