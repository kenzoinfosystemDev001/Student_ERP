import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { parseEnv } from "@erp/config";
import { createAppModule } from "./app.module.js";

const logger = new Logger("bootstrap");

async function bootstrap(): Promise<void> {
  const env = parseEnv();
  const AppModule = createAppModule(env);
  // The Nest option bag is a class type with only optional fields; a literal is the documented form.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  const app = await NestFactory.create(AppModule, { logger: ["log", "warn", "error"] });
  app.enableCors({ origin: env.CORS_ALLOWED_ORIGINS, credentials: false });
  app.enableShutdownHooks();
  await app.listen(env.API_PORT);
  logger.log(`api listening on port ${String(env.API_PORT)}`);
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "unknown startup error";
  logger.error(`api failed to start: ${message}`);
  process.exitCode = 1;
});
