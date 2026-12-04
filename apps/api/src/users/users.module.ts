import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import type { Environment } from "../config/environment";
import { EmailDelivery } from "./email-delivery";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

@Module({})
export class UsersModule {
  static register(config: Environment): DynamicModule {
    return {
      module: UsersModule,
      global: true,
      controllers: [UsersController],
      providers: [
        UsersService,
        { provide: EmailDelivery, useFactory: () => new EmailDelivery(config) },
      ],
      exports: [EmailDelivery],
    };
  }
}
