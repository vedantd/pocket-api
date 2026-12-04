import { createApplication } from "./application";
import { readEnvironment } from "./config/environment";

async function bootstrap(): Promise<void> {
  const config = readEnvironment(process.env);
  const app = await createApplication(config);
  await app.listen(config.port, config.host);
}

void bootstrap().catch(() => {
  // Do not dump potentially sensitive environment values.
  console.error(
    "ClearCheck API failed to start; verify application configuration.",
  );
  process.exitCode = 1;
});
