import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

// Never pass arbitrary shell environment (particularly provider and database
// credentials) to child processes. Docker's local configuration stays in HOME.
export function childEnvironment(overrides = {}) {
  const env = {};
  for (const name of [
    "PATH",
    "HOME",
    "USER",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return { ...env, ...overrides };
}

export async function command(program, args, options = {}) {
  try {
    const { stdout } = await execute(program, args, {
      env: childEnvironment(),
      timeout: 120000,
      maxBuffer: 1024 * 1024,
      ...options,
    });
    return stdout.trim();
  } catch {
    // execFile errors include arguments, SQL and stderr. Never propagate those.
    throw new Error("Harness subprocess failed: " + program);
  }
}
