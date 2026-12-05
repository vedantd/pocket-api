import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";
import type { GoogleOAuthConfig } from "../config/environment";
import { AUTH_CONFIG } from "./auth.tokens";
import type { Environment } from "../config/environment";
import type { VerifiedGoogleIdentity } from "./external-identity.service";

const authorizationEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenEndpoint = "https://oauth2.googleapis.com/token";
const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  { timeoutDuration: 5000, cooldownDuration: 30000 },
);

export function googleAuthorizationUrl(
  config: GoogleOAuthConfig,
  transaction: { state: string; nonce: string; challenge: string },
) {
  const url = new URL(authorizationEndpoint);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid email",
    state: transaction.state,
    nonce: transaction.nonce,
    code_challenge: transaction.challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return url.href;
}

// The key resolver is an explicit test seam; runtime always uses the
// fixed Google JWKS endpoint, never a URL provided in a JWT header.
export async function verifyGoogleIdToken(
  token: string,
  clientId: string,
  nonce: string,
  keyResolver: JWTVerifyGetKey = keys,
): Promise<VerifiedGoogleIdentity> {
  try {
    if (token.length > 16384) throw new Error("Oversized ID token");
    const { payload } = await jwtVerify(token, keyResolver, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: clientId,
      requiredClaims: ["sub", "iat", "exp", "nonce", "email", "email_verified"],
      maxTokenAge: "10 minutes",
      clockTolerance: 30,
    });
    if (
      payload.nonce !== nonce ||
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      payload.email_verified !== true ||
      (payload.azp !== undefined && payload.azp !== clientId) ||
      (Array.isArray(payload.aud) &&
        payload.aud.length > 1 &&
        payload.azp !== clientId)
    ) {
      throw new Error("Invalid identity claims");
    }
    const email = payload.email.trim().toLowerCase();
    const domain = email.split("@").at(-1);
    // Google is authoritative for Gmail and Google Workspace addresses.
    // Third-party addresses need separate verification; do not provision them.
    const authoritativeEmail =
      domain === "gmail.com" ||
      (typeof payload.hd === "string" && payload.hd.toLowerCase() === domain);
    if (!authoritativeEmail) throw new Error("Email not authoritative");
    return { subject: payload.sub, email, authoritativeEmail };
  } catch {
    // Never expose raw tokens, provider responses or verification details.
    throw new UnauthorizedException();
  }
}

@Injectable()
export class GoogleOidcService {
  constructor(@Inject(AUTH_CONFIG) private readonly config: Environment) {}

  authorizationUrl(transaction: {
    state: string;
    nonce: string;
    challenge: string;
  }) {
    if (!this.config.google) throw new UnauthorizedException();
    return googleAuthorizationUrl(this.config.google, transaction);
  }

  async exchange(
    code: string,
    verifier: string,
    nonce: string,
  ): Promise<VerifiedGoogleIdentity> {
    const config = this.config.google;
    if (!config || !/^[!-~]{1,2048}$/.test(code)) {
      throw new UnauthorizedException();
    }
    try {
      const response = await fetch(tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
          grant_type: "authorization_code",
          code_verifier: verifier,
        }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("Token exchange failed");
      const data: unknown = await response.json();
      if (
        !data ||
        typeof data !== "object" ||
        !("id_token" in data) ||
        typeof data.id_token !== "string"
      ) {
        throw new Error("Missing ID token");
      }
      // Discard access and refresh tokens; ClearCheck is not a Google API client.
      return await verifyGoogleIdToken(data.id_token, config.clientId, nonce);
    } catch {
      throw new UnauthorizedException();
    }
  }
}
