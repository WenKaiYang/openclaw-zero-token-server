import { Page } from 'playwright';
import { createLoggerInstance } from '../utils/logger';

export interface PlatformAdapterConfig {
  enabled: boolean;
  credentials?: {
    username?: string;
    password?: string;
  };
  [key: string]: any;
}

export interface Session {
  cookies?: any[];
  localStorage?: string;
  timestamp: number;
  cdpAttached?: boolean;
}

export interface ModelInfo {
  name: string;
  contextWindow: number;
  maxTokens: number;
  capabilities: {
    chat: boolean;
    reasoning?: boolean;
    code?: boolean;
    [key: string]: any;
  };
}

export interface OpenAIResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export abstract class PlatformAdapter {
  protected name: string;
  protected config: PlatformAdapterConfig;
  protected session: Session | null = null;
  protected lastActivity: number = Date.now();
  protected logger = createLoggerInstance('platform-adapter');

  constructor(name: string, config: PlatformAdapterConfig) {
    this.name = name;
    this.config = config;
  }

  abstract login(credentials?: any): Promise<Session>;
  abstract chatCompletion(request: any, model: string): Promise<OpenAIResponse>;
  abstract listModels(): Promise<Record<string, ModelInfo>>;
  abstract isSessionValid(session: Session): Promise<boolean>;
  abstract refreshSession(session: Session): Promise<Session>;

  async getStatus(): Promise<{
    healthy: boolean;
    sessionValid?: boolean;
    error?: string;
  }> {
    try {
      if (this.session) {
        const isValid = await this.isSessionValid(this.session);
        return {
          healthy: isValid,
          sessionValid: isValid
        };
      }
      return {
        healthy: false,
        sessionValid: false
      };
    } catch (error: any) {
      return {
        healthy: false,
        error: error.message
      };
    }
  }

  protected updateActivity() {
    this.lastActivity = Date.now();
  }

  protected formatOpenAIResponse(
    content: string,
    options: {
      model: string;
      promptTokens: number;
      completionTokens: number;
    }
  ): OpenAIResponse {
    return {
      id: `chatcmpl-${Math.random().toString(36).substring(2, 15)}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: options.model,
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content
        },
        finish_reason: 'stop'
      }],
      usage: {
        prompt_tokens: options.promptTokens,
        completion_tokens: options.completionTokens,
        total_tokens: options.promptTokens + options.completionTokens
      }
    };
  }

  async cleanup() {
    // 子类可以实现清理逻辑
  }
}