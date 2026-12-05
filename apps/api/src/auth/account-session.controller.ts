import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { AccountSessionService } from "./account-session.service";
import { AuthRateLimit, AuthRateLimitGuard } from "./rate-limit.guard";
import { SessionGuard } from "./session.guard";
import type { AuthRequest } from "./session-http";

@Controller({ path: "auth/sessions", version: "1" })
@UseGuards(SessionGuard)
export class AccountSessionController {
  constructor(
    @Inject(AccountSessionService)
    private readonly sessions: AccountSessionService,
  ) {}

  @Get()
  list(@Req() req: AuthRequest) {
    if (!req.actor) throw new UnauthorizedException();
    return this.sessions.list(req.actor);
  }

  @Delete(":id")
  @HttpCode(204)
  @AuthRateLimit("login_ip")
  @UseGuards(AuthRateLimitGuard)
  async revoke(
    @Req() req: AuthRequest,
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    if (!req.actor) throw new UnauthorizedException();
    await this.sessions.revokeOther(req.actor, id);
  }

  @Post("revoke-others")
  @HttpCode(204)
  @AuthRateLimit("login_ip")
  @UseGuards(AuthRateLimitGuard)
  async revokeOthers(@Req() req: AuthRequest) {
    if (!req.actor) throw new UnauthorizedException();
    await this.sessions.revokeOther(req.actor);
  }
}
