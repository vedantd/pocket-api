import { randomUUID } from "node:crypto";

export function createClient({ origin, appOrigin, mailbox }) {
  let cookie = "";
  async function request(
    path,
    { method = "GET", body, expected = 200, headers = {} } = {},
  ) {
    // Only relative API paths on our owned listener. Never forward cookies
    // to an arbitrary URL or follow redirects.
    if (!/^\/v1\/[a-zA-Z0-9/_-]+$/.test(path)) {
      throw new Error("Invalid fixture request path");
    }
    const response = await fetch(origin + path, {
      method,
      headers: {
        Origin: appOrigin,
        Accept: "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status !== expected) {
      // No URL, response payload or credentials in failure output.
      throw new Error(
        `Unexpected HTTP status: ${response.status}; expected ${expected}`,
      );
    }
    return response;
  }

  async function register({
    email = `harness-${randomUUID()}@example.invalid`,
    password = `Synthetic-${randomUUID()}`,
  } = {}) {
    if (!email.endsWith("@example.invalid")) {
      throw new Error("Synthetic registration required");
    }
    await request("/v1/auth/register", {
      method: "POST",
      body: { email },
      expected: 202,
    });
    const token = mailbox.takeTestToken(email, "registration");
    if (!token) throw new Error("Synthetic registration token unavailable");
    await request("/v1/auth/register/complete", {
      method: "POST",
      body: { token, password },
      expected: 204,
    });
    const login = await request("/v1/auth/login", {
      method: "POST",
      body: { email, password },
    });
    const header = login.headers.get("set-cookie") ?? "";
    if (
      !/^clearcheck_session=/.test(header) ||
      !/HttpOnly/i.test(header) ||
      !/SameSite=Strict/i.test(header)
    ) {
      throw new Error("Synthetic session cookie contract failed");
    }
    cookie = header.split(";")[0];
    return email;
  }

  return { request, register };
}

export async function createClinic(client) {
  const response = await client.request("/v1/organizations", {
    method: "POST",
    body: { name: "Synthetic harness clinic", npi: "1234567893" },
    expected: 201,
  });
  return response.json();
}

export async function createPatientPolicy(
  client,
  base,
  memberId = "TEST-ACTIVE",
) {
  if (
    ![
      "TEST-ACTIVE",
      "TEST-INACTIVE",
      "TEST-UNKNOWN",
      "TEST-UNCERTAIN",
    ].includes(memberId)
  ) {
    throw new Error("Unsupported synthetic member");
  }
  const patient = await (
    await client.request(base + "/patients", {
      method: "POST",
      body: {
        firstName: "Synthetic",
        lastName: "Patient",
        dateOfBirth: "1980-01-01",
      },
      expected: 201,
    })
  ).json();
  const policy = await (
    await client.request(base + "/patients/" + patient.id + "/policies", {
      method: "POST",
      body: {
        payerId: "MOCK",
        payerName: "Synthetic mock payer",
        memberId,
        relationship: "self",
        priority: 1,
      },
      expected: 201,
    })
  ).json();
  return { patient, policy };
}
