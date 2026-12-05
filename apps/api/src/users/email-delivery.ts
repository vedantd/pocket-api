import { Logger } from "@nestjs/common";
import type { Environment } from "../config/environment";

export type EmailPurpose = "registration" | "invitation";

export class EmailDelivery {
  // Only test configuration can access this in-process mailbox. No HTTP route.
  private readonly testMailbox = new Map<string, string[]>();

  constructor(private readonly config: Environment) {}

  takeTestToken(email: string, purpose: EmailPurpose): string | undefined {
    if (this.config.nodeEnv !== "test")
      throw new Error("Test mailbox unavailable");
    const key = purpose + ":" + email;
    const messages = this.testMailbox.get(key);
    const token = messages?.shift();
    if (!messages?.length) this.testMailbox.delete(key);
    return token;
  }

  async sendToken(
    email: string,
    purpose: EmailPurpose,
    token: string,
  ): Promise<boolean> {
    const subject =
      purpose === "registration"
        ? "ClearCheck registration code"
        : "ClearCheck organization invitation";
    const text =
      subject +
      "\n\nCode: " +
      token +
      "\n\nDo not share this code. If you did not request it, ignore this message.";
    try {
      if (this.config.nodeEnv === "test") {
        if (!email.endsWith(".invalid"))
          throw new Error("Synthetic email required");
        const key = purpose + ":" + email;
        if (this.testMailbox.size >= 1000 && !this.testMailbox.has(key))
          throw new Error("Test mailbox full");
        this.testMailbox.set(
          key,
          [...(this.testMailbox.get(key) ?? []), token].slice(-10),
        );
        return true;
      }
      if (
        this.config.nodeEnv === "development" ||
        this.config.syntheticCloud
      ) {
        if (!email.endsWith(".invalid"))
          throw new Error("Synthetic email required");
        const response = await fetch(this.config.mailpitUrl + "/api/v1/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            From: { Email: "clearcheck@example.invalid" },
            To: [{ Email: email }],
            Subject: subject,
            Text: text,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("Email delivery rejected");
        return true;
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.config.resendApiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: this.config.emailFrom,
          to: [email],
          subject,
          text,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Email delivery rejected");
      return true;
    } catch {
      // Do not log recipient, token, provider body, credentials, or exceptions.
      Logger.warn("Verification email delivery unsuccessful", "EmailDelivery");
      return false;
    }
  }
}
