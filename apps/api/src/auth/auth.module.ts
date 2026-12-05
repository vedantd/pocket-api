import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import type { Environment } from "../config/environment";
import { AuthController } from "./auth.controller";
import { AUTH_CONFIG } from "./auth.tokens";
import { ExternalIdentityService } from "./external-identity.service";
import { GoogleAuthController } from "./google-auth.controller";
import { GoogleLinkService } from "./google-link.service";
import { GoogleOidcService } from "./google-oidc.service";
import { OAuthTransactionService } from "./oauth-transaction.service";
import { SessionGuard } from "./session.guard";
import { SessionService } from "./session.service";

@Module({})
export class AuthModule {
  static register(config: Environment): DynamicModule {
    return {
      module: AuthModule,
      global: true,
      controllers: [AuthController, GoogleAuthController],
      providers: [
        { provide: AUTH_CONFIG, useValue: config },
        SessionService,
        SessionGuard,
        ExternalIdentityService,
        OAuthTransactionService,
        GoogleOidcService,
        GoogleLinkService,
      ],
      exports: [AUTH_CONFIG, SessionGuard, SessionService],
    };
  }
}
