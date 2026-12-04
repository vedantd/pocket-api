import { Inject, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { Environment } from "../config/environment";
import { AUTH_CONFIG } from "./auth.tokens";
import { SessionService } from "./session.service";
import { readSessionToken } from "./session-http";
import type { AuthRequest } from "./session-http";

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AUTH_CONFIG) private readonly config: Environment,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    req.actor = await this.sessions.authenticate(
      readSessionToken(req, this.config),
    );
    return true;
  }
}
