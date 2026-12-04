import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { ServiceUnavailableException } from "@nestjs/common";

// OWASP's scrypt N=2^15, r=8, p=3 profile. Version the format for future upgrades.
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const keyLength = 64;
const maxConcurrentDerivations = 3;
let activeDerivations = 0;

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  // Bound work admitted to libuv per API process; do not queue a flood.
  if (activeDerivations >= maxConcurrentDerivations) {
    throw new ServiceUnavailableException();
  }
  activeDerivations++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, keyLength, options, (error, key) => {
        if (error) reject(error);
        else resolve(key);
      });
    });
  } finally {
    activeDerivations--;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return [
    "scrypt",
    "v1",
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(
  password: string,
  encoded: string,
): Promise<boolean> {
  const [algorithm, version, saltText, keyText, ...extra] = encoded.split("$");
  if (
    algorithm !== "scrypt" ||
    version !== "v1" ||
    !saltText ||
    !keyText ||
    extra.length
  )
    return false;
  const salt = Buffer.from(saltText, "base64url");
  const expected = Buffer.from(keyText, "base64url");
  if (salt.length !== 16 || expected.length !== keyLength) return false;
  return timingSafeEqual(await derive(password, salt), expected);
}
