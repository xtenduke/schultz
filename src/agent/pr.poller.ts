import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AgentConfig } from '../config/agent.config.js';
import { GithubService } from '../github/github.service.js';
import { GitHubComment } from '../github/github.types.js';
import { AgentService } from './agent.service.js';

@Injectable()
export class PrPoller implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrPoller.name);
  private readonly seenComments = new Map<number, number>(); // prNumber -> last seen comment id
  private readonly inProgress = new Set<string>(); // `${prNumber}:${commentId}`
  private botLogin: string = '';

  constructor(
    private readonly config: AgentConfig,
    private readonly agentService: AgentService,
    private readonly github: GithubService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  async onModuleInit() {
    this.botLogin = await this.github.getBotLogin().catch(() => '');
    this.logger.log(`PR poller bot identity: ${this.botLogin || '(unknown)'}`);

    const expression = `*/${this.config.pollIntervalMinutes} * * * *`;
    const job = new CronJob(expression, () => {
      this.poll().catch((err) => this.logger.error('PR poll error', err.message));
    });
    this.schedulerRegistry.addCronJob('pr-poller', job);
    job.start();
    this.logger.log(`PR poller started — every ${this.config.pollIntervalMinutes} min`);
  }

  onModuleDestroy() {
    try {
      this.schedulerRegistry.deleteCronJob('pr-poller');
    } catch {}
  }

  async poll(): Promise<void> {
    this.logger.debug('Polling Schultz PRs for comments...');
    const prs = await this.github.getSchultzPrs();

    for (const pr of prs) {
      const comments = await this.github.getPrComments(pr.number).catch(() => []);
      const lastSeen = this.seenComments.get(pr.number);

      if (lastSeen === undefined) {
        const maxId = comments.length ? Math.max(...comments.map((c) => c.id)) : 0;
        this.seenComments.set(pr.number, maxId);
        continue;
      }

      const newComments = comments.filter((c) => this.isActionable(c, lastSeen));
      if (newComments.length === 0) continue;

      this.seenComments.set(pr.number, Math.max(...newComments.map((c) => c.id)));

      const latest = newComments[newComments.length - 1];
      const key = `${pr.number}:${latest.id}`;
      if (this.inProgress.has(key)) continue;

      this.logger.log(`New comment on PR #${pr.number} from ${latest.authorLogin}, revising...`);
      this.inProgress.add(key);
      this.agentService
        .revisePr(pr, latest)
        .catch((err) => this.logger.error(`Failed to revise PR #${pr.number}`, err.message))
        .finally(() => this.inProgress.delete(key));
    }
  }

  private isActionable(comment: GitHubComment, lastSeen: number): boolean {
    if (comment.id <= lastSeen) return false;
    if (comment.body.startsWith('<!-- schultz -->')) return false;
    if (!comment.body.includes(`@${this.config.botLogin}`)) return false;
    if (this.config.allowedAuthors.length > 0 && !this.config.allowedAuthors.includes(comment.authorLogin)) return false;
    return true;
  }
}
