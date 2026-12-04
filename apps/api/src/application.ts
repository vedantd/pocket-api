import "reflect-metadata";
import { ValidationPipe, VersioningType } from "@nestjs/common";
import type { DynamicModule, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { enforceOrigin } from "./auth/session-http";
import { applySecurityHeaders } from "./common/security-headers";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import { Database } from "./database/database";
import { assertRestrictedApiRole } from "./database/runtime-role";
import type { Environment } from "./config/environment";

export async function createApplication(
  config: Environment,
  rootModule: Type<unknown> | DynamicModule = AppModule.register(config),
) {
  const app = await NestFactory.create(rootModule, {
    logger: config.nodeEnv === "test" ? false : ["error", "warn", "log"],
  });
  const express = app.getHttpAdapter().getInstance();
  express.disable("x-powered-by");
  express.set(
    "trust proxy",
    config.trustedProxyIps.length ? config.trustedProxyIps : false,
  );
  app.use(applySecurityHeaders);
  app.use(enforceOrigin(config));
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
  if (config.swaggerEnabled) {
    const options = new DocumentBuilder()
      .setTitle("ClearCheck API")
      .setDescription("Synthetic-data clinic eligibility operations")
      .setVersion("1")
      .build();
    SwaggerModule.setup(
      "docs",
      app,
      SwaggerModule.createDocument(app, options),
    );
  }
  if (config.nodeEnv === "production") {
    try {
      await assertRestrictedApiRole(app.get(Database));
    } catch (error) {
      await app.close();
      throw error;
    }
  }
  return app;
}
