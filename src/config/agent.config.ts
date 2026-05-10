import { Injectable } from '@nestjs/common';
import Joi from 'joi';
import { BaseConfig } from './base.config.js';

@Injectable()
export class AgentConfig extends BaseConfig {
  public readonly githubToken: string = process.env.GITHUB_TOKEN!;
  public readonly anthropicApiKey?: string = process.env.ANTHROPIC_API_KEY;
  public readonly targetRepo: string = process.env.TARGET_REPO!;
  public readonly triggerLabel: string = process.env.TRIGGER_LABEL ?? 'ai-todo';
  public readonly completeLabel: string = process.env.COMPLETE_LABEL ?? 'ai-complete';
  public readonly failedLabel: string = process.env.FAILED_LABEL ?? 'ai-failed';
  public readonly pollIntervalMinutes: number = BaseConfig.getNumber(process.env.POLL_INTERVAL_MINUTES) ?? 5;
  public readonly testCommand: string = process.env.TEST_COMMAND ?? 'npm test';
  public readonly installCommand: string = process.env.INSTALL_COMMAND ?? 'npm ci';
  public readonly skipInstall: boolean = process.env.SKIP_INSTALL === 'true';
  public readonly testCwdSubdir: string = process.env.TEST_CWD_SUBDIR ?? 'backend';
  public readonly workDir: string = process.env.WORK_DIR ?? '/tmp/schultz';
  public readonly claudeTimeoutMs: number = BaseConfig.getNumber(process.env.CLAUDE_TIMEOUT_MS) ?? 600000;
  public readonly testTimeoutMs: number = BaseConfig.getNumber(process.env.TEST_TIMEOUT_MS) ?? 300000;
  public readonly allowedAuthors: string[] = (process.env.ALLOWED_AUTHORS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  public readonly botLogin: string = process.env.BOT_LOGIN ?? 'schultz-bot';

  get owner(): string {
    return this.targetRepo.split('/')[0];
  }

  get repo(): string {
    return this.targetRepo.split('/')[1];
  }

  public schema = Joi.object<AgentConfig>({
    githubToken: Joi.string().required(),
    anthropicApiKey: Joi.string().optional(),
    targetRepo: Joi.string()
      .pattern(/^.+\/.+$/)
      .required(),
    triggerLabel: Joi.string().required(),
    completeLabel: Joi.string().required(),
    failedLabel: Joi.string().required(),
    pollIntervalMinutes: Joi.number().integer().min(1).max(60).required(),
    testCommand: Joi.string().required(),
    installCommand: Joi.string().required(),
    skipInstall: Joi.boolean().required(),
    testCwdSubdir: Joi.string().optional(),
    workDir: Joi.string().required(),
    claudeTimeoutMs: Joi.number().required(),
    testTimeoutMs: Joi.number().required(),
    allowedAuthors: Joi.array().items(Joi.string()).optional(),
  });
}
