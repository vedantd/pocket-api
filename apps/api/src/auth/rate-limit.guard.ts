import { Inject, Injectable, SetMetadata } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { IpRateLimitScope } from "./rate-limiter";
import { RateLimiter } from "./rate-limiter";
import type { AuthRequest } from "./session-http";

const RATE_LIMIT_SCOPE = Symbol("RATE_LIMIT_SCOPE");
export const AuthRateLimit = (scope: IpRateLimitScope) =>
  SetMetadata(RATE_LIMIT_SCOPE, scope);

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.get<IpRateLimitScope>(
      RATE_LIMIT_SCOPE,
      context.getHandler(),
    );
    if (!scope) throw new Error("Authentication rate limit scope missing");
    const req = context.switchToHttp().getRequest<AuthRequest>();
    await this.limiter.require(
      scope,
      req.ip ?? req.socket.remoteAddress ?? "unknown",
    );
    return true;
  }
}
