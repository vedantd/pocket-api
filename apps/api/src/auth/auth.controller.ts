import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Environment } from "../config/environment";
import { RegisterDto } from "../users/register.dto";
import { AUTH_CONFIG } from "./auth.tokens";
import { AuthRateLimit, AuthRateLimitGuard } from "./rate-limit.guard";
import { SessionGuard } from "./session.guard";
import { SessionService } from "./session.service";
import {
  cookieOptions,
  readSessionToken,
  SESSION_TTL_SECONDS,
  sessionCookieName,
} from "./session-http";
import type { Actor, AuthRequest, AuthResponse } from "./session-http";

@ApiTags("auth")
@Controller({ path: "auth", version: "1" })
export class AuthController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AUTH_CONFIG) private readonly config: Environment,
  ) {}

  @Post("login")
  @HttpCode(200)
  @AuthRateLimit("login")
  @UseGuards(AuthRateLimitGuard)
  async login(
    @Body() input: RegisterDto,
    @Res({ passthrough: true }) res: AuthResponse,
  ): Promise<{ authenticated: true }> {
    const { token } = await this.sessions.login(input.email, input.password);
    res.cookie(sessionCookieName(this.config), token, {
      ...cookieOptions(this.config),
      maxAge: SESSION_TTL_SECONDS * 1000,
    });
    return { authenticated: true };
  }

  @Get("me")
  @UseGuards(SessionGuard)
  me(@Req() req: AuthRequest): Actor {
    if (!req.actor) throw new UnauthorizedException();
    return req.actor;
  }

  @Post("logout")
  @HttpCode(204)
  async logout(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: AuthResponse,
  ): Promise<void> {
    await this.sessions.revoke(readSessionToken(req, this.config));
    res.clearCookie(sessionCookieName(this.config), cookieOptions(this.config));
  }
}
