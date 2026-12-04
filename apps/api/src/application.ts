import "reflect-metadata";
import { ValidationPipe, VersioningType } from "@nestjs/common";
import type { DynamicModule, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { applySecurityHeaders } from "./common/security-headers";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import type { Environment } from "./config/environment";

export async function createApplication(
  config: Environment,
  rootModule: Type<unknown> | DynamicModule = AppModule.register(config),
) {
  const app = await NestFactory.create(rootModule, {
    logger: config.nodeEnv === "test" ? false : ["error", "warn", "log"],
  });
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.use(applySecurityHeaders);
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
  return app;
}
