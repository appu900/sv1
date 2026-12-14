import { Global, Module } from '@nestjs/common';
import { SaversEnabledGuard } from './savers-enabled.guard';
import { SaversConfig } from './savers.config';
import { SaversRateLimitGuard } from './rate-limit.guard';

/** Shared Savers building blocks (config, flag guard, rate limit), available to every Savers feature module. */
@Global()
@Module({
  providers: [SaversConfig, SaversEnabledGuard, SaversRateLimitGuard],
  exports: [SaversConfig, SaversEnabledGuard, SaversRateLimitGuard],
})
export class SaversCommonModule {}
