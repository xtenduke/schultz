import { Injectable, Logger } from '@nestjs/common';
import { AgentConfig } from '../config/agent.config.js';
import { GithubService } from '../github/github.service.js';
import { GitHubIssue } from '../github/github.types.js';
import { GitService } from '../git/git.service.js';
import { RunnerService } from '../runner/runner.service.js';

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly config: AgentConfig,
    private readonly github: GithubService,
    private readonly git: GitService,
    private readonly runner: RunnerService,
  ) {}

  async processIssue(issue: GitHubIssue): Promise<void> {
    this.logger.log(`Processing issue #${issue.number}: ${issue.title}`);

    const branchName = `ai/issue-${issue.number}-${this.git.slugify(issue.title)}`;

    if (await this.github.branchExists(branchName)) {
      this.logger.log(`Branch ${branchName} already exists, skipping #${issue.number}`);
      return;
    }

    let dir: string | undefined;
    try {
      dir = await this.git.cloneRepo();
      await this.git.createBranch(dir, branchName);

      const claudeResult = await this.runner.runClaude(dir, this.buildPrompt(issue));
      this.logger.log(`Claude finished (exit ${claudeResult.exitCode}) for #${issue.number}`);

      const { nothingToCommit } = await this.git.commitAll(
        dir,
        `AI: ${issue.title} (closes #${issue.number})`,
      );

      if (nothingToCommit) {
        this.logger.warn(`Claude made no changes for #${issue.number}`);
        await this.github.addComment(
          issue.number,
          `Schultz AI processed this issue but made no file changes.\n\nClaude output:\n\`\`\`\n${claudeResult.stdout.slice(0, 4000)}\n\`\`\``,
        );
        await this.swapLabels(issue.number, this.config.failedLabel);
        return;
      }

      await this.git.pushBranch(dir, branchName);

      if (!this.config.skipInstall) {
        const installResult = await this.runner.installDeps(dir, this.config.testCwdSubdir);
        if (installResult.exitCode !== 0) {
          const output = `${installResult.stdout}\n${installResult.stderr}`.trim().slice(0, 4000);
          await this.github.addComment(
            issue.number,
            `Schultz AI pushed branch \`${branchName}\` but dependency install failed.\n\n\`\`\`\n${output}\n\`\`\``,
          );
          await this.swapLabels(issue.number, this.config.failedLabel);
          return;
        }
      }

      const testResult = await this.runner.runTests(dir, this.config.testCwdSubdir);

      if (testResult.exitCode === 0) {
        const prUrl = await this.runner.createPr(dir, issue.number, branchName, issue.title);
        this.logger.log(`PR created for #${issue.number}: ${prUrl}`);
        await this.swapLabels(issue.number, this.config.completeLabel);
      } else {
        this.logger.warn(`Tests failed for #${issue.number}`);
        const output = `${testResult.stdout}\n${testResult.stderr}`.trim().slice(0, 8000);
        await this.github.addComment(
          issue.number,
          `Schultz AI pushed branch \`${branchName}\` but tests failed.\n\n**Test output:**\n\`\`\`\n${output}\n\`\`\``,
        );
        await this.swapLabels(issue.number, this.config.failedLabel);
      }
    } catch (err: any) {
      this.logger.error(`Unexpected error on #${issue.number}: ${err.message}`);
      try {
        await this.github.addComment(
          issue.number,
          `Schultz AI encountered an unexpected error: \`${err.message}\``,
        );
        await this.swapLabels(issue.number, this.config.failedLabel);
      } catch {}
    } finally {
      if (dir) await this.git.cleanup(dir).catch(() => {});
    }
  }

  private async swapLabels(issueNumber: number, addLabel: string): Promise<void> {
    await this.github.removeLabel(issueNumber, this.config.triggerLabel);
    await this.github.addLabels(issueNumber, [addLabel]);
  }

  private buildPrompt(issue: GitHubIssue): string {
    return `You are an AI coding assistant implementing a GitHub issue.

Issue #${issue.number}: ${issue.title}

${issue.body ?? '(no description provided)'}

Instructions:
- Make minimal, focused changes to implement this issue
- Follow the existing code style and patterns in this repository
- Do not modify test files unless the issue explicitly requires it
- Do not add new dependencies unless strictly necessary
- The main application code is in the backend/ directory`;
  }
}
