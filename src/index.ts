import { ZeroTokenService } from './core/zero-token-service';
import { createLoggerInstance } from './utils/logger';

const logger = createLoggerInstance('main');

async function main() {
  try {
    logger.info('Starting Zero Token AI Service...');

    // 创建服务实例
    const service = new ZeroTokenService({
      server: {
        port: process.env.PORT ? parseInt(process.env.PORT) : 3001,
        host: process.env.HOST || '0.0.0.0'
      },
      browser: {
        headless: process.env.HEADLESS !== 'false',
        timeout: 30000,
        maxInstances: 3
      },
      cache: {
        enabled: true,
        ttl: 3600,
        maxSize: 100
      },
      platforms: {
        deepseek: {
          enabled: true
        }
      }
    });

    // 启动服务
    await service.start();

    // 注册信号处理
    process.on('SIGINT', async () => {
      logger.info('Received SIGINT, shutting down...');
      await service.stop();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      logger.info('Received SIGTERM, shutting down...');
      await service.stop();
      process.exit(0);
    });

    logger.info('Zero Token AI Service is running');
    logger.info(`Service available at http://localhost:${process.env.PORT || 3001}`);
    logger.info('Endpoints:');
    logger.info('  - Health check: /health');
    logger.info('  - Models list: /v1/models');
    logger.info('  - Chat completions: /v1/chat/completions');

  } catch (error: any) {
    logger.error('Failed to start service', { error: error.message });
    process.exit(1);
  }
}

// 启动服务
main();