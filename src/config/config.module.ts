import { Global, Module } from '@nestjs/common';
import { AgentConfig } from './agent.config.js';
import { ConfigProvider } from './config.provider.js';

@Global()
@Module({
  providers: [ConfigProvider(AgentConfig)],
  exports: [AgentConfig],
})
export class ConfigModule {}
