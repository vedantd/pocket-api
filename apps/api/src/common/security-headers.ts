interface HeaderResponse {
  setHeader(name: string, value: string): void;
}

const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

// Swagger UI uses local script assets and inline CSS; it never needs
// arbitrary inline scripts, remote scripts, or eval.
export function applySecurityHeaders(
  _req: unknown,
  res: HeaderResponse,
  next: () => void,
): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", contentSecurityPolicy);
  next();
}
