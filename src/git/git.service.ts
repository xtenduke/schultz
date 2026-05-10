import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { AgentConfig } from '../config/agent.config.js';

@Injectable()
export class GitService {
  private readonly logger = new Logger(GitService.name);

  constructor(private readonly config: AgentConfig) {}

  private run(cmd: string, args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { cwd, stdio: 'pipe' });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (code) => {
        if (code === 0) resolve({ stdout, stderr });
        else reject(new Error(`${cmd} ${args.join(' ')} failed (exit ${code}): ${stderr || stdout}`));
      });
      child.on('error', reject);
    });
  }

  slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .substring(0, 40);
  }

  async cloneRepo(): Promise<string> {
    const dir = path.join(this.config.workDir, `issue-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(dir, { recursive: true });
    const repoUrl = `https://x-access-token:${this.config.githubToken}@github.com/${this.config.targetRepo}.git`;
    await this.run('git', ['clone', repoUrl, '.'], dir);
    const botEmail = `${this.config.botLogin}@users.noreply.github.com`;
    await this.run('git', ['config', 'user.name', this.config.botLogin], dir);
    await this.run('git', ['config', 'user.email', botEmail], dir);
    this.logger.log(`Cloned ${this.config.targetRepo} to ${dir}`);
    return dir;
  }

  async createBranch(dir: string, branchName: string): Promise<void> {
    await this.run('git', ['checkout', '-b', branchName], dir);
  }

  async checkoutExistingBranch(dir: string, branchName: string): Promise<void> {
    await this.run('git', ['fetch', 'origin'], dir);
    await this.run('git', ['checkout', '--track', `origin/${branchName}`], dir);
  }

  async getDiff(dir: string): Promise<string> {
    const { stdout } = await this.run('git', ['diff', 'origin/main...HEAD'], dir);
    return stdout;
  }

  async commitAll(dir: string, message: string): Promise<{ nothingToCommit: boolean }> {
    await this.run('git', ['add', '-A'], dir);
    try {
      await this.run('git', ['commit', '-m', message], dir);
      return { nothingToCommit: false };
    } catch (err: any) {
      const msg: string = err?.message ?? '';
      if (msg.includes('nothing to commit') || msg.includes('nothing added to commit')) {
        return { nothingToCommit: true };
      }
      throw err;
    }
  }

  async pushBranch(dir: string, branchName: string): Promise<void> {
    await this.run('git', ['push', 'origin', branchName], dir);
  }

  async cleanup(dir: string): Promise<void> {
    await fs.rm(dir, { recursive: true, force: true });
  }

  async cleanWorkDir(): Promise<void> {
    try {
      const entries = await fs.readdir(this.config.workDir);
      await Promise.all(entries.map((e) => this.cleanup(path.join(this.config.workDir, e))));
      this.logger.log('Work directory cleaned');
    } catch {
      // workDir may not exist yet on first boot
    }
  }
}
