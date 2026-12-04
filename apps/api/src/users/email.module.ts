import { Global, Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import type { Environment } from "../config/environment";
import { EmailDelivery } from "./email-delivery";

@Global()
@Module({})
export class EmailModule {
  static register(config: Environment): DynamicModule {
    return {
      module: EmailModule,
      providers: [
        { provide: EmailDelivery, useFactory: () => new EmailDelivery(config) },
      ],
      exports: [EmailDelivery],
    };
  }
}
