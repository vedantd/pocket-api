import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type { Environment } from "../config/environment";
import { AUTH_CONFIG } from "./auth.tokens";
import { ExternalIdentityService } from "./external-identity.service";
import { GoogleOidcService } from "./google-oidc.service";
import { OAuthTransactionService } from "./oauth-transaction.service";
import { AuthRateLimit, AuthRateLimitGuard } from "./rate-limit.guard";
import { SessionService } from "./session.service";
import {
  cookieOptions,
  SESSION_TTL_SECONDS,
  sessionCookieName,
} from "./session-http";
import type { AuthRequest } from "./session-http";

interface BrowserCookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax" | "strict";
  path: "/";
  maxAge?: number;
}

interface RedirectResponse {
  cookie(name: string, value: string, options: BrowserCookieOptions): void;
  clearCookie(name: string, options: BrowserCookieOptions): void;
  redirect(status: number, location: string): void;
}

function flowCookie(config: Environment) {
  return config.nodeEnv === "production"
    ? "__Host-clearcheck_google_flow"
    : "clearcheck_google_flow";
}

function flowOptions(config: Environment): BrowserCookieOptions {
  // Lax is required only for the cross-site top-level Google callback.
  // The actual app session remains Strict.
  return {
    ...cookieOptions(config),
    sameSite: "lax",
  };
}

function readFlowCookie(req: AuthRequest, config: Environment): string {
  const prefix = flowCookie(config) + "=";
  const matches = (req.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));
  if (matches.length !== 1) return "";
  return matches[0]?.slice(prefix.length) ?? "";
}

@Controller({ path: "auth/google", version: "1" })
export class GoogleAuthController {
  constructor(
    @Inject(AUTH_CONFIG) private readonly config: Environment,
    @Inject(GoogleOidcService) private readonly google: GoogleOidcService,
    @Inject(OAuthTransactionService)
    private readonly transactions: OAuthTransactionService,
    @Inject(ExternalIdentityService)
    private readonly identities: ExternalIdentityService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  @Get("status")
  status() {
    return { enabled: this.config.google !== null };
  }

  @Post("start")
  @HttpCode(200)
  @AuthRateLimit("google_start_ip")
  @UseGuards(AuthRateLimitGuard)
  async start(@Res({ passthrough: true }) res: RedirectResponse) {
    if (!this.config.google) throw new NotFoundException();
    const transaction = await this.transactions.start();
    res.cookie(flowCookie(this.config), transaction.browser, {
      ...flowOptions(this.config),
      maxAge: 10 * 60 * 1000,
    });
    return { authorizationUrl: this.google.authorizationUrl(transaction) };
  }

  @Get("callback")
  @AuthRateLimit("google_callback_ip")
  @UseGuards(AuthRateLimitGuard)
  async callback(
    @Query() query: Record<string, unknown>,
    @Req() req: AuthRequest,
    @Res() res: RedirectResponse,
  ) {
    if (!this.config.google) throw new NotFoundException();
    res.clearCookie(flowCookie(this.config), flowOptions(this.config));
    try {
      if (typeof query.state !== "string") throw new UnauthorizedException();
      const transaction = await this.transactions.consume(
        query.state,
        readFlowCookie(req, this.config),
      );
      if (query.error !== undefined || typeof query.code !== "string") {
        throw new UnauthorizedException();
      }
      const identity = await this.google.exchange(
        query.code,
        transaction.verifier,
        transaction.nonce,
      );
      const userId = await this.identities.resolveGoogle(identity);
      const { token } = await this.sessions.issue(userId);
      res.cookie(sessionCookieName(this.config), token, {
        ...cookieOptions(this.config),
        maxAge: SESSION_TTL_SECONDS * 1000,
      });
    } catch {
      // Fixed same-origin destination; never reflect provider parameters.
      res.redirect(303, this.config.appOrigin + "/?auth=google-error");
      return;
    }
    res.redirect(303, this.config.appOrigin + "/");
  }
}
