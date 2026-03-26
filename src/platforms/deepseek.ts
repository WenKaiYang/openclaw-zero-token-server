import { PlatformAdapter, PlatformAdapterConfig, Session, OpenAIResponse } from './base';
import { Page } from 'playwright';

// 导入浏览器池类型
import { BrowserPool } from '../browser/browser-pool';

interface DeepSeekAdapterConfig extends PlatformAdapterConfig {
  browserPool: BrowserPool;
}

export class DeepSeekAdapter extends PlatformAdapter {
  private browserPool: BrowserPool;
  private baseUrl = 'https://chat.deepseek.com';
  private chatUrl = 'https://chat.deepseek.com';

  // 选择器配置
  private selectors = {
    // 聊天输入框
    chatInput: 'textarea[placeholder*="给 DeepSeek"], textarea[placeholder*="DeepSeek"], textarea[placeholder*="Type a message"]',
    // 发送按钮
    sendButton: 'div[role="button"]:has-text("发送"), button:has-text("发送"), div[aria-label*="send"], button[aria-label*="send"]',
    // 消息容器
    messageContainer: 'div[class*="message"], div[class*="chat-message"], div[data-testid*="message"]',
    // 最新回复
    latestReply: 'div[class*="assistant"]:last-child, div[data-role="assistant"]:last-child, div[class*="message"]:last-child',
    // 停止生成按钮
    stopButton: 'button:has-text("停止"), button[aria-label*="stop"], div[role="button"]:has-text("停止")',
  };

  constructor(config: DeepSeekAdapterConfig) {
    super('deepseek', {
      ...config,
      enabled: true
    });
    this.browserPool = config.browserPool;
  }

  /**
   * Login to DeepSeek - 现在主要是验证已有的浏览器会话
   */
  async login(credentials = {}): Promise<Session> {
    this.logger.info('Verifying DeepSeek session via browser');

    const acquired = await this.browserPool.acquire();
    let page: Page | null = null;

    try {
      page = await this.browserPool.getPage(acquired);

      // 导航到 DeepSeek
      this.logger.debug('Navigating to DeepSeek...');
      await page.goto(this.chatUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      // 等待一下让页面稳定
      await page.waitForTimeout(2000);

      // 检查是否已登录
      const isLoggedIn = await this.checkLoggedIn(page);
      if (!isLoggedIn) {
        throw new Error(
          'DeepSeek not logged in. Please login in the browser first.'
        );
      }

      this.logger.info('DeepSeek session verified');

      // 提取会话信息（主要是为了记录）
      const session = await this.extractSession(page);
      this.session = session;

      return session;
    } catch (error: any) {
      this.logger.error('DeepSeek login verification failed', {
        error: error.message,
      });
      throw error;
    } finally {
      // 释放浏览器实例
      if (acquired) {
        await this.browserPool.release(acquired);
      }
    }
  }

  /**
   * Check if already logged in
   */
  private async checkLoggedIn(page: Page): Promise<boolean> {
    try {
      const url = page.url();
      this.logger.debug(`Current URL: ${url}`);

      // 如果在登录页面，说明未登录
      if (url.includes('/sign_in') || url.includes('/login')) {
        this.logger.warn('On sign-in page, not logged in');
        return false;
      }

      // 检查是否有聊天输入框（表明已在聊天界面）
      const hasChatInput = await page
        .locator(this.selectors.chatInput)
        .first()
        .isVisible()
        .catch(() => false);

      if (hasChatInput) {
        this.logger.debug('Chat input found, logged in');
        return true;
      }

      // 备用检查：是否有任何消息容器
      const hasMessages = await page
        .locator(this.selectors.messageContainer)
        .first()
        .isVisible()
        .catch(() => false);

      if (hasMessages) {
        this.logger.debug('Messages found, logged in');
        return true;
      }

      // 最后手段：检查页面标题
      const title = await page.title();
      this.logger.debug(`Page title: ${title}`);

      // 如果不是登录页面标题，可能已登录
      return !title.includes('登录') && !title.includes('Sign in');
    } catch (error: any) {
      this.logger.error('Error checking login status', { error: error.message });
      return false;
    }
  }

  /**
   * Extract session data from page
   */
  private async extractSession(page: Page): Promise<Session> {
    const context = page.context();
    const cookies = await context.cookies();

    let localStorage = '{}';
    try {
      localStorage = await page.evaluate(() => JSON.stringify(localStorage));
    } catch (e) {
      this.logger.debug('Could not extract localStorage');
    }

    return {
      cookies,
      localStorage,
      timestamp: Date.now(),
      cdpAttached: true, // 标记这是 CDP 连接的会话
    };
  }

  /**
   * Perform chat completion using browser automation
   */
  async chatCompletion(request: any, model = 'web'): Promise<OpenAIResponse> {
    this.updateActivity();

    // 如果没有会话，先验证/获取会话
    if (!this.session) {
      this.logger.info('No session, verifying browser connection first');
      await this.login();
    }

    const messages = request.messages || [];
    const lastMessage = messages[messages.length - 1]?.content || '';

    this.logger.info('Processing DeepSeek chat completion via browser', {
      model,
      messageLength: lastMessage.length,
    });

    // 使用浏览器池执行自动化
    const acquired = await this.browserPool.acquire();
    let page: Page | null = null;

    try {
      page = await this.browserPool.getPage(acquired);

      // 确保在 DeepSeek 页面
      const currentUrl = page.url();
      if (!currentUrl.includes('deepseek.com')) {
        this.logger.debug('Navigating to DeepSeek...');
        await page.goto(this.chatUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await page.waitForTimeout(2000);
      }

      // 发送消息并获取回复
      const reply = await this.sendMessageAndGetReply(page, lastMessage);

      // 返回格式化的 OpenAI 响应
      return this.formatOpenAIResponse(reply, {
        model: model === 'web' ? 'deepseek-chat' : 'deepseek-reasoner',
        promptTokens: lastMessage.length,
        completionTokens: reply.length,
      });
    } catch (error: any) {
      this.logger.error('DeepSeek chat completion failed', {
        error: error.message,
      });
      throw error;
    } finally {
      // 释放浏览器实例
      if (acquired) {
        await this.browserPool.release(acquired);
      }
    }
  }

  /**
   * Send message and get reply from DeepSeek
   */
  private async sendMessageAndGetReply(page: Page, message: string): Promise<string> {
    // 1. 找到并清空输入框
    this.logger.debug('Finding chat input...');
    const inputLocator = page.locator(this.selectors.chatInput).first();

    // 等待输入框可见
    await inputLocator.waitFor({ state: 'visible', timeout: 15000 });

    // 清空并输入消息
    await inputLocator.click();
    await inputLocator.fill('');
    await page.waitForTimeout(300);
    await inputLocator.fill(message);
    await page.waitForTimeout(500);

    // 2. 点击发送按钮或按 Enter
    this.logger.debug('Sending message...');

    let sendClicked = false;
    const sendButtonLocator = page.locator(this.selectors.sendButton).first();

    if (await sendButtonLocator.isVisible().catch(() => false)) {
      await sendButtonLocator.click();
      sendClicked = true;
    } else {
      // 备用：按 Enter
      await inputLocator.press('Enter');
    }

    await page.waitForTimeout(1000);

    // 3. 等待回复生成完成
    this.logger.debug('Waiting for reply...');
    const reply = await this.waitForReply(page);

    return reply;
  }

  /**
   * Wait for and extract the reply
   */
  private async waitForReply(page: Page): Promise<string> {
    const maxWaitTime = 120000; // 最多等待 2 分钟
    const startTime = Date.now();

    // 首先记录当前的消息数量，以便知道什么时候有新消息
    let initialMessageCount = 0;
    try {
      initialMessageCount = await page
        .locator(this.selectors.messageContainer)
        .count();
    } catch (e) {
      // 忽略
    }

    this.logger.debug(`Initial message count: ${initialMessageCount}`);

    // 等待停止按钮出现然后消失（表明生成完成）
    let stopButtonSeen = false;

    while (Date.now() - startTime < maxWaitTime) {
      try {
        // 检查是否有停止按钮（表明正在生成）
        const hasStopButton = await page
          .locator(this.selectors.stopButton)
          .first()
          .isVisible()
          .catch(() => false);

        if (hasStopButton) {
          stopButtonSeen = true;
          this.logger.debug('Generating in progress...');
          await page.waitForTimeout(1000);
          continue;
        }

        // 如果之前看到过停止按钮但现在没有了，说明生成完成
        if (stopButtonSeen) {
          this.logger.debug('Generation complete (stop button gone)');
          break;
        }

        // 检查是否有新消息（比初始数量多）
        try {
          const currentCount = await page
            .locator(this.selectors.messageContainer)
            .count();
          if (currentCount > initialMessageCount && initialMessageCount > 0) {
            this.logger.debug(`New message detected (${currentCount} > ${initialMessageCount})`);
            // 再等一下确保内容完整
            await page.waitForTimeout(2000);
            break;
          }
        } catch (e) {
          // 忽略
        }

        await page.waitForTimeout(500);
      } catch (error: any) {
        this.logger.debug('Waiting for reply...', { error: error.message });
        await page.waitForTimeout(500);
      }
    }

    // 提取最新的回复
    this.logger.debug('Extracting reply...');
    return await this.extractLatestReply(page);
  }

  /**
   * Extract the latest reply text
   */
  private async extractLatestReply(page: Page): Promise<string> {
    // 尝试多个选择器
    const selectorsToTry = [
      this.selectors.latestReply,
      'div[class*="assistant"]',
      'div[data-role="assistant"]',
      'div[class*="message"]:last-child',
      'div[class*="chat-message"]:last-child',
    ];

    for (const selector of selectorsToTry) {
      try {
        const element = page.locator(selector).last();
        const isVisible = await element.isVisible().catch(() => false);

        if (isVisible) {
          // 尝试获取文本
          const text = await element.textContent().catch(() => '');
          if (text && text.trim().length > 10) {
            // 清理文本
            return text.trim().replace(/\s+/g, ' ');
          }

          // 尝试获取 innerHTML
          const html = await element.innerHTML().catch(() => '');
          if (html) {
            // 简单的 HTML 清理
            const cleaned = html
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            if (cleaned.length > 10) {
              return cleaned;
            }
          }
        }
      } catch (e) {
        // 继续尝试下一个选择器
      }
    }

    // 最后手段：获取整个页面的文本，截取最后一部分
    try {
      const fullText = await page.locator('body').textContent();
      if (fullText) {
        const lines = fullText.split('\n').filter((l) => l.trim().length > 0);
        const lastLines = lines.slice(-20).join('\n');
        if (lastLines.length > 50) {
          return lastLines;
        }
      }
    } catch (e) {
      // 忽略
    }

    throw new Error('Could not extract reply from page');
  }

  /**
   * Check if session is valid - 对于 CDP 模式，总是认为有效
   */
  async isSessionValid(session: Session): Promise<boolean> {
    // 如果是 CDP 连接的会话，直接返回 true
    if (session?.cdpAttached) {
      return true;
    }

    if (!session || !session.timestamp) {
      return false;
    }

    // 普通会话 24 小时过期
    const sessionAge = Date.now() - session.timestamp;
    const maxAge = 24 * 60 * 60 * 1000;

    return sessionAge <= maxAge;
  }

  /**
   * Refresh session - 对于 CDP 模式，不需要刷新
   */
  async refreshSession(session: Session): Promise<Session> {
    if (session?.cdpAttached) {
      this.logger.info('CDP session does not need refresh');
      return session;
    }

    this.logger.info('Refreshing DeepSeek session');
    return await this.login(this.config.credentials);
  }

  /**
   * List available models
   */
  async listModels() {
    return {
      'deepseek-chat': {
        name: 'DeepSeek Chat',
        contextWindow: 131072,
        maxTokens: 8192,
        capabilities: {
          chat: true,
          reasoning: false,
          code: true,
        },
      },
      'deepseek-reasoner': {
        name: 'DeepSeek Reasoner',
        contextWindow: 131072,
        maxTokens: 65536,
        capabilities: {
          chat: true,
          reasoning: true,
          code: true,
        },
      },
      // 保留别名
      web: {
        name: 'DeepSeek Web (Legacy)',
        contextWindow: 131072,
        maxTokens: 8192,
        capabilities: {
          chat: true,
          reasoning: false,
          code: true,
        },
      },
      reasoner: {
        name: 'DeepSeek Reasoner (Legacy)',
        contextWindow: 131072,
        maxTokens: 65536,
        capabilities: {
          chat: true,
          reasoning: true,
          code: true,
        },
      },
    };
  }
}