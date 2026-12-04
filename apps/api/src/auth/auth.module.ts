import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import type { Environment } from "../config/environment";
import { AuthController } from "./auth.controller";
import { AUTH_CONFIG } from "./auth.tokens";
import { AuthRateLimitGuard } from "./rate-limit.guard";
import { SessionGuard } from "./session.guard";
import { SessionService } from "./session.service";

@Module({})
export class AuthModule {
  static register(config: Environment): DynamicModule {
    return {
      module: AuthModule,
      global: true,
      controllers: [AuthController],
      providers: [
        { provide: AUTH_CONFIG, useValue: config },
        SessionService,
        SessionGuard,
        AuthRateLimitGuard,
      ],
      exports: [AUTH_CONFIG, SessionGuard, AuthRateLimitGuard, SessionService],
    };
  }
}
