import { Module, OnModuleInit } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from './config/config.module.js';
import { GithubModule } from './github/github.module.js';
import { GitModule } from './git/git.module.js';
import { RunnerModule } from './runner/runner.module.js';
import { AgentModule } from './agent/agent.module.js';
import { GitService } from './git/git.service.js';

@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    GithubModule,
    GitModule,
    RunnerModule,
    AgentModule,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(private readonly git: GitService) {}

  async onModuleInit() {
    await this.git.cleanWorkDir();
  }
}
