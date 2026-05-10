import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AgentConfig } from '../config/agent.config.js';
import { GithubService } from '../github/github.service.js';
import { AgentService } from './agent.service.js';

@Injectable()
export class AgentPoller implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentPoller.name);
  private readonly inProgress = new Set<number>();

  constructor(
    private readonly config: AgentConfig,
    private readonly agentService: AgentService,
    private readonly github: GithubService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  onModuleInit() {
    const expression = `*/${this.config.pollIntervalMinutes} * * * *`;
    const job = new CronJob(expression, () => {
      this.poll().catch((err) => this.logger.error('Poll error', err.message));
    });
    this.schedulerRegistry.addCronJob('issue-poller', job);
    job.start();
    this.logger.log(`Issue poller started — every ${this.config.pollIntervalMinutes} min, watching ${this.config.targetRepo}`);
  }

  onModuleDestroy() {
    try {
      this.schedulerRegistry.deleteCronJob('issue-poller');
    } catch {}
  }

  async poll(): Promise<void> {
    this.logger.debug('Polling for issues...');
    let issues = await this.github.getIssuesWithLabel(this.config.triggerLabel);

    issues = issues.filter((i) => !this.inProgress.has(i.number));

    if (this.config.allowedAuthors.length > 0) {
      const before = issues.length;
      issues = issues.filter((i) => this.config.allowedAuthors.includes(i.authorLogin));
      if (issues.length < before) {
        this.logger.log(`Skipped ${before - issues.length} issue(s) from non-allowed authors`);
      }
    }

    if (issues.length === 0) return;
    this.logger.log(`Found ${issues.length} new issue(s) to process`);

    for (const issue of issues) {
      this.inProgress.add(issue.number);
      this.agentService
        .processIssue(issue)
        .catch((err) => this.logger.error(`Failed on #${issue.number}`, err.message))
        .finally(() => this.inProgress.delete(issue.number));
    }
  }
}
