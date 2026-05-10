import { Module } from '@nestjs/common';
import { GithubModule } from '../github/github.module.js';
import { GitModule } from '../git/git.module.js';
import { RunnerModule } from '../runner/runner.module.js';
import { AgentService } from './agent.service.js';
import { AgentPoller } from './agent.poller.js';
import { PrPoller } from './pr.poller.js';

@Module({
  imports: [GithubModule, GitModule, RunnerModule],
  providers: [AgentService, AgentPoller, PrPoller],
})
export class AgentModule {}
