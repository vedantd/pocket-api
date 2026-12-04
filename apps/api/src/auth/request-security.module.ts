import { Global, Module } from "@nestjs/common";
import { AuthRateLimitGuard } from "./rate-limit.guard";
import { RateLimiter } from "./rate-limiter";

@Global()
@Module({
  providers: [RateLimiter, AuthRateLimitGuard],
  exports: [RateLimiter, AuthRateLimitGuard],
})
export class RequestSecurityModule {}
