import {
  Body,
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
import { GoogleLinkDto } from "./google-link.dto";
import { GoogleLinkService } from "./google-link.service";
import { SessionGuard } from "./session.guard";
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

function proofCookie(config: Environment) {
  return config.nodeEnv === "production"
    ? "__Host-clearcheck_google_link"
    : "clearcheck_google_link";
}

function readCookie(req: AuthRequest, name: string): string {
  const prefix = name + "=";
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
    @Inject(GoogleLinkService) private readonly links: GoogleLinkService,
  ) {}

  @Get("status")
  status() {
    return {
      enabled: this.config.google !== null,
      ...(this.config.reviewerEmails ? { reviewerMode: true } : {}),
    };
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

  @Get("methods")
  @UseGuards(SessionGuard)
  methods(@Req() req: AuthRequest) {
    if (!req.actor) throw new UnauthorizedException();
    return this.links.status(req.actor);
  }

  @Post("link/start")
  @HttpCode(200)
  @AuthRateLimit("google_start_ip")
  @UseGuards(AuthRateLimitGuard, SessionGuard)
  async linkStart(
    @Body() input: GoogleLinkDto,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: RedirectResponse,
  ) {
    if (!this.config.google) throw new NotFoundException();
    if (!req.actor) throw new UnauthorizedException();
    await this.sessions.requirePassword(req.actor, input.password);
    const transaction = await this.transactions.start(req.actor.sessionId);
    res.clearCookie(proofCookie(this.config), cookieOptions(this.config));
    res.cookie(flowCookie(this.config), transaction.browser, {
      ...flowOptions(this.config),
      maxAge: 10 * 60 * 1000,
    });
    return { authorizationUrl: this.google.authorizationUrl(transaction) };
  }

  @Post("link/confirm")
  @HttpCode(204)
  @AuthRateLimit("google_callback_ip")
  @UseGuards(AuthRateLimitGuard, SessionGuard)
  async linkConfirm(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: RedirectResponse,
  ) {
    if (!this.config.google) throw new NotFoundException();
    if (!req.actor) throw new UnauthorizedException();
    const token = readCookie(req, proofCookie(this.config));
    await this.links.confirm(req.actor, token);
    res.clearCookie(proofCookie(this.config), cookieOptions(this.config));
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
        readCookie(req, flowCookie(this.config)),
      );
      if (query.error !== undefined || typeof query.code !== "string") {
        throw new UnauthorizedException();
      }
      const identity = await this.google.exchange(
        query.code,
        transaction.verifier,
        transaction.nonce,
      );
      if (
        this.config.reviewerEmails &&
        (!identity.authoritativeEmail ||
          !this.config.reviewerEmails.includes(
            identity.email.trim().toLowerCase(),
          ))
      ) {
        throw new UnauthorizedException();
      }
      if (transaction.link_session_id) {
        const proof = await this.links.prepare(
          transaction.link_session_id,
          identity,
        );
        res.cookie(proofCookie(this.config), proof, {
          ...cookieOptions(this.config),
          maxAge: 5 * 60 * 1000,
        });
        res.redirect(303, this.config.appOrigin + "/?auth=google-link-ready");
        return;
      }
      const userId = await this.identities.resolveGoogle(
        identity,
        this.config.reviewerEmails !== undefined,
      );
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
