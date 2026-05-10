import { Injectable, Logger } from '@nestjs/common';
import { AgentConfig } from '../config/agent.config.js';
import { GithubService } from '../github/github.service.js';
import { GitHubComment, GitHubIssue, GitHubPr } from '../github/github.types.js';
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

      if (claudeResult.exitCode !== 0) {
        const output = `${claudeResult.stdout}\n${claudeResult.stderr}`.trim().slice(0, 4000);
        this.logger.error(`Claude failed for #${issue.number}:\n${output}`);
        await this.github.addComment(
          issue.number,
          `<!-- schultz -->\nSchultz AI failed to run Claude.\n\n\`\`\`\n${output}\n\`\`\``,
        );
        await this.swapLabels(issue.number, this.config.failedLabel);
        return;
      }

      const { nothingToCommit } = await this.git.commitAll(
        dir,
        `AI: ${issue.title} (closes #${issue.number})`,
      );

      if (nothingToCommit) {
        this.logger.warn(`Claude made no changes for #${issue.number}`);
        await this.github.addComment(
          issue.number,
          `<!-- schultz -->\nSchultz AI processed this issue but made no file changes.\n\nClaude output:\n\`\`\`\n${claudeResult.stdout.slice(0, 4000)}\n\`\`\``,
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
            `<!-- schultz -->\nSchultz AI pushed branch \`${branchName}\` but dependency install failed.\n\n\`\`\`\n${output}\n\`\`\``,
          );
          await this.swapLabels(issue.number, this.config.failedLabel);
          return;
        }
      }

      const testResult = await this.runner.runTests(dir, this.config.testCwdSubdir);

      if (testResult.exitCode === 0) {
        const prSummary = this.extractRevisionSummary(claudeResult.stdout);
      const prUrl = await this.runner.createPr(dir, issue.number, branchName, issue.title, prSummary);
        this.logger.log(`PR created for #${issue.number}: ${prUrl}`);
        await this.swapLabels(issue.number, this.config.completeLabel);
      } else {
        this.logger.warn(`Tests failed for #${issue.number}`);
        const output = `${testResult.stdout}\n${testResult.stderr}`.trim().slice(0, 8000);
        await this.github.addComment(
          issue.number,
          `<!-- schultz -->\nSchultz AI pushed branch \`${branchName}\` but tests failed.\n\n**Test output:**\n\`\`\`\n${output}\n\`\`\``,
        );
        await this.swapLabels(issue.number, this.config.failedLabel);
      }
    } catch (err: any) {
      this.logger.error(`Unexpected error on #${issue.number}: ${err.message}`);
      try {
        await this.github.addComment(
          issue.number,
          `<!-- schultz -->\nSchultz AI encountered an unexpected error: \`${err.message}\``,
        );
        await this.swapLabels(issue.number, this.config.failedLabel);
      } catch {}
    } finally {
      if (dir) await this.git.cleanup(dir).catch(() => {});
    }
  }

  async revisePr(pr: GitHubPr, comment: GitHubComment): Promise<void> {
    this.logger.log(`Revising PR #${pr.number} based on comment from ${comment.authorLogin}`);

    const issueNumber = this.parseIssueNumber(pr.headBranch);
    const issue = issueNumber ? await this.github.getIssue(issueNumber) : null;

    let dir: string | undefined;
    try {
      dir = await this.git.cloneRepo();
      await this.git.checkoutExistingBranch(dir, pr.headBranch);

      const diff = await this.git.getDiff(dir);
      const ciLogs = await this.github.getPrFailureLogs(pr.number, pr.headBranch);
      this.logger.log(`PR #${pr.number} ciLogs length: ${ciLogs.length}, diff length: ${diff.length}`);
      const prompt = this.buildRevisionPrompt(issue, diff, comment, ciLogs);

      const claudeResult = await this.runner.runClaude(dir, prompt);
      this.logger.log(`Claude finished revision (exit ${claudeResult.exitCode}) for PR #${pr.number}`);

      if (claudeResult.exitCode !== 0) {
        const output = `${claudeResult.stdout}\n${claudeResult.stderr}`.trim().slice(0, 4000);
        this.logger.error(`Claude failed on PR #${pr.number}:\n${output}`);
        await this.github.addComment(pr.number, `<!-- schultz -->\nFailed to run Claude.\n\n\`\`\`\n${output}\n\`\`\``);
        await this.github.addCommentReaction(comment.id, 'rocket').catch(() => {});
        return;
      }

      const { nothingToCommit } = await this.git.commitAll(dir, `AI: address review feedback on PR #${pr.number}`);

      const claudeSummary = this.extractRevisionSummary(claudeResult.stdout);

      if (nothingToCommit) {
        await this.github.addComment(
          pr.number,
          `<!-- schultz -->\n${claudeSummary || "I reviewed the feedback but didn't find any changes to make."}`,
        );
        await this.github.addCommentReaction(comment.id, 'rocket').catch(() => {});
        return;
      }

      await this.git.pushBranch(dir, pr.headBranch);
      await this.github.addCommentReaction(comment.id, 'rocket').catch(() => {});

      await this.github.addComment(
        pr.number,
        `<!-- schultz -->\n${claudeSummary || "I've pushed updates — waiting for CI..."}\n\n_Watching CI..._`,
      );

      const ci = await this.github.waitForCi(pr.headBranch);

      if (ci.status === 'success') {
        await this.github.addComment(pr.number, `<!-- schultz -->\nCI passed ✓`);
      } else if (ci.status === 'failure') {
        await this.github.addComment(
          pr.number,
          `<!-- schultz -->\nCI failed. Attempting auto-fix...\n\n\`\`\`\n${ci.logs}\n\`\`\``,
        );
        const fixPrompt = this.buildRevisionPrompt(issue, await this.git.getDiff(dir), comment, ci.logs);
        const fixResult = await this.runner.runClaude(dir, fixPrompt);
        if (fixResult.exitCode === 0) {
          const { nothingToCommit } = await this.git.commitAll(dir, `AI: fix CI failures on PR #${pr.number}`);
          if (!nothingToCommit) {
            await this.git.pushBranch(dir, pr.headBranch);
            await this.github.addComment(pr.number, `<!-- schultz -->\nPushed a follow-up fix — CI is running again.`);
          }
        }
      } else {
        await this.github.addComment(pr.number, `<!-- schultz -->\nCI didn't complete within the timeout — check it manually.`);
      }
    } catch (err: any) {
      this.logger.error(`Unexpected error revising PR #${pr.number}: ${err.message}`);
      try {
        await this.github.addComment(pr.number, `<!-- schultz -->\nEncountered an unexpected error: \`${err.message}\``);
      } catch {}
    } finally {
      if (dir) await this.git.cleanup(dir).catch(() => {});
    }
  }

  private extractRevisionSummary(stdout: string): string {
    const marker = stdout.lastIndexOf('\n---\n');
    if (marker !== -1) return stdout.slice(marker + 5).trim().slice(0, 3000);
    return stdout.trim().slice(0, 3000);
  }

  private parseIssueNumber(branchName: string): number | null {
    const match = branchName.match(/^ai\/issue-(\d+)-/);
    return match ? parseInt(match[1], 10) : null;
  }

  private async swapLabels(issueNumber: number, addLabel: string): Promise<void> {
    await this.github.removeLabel(issueNumber, this.config.triggerLabel);
    await this.github.addLabels(issueNumber, [addLabel]);
  }

  private buildRevisionPrompt(issue: GitHubIssue | null, diff: string, comment: GitHubComment, ciLogs: string): string {
    const issueContext = issue
      ? `Original issue #${issue.number}: ${issue.title}\n\n${issue.body ?? '(no description)'}\n\n`
      : '';
    const ciSection = ciLogs
      ? `\nCI failure logs:\n\`\`\`\n${ciLogs}\n\`\`\`\n`
      : '\nCI checks are passing.\n';
    return `You are an AI coding assistant addressing review feedback on a pull request.

${issueContext}Current changes in this PR:
\`\`\`diff
${diff.slice(0, 8000)}
\`\`\`
${ciSection}
Review comment from ${comment.authorLogin}:
${comment.body}

Instructions:
- Address the feedback in the review comment
- If CI is failing, fix the failures
- Make minimal, focused changes
- Follow existing code style and patterns
- The main application code is in the backend/ directory
- At the very end of your response, write a brief conversational summary (2-4 sentences) of what you found and what you changed, as if you were replying directly to the reviewer. Start this section with "---" on its own line.`;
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
- The main application code is in the backend/ directory
- At the very end of your response, write a concise PR description (3-8 sentences) explaining your approach and what you changed. Start this section with "---" on its own line. Write it as a developer would in a pull request — what the problem was, what you changed, and any trade-offs or notes worth flagging.`;
  }
}
