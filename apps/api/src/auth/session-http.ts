import type { Environment } from "../config/environment";

export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export interface Actor {
  userId: string;
  email: string;
  sessionId: string;
}

export interface AuthRequest {
  headers: {
    origin?: string | string[];
    cookie?: string;
    [key: string]: unknown;
  };
  method: string;
  ip?: string;
  socket: { remoteAddress?: string };
  actor?: Actor;
}

interface CookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "strict";
  path: "/";
  maxAge?: number;
}

export interface AuthResponse {
  cookie(name: string, value: string, options: CookieOptions): void;
  clearCookie(name: string, options: CookieOptions): void;
  status(code: number): AuthResponse;
  json(body: object): void;
}

export function sessionCookieName(config: Environment): string {
  return config.nodeEnv === "production"
    ? "__Host-clearcheck_session"
    : "clearcheck_session";
}

export function cookieOptions(config: Environment): CookieOptions {
  return {
    httpOnly: true,
    secure: config.nodeEnv === "production",
    sameSite: "strict",
    path: "/",
  };
}

export function readSessionToken(
  req: AuthRequest,
  config: Environment,
): string | undefined {
  const name = sessionCookieName(config);
  const matches = (req.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + "="));
  if (matches.length !== 1) return undefined;
  const token = matches[0]?.slice(name.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

export function enforceOrigin(config: Environment) {
  return (req: AuthRequest, res: AuthResponse, next: () => void): void => {
    if (
      ["GET", "HEAD", "OPTIONS"].includes(req.method) ||
      req.headers.origin === config.appOrigin
    ) {
      next();
      return;
    }
    res
      .status(403)
      .json({
        error: {
          code: "CSRF_REJECTED",
          message: "Request origin is not allowed",
        },
      });
  };
}
