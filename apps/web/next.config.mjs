const configuredOrigin =
  process.env.API_INTERNAL_ORIGIN ?? "http://127.0.0.1:3001";
const upstream = new URL(configuredOrigin);
if (
  upstream.origin !== configuredOrigin ||
  !["http:", "https:"].includes(upstream.protocol)
) {
  throw new Error("API_INTERNAL_ORIGIN must be an exact HTTP(S) origin");
}

/** @type {import("next").NextConfig} */
const config = {
  poweredByHeader: false,
  // Never log the OAuth authorization code or state in dev request URLs.
  logging: {
    incomingRequests: { ignore: [/^\/v1\/auth\/google\/callback/] },
  },
  async rewrites() {
    return [
      {
        source: "/v1/:path*",
        destination: configuredOrigin + "/v1/:path*",
      },
    ];
  },
};

export default config;
