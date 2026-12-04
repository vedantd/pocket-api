import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// OWASP's scrypt N=2^15, r=8, p=3 profile. Version the format for future upgrades.
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const keyLength = 64;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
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
