import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import { AgentConfig } from '../config/agent.config.js';
import { GitHubComment, GitHubIssue, GitHubPr } from './github.types.js';

@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);

  constructor(private readonly config: AgentConfig) {}

  private gh(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn('gh', args, {
        stdio: 'pipe',
        env: { ...process.env, GH_TOKEN: this.config.githubToken },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`gh ${args[0]} failed (exit ${code}): ${stderr || stdout}`));
      });
      child.on('error', reject);
    });
  }

  async getIssuesWithLabel(label: string): Promise<GitHubIssue[]> {
    const output = await this.gh([
      'issue', 'list',
      '--repo', this.config.targetRepo,
      '--label', label,
      '--state', 'open',
      '--json', 'number,title,body,author,labels',
    ]);
    const issues: any[] = JSON.parse(output);
    return issues.map((i) => ({
      number: i.number,
      title: i.title,
      body: i.body || null,
      authorLogin: i.author?.login ?? '',
      labels: i.labels.map((l: any) => l.name as string),
    }));
  }

  async addLabels(issueNumber: number, labels: string[]): Promise<void> {
    await this.gh([
      'issue', 'edit', String(issueNumber),
      '--repo', this.config.targetRepo,
      '--add-label', labels.join(','),
    ]);
  }

  async removeLabel(issueNumber: number, label: string): Promise<void> {
    try {
      await this.gh([
        'issue', 'edit', String(issueNumber),
        '--repo', this.config.targetRepo,
        '--remove-label', label,
      ]);
    } catch (err: any) {
      this.logger.debug(`removeLabel ${label} on #${issueNumber}: ${err.message}`);
    }
  }

  async addComment(issueNumber: number, body: string): Promise<void> {
    await this.gh([
      'issue', 'comment', String(issueNumber),
      '--repo', this.config.targetRepo,
      '--body', body,
    ]);
  }

  async getSchultzPrs(): Promise<GitHubPr[]> {
    const output = await this.gh([
      'pr', 'list',
      '--repo', this.config.targetRepo,
      '--state', 'open',
      '--json', 'number,title,headRefName',
    ]);
    const prs: any[] = JSON.parse(output);
    return prs
      .filter((p) => p.headRefName?.startsWith('ai/issue-'))
      .map((p) => ({ number: p.number, title: p.title, headBranch: p.headRefName }));
  }

  async getPrComments(prNumber: number): Promise<GitHubComment[]> {
    const output = await this.gh([
      'api', `repos/${this.config.targetRepo}/issues/${prNumber}/comments`,
    ]);
    const comments: any[] = JSON.parse(output);
    return comments.map((c) => ({
      id: c.id,
      body: c.body,
      authorLogin: c.user.login,
    }));
  }

  async getBotLogin(): Promise<string> {
    const output = await this.gh(['api', 'user', '--jq', '.login']);
    return output.trim();
  }

  async getIssue(issueNumber: number): Promise<GitHubIssue> {
    const output = await this.gh([
      'issue', 'view', String(issueNumber),
      '--repo', this.config.targetRepo,
      '--json', 'number,title,body,author,labels',
    ]);
    const i = JSON.parse(output);
    return {
      number: i.number,
      title: i.title,
      body: i.body || null,
      authorLogin: i.author?.login ?? '',
      labels: i.labels.map((l: any) => l.name as string),
    };
  }

  async getCommentReactions(commentId: number): Promise<string[]> {
    const output = await this.gh([
      'api', `repos/${this.config.targetRepo}/issues/comments/${commentId}/reactions`,
      '--jq', '.[].content',
    ]).catch(() => '');
    return output.trim().split('\n').filter(Boolean);
  }

  async addCommentReaction(commentId: number, reaction: string): Promise<void> {
    await this.gh([
      'api', `repos/${this.config.targetRepo}/issues/comments/${commentId}/reactions`,
      '--method', 'POST',
      '-f', `content=${reaction}`,
    ]);
  }

  async getPrFailureLogs(prNumber: number, headBranch: string): Promise<string> {
    const runsRaw = await this.gh([
      'run', 'list',
      '--repo', this.config.targetRepo,
      '--branch', headBranch,
      '--status', 'failure',
      '--limit', '1',
      '--json', 'databaseId,name',
    ]).catch(() => '[]');

    const runs: any[] = JSON.parse(runsRaw);
    this.logger.debug(`PR #${prNumber} failed runs: ${JSON.stringify(runs)}`);

    if (runs.length === 0) return '';

    const logs = await this.gh([
      'run', 'view', String(runs[0].databaseId),
      '--repo', this.config.targetRepo,
      '--log-failed',
    ]).catch(() => '');

    return logs.slice(0, 6000);
  }

  async waitForCi(
    headBranch: string,
    timeoutMs = 20 * 60 * 1000,
  ): Promise<{ status: 'success' | 'failure' | 'timeout'; logs: string }> {
    const deadline = Date.now() + timeoutMs;
    const poll = 30_000;

    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, poll));

      const raw = await this.gh([
        'run', 'list',
        '--repo', this.config.targetRepo,
        '--branch', headBranch,
        '--limit', '5',
        '--json', 'databaseId,status,conclusion',
      ]).catch(() => '[]');

      const runs: any[] = JSON.parse(raw);
      if (runs.length === 0) continue;

      const inProgress = runs.some((r) => r.status === 'in_progress' || r.status === 'queued');
      if (inProgress) continue;

      const latest = runs[0];
      if (latest.conclusion === 'success') return { status: 'success', logs: '' };

      const logs = await this.gh([
        'run', 'view', String(latest.databaseId),
        '--repo', this.config.targetRepo,
        '--log-failed',
      ]).catch(() => '');

      return { status: 'failure', logs: logs.slice(0, 6000) };
    }

    return { status: 'timeout', logs: '' };
  }

  async branchExists(branchName: string): Promise<boolean> {
    try {
      await this.gh([
        'api', `repos/${this.config.targetRepo}/git/refs/heads/${encodeURIComponent(branchName)}`,
      ]);
      return true;
    } catch {
      return false;
    }
  }
}
